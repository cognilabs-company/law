"use client";

import "./assistConsent.css";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ShieldAlert, ShieldCheck, Clock3 } from "lucide-react";
import { ApiError, errDetail, isAborted, logApiError } from "@/lib/http";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { askConsent, consentCovers, fmtCountdown, getTicketConsent, secondsLeft, type Consent, type ConsentAction } from "@/lib/services/workspaceSos";

const POLL_MS = 5_000;

// The client's permission for the action the operator is about to do for
// them (2026-12-21 web guide §4A): asked from here, answered by the client in
// their app ("once" or "this conversation", 10 minutes to answer), read back
// every few seconds while it waits. Purchases done for the client answer 403
// client_consent_required without it; `nudge` re-reads after such a refusal.
export default function AssistConsent({ ticketId, action, nudge = 0 }: { ticketId: string; action: ConsentAction; nudge?: number }) {
  const t = useTranslations("support.assist.consent");
  const [consent, setConsent] = useState<Consent | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setConsent(await getTicketConsent(ticketId, signal));
        setReady(true);
      } catch (e) {
        if (isAborted(e)) return;
        logApiError("assist.consent", e);
        setReady(true);
      }
    },
    [ticketId],
  );
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    const off = subscribeUserEvents((ev) => {
      const inner = ev.notification && typeof ev.notification === "object" ? (ev.notification as { data?: { event?: string } }).data?.event : "";
      if (String(ev.event ?? "").startsWith("assist.consent") || inner === "assist.consent") void read();
    });
    const offSync = onUserSocketResync(() => void read());
    return () => {
      ctl.abort();
      off();
      offSync();
    };
  }, [read, nudge]);

  const waiting = consent?.status === "pending" && !(consent.expiresAt && secondsLeft(consent.expiresAt, now) === 0);
  // While the client has not answered: a countdown, and the answer read again.
  useEffect(() => {
    if (!waiting) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => void read(), POLL_MS);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [waiting, read]);

  async function ask() {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      setConsent(await askConsent(ticketId, action));
      setNow(Date.now());
    } catch (e) {
      // 409 "another request is still active": the backend's own words.
      setErr(e instanceof ApiError && e.status === 409 ? errDetail(e) || t("otherAction") : errDetail(e) || t("refused"));
      void read();
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return null;
  const covered = consentCovers(consent, action, now);
  const otherWaiting = waiting && consent?.action !== action;
  const status = consent?.status ?? "";
  const tone = covered ? "ok" : waiting ? "wait" : "need";
  const line = covered
    ? status === "session"
      ? t("session")
      : t("once")
    : waiting
      ? otherWaiting
        ? t("otherAction")
        : t("waiting", { time: fmtCountdown(secondsLeft(consent?.expiresAt ?? "", now)) })
      : status === "rejected"
        ? t("rejected")
        : status === "used"
          ? t("used")
          : status === "revoked"
            ? t("revoked")
            : status === "expired" || (status === "pending" && !waiting)
              ? t("expired")
              : nudge > 0
                ? t("refused")
                : t("need");
  const Icon = covered ? ShieldCheck : waiting ? Clock3 : ShieldAlert;
  return (
    <div className={`sasst-cons sasst-cons--${tone}`} role="status" aria-live="polite" data-ai-id={`call_center.support.ticket.${ticketId}.assist.consent`} data-consent={status || "none"}>
      <span className="sasst-cons__ic" aria-hidden="true">
        <Icon />
      </span>
      <div className="sasst-cons__m">
        <b>
          {t("title")} · {t(`action.${action}`)}
        </b>
        <span>{line}</span>
        {err ? (
          <span className="sasst-cons__err" role="alert">
            {err}
          </span>
        ) : null}
      </div>
      {covered || waiting ? null : (
        <button type="button" className="btn btn--pri btn--sm sasst-cons__go" onClick={() => void ask()} disabled={busy} aria-busy={busy || undefined}>
          {busy ? t("asking") : t("ask")}
        </button>
      )}
    </div>
  );
}
