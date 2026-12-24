"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError, errorCode } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconBell, IconClose } from "@/components/icons";
import {
  cancelBriefingReminder,
  getMeetingBriefing,
  scheduleMeetingBriefing,
  type BriefingReminder,
  type MeetingBriefing as Briefing,
} from "@/lib/services/agentControls";
import { briefingRemindAt } from "@/lib/agentControls/rules";
import { Pill, useAgentText, useRequestKeys } from "./shared";
import "./agentControls.css";

const LEADS = ["15", "30", "60", "120", "240", "1440"] as const;

// Explicit, per-meeting opt-in: the source-linked preview first (no side
// effect), then a reminder before the meeting, optionally as a voice call.
// The reminder rings with a snapshot of the meeting; changing the meeting
// makes it stale, so a new one has to be set.
export default function MeetingBriefing({ eventId, startsAt, title }: { eventId: string; startsAt: string; title: string }) {
  const { t, code, failure } = useAgentText();
  const locale = useLocale();
  const keys = useRequestKeys();
  const [brief, setBrief] = useState<Briefing | null>(null);
  const [loadErr, setLoadErr] = useState("");
  // A refusal is final for this meeting; a failed read can be tried again.
  const [canRetry, setCanRetry] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [lead, setLead] = useState("60");
  const [voice, setVoice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [reminder, setReminder] = useState<BriefingReminder | null>(null);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getMeetingBriefing(eventId, ctl.signal)
      .then((b) => setBrief(b))
      .catch((e) => {
        if (ctl.signal.aborted) return;
        const c = errorCode(e);
        const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429;
        setCanRetry(!refused);
        setLoadErr(e instanceof ApiError && e.status === 404 && (!c || c === "not_found") ? t("br.unavailable") : failure(e));
      });
    return () => ctl.abort();
  }, [eventId, failure, t, attempt]);

  const start = brief?.startsAt || startsAt;
  const minutes = Number(lead);
  const at = briefingRemindAt(start, minutes);
  const leadLabel = (v: string) => {
    const n = Number(v);
    return n % 60 === 0 ? (n === 1440 ? t("br.day") : t("br.hours", { n: n / 60 })) : t("br.minutes", { n });
  };

  async function schedule() {
    if (!at || busy) return;
    // Same request (meeting snapshot, lead, voice) → same key; any change
    // gets a new one: the backend refuses a reused key with another body.
    const sig = JSON.stringify([eventId, brief?.eventHash ?? "", minutes, voice]);
    setBusy(true);
    setErr("");
    try {
      const r = await scheduleMeetingBriefing(eventId, { leadMinutes: minutes, voice, key: keys.keyFor(sig) });
      keys.done(sig);
      setReminder(r);
      setCancelled(false);
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) keys.done(sig);
      const c = errorCode(e);
      setErr(c ? code(c) : e instanceof ApiError && [0, 401, 422].includes(e.status) ? failure(e) : t("br.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!reminder || busy) return;
    setBusy(true);
    setErr("");
    try {
      await cancelBriefingReminder(reminder);
      setCancelled(true);
    } catch (e) {
      const c = errorCode(e);
      setErr(c ? code(c) : t("br.cancelFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="agc-brief">
      <div className="agc-meta">
        <span><b>{brief?.title || title}</b></span>
        <span>{shortDateTime(start, locale)}</span>
      </div>
      {loadErr ? (canRetry ? <ErrorState compact title={t("br.loadFailed")} onRetry={() => { setLoadErr(""); setAttempt((n) => n + 1); }} /> : <p className="agc-alert" role="alert">{loadErr}</p>) : null}
      {!brief && !loadErr ? <Skeleton rows={4} height={44} label={t("loading")} /> : null}
      {brief ? (
        <>
          {brief.reviewRequired ? <p className="agc-note">{t("br.review")}</p> : null}
          {!brief.text && !brief.spoken ? <p className="agc-hint">{t("br.noText")}</p> : null}
          {brief.text ? <p className="agc-brief__text">{brief.text}</p> : null}
          {brief.spoken ? (
            <div className="agc-field">
              <span className="agc-lbl">{t("br.spoken")}</span>
              <p className="agc-brief__text">{brief.spoken}</p>
              {brief.spokenTruncated ? <p className="agc-hint">{t("br.truncated")}</p> : null}
            </div>
          ) : null}
          {brief.sources.length ? (
            <div className="agc-field">
              <span className="agc-lbl">{t("br.sources")}</span>
              <ul className="agc-src">
                {brief.sources.map((s, i) => (
                  <li key={`${s.type}-${s.id}-${i}`}>
                    <span>{t.has(`br.src.${s.type}`) ? t(`br.src.${s.type}`) : t("br.src.other")}</span>
                    <b>{s.title || s.id}</b>
                    {s.cached ? <Pill tone="info">{t("br.cached")}</Pill> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {reminder && !cancelled ? (
            <div className="agc-sum" role="status">
              <b>{reminder.created ? t("br.created") : t("br.exists")}</b>
              <span>{t("br.at", { date: reminder.remindAt ? shortDateTime(reminder.remindAt, locale) : "—" })}</span>
              <span>{t("br.staleNote")}</span>
              {reminder.cancelPath ? (
                <div className="agc-acts">
                  <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void cancel()}><IconClose />{t("br.cancel")}</button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="agc-form">
              {cancelled ? <p className="agc-hint" role="status">{t("br.cancelled")}</p> : null}
              <div className="agc-field">
                <span className="agc-lbl" id={`agc-br-lead-${eventId}`}>{t("br.lead")}</span>
                <Select value={lead} onChange={setLead} options={LEADS.map((v) => ({ value: v, label: leadLabel(v) }))} ariaLabel={t("br.lead")} labelId={`agc-br-lead-${eventId}`} />
                <p className={`agc-hint${at ? "" : " is-err"}`}>{at ? t("br.at", { date: shortDateTime(at.toISOString(), locale) }) : t("br.tooLate")}</p>
              </div>
              <CheckBox checked={voice} onChange={setVoice} hint={t("br.voiceHint")}>{t("br.voice")}</CheckBox>
              <div className="agc-acts">
                <button type="button" className="btn btn--pri" disabled={busy || !at} onClick={() => void schedule()}><IconBell />{busy ? t("sending") : t("br.schedule")}</button>
              </div>
            </div>
          )}
        </>
      ) : null}
      {err ? <p className="agc-alert" role="alert">{err}</p> : null}
    </div>
  );
}
