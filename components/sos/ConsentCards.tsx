"use client";

import "./wsos.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Headset, ShieldCheck } from "lucide-react";
import { notify } from "@/lib/toast";
import { isAborted, logApiError } from "@/lib/http";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import {
  CONSENT_EVENT,
  consentPending,
  consentWithdrawable,
  decideConsent,
  fmtCountdown,
  getConsents,
  secondsLeft,
  type Consent,
  type ConsentDecision,
} from "@/lib/services/workspaceSos";
import { useNow } from "./useNow";
import { faultText } from "./format";

const ACTIONS = ["plan", "document", "service", "urgent"];

// The operator's permission requests (§4 A): who asks, for which ticket,
// what action and scope, and until when. "Allow this action" (once), "Allow
// for this conversation" (session), "Decline" (reject), and "Withdraw" for
// a grant still in force. The consent's own key is what is sent; the ticket
// and SOS ids are only shown. Controls vanish when a grant is used, expires,
// is withdrawn or the ticket closes: the list is re-read after every answer,
// on every assist.consent event and after a socket resync.
export function useConsents(enabled: boolean) {
  const [items, setItems] = useState<Consent[]>([]);
  const [state, setState] = useState<"idle" | "ready" | "missing">("idle");
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setItems(await getConsents(signal));
      setState("ready");
    } catch (e) {
      if (isAborted(e)) return;
      // Older servers have no consent route: nothing to show.
      setState("missing");
      logApiError("sos.consents", e);
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    const off = subscribeUserEvents((ev) => {
      const inner = ev.notification && typeof ev.notification === "object" ? (ev.notification as { data?: { event?: string } }).data?.event : "";
      if (ev.event === CONSENT_EVENT || inner === CONSENT_EVENT) void load();
    });
    const offSync = onUserSocketResync(() => void load());
    return () => {
      ctl.abort();
      off();
      offSync();
    };
  }, [enabled, load]);
  return { items, state, reload: load };
}

export default function ConsentCards({ items, reload, compact = false }: { items: Consent[]; reload: () => Promise<void>; compact?: boolean }) {
  const t = useTranslations("wsos");
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const shown = items.filter((c) => consentPending(c) || consentWithdrawable(c));
  const now = useNow(shown.some((c) => !!c.expiresAt));

  async function decide(c: Consent, decision: ConsentDecision) {
    if (lock.current) return;
    lock.current = true;
    setBusy(`${c.key}:${decision}`);
    try {
      await decideConsent(c.key, decision);
      notify.success(t(`consent.done.${decision}`));
    } catch (e) {
      notify.error(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy("");
      await reload();
    }
  }

  if (!shown.length) return null;
  return (
    <div className={`wsx-consents${compact ? " wsx-consents--compact" : ""}`} data-ai-id="sos.consents">
      {shown.map((c) => {
        const pending = consentPending(c, now);
        const left = c.expiresAt ? secondsLeft(c.expiresAt, now) : Number.NaN;
        const action = ACTIONS.includes(c.action) ? c.action : "other";
        const dis = !!busy;
        return (
          <section key={c.key} className={`wsx-consent lx-card${pending ? " is-ask" : " is-granted"}`} aria-label={pending ? t("consent.title") : t("consent.grantedTitle")} data-consent={c.key}>
            <span className="wsx-consent__ic" aria-hidden>
              {pending ? <Headset /> : <ShieldCheck />}
            </span>
            <div className="wsx-consent__m">
              <b className="wsx-consent__t">{pending ? t("consent.title") : t("consent.grantedTitle")}</b>
              <span className="wsx-consent__a">{t(`consent.action.${action}`)}</span>
              {c.scope ? <span className="wsx-consent__s">{c.scope}</span> : null}
              <span className="wsx-consent__meta">
                {c.operator ? <span>{t("consent.who", { name: c.operator })}</span> : null}
                {c.ticketRef ? <span>{t("consent.ticket", { ref: c.ticketRef })}</span> : null}
                {!pending ? <span>{c.decision === "once" ? t("consent.grantedOnce") : t("consent.grantedSession")}</span> : null}
                {Number.isFinite(left) ? <span className="wsx-consent__left" role="timer">{t("consent.expires", { t: fmtCountdown(left) })}</span> : null}
              </span>
              {pending ? <span className="wsx-consent__note">{t("consent.note")}</span> : null}
            </div>
            <div className="wsx-consent__acts">
              {pending ? (
                <>
                  <button type="button" className="btn btn--pri btn--sm" disabled={dis} onClick={() => decide(c, "once")} data-ai-id="sos.consent.once">
                    {t("consent.once")}
                  </button>
                  <button type="button" className="btn btn--line btn--sm" disabled={dis} onClick={() => decide(c, "session")} title={t("consent.sessionHint")} data-ai-id="sos.consent.session">
                    {t("consent.session")}
                  </button>
                  <button type="button" className="btn btn--line btn--sm wsx-btn-quiet" disabled={dis} onClick={() => decide(c, "reject")} data-ai-id="sos.consent.reject">
                    {t("consent.reject")}
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn--line btn--sm" disabled={dis} onClick={() => decide(c, "revoke")} data-ai-id="sos.consent.revoke">
                  {t("consent.revoke")}
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// Mounted in the client cabinet: shows a request wherever the client is, as
// soon as assist.consent arrives. The SOS page draws the same cards inline.
export function ConsentWatcher({ skip }: { skip: boolean }) {
  const [armed, setArmed] = useState(false);
  // No read on page load: the first assist.consent event (or a resync while
  // one is open) arms the watcher.
  useEffect(() => {
    if (skip) return;
    return subscribeUserEvents((ev) => {
      const inner = ev.notification && typeof ev.notification === "object" ? (ev.notification as { data?: { event?: string } }).data?.event : "";
      if (ev.event === CONSENT_EVENT || inner === CONSENT_EVENT) setArmed(true);
    });
  }, [skip]);
  const { items, reload } = useConsents(armed && !skip);
  if (skip || !armed) return null;
  return (
    <div className="wsx-consent-float" role="region" aria-live="polite">
      <ConsentCards items={items} reload={reload} compact />
    </div>
  );
}
