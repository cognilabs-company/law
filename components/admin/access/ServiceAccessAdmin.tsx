"use client";

import "@/components/sos/wsos.css";
import "@/components/portal/dash/dash1920.css";
import "./access.css";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Headset, MessageCircle, Phone, PhoneCall, Repeat2, Sun, UserRound, Users, Zap } from "lucide-react";
import Select from "@/components/Select";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import StatusNote from "@/components/ui/StatusNote";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { marketErrorCode } from "@/lib/services/marketplace";
import { getAccessSettings, getSupportOverview, saveAccessSettings, setVoiceReception, type AccessSettings, type SupportOverview } from "@/lib/services/serviceAccessAdmin";
import { listOperators, operatorName, type AdminUser } from "@/lib/services/users";
import { notify } from "@/lib/toast";
import { fmtDuration, fmtInt, fmtPct } from "@/lib/date";
import { Face, Tile, type Tone } from "@/components/ui/fresh";

// Family reviewer, help-line number, terms of service and the AI answering
// the phone (guide 2026-12-26). Nobody is ever chosen for the administrator:
// until they pick a reviewer the page says that nobody is assigned.
type Form = { reviewerId: string; phone: string; cooldown: string; asap: string; day: string };
const formOf = (s: AccessSettings): Form => ({ reviewerId: s.reviewerId, phone: s.phone, cooldown: String(s.cooldownDays), asap: String(s.asapMinutes), day: String(s.dayMinutes) });
const whole = (v: string, max: number) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max;
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 4);

function Card({ icon, tone, title, aside, children }: { icon: ReactNode; tone: Tone; title: string; aside?: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <section className="acs-card" aria-labelledby={id}>
      <header><Tile tone={tone}>{icon}</Tile><h2 id={id}>{title}</h2>{aside}</header>
      {children}
    </section>
  );
}

export default function ServiceAccessAdmin() {
  const t = useTranslations("svc.access");
  const locale = useLocale();
  const uid = useId();
  const [state, setState] = useState<"loading" | "ready" | "denied" | "failed">("loading");
  const [saved, setSaved] = useState<AccessSettings | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [people, setPeople] = useState<AdminUser[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceErr, setVoiceErr] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    listOperators().then((l) => !signal?.aborted && setPeople(l), (e) => (logApiError("access.operators", e), !signal?.aborted && setPeople(null)));
    try {
      const s = await getAccessSettings(signal);
      if (signal?.aborted) return;
      setSaved(s);
      setF(formOf(s));
      setState("ready");
    } catch (e) {
      if (isAborted(e) || signal?.aborted) return;
      logApiError("access.settings", e);
      setState(e instanceof ApiError && e.status === 403 ? "denied" : "failed");
    }
  }, []);
  useEffect(() => {
    const c = new AbortController();
    void Promise.resolve().then(() => load(c.signal));
    return () => c.abort();
  }, [load]);

  if (state === "loading") return <div className="wsx-admin" aria-busy="true"><Skeleton rows={4} /></div>;
  if (state === "denied") return <div className="wsx-admin"><StatusNote tone="warn" title={t("denied")} /></div>;
  if (state === "failed" || !f || !saved) return <div className="wsx-admin"><ErrorState onRetry={() => (setState("loading"), void load())} /></div>;

  const bad = {
    phone: !/^\+998\d{9}$/.test(f.phone.replace(/[\s()-]/g, "")),
    cooldown: !whole(f.cooldown, 365),
    asap: !whole(f.asap, 1440),
    day: !whole(f.day, 1440),
  };
  const anyBad = Object.values(bad).some(Boolean);
  const dirty = JSON.stringify(f) !== JSON.stringify(formOf(saved));
  const put = (p: Partial<Form>) => (setF((cur) => (cur ? { ...cur, ...p } : cur)), setErr(""));
  // The assigned person may have left the list: they are still named as set.
  const options = [
    { value: "", label: t("nobody") },
    ...(people ?? []).map((u) => ({ value: u.id, label: operatorName(u), hint: u.phone && u.phone !== operatorName(u) ? u.phone : undefined })),
    ...(f.reviewerId && !(people ?? []).some((u) => u.id === f.reviewerId) ? [{ value: f.reviewerId, label: t("assignedUnlisted") }] : []),
  ];

  async function save() {
    if (!f || !saved || anyBad || busy) return;
    setBusy(true);
    setErr("");
    try {
      const s = await saveAccessSettings({ reviewerId: f.reviewerId, phone: f.phone.replace(/[\s()-]/g, ""), cooldownDays: Number(f.cooldown), asapMinutes: Number(f.asap), dayMinutes: Number(f.day), voiceEnabled: saved.voiceEnabled });
      setSaved(s);
      setF(formOf(s));
      notify.success(t("saved"), { id: "service-access" });
    } catch (e) {
      const code = marketErrorCode(e);
      logApiError("access.save", e);
      setErr(code === "invalid_reviewer" ? t("invalidReviewer") : code === "administrator_required" ? t("denied") : t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }
  // The switch moves only when the backend agreed; a refusal leaves it as it was.
  async function voice(next: boolean) {
    if (voiceBusy) return;
    setVoiceBusy(true);
    setVoiceErr("");
    try {
      const on = await setVoiceReception(next);
      setSaved((s) => (s ? { ...s, voiceEnabled: on } : s));
    } catch (e) {
      const code = marketErrorCode(e);
      logApiError("access.voice", e);
      setVoiceErr(t(code === "voice_not_configured" ? "voiceOff" : code === "administrator_required" ? "denied" : "saveFailed"));
    } finally {
      setVoiceBusy(false);
    }
  }
  // A long wait is also said in hours: "720" alone has to be worked out.
  const number = (k: "cooldown" | "asap" | "day", max: number, icon: ReactNode, tone: Tone) => (
    <label className="acs-num" data-bad={bad[k] || undefined}>
      <span className="acs-num__h"><Tile tone={tone} px={34}>{icon}</Tile><span>{t(k)}</span></span>
      <span className="acs-num__v">
        <input inputMode="numeric" value={f[k]} aria-invalid={bad[k] || undefined} disabled={busy} onChange={(e) => put({ [k]: digits(e.target.value) })} />
        {!bad[k] && k !== "cooldown" && Number(f[k]) >= 60 ? <small>{fmtDuration(Number(f[k]) * 60, locale)}</small> : null}
      </span>
      {bad[k] ? <span className="wsx-err" role="alert">{t("range", { max })}</span> : null}
    </label>
  );
  const chosen = options.find((o) => o.value === f.reviewerId);

  return (
    <div className="wsx-admin acs" data-ai-id="admin.service-access">
      <div className="acs__two">
        <Card icon={<Users />} tone="violet" title={t("reviewer")}>
          {saved.reviewerId ? null : <StatusNote tone="warn" title={t("notAssigned")}>{t("notAssignedText")}</StatusNote>}
          <div className="acs-who">
            {f.reviewerId && chosen ? <Face name={chosen.label} px={56} /> : <Tile tone="slate" px={56} className="acs-who__no"><UserRound /></Tile>}
            <div className="wsx-field">
              <span className="wsx-field__l" id={`${uid}-rev`}>{t("reviewerPick")}</span>
              <Select labelId={`${uid}-rev`} value={f.reviewerId} onChange={(v) => put({ reviewerId: v })} options={options} search disabled={busy} />
              {people === null ? <span className="wsx-err">{t("peopleFailed")}</span> : null}
            </div>
          </div>
          {number("cooldown", 365, <Repeat2 />, "violet")}
        </Card>

        <Card icon={<Phone />} tone="blue" title={t("terms")}>
          <label className="acs-num is-phone" data-bad={bad.phone || undefined}>
            <span className="acs-num__h"><span>{t("phone")}</span></span>
            <span className="acs-num__v"><input type="tel" inputMode="tel" autoComplete="off" value={f.phone} aria-invalid={bad.phone || undefined} disabled={busy} maxLength={20} onChange={(e) => put({ phone: e.target.value })} /></span>
            {bad.phone ? <span className="wsx-err" role="alert">{t("phoneBad")}</span> : null}
          </label>
          <div className="acs-nums">
            {number("asap", 1440, <Zap />, "rose")}
            {number("day", 1440, <Sun />, "amber")}
          </div>
        </Card>
      </div>

      {dirty || busy || err ? (
        <div className="acs-save">
          {err ? <p className="wsx-err" role="alert">{err}</p> : null}
          <button type="button" className="btn btn--line" disabled={busy} onClick={() => (setF(formOf(saved)), setErr(""))}>{t("undo")}</button>
          <button type="button" className="btn btn--pri" disabled={!dirty || anyBad || busy} onClick={() => void save()}>{busy ? t("saving") : t("save")}</button>
        </div>
      ) : null}

      <Card
        icon={<PhoneCall />}
        tone={saved.voiceEnabled ? "green" : "slate"}
        title={t("voice")}
        aside={
          <button type="button" role="switch" aria-checked={saved.voiceEnabled} aria-label={t("voiceSwitch")} className="wsx-switch acs-switch" disabled={voiceBusy} onClick={() => void voice(!saved.voiceEnabled)}>
            <span className="acs-switch__t">{t(saved.voiceEnabled ? "voiceIsOn" : "voiceIsOff")}</span>
            <span className="wsx-switch__sw" aria-hidden="true" />
          </button>
        }
      >
        {voiceErr ? <StatusNote tone="warn" title={voiceErr} /> : null}
      </Card>

      <HelpNumbers />
    </div>
  );
}

// Who has the conversation now, in the same colour everywhere on the bar.
const STATUS_TONE: Record<string, Tone> = { ai_handling: "blue", open: "blue", new: "blue", waiting_operator: "amber", reopened: "amber", waiting_client_confirm: "amber", claimed: "violet", in_progress: "violet", transferred: "violet", resolved: "green", closed: "slate", cancelled: "rose" };

function HelpNumbers() {
  const t = useTranslations("svc.access");
  const locale = useLocale();
  const th = useTranslations("svc.help");
  const ts = useTranslations("support.status");
  const [got, setGot] = useState<SupportOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    getSupportOverview(c.signal).then(setGot, (e) => {
      if (isAborted(e)) return;
      logApiError("access.overview", e);
      setFailed(true);
    });
    return () => c.abort();
  }, [tick]);
  const num = (n: number | null) => (n === null ? t("unknown") : fmtInt(n, locale));
  const statuses = [...(got?.statuses ?? [])].sort((a, b) => b[1] - a[1]);
  // Codes this page has no word for are one "other" row, not several alike.
  const reasons = Object.entries((got?.reasons ?? []).reduce<Record<string, number>>((m, [k, n]) => {
    const key = th.has(`reason.${k}`) ? k : "other";
    return { ...m, [key]: (m[key] ?? 0) + n };
  }, {})).sort((a, b) => b[1] - a[1]);
  const all = statuses.reduce((n, [, v]) => n + v, 0);
  const top = Math.max(1, ...reasons.map(([, n]) => n));
  return (
    <Card icon={<Headset />} tone="teal" title={t("numbers")}>
      {failed ? (
        <ErrorState onRetry={() => (setFailed(false), setTick((n) => n + 1))} compact />
      ) : !got ? (
        <Skeleton rows={2} />
      ) : (
        <div className="acs-help">
          <dl className="acs-sums">
            <div className="t-teal"><dd>{num(got.tickets)}</dd><dt><MessageCircle aria-hidden />{t("tickets")}</dt></div>
            <div className="t-violet"><dd>{num(got.handoffs)}</dd><dt><Headset aria-hidden />{t("handoffs")}</dt></div>
          </dl>
          {statuses.length ? (
            <div className="acs-part">
              <h3>{t("byStatus")}</h3>
              <span className="acs-bar" aria-hidden>{statuses.filter(([, n]) => n > 0).map(([k, n]) => <i key={k} className={`t-${STATUS_TONE[k] ?? "slate"}`} style={{ flexGrow: n }} />)}</span>
              <ul>{statuses.map(([k, n]) => <li key={k} className={`t-${STATUS_TONE[k] ?? "slate"}`}><i aria-hidden /><span>{ts.has(k) ? ts(k) : t("other")}</span><b>{fmtInt(n, locale)}</b><small>{fmtPct(all ? (n * 100) / all : 0, locale, 0)}</small></li>)}</ul>
            </div>
          ) : null}
          {reasons.length ? (
            <div className="acs-part">
              <h3>{t("byReason")}</h3>
              <ul className="is-rank">{reasons.map(([k, n]) => <li key={k} className="t-violet"><u aria-hidden style={{ width: `${(n * 100) / top}%` }} /><span>{th(`reason.${k}`)}</span><b>{fmtInt(n, locale)}</b></li>)}</ul>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
