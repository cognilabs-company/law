"use client";

import { useEffect, useState, type ReactNode } from "react";
import { findContacts } from "@/lib/contactGuard";
import ContactGuardNote, { useContactStrip, type ContactRefusal } from "@/components/ui/ContactGuardNote";
import { useLocale, useTranslations } from "next-intl";
import { requiresTwoFactor, useAuth } from "@/lib/auth";
import { contactBlockedOf, errorCode } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { shortDateTime } from "@/lib/date";
import { useRegionOptions } from "@/lib/useRegions";
import { scoreCompleteness } from "@/lib/services/registration";
import { disable2fa, enableTotp, getClientProfile, getSellerCabinet, getMyLawyer, getNotificationPreferences, listLoginHistory, listMyActivity, listSessions, NOTIF_KEYS, requestVerification, revokeSession, setupTotp, start2fa, startTelegramLink, updateClientProfile, updateNotificationPreferences, upsertMyLawyer, verify2fa, type ActivityEntry, type LoginEvent, type NotifPrefs, type TotpSetup, type UserSession } from "@/lib/services/backend";
import { enabledDays, getMyAvailability, putMyAvailability, weeklyFrom, DEFAULT_DEADLINES, type ResponseDeadlines } from "@/lib/services/availability";
import { readVacation, writeVacation } from "@/components/portal/SellerMetrics";
import type { ProfessionalProfile } from "@/lib/types";
import { verificationStatusOf } from "@/lib/services/advocatePractice";
import { IconAward, IconBell, IconBriefcase, IconCalendar, IconClock, IconCopy, IconDownload, IconExternal, IconHistory, IconLock, IconSend, IconShieldCheck, IconSun, IconTrash, IconUser } from "@/components/icons";
import { Link } from "@/i18n/navigation";
import DutySettingsCard from "@/components/sos/DutySettingsCard";
import { DeletionDialog } from "@/components/account/AccountDeletion";
import { ActivityChanges, deviceMeta, loginRowText } from "@/components/portal/AccountAudit";
import { App, Avatar, Btn, Check, Empty, Field, Group, Input, Loading, Progress, Select, SettingRow, Sidebar, Tag, TextArea, Toggle, Toolbar, useOs, useToast, type NavSection } from "../kit/kit";
import { TimeField } from "../kit/pickers";
import type { NativeProps } from "../native";
import "./profile.css";

import { humanText } from "@/lib/humanText";
import { isMyIdRequired, isNameLocked } from "@/lib/identity";
import LockedName from "@/components/identity/LockedName";
import MyIdGate from "@/components/identity/MyIdGate";
import VerifiedBadge from "@/components/identity/VerifiedBadge";
// The profile as a desktop program, the way a computer's settings are:
// the sections on the side (account, professional, hours, security,
// notifications), each a page of grouped rows. Edits are kept in a draft
// and saved with one button; security and notifications act at once.

type Sec = "account" | "pro" | "hours" | "duty" | "security" | "notes";
const LANGS = ["uz", "ru", "en", "kaa", "tr", "ar"] as const;
const AREAS = ["criminal", "economic", "civil", "family", "labor", "administrative", "tax", "ip", "migration", "realEstate"] as const;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const SPECS = ["criminalAdmin", "economicCivil", "both"] as const;
type Draft = ProfessionalProfile & { workDays: string[]; workFrom: string; workTo: string };

export default function ProfileApp({ route }: NativeProps) {
  const t = useTranslations("portal.advocate.profile");
  const d = useTranslations("portal.desk.profile");
  const os = useOs();
  const { session, update, identity, refreshIdentity } = useAuth();
  const tid = useTranslations("myid.badge");
  // A name MyID confirmed is shown, never edited or sent.
  const nameFixed = identity.status === "ready" && identity.data.verified;
  const isAdvocate = session?.role !== "lawyer";
  const tw = useTranslations("wsos");
  // The web page keeps duty on its "work" tab; a link to either opens it here.
  const [sec, setSec] = useState<Sec>(() => (/[?&]tab=(duty|work)\b/.test(route) ? "duty" : "account"));
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  // The backend's refusal of contact details in "about me", shown under it.
  const [bioRefused, setBioRefused] = useState<ContactRefusal | null>(null);
  const tcg = useTranslations("common.contactGuard");
  const tc = useTranslations("common");
  const [vacation, setVacation] = useState(false);
  const [deadlines, setDeadlines] = useState<ResponseDeadlines>(DEFAULT_DEADLINES);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const uid = session?.id ?? "";

  useEffect(() => {
    let alive = true;
    Promise.all([getMyLawyer(), getClientProfile().catch(() => null)])
      .then(([p, acc]) => {
        if (!alive || !p) return setFailed(true);
        const full = acc?.name || p.name || "";
        const parts = full.trim().split(/\s+/);
        const official = acc?.firstName && acc.lastName ? acc : null;
        const base: Draft = { ...p, name: full, firstName: official?.firstName ?? p.firstName ?? parts[0] ?? "", lastName: official?.lastName ?? p.lastName ?? parts[1] ?? "", middleName: official?.middleName ?? p.middleName ?? parts.slice(2).join(" "), email: acc?.email || p.email, photo: acc?.avatarUrl || p.photo, practiceAreas: p.practiceAreas ?? [], languages: p.languages ?? [], services: p.services ?? [], workHistory: p.workHistory ?? [], workDays: ["mon", "tue", "wed", "thu", "fri", "sat"], workFrom: "09:00", workTo: "19:00" };
        setSaved(base);
        setDraft(base);
        setVacation(readVacation(uid));
      })
      .catch(() => alive && setFailed(true));
    getMyAvailability()
      .then((a) => {
        if (!alive) return;
        const first = a.weekly.find((w) => w.enabled) ?? a.weekly[0];
        const hours = { workDays: enabledDays(a), workFrom: first?.start ?? "09:00", workTo: first?.end ?? "19:00" };
        setSaved((x) => (x ? { ...x, ...hours } : x));
        setDraft((x) => (x ? { ...x, ...hours } : x));
        setDeadlines(a.deadlines);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [uid]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || vacation !== readVacationSafe(uid);
  const set = (p: Partial<Draft>) =>
    setDraft((x) => {
      if (!x) return x;
      const n = { ...x, ...p };
      if (nameFixed || !("firstName" in p || "lastName" in p || "middleName" in p)) return n;
      return { ...n, name: `${n.firstName ?? ""} ${n.lastName ?? ""} ${n.middleName ?? ""}`.replace(/\s+/g, " ").trim() };
    });
  const pct = draft ? Math.max(session?.completeness ?? 0, scoreCompleteness(isAdvocate ? "advocate" : "lawyer", draft)) : 0;

  async function save() {
    if (!draft || !saved || busy) return;
    if (!nameFixed && (!draft.firstName?.trim() || !draft.lastName?.trim())) return say(d("nameNeeded"), "err");
    const won = (draft.stats?.fullyWonCases || 0) + (draft.stats?.partiallyWonCases || 0);
    if ((draft.stats?.totalCases ?? 0) < won) return say(t("statsError"), "err");
    if (findContacts(draft.bio ?? "").length) return say(tcg("title"), "err");
    setBusy(true);
    try {
      await upsertMyLawyer(draft, isAdvocate ? "advokat" : "yurist");
      const renamed = !nameFixed && draft.name !== saved.name;
      if (renamed || draft.email !== saved.email) await updateClientProfile({ ...(renamed ? { name: draft.name } : {}), ...(draft.email !== saved.email ? { email: draft.email || "" } : {}) });
      if (draft.workDays.join() !== saved.workDays.join() || draft.workFrom !== saved.workFrom || draft.workTo !== saved.workTo) await putMyAvailability({ weekly: weeklyFrom(draft.workDays, draft.workFrom, draft.workTo), deadlines }).catch(() => undefined);
      writeVacation(uid, vacation);
      setSaved(draft);
      update({ completeness: pct, profile: draft, ...(draft.name ? { name: draft.name } : {}) });
      say(t("saved"));
    } catch (e) {
      if (isNameLocked(e)) {
        // MyID confirmed the name meanwhile: the official one takes its
        // place, the rest of the draft stays and can be saved.
        const [acc] = await Promise.all([getClientProfile().catch(() => null), refreshIdentity()]);
        const official = { name: acc?.name || saved.name, firstName: acc?.firstName || saved.firstName, lastName: acc?.lastName || saved.lastName, middleName: acc?.firstName ? acc.middleName : saved.middleName };
        setDraft((x) => (x ? { ...x, ...official } : x));
        setSaved((x) => (x ? { ...x, ...official } : x));
        return say(tid("nameLocked"), "err");
      }
      const cb = contactBlockedOf(e);
      if (cb) setBioRefused({ message: cb.message, preview: cb.filteredPreview });
      say(cb ? tcg("title") : isMyIdRequired(e) ? tc("apiErrors.myid_verification_required") : errorCode(e) === "region_invalid" ? tc("apiErrors.region_invalid") : t("saveError"), "err");
    } finally {
      setBusy(false);
    }
  }

  const icon = (k: Sec): ReactNode => ({ account: <IconUser />, pro: <IconAward />, hours: <IconClock />, duty: <IconCalendar />, security: <IconShieldCheck />, notes: <IconBell /> })[k];
  const label = (k: Sec) => ({ account: d("account"), pro: d("pro"), hours: d("hours"), duty: tw("pro.title"), security: d("security"), notes: d("notes") })[k];
  const sections: NavSection[] = [{ id: "s", items: (["account", "pro", "hours", "duty", "security", "notes"] as Sec[]).map((k) => ({ id: k, label: label(k), icon: icon(k) })) }];
  const header = draft ? (
    <div className="dxq-me">
      <Avatar name={draft.name || "?"} size={os === "mac" ? 44 : 40} />
      <span>
        <b>{draft.name || "—"}</b>
        <small>{session?.phone}</small>
      </span>
    </div>
  ) : null;

  return (
    <App name="profile" sidebar={<Sidebar label={t("title")} header={header} sections={sections} value={sec} onChange={(s) => setSec(s as Sec)} />}>
      <Toolbar title={label(sec)} end={(sec === "account" || sec === "pro" || sec === "hours") && dirty ? <span className="dxq-save"><Btn small onClick={() => (setDraft(saved), setVacation(readVacationSafe(uid)))}>{t("cancel")}</Btn><Btn small kind="primary" busy={busy} onClick={() => void save()}>{t("save")}</Btn></span> : undefined} />
      <div className="dxq dx-scroll">
        {sec === "security" ? (
          <Security say={say} />
        ) : sec === "notes" ? (
          <Notes />
        ) : (
          <MyIdGate desk>
            {sec === "duty" ? (
          <div className="dx-sosfill">
            <DutySettingsCard role={isAdvocate ? "advocate" : "lawyer"} />
          </div>
        ) : failed ? (
          <Empty icon={<IconUser />} title={t("emptyTitle")} text={t("emptyText")} />
        ) : !draft ? (
          <Loading label={d("loading")} />
        ) : sec === "account" ? (
          <Account draft={draft} set={set} pct={pct} />
        ) : sec === "pro" ? (
          <Pro
            draft={draft}
            set={(p) => {
              set(p);
              if ("bio" in p) setBioRefused(null);
            }}
            isAdvocate={isAdvocate}
            bioRefused={bioRefused}
          />
        ) : (
          <Hours draft={draft} set={set} vacation={vacation} setVacation={setVacation} deadlines={deadlines} />
        )}
          </MyIdGate>
        )}
      </div>
      {toast}
    </App>
  );
}
const readVacationSafe = (uid: string) => {
  try {
    return readVacation(uid);
  } catch {
    return false;
  }
};

function Account({ draft, set, pct }: { draft: Draft; set: (p: Partial<Draft>) => void; pct: number }) {
  const t = useTranslations("portal.advocate.profile");
  const tf = useTranslations("portal.advocate.profile.form");
  const tr = useTranslations("register.fields");
  const regionOpts = useRegionOptions();
  const d = useTranslations("portal.desk.profile");
  const { session, identity } = useAuth();
  const fixed = identity.status === "ready" && identity.data.verified;
  const [vbusy, setVbusy] = useState(false);
  const [vmsg, setVmsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [verified, setVerified] = useState(false);
  useEffect(() => {
    let alive = true;
    getSellerCabinet()
      .then((c) => alive && setVerified(c.verification.verified))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return (
    <>
      <Group>
        <SettingRow icon={<IconUser />} title={t("completeness")} desc={t("visibility", { pct })}>
          <span className="dxq-pct">
            <Progress value={pct} label={t("completeness")} />
          </span>
        </SettingRow>
        <SettingRow icon={<IconShieldCheck />} title={t("verifyTitle")} desc={vmsg?.text || t("verifyLead")}>
          {verified ? (
            <Tag tone="ok">{t("statusVerified")}</Tag>
          ) : (
            <Btn
              small
              busy={vbusy}
              onClick={async () => {
                setVbusy(true);
                try {
                  await requestVerification();
                  setVmsg({ ok: true, text: t("verifyRequested") });
                } catch {
                  setVmsg({ ok: false, text: t("verifyError") });
                } finally {
                  setVbusy(false);
                }
              }}
            >
              {t("verifyCta")}
            </Btn>
          )}
        </SettingRow>
      </Group>
      <Group title={tf("personal")} end={<VerifiedBadge />}>
        <div className="dxq-form">
          {fixed ? <LockedName name={draft.name} firstName={draft.firstName} lastName={draft.lastName} middleName={draft.middleName} /> : <>
          <Field label={tr("lastName")}>
            <Input value={draft.lastName ?? ""} onChange={(v) => set({ lastName: v })} placeholder={tr("lastNamePh")} />
          </Field>
          <Field label={tr("firstName")}>
            <Input value={draft.firstName ?? ""} onChange={(v) => set({ firstName: v })} placeholder={tr("firstNamePh")} />
          </Field>
          <Field label={tr("middleName")}>
            <Input value={draft.middleName ?? ""} onChange={(v) => set({ middleName: v })} placeholder={tr("middleNamePh")} />
          </Field>
          </>}
          <Field label={tr("email")}>
            <Input type="email" value={draft.email ?? ""} onChange={(v) => set({ email: v })} placeholder={tr("emailPh")} />
          </Field>
          <Field label={tr("phone")}>
            <Input value={session?.phone ?? ""} onChange={() => undefined} ariaLabel={tr("phone")} />
          </Field>
          <Field label={tr("region")}>
            <Select ariaLabel={tr("region")} value={draft.region ?? ""} onChange={(v) => set({ region: v })} options={[{ value: "", label: tr("regionPh") }, ...regionOpts]} />
          </Field>
          <Field label={tf("district")}>
            <Input value={draft.district ?? ""} onChange={(v) => set({ district: v })} placeholder={tf("districtPh")} />
          </Field>
          <Field label={tf("genderLabel")}>
            <Select ariaLabel={tf("genderLabel")} value={draft.gender ?? ""} onChange={(v) => set({ gender: v })} options={[{ value: "", label: tf("genderPh") }, { value: "female", label: tf("gender.female") }, { value: "male", label: tf("gender.male") }]} />
          </Field>
        </div>
        <p className="dxq-note">{d("phoneNote")}</p>
      </Group>
    </>
  );
}

function Pro({ draft, set, isAdvocate, bioRefused }: { draft: Draft; set: (p: Partial<Draft>) => void; isAdvocate: boolean; bioRefused: ContactRefusal | null }) {
  const bioHits = findContacts(draft.bio ?? "");
  const bioStrip = useContactStrip((bio) => set({ bio }));
  const tcg = useTranslations("common.contactGuard");
  const t = useTranslations("portal.advocate.profile");
  const tf = useTranslations("portal.advocate.profile.form");
  const tr = useTranslations("register");
  const ta = useTranslations("register.advocate");
  // License number and education never reach the public profile.
  const tpv = useTranslations("common.privateField");
  const tpr = useTranslations("portal.practice");
  const te = useTranslations("enums");
  const st = draft.stats ?? { totalCases: 0, fullyWonCases: 0, partiallyWonCases: 0, successRate: 0 };
  const num = (v: string) => Math.max(0, Number(v.replace(/\D/g, "")) || 0);
  const rate = st.totalCases ? Math.round(((st.fullyWonCases + st.partiallyWonCases * 0.5) / st.totalCases) * 100) : 0;
  return (
    <>
      <Group title={tf("professional")}>
        <div className="dxq-form">
          {isAdvocate ? (
            <>
              <Field label={ta("specialization")}>
                <Select ariaLabel={ta("specialization")} value={draft.specialization ?? ""} onChange={(v) => set({ specialization: v })} options={[{ value: "", label: ta("specPlaceholder") }, ...SPECS.map((s) => ({ value: s, label: ta(`specOptions.${s}`) }))]} />
              </Field>
              <Field label={ta("bar")}>
                <Input value={draft.barAssociation ?? ""} onChange={(v) => set({ barAssociation: v })} placeholder={ta("barPh")} />
              </Field>
              {/* Read-only: counted by the backend from the verified
                  certificate (2026-10-29 §4); set in "Advokatlik amaliyoti". */}
              <Field label={ta("advExp")} hint={tpr("readOnlyNote")}>
                <Tag tone={draft.advocateStatusVerification === "approved" || draft.advocateStatusVerification === "verified" ? "ok" : "neutral"}>
                  {draft.advocateActiveYears !== null && draft.advocateActiveYears !== undefined ? tpr("yearsN", { n: draft.advocateActiveYears }) : tpr(`status.${verificationStatusOf(draft.advocateStatusVerification)}`)}
                </Tag>
              </Field>
            </>
          ) : null}
          <Field label={tr("fields.experience")}>
            <Input value={String(draft.experienceYears ?? "")} onChange={(v) => set({ experienceYears: num(v) })} placeholder={tr("fields.experiencePh")} />
          </Field>
          <Field label={tr("fields.education")} hint={tpv("hint")}>
            <Input value={draft.education ?? ""} onChange={(v) => set({ education: v })} placeholder={tr("fields.educationPh")} />
          </Field>
          <Field label={tf("f.price")} hint={tf("priceHint")}>
            <Input value={draft.hourlyPrice ? fmtUzs(draft.hourlyPrice) : ""} onChange={(v) => set({ hourlyPrice: num(v) })} />
          </Field>
        </div>
        <Field label={tr("fields.bio")} error={bioHits.length || bioRefused ? tcg("field") : undefined}>
          <TextArea value={draft.bio ?? ""} onChange={bioStrip.change} onBlur={() => bioStrip.blur(draft.bio ?? "")} rows={4} placeholder={tr("fields.bioPh")} maxLength={2000} />
        </Field>
        <ContactGuardNote hits={bioHits} removed={bioStrip.removed} server={bioRefused} />
      </Group>
      <Group title={tr("fields.languages")}>
        <div className="dxq-chips">
          {LANGS.map((l) => (
            <Check key={l} checked={draft.languages.includes(l)} onChange={(v) => set({ languages: v ? [...draft.languages, l] : draft.languages.filter((x) => x !== l) })} label={tr(`languages.${l}`)}>
              {tr(`languages.${l}`)}
            </Check>
          ))}
        </div>
      </Group>
      <Group title={t("directionsTitle")} footer={t("directionsSub")}>
        <div className="dxq-chips">
          {AREAS.map((a) => (
            <Check key={a} checked={draft.practiceAreas.includes(a)} onChange={(v) => set({ practiceAreas: v ? [...draft.practiceAreas, a] : draft.practiceAreas.filter((x) => x !== a) })} label={te(`areas.${a}`)}>
              {te(`areas.${a}`)}
            </Check>
          ))}
        </div>
      </Group>
      <Group title={t("statsTitle")} footer={t("statsSub")}>
        <div className="dxq-form dxq-form--4">
          <Field label={ta("stats.totalCases")}>
            <Input value={String(st.totalCases || "")} onChange={(v) => set({ stats: { ...st, totalCases: num(v) } })} />
          </Field>
          <Field label={ta("stats.fullyWonCases")}>
            <Input value={String(st.fullyWonCases || "")} onChange={(v) => set({ stats: { ...st, fullyWonCases: num(v) } })} />
          </Field>
          <Field label={ta("stats.partiallyWonCases")}>
            <Input value={String(st.partiallyWonCases || "")} onChange={(v) => set({ stats: { ...st, partiallyWonCases: num(v) } })} />
          </Field>
          <div className="dxq-rate">
            <small>{ta("stats.successRate")}</small>
            <b>{rate}%</b>
          </div>
        </div>
      </Group>
    </>
  );
}

function Hours({ draft, set, vacation, setVacation, deadlines }: { draft: Draft; set: (p: Partial<Draft>) => void; vacation: boolean; setVacation: (v: boolean) => void; deadlines: ResponseDeadlines }) {
  const tf = useTranslations("portal.advocate.profile.form");
  const d = useTranslations("portal.desk.profile");
  return (
    <>
      <Group title={tf("hours")}>
        <div className="dxq-days">
          {DAYS.map((k) => (
            <button key={k} type="button" aria-pressed={draft.workDays.includes(k)} className={draft.workDays.includes(k) ? "is-on" : ""} onClick={() => set({ workDays: draft.workDays.includes(k) ? draft.workDays.filter((x) => x !== k) : [...draft.workDays, k] })}>
              {d(`days.${k}`)}
            </button>
          ))}
        </div>
        <div className="dxq-form">
          <Field label={d("from")}>
            <TimeField value={draft.workFrom} onChange={(v) => set({ workFrom: v })} ariaLabel={d("from")} />
          </Field>
          <Field label={d("to")}>
            <TimeField value={draft.workTo} onChange={(v) => set({ workTo: v })} ariaLabel={d("to")} />
          </Field>
        </div>
      </Group>
      <Group>
        <SettingRow icon={<IconSun />} title={tf("vacation")} desc={tf("vacationHint")}>
          <Toggle checked={vacation} onChange={setVacation} label={tf("vacation")} onText={tf("vacationOn")} offText={tf("vacationOff")} />
        </SettingRow>
      </Group>
      <Group title={tf("deadlines")} footer={tf("deadlinesHint")}>
        <SettingRow icon={<IconClock />} title={tf("dlManualLabel")}>
          <Tag>{deadlines.manual}</Tag>
        </SettingRow>
        <SettingRow icon={<IconClock />} title={tf("dlAutoLabel")}>
          <Tag>{deadlines.auto}</Tag>
        </SettingRow>
        <SettingRow icon={<IconClock />} title={tf("dlSosLabel")}>
          <Tag>{deadlines.sos}</Tag>
        </SettingRow>
      </Group>
    </>
  );
}

// Two-step sign-in, the Telegram link, the sessions and what happened.
export function Security({ say }: { say: (text: string, tone?: "ok" | "err") => void }) {
  const t = useTranslations("portal.common.twofa");
  const tg = useTranslations("portal.common.telegram");
  const ta = useTranslations("portal.accountAudit");
  const d = useTranslations("portal.desk.profile");
  const tdata = useTranslations("accountData");
  const locale = useLocale();
  const { session, update } = useAuth();
  const on = !!session?.twoFactorEnabled;
  // Staff/seller roles must keep 2FA (DELETE /auth/2fa → 403): no Disable.
  const mandatory = requiresTwoFactor(session);
  const supportHref = `/portal/${session?.role === "advocate" || session?.role === "lawyer" ? session.role : "client"}/support`;
  const [stage, setStage] = useState<"" | "sms" | "totp">("");
  const [vid, setVid] = useState("");
  const [totp, setTotp] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [link, setLink] = useState("");
  const [sessions, setSessions] = useState<UserSession[] | null>(null);
  const [delOpen, setDelOpen] = useState(false);
  const [events, setEvents] = useState<ActivityEntry[] | null>(null);
  const [logins, setLogins] = useState<LoginEvent[] | null>(null);
  useEffect(() => {
    let alive = true;
    listSessions()
      .then((l) => alive && setSessions(l))
      .catch(() => alive && setSessions([]));
    listLoginHistory()
      .catch(() => [] as LoginEvent[])
      .then((l) => alive && setLogins(l.slice(0, 10)));
    listMyActivity()
      .catch(() => [] as ActivityEntry[])
      .then((l) => alive && setEvents(l.slice(0, 40)));
    return () => {
      alive = false;
    };
  }, []);
  const done = (method: string) => {
    update({ twoFactorEnabled: true, twoFactorMethod: method });
    setStage("");
    setCode("");
    say(t("enabled"));
  };
  async function startSms() {
    setBusy(true);
    setErr("");
    try {
      const r = await start2fa();
      setVid(r.verificationId);
      setStage("sms");
    } catch {
      setErr(t("errStart"));
    } finally {
      setBusy(false);
    }
  }
  async function startTotp() {
    setBusy(true);
    setErr("");
    try {
      setTotp(await setupTotp());
      setStage("totp");
    } catch {
      setErr(t("errStart"));
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (code.length !== 6) return;
    setBusy(true);
    setErr("");
    try {
      if (stage === "sms") {
        await verify2fa(vid, code);
        done(session?.telegramLinked === false ? "sms" : "telegram");
      } else if (totp) {
        await enableTotp(totp.setupId, code);
        done("totp");
      }
    } catch {
      setErr(t("errVerify"));
    } finally {
      setBusy(false);
    }
  }
  async function off() {
    setBusy(true);
    try {
      await disable2fa();
      update({ twoFactorEnabled: false, twoFactorMethod: "" });
      say(t("disabledMsg"));
    } catch {
      say(t("mandatory"), "err");
    } finally {
      setBusy(false);
    }
  }
  async function telegram() {
    setBusy(true);
    try {
      const r = await startTelegramLink();
      if (r.url) setLink(r.url);
      else if (r.linked) {
        update({ telegramLinked: true });
        say(tg("linkedMsg"));
      }
    } catch {
      say(tg("errStart"), "err");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Group title={t("title")} footer={mandatory && on ? t("mandatory") : t("desc")}>
        <SettingRow icon={<IconLock />} title={on ? t("enabledBadge") : t("title")} desc={on ? t("currentMethod", { method: session?.twoFactorMethod === "totp" ? t("methodTotp") : t("methodTelegram") }) : undefined}>
          {on ? (
            mandatory ? null : (
              <Btn small busy={busy} onClick={() => void off()}>
                {t("disable")}
              </Btn>
            )
          ) : stage ? null : (
            <span className="dxq-row-btns">
              <Btn small busy={busy} onClick={() => void startSms()}>
                {t("chooseSms")}
              </Btn>
              <Btn small kind="primary" busy={busy} onClick={() => void startTotp()}>
                {t("chooseTotp")}
              </Btn>
            </span>
          )}
        </SettingRow>
      </Group>
      {stage ? (
        <Group title={stage === "totp" ? t("totpSetupTitle") : t("codeLabel")}>
          <div className="dxq-2fa">
            {stage === "totp" && totp ? (
              <div className="dxq-qr">
                {totp.qrCode ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the backend's own QR image
                  <img src={totp.qrCode} alt={t("qrAlt")} width={160} height={160} />
                ) : null}
                <small>{t("scanHint")}</small>
                {totp.secret ? (
                  <code>{totp.secret}</code>
                ) : null}
              </div>
            ) : null}
            <Field label={stage === "totp" ? t("totpCodeLabel") : t("codeLabel")} error={err || undefined}>
              <Input value={code} onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} placeholder={t("codePh")} autoFocus />
            </Field>
            <span className="dxq-row-btns">
              <Btn onClick={() => (setStage(""), setCode(""), setErr(""))}>{t("back")}</Btn>
              <Btn kind="primary" busy={busy} disabled={code.length !== 6} onClick={() => void confirm()}>
                {t("verify")}
              </Btn>
            </span>
          </div>
        </Group>
      ) : null}
      <Group title={tg("title")} footer={tg("desc")}>
        <SettingRow icon={<IconSend />} title={session?.telegramLinked ? tg("linked") : tg("title")} desc={session?.telegramLinked ? tg("linkedText") : link ? tg("hint") : undefined}>
          {link ? (
            <span className="dxq-row-btns">
              <Btn small icon={<IconCopy />} onClick={() => void navigator.clipboard?.writeText(link).then(() => say(tg("copied")))}>
                {tg("copy")}
              </Btn>
              <Btn small kind="primary" icon={<IconExternal />} onClick={() => window.open(link, "_blank", "noopener")}>
                {tg("open")}
              </Btn>
            </span>
          ) : (
            <Btn small busy={busy} onClick={() => void telegram()}>
              {session?.telegramLinked ? tg("relink") : tg("connect")}
            </Btn>
          )}
        </SettingRow>
      </Group>
      <Group title={ta("sessions")}>
        {sessions === null ? (
          <Loading label={ta("sessions")} />
        ) : !sessions.length ? (
          <SettingRow title={ta("noSessions")} />
        ) : (
          sessions.map((s) => (
            <SettingRow key={s.id} icon={<IconBriefcase />} title={`${s.deviceName || ta("device")}${s.current ? ` · ${ta("thisDevice")}` : ""}`} desc={deviceMeta(s, ta, locale)}>
              {s.current ? null : (
                <Btn
                  small
                  onClick={async () => {
                    await revokeSession(s.id).catch(() => undefined);
                    setSessions((l) => (l ?? []).filter((x) => x.id !== s.id));
                  }}
                >
                  {ta("revoke")}
                </Btn>
              )}
            </SettingRow>
          ))
        )}
      </Group>
      <Group title={ta("security")} footer={ta("securityLead")}>
        {logins === null ? (
          <Loading label={ta("security")} />
        ) : !logins.length ? (
          <SettingRow title={ta("noSecurity")} />
        ) : (
          logins.map((e, i) => {
            const row = loginRowText(e, ta, locale);
            return (
              <SettingRow key={e.id || i} icon={<IconShieldCheck />} title={row.title} desc={row.meta}>
                <Tag tone={e.failed ? "err" : "ok"}>{e.failed ? ta("failedTag") : ta("okTag")}</Tag>
              </SettingRow>
            );
          })
        )}
      </Group>
      <Group title={ta("activity")}>
        {events === null ? (
          <Loading label={ta("activity")} />
        ) : !events.length ? (
          <SettingRow title={ta("noActivity")} desc={ta("noActivityText")} />
        ) : (
          events.map((e) => (
            <div className="dx-srow dxq-act" key={e.id}>
              <span className="dx-srow__ic">
                <IconHistory />
              </span>
              <div className="dx-srow__t">
                <b>{(locale === "uz" && e.titleUz) || e.title || (ta.has(`types.${e.action}`) ? ta(`types.${e.action}`) : humanText(e.action, "type"))}</b>
                <small>{[e.createdAt ? shortDateTime(e.createdAt, locale) : "", e.section, (locale === "uz" && e.descriptionUz) || e.detail].filter(Boolean).join(" · ")}</small>
                <ActivityChanges changes={e.changes} />
              </div>
            </div>
          ))
        )}
      </Group>
      {/* Your data: no self-service export yet, so the copy is honestly "not
          available yet" with the way to ask support; deletion is the
          self-service flow (code, consent, 72 hours to cancel). */}
      <Group title={tdata("title")}>
        <SettingRow icon={<IconDownload />} title={tdata("download.title")} desc={tdata("download.text")}>
          <Tag tone="warn">{tdata("soon")}</Tag>
          <Link href={supportHref} className="dx-btn dx-btn--default dx-btn--sm">
            <span>{tdata("download.ask")}</span>
          </Link>
        </SettingRow>
        <SettingRow icon={<IconTrash />} title={tdata("delete.title")} desc={tdata("delete.text")}>
          <Btn small kind="danger" onClick={() => setDelOpen(true)}>
            {tdata("delete.button")}
          </Btn>
        </SettingRow>
      </Group>
      <DeletionDialog open={delOpen} onClose={() => setDelOpen(false)} />
      <p className="dxq-note">{d("securityNote")}</p>
    </>
  );
}

export function Notes() {
  const t = useTranslations("portal.client.profile");
  const { session } = useAuth();
  const [prefs, setPrefs] = useState<NotifPrefs | null>(null);
  useEffect(() => {
    let alive = true;
    getNotificationPreferences()
      .then((p) => alive && setPrefs(p))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!prefs) return <Loading label={t("notifPrefs")} />;
  return (
    <Group title={t("notifPrefs")}>
      {NOTIF_KEYS.map((k) => (
        <SettingRow key={k} icon={<IconBell />} title={t.has(`notif.${k}`) ? t(`notif.${k}`) : humanText(k)} desc={k === "telegram" && session?.telegramLinked === false ? t("notifTelegramHint") : undefined}>
          <Toggle
            checked={!!prefs[k]}
            label={k}
            onChange={async (v) => {
              const before = prefs;
              setPrefs({ ...prefs, [k]: v });
              await updateNotificationPreferences({ [k]: v }).catch(() => setPrefs(before));
            }}
          />
        </SettingRow>
      ))}
    </Group>
  );
}
