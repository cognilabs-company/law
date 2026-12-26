"use client";

import "@/components/sos/wsos.css";
import "@/components/portal/dash/dash1920.css";
import "./access.css";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Headset, PhoneCall, Timer, UserRoundCheck } from "lucide-react";
import Select from "@/components/Select";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import StatusNote from "@/components/ui/StatusNote";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { marketErrorCode } from "@/lib/services/marketplace";
import { getAccessSettings, getSupportOverview, saveAccessSettings, setVoiceReception, type AccessSettings, type SupportOverview } from "@/lib/services/serviceAccessAdmin";
import { listOperators, operatorName, type AdminUser } from "@/lib/services/users";
import { notify } from "@/lib/toast";

// Family reviewer, help-line number, terms of service and the AI answering
// the phone (guide 2026-12-26). Nobody is ever chosen for the administrator:
// until they pick a reviewer the page says that nobody is assigned.
type Form = { reviewerId: string; phone: string; cooldown: string; asap: string; day: string };
const formOf = (s: AccessSettings): Form => ({ reviewerId: s.reviewerId, phone: s.phone, cooldown: String(s.cooldownDays), asap: String(s.asapMinutes), day: String(s.dayMinutes) });
const whole = (v: string, max: number) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max;
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 4);

function Card({ icon, title, lead, children }: { icon: ReactNode; title: string; lead: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="wsx-asec" aria-labelledby={id}>
      <div className="wsx-asec__h">
        <span className="wsx-duty__ic" aria-hidden="true">{icon}</span>
        <div>
          <h2 className="cx-h3" id={id}>{title}</h2>
          <p className="wsx-note">{lead}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

export default function ServiceAccessAdmin() {
  const t = useTranslations("svc.access");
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
  const number = (k: "cooldown" | "asap" | "day", max: number) => (
    <label className="wsx-field">
      <span className="wsx-field__l">{t(k)}</span>
      <input className="wsx-input wsx-input--num" inputMode="numeric" value={f[k]} aria-invalid={bad[k] || undefined} disabled={busy} onChange={(e) => put({ [k]: digits(e.target.value) })} />
      {bad[k] ? <span className="wsx-err" role="alert">{t("range", { max })}</span> : null}
    </label>
  );

  return (
    <div className="wsx-admin acs" data-ai-id="admin.service-access">
      <Card icon={<UserRoundCheck />} title={t("reviewer")} lead={t("reviewerLead")}>
        {saved.reviewerId ? null : <StatusNote tone="warn" title={t("notAssigned")}>{t("notAssignedText")}</StatusNote>}
        <div className="acs__grid">
          <div className="wsx-field">
            <span className="wsx-field__l" id={`${uid}-rev`}>{t("reviewerPick")}</span>
            <Select labelId={`${uid}-rev`} value={f.reviewerId} onChange={(v) => put({ reviewerId: v })} options={options} search disabled={busy} />
            {people === null ? <span className="wsx-err">{t("peopleFailed")}</span> : null}
          </div>
          {number("cooldown", 365)}
        </div>
      </Card>

      <Card icon={<Timer />} title={t("terms")} lead={t("termsLead")}>
        <div className="acs__grid">
          <label className="wsx-field">
            <span className="wsx-field__l">{t("phone")}</span>
            <input className="wsx-input" type="tel" inputMode="tel" autoComplete="off" value={f.phone} aria-invalid={bad.phone || undefined} disabled={busy} maxLength={20} onChange={(e) => put({ phone: e.target.value })} />
            {bad.phone ? <span className="wsx-err" role="alert">{t("phoneBad")}</span> : null}
          </label>
          {number("asap", 1440)}
          {number("day", 1440)}
        </div>
      </Card>

      {err ? <StatusNote tone="err" title={err} /> : null}
      <div className="acs__save">
        <button type="button" className="btn btn--pri" disabled={!dirty || anyBad || busy} onClick={() => void save()}>{busy ? t("saving") : t("save")}</button>
        {dirty ? <button type="button" className="btn btn--line" disabled={busy} onClick={() => (setF(formOf(saved)), setErr(""))}>{t("undo")}</button> : null}
      </div>

      <Card icon={<PhoneCall />} title={t("voice")} lead={t("voiceLead")}>
        <button type="button" role="switch" aria-checked={saved.voiceEnabled} className="wsx-switch" disabled={voiceBusy} onClick={() => void voice(!saved.voiceEnabled)}>
          <span className="wsx-switch__sw" aria-hidden="true" />
          <span className="wsx-switch__m">
            <span className="wsx-switch__t">{t("voiceSwitch")}</span>
            <span className="wsx-switch__s">{t(saved.voiceEnabled ? "voiceIsOn" : "voiceIsOff")}</span>
          </span>
        </button>
        {voiceErr ? <StatusNote tone="warn" title={voiceErr} /> : null}
      </Card>

      <HelpNumbers />
    </div>
  );
}

function HelpNumbers() {
  const t = useTranslations("svc.access");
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
  const num = (n: number | null) => (n === null ? t("unknown") : String(n));
  return (
    <Card icon={<Headset />} title={t("numbers")} lead={t("numbersLead")}>
      {failed ? (
        <ErrorState onRetry={() => (setFailed(false), setTick((n) => n + 1))} compact />
      ) : !got ? (
        <Skeleton rows={2} />
      ) : (
        <>
          <dl className="acs__sums">
            <div><dt>{t("tickets")}</dt><dd>{num(got.tickets)}</dd></div>
            <div><dt>{t("handoffs")}</dt><dd>{num(got.handoffs)}</dd></div>
          </dl>
          <div className="acs__lists">
            {got.statuses.length ? (
              <div>
                <h3>{t("byStatus")}</h3>
                <ul>{got.statuses.map(([k, n]) => <li key={k}><span>{ts.has(k) ? ts(k) : t("other")}</span><b>{n}</b></li>)}</ul>
              </div>
            ) : null}
            {got.reasons.length ? (
              <div>
                <h3>{t("byReason")}</h3>
                <ul>{got.reasons.map(([k, n]) => <li key={k}><span>{th(`reason.${th.has(`reason.${k}`) ? k : "other"}`)}</span><b>{n}</b></li>)}</ul>
              </div>
            ) : null}
          </div>
        </>
      )}
    </Card>
  );
}
