"use client";

import "./wsos.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Headset, ShieldCheck } from "lucide-react";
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
import { useFloatHeight } from "./useFloatHeight";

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

export default function ConsentCards({ items, reload, compact = false, onHide }: { items: Consent[]; reload: () => Promise<void>; compact?: boolean; onHide?: () => void }) {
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
                {/* A request counts down to its answer deadline, a grant to its end. */}
                {Number.isFinite(left) ? <span className="wsx-consent__left" role="timer">{t(pending ? "consent.expires" : "consent.validFor", { t: fmtCountdown(left) })}</span> : null}
              </span>
              {pending ? <span className="wsx-consent__note">{t("consent.note")}</span> : null}
            </div>
            {onHide ? (
              <button type="button" className="wsx-consent__x" onClick={onHide} aria-label={t("consent.hide")} title={t("consent.hide")} data-ai-id="sos.consent.hide">
                <ChevronDown />
              </button>
            ) : null}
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

// The user socket opens from the root layout, the watcher with the cabinet:
// a request that arrives in between still arms it on mount.
let earlyConsent = false;
let consentListening = false;
const isConsentEvent = (ev: { event: string; notification?: unknown }) => {
  const inner = ev.notification && typeof ev.notification === "object" ? (ev.notification as { data?: { event?: string } }).data?.event : "";
  return ev.event === CONSENT_EVENT || inner === CONSENT_EVENT;
};
if (typeof window !== "undefined") {
  subscribeUserEvents((ev) => {
    if (!consentListening && isConsentEvent(ev)) earlyConsent = true;
  });
}

// Mounted in the client cabinet: shows a request wherever the client is, as
// soon as assist.consent arrives. The SOS page draws the same cards inline.
// The card can be folded into a pill in the corner (the request stays open
// until it is answered or runs out) and unfolded again.
export function ConsentWatcher({ skip }: { skip: boolean }) {
  const t = useTranslations("wsos");
  const [armed, setArmed] = useState(false);
  const [folded, setFolded] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // No read on page load: the first assist.consent event (or a resync while
  // one is open) arms the watcher; a new request unfolds the card.
  useEffect(() => {
    if (skip) return;
    consentListening = true;
    if (earlyConsent) {
      earlyConsent = false;
      void Promise.resolve().then(() => setArmed(true));
    }
    const off = subscribeUserEvents((ev) => {
      if (isConsentEvent(ev)) {
        setArmed(true);
        setFolded(false);
      }
    });
    return () => {
      consentListening = false;
      off();
    };
  }, [skip]);
  const { items, reload } = useConsents(armed && !skip);
  const pending = items.filter((c) => consentPending(c));
  const shown = items.filter((c) => consentPending(c) || consentWithdrawable(c));
  const now = useNow(folded && pending.some((c) => !!c.expiresAt));
  const live = !skip && armed && shown.length > 0;
  useFloatHeight(box, "--wsx-consent-h", live);
  if (skip || !armed) return null;
  const first = pending[0] ?? shown[0];
  const left = first?.expiresAt ? secondsLeft(first.expiresAt, now) : Number.NaN;
  return (
    <div ref={box} className={`wsx-consent-float${folded && live ? " is-min" : ""}`} role="region" aria-live="polite" aria-label={t("consent.title")}>
      {folded && live ? (
        <button type="button" className="wsx-consent-pill" onClick={() => setFolded(false)} aria-expanded={false} data-ai-id="sos.consent.show">
          <span className="wsx-consent-pill__ic" aria-hidden>
            {pending.length ? <Headset /> : <ShieldCheck />}
          </span>
          <span className="wsx-consent-pill__t">{pending.length ? t("consent.title") : t("consent.grantedTitle")}</span>
          {pending.length && Number.isFinite(left) ? <span className="wsx-consent-pill__left">{fmtCountdown(left)}</span> : null}
        </button>
      ) : (
        <ConsentCards items={items} reload={reload} compact onHide={() => setFolded(true)} />
      )}
    </div>
  );
}
