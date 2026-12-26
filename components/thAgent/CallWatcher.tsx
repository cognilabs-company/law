"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { http } from "@/lib/http";
import { notify } from "@/lib/toast";
import { subscribeUserEvents, onUserSocketResync } from "@/lib/userSocket";
import { agentRingOf } from "@/lib/services/lawyerAgent";
import CheckBox from "@/components/CheckBox";
import { IconAlert, IconClose, IconMic, IconMicOff, IconPhone, IconSparkle, IconUser } from "@/components/icons";
import { ALERT_EVENT, REPORT_CALL_EVENT, alertOf, alertTab, interviewEventOf, isWatchEvent, ringConfirmed, ringOf, type Interview, type Ring } from "./interview";
import { callErr, holdInline, declineRing, dismissedCalls, enableAudio, enterCall, forgetEnded, hangUp, liveState, reconcileCall, resetLive, showRing, clearRing, toggleMute, useLive } from "./liveCall";
import { CaseName } from "./bits";
import "./call.css";

// App-level TH AI Agent listener (guide 2026-12-21): the client's in-app
// ring and the compact call bar show on every cabinet page; the
// professional's interview alerts refresh the inbox. Reconciled on focus,
// network recovery and socket resync. No timer ever redials.


const intakePath = (order: string) => `/agent/assistant/intake/${encodeURIComponent(order)}`;

// `quiet`: another document shows the notices (the agent's own window on the
// cabinet's desktop). `openAt`: how that desktop opens the agent.
export default function CallWatcher({ quiet = false, openAt }: { quiet?: boolean; openAt?: (href: string) => void } = {}) {
  const { session } = useAuth();
  const account = session?.token ? `${session.id}:${session.role}` : "";
  const role = session?.role ?? "";
  const pro = role === "advocate" || role === "lawyer";
  const t = useTranslations("thAgent.call");
  const live = useLive();
  const how = useRef({ quiet, openAt });
  useEffect(() => {
    how.current = { quiet, openAt };
  }, [quiet, openAt]);
  const tell = useCallback((title: string, id: string, label: string, href: string, duration?: number) => {
    const at = how.current;
    if (at.quiet) return;
    notify.info(title, { id, duration, action: at.openAt ? { label, onClick: () => how.current.openAt?.(href) } : { label, href } });
  }, []);

  // Another account or a logout drops the room, the ring and every cached id.
  useEffect(() => {
    resetLive(account);
  }, [account]);

  useEffect(() => {
    if (!account) return;
    const off = subscribeUserEvents((ev) => {
      const ring = ringOf(ev);
      if (ring) {
        if (!pro) void verify(ring, account);
        return;
      }
      const iev = interviewEventOf(ev);
      if (iev) {
        const s = liveState();
        if (s.order === iev.order_id || s.ring?.order_id === iev.order_id) void reread(iev.order_id);
        window.dispatchEvent(new CustomEvent(ALERT_EVENT, { detail: { order_id: iev.order_id } }));
        return;
      }
      const alert = alertOf(ev);
      if (alert && pro) {
        window.dispatchEvent(new CustomEvent(ALERT_EVENT, { detail: alert }));
        tell(t("alertTitle"), "th-interview-alert", t("alertOpen"), `/portal/${role}/agent?order=${encodeURIComponent(alert.order_id)}&tab=${alertTab(alert.kind)}`);
        return;
      }
      // The daily work check: open the overview, never a case title here.
      if (pro && isWatchEvent(ev)) {
        window.dispatchEvent(new CustomEvent(ALERT_EVENT, { detail: {} }));
        tell(t("watchTitle"), "th-watch", t("watchOpen"), `/portal/${role}/agent`);
        return;
      }
      if (pro && (ev.event === "agent.call.incoming" || ev.event === "agent_call_ring")) {
        // A call that names itself rings through AgentCallHost (or the open
        // general chat it asks first). An event without the call's id cannot
        // be answered from a card: the open chat looks it up, anywhere else a
        // notice leads to it.
        if (agentRingOf(ev)) return;
        const here = !window.dispatchEvent(new CustomEvent(REPORT_CALL_EVENT, { cancelable: true }));
        if (!here) tell(t("reportTitle"), "th-report-call", t("reportOpen"), `/portal/${role}/agent?order=&tab=chat`, 20000);
      }
    });
    const offSync = onUserSocketResync(() => {
      window.dispatchEvent(new CustomEvent(ALERT_EVENT, { detail: {} }));
      reconcileNow();
    });
    return () => {
      off();
      offSync();
    };
  }, [account, pro, role, t, tell]);

  // Focus, network recovery and a visible tab: re-read what is on screen.
  useEffect(() => {
    if (!account) return;
    const kick = () => {
      if (document.visibilityState === "visible") reconcileNow();
    };
    window.addEventListener("focus", kick);
    window.addEventListener("online", kick);
    document.addEventListener("visibilitychange", kick);
    return () => {
      window.removeEventListener("focus", kick);
      window.removeEventListener("online", kick);
      document.removeEventListener("visibilitychange", kick);
    };
  }, [account]);

  // While in the room the authoritative state is polled (visible tab only).
  useEffect(() => {
    if (live.phase !== "connected" || !live.order) return;
    const order = live.order;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reread(order);
    }, 5000);
    return () => clearInterval(timer);
  }, [live.phase, live.order]);

  // An expired ring disappears on its own; nothing is redialled.
  useEffect(() => {
    const ring = live.ring;
    if (!ring) return;
    const timer = setTimeout(() => clearRing(ring.call_id), Math.max(0, ring.expires_at - Date.now()));
    return () => clearTimeout(timer);
  }, [live.ring]);

  // "Ended" / "failed" notes fade after a few seconds.
  useEffect(() => {
    if (live.phase !== "ended" && live.phase !== "failed") return;
    const timer = setTimeout(forgetEnded, live.error ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [live.phase, live.error]);

  if (!account) return null;
  return (
    <>
      {live.ring && !pro && live.inline !== live.ring.call_id && live.phase !== "connecting" && live.phase !== "connected" ? <RingCard key={live.ring.call_id} ring={live.ring} /> : null}
      {live.phase !== "idle" ? <CallBar /> : null}
    </>
  );
}

// Ring verification: always against the latest order state.
async function verify(ring: Ring, account: string) {
  try {
    const iv = await http<Interview>(intakePath(ring.order_id));
    if (liveState().account !== account) return;
    if (ringConfirmed(ring, iv, dismissedCalls)) showRing(ring, "");
    else clearRing(ring.call_id);
    reconcileCall(iv);
  } catch {
    clearRing(ring.call_id);
  }
}

async function reread(order: string) {
  try {
    const iv = await http<Interview>(intakePath(order));
    reconcileCall(iv);
    const ring = liveState().ring;
    if (ring && ring.order_id === order && !ringConfirmed(ring, iv, dismissedCalls)) clearRing(ring.call_id);
  } catch {
    /* the next focus or poll tries again */
  }
}
function reconcileNow() {
  const s = liveState();
  const orders = new Set([s.ring?.order_id, s.phase === "connected" || s.phase === "connecting" ? s.order : ""].filter(Boolean) as string[]);
  for (const o of orders) void reread(o);
}

// The incoming ring: consent first (AI conversation and transcription), then
// Answer asks for the microphone. Decline keeps the text interview.
export function RingCard({ ring, inline = false }: { ring: Ring & { label?: string }; inline?: boolean }) {
  const t = useTranslations("thAgent.call");
  const te = useTranslations("thAgent.err");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const live = useLive();
  const [left, setLeft] = useState(() => Math.max(0, Math.round((ring.expires_at - Date.now()) / 1000)));
  // The card remounts while the room connects; what went wrong is kept in the
  // call store so its message survives that.
  const why = (err: string) => (err === "mic" ? t("micDenied") : err === "connect" ? t("connectFailed") : err === "stale" ? t("gone") : te(callErr(err)));
  const shown = error || (live.callId === ring.call_id && live.phase === "idle" && live.error ? why(live.error) : "");
  useEffect(() => {
    const timer = setInterval(() => setLeft(Math.max(0, Math.round((ring.expires_at - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [ring.expires_at]);

  useEffect(() => (inline ? holdInline(ring.call_id) : undefined), [inline, ring.call_id]);

  async function answer() {
    if (!consent || busy) return;
    setBusy(true);
    setError("");
    const err = await enterCall({ order: ring.order_id, label: ring.label || "", callId: ring.call_id, revision: ring.revision, role: "client", action: "accept" });
    setBusy(false);
    if (!err) return;
    setError(why(err));
    // The microphone stopped it before the server heard of it; a room that
    // did not open is said on the call bar.
    if (err === "mic" || err === "connect") return;
    await reread(ring.order_id);
    window.dispatchEvent(new CustomEvent(ALERT_EVENT, { detail: { order_id: ring.order_id } }));
    // The call is over and its card with it: the reason still has to be said.
    if (liveState().ring?.call_id !== ring.call_id) notify.warning(why(err), { id: "th-ring" });
  }
  async function decline() {
    if (busy) return;
    setBusy(true);
    const err = await declineRing(ring);
    setBusy(false);
    if (err) notify.warning(t("declineFailed"));
    else notify.info(t("declined"));
  }

  return (
    <section className={`thc-ring${inline ? " thc-ring--inline" : ""}`} role="region" aria-label={t("ringTitle")} aria-busy={busy}>
      <div className="thc-ring__h">
        <span className="thc-ring__ic" aria-hidden="true"><IconPhone /></span>
        <div className="thc-ring__t">
          <b role="status">{t("ringTitle")}</b>
          <small>{t("ringLead", { s: left })}</small>
        </div>
      </div>
      <CheckBox checked={consent} disabled={busy} onChange={setConsent}>
        {t("consent")}
      </CheckBox>
      {shown ? <p className="thc-err" role="alert"><IconAlert aria-hidden="true" />{shown}</p> : null}
      <div className="thc-acts">
        <button type="button" className="btn btn--pri btn--sm" disabled={!consent || busy} onClick={() => void answer()}>
          <IconPhone aria-hidden="true" />
          {t("answer")}
        </button>
        <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void decline()}>
          {t("decline")}
        </button>
      </div>
      <p className="thc-note">{t("textStays")}</p>
    </section>
  );
}

// The compact call bar: stays across navigation, text and icon for every state.
function CallBar() {
  const { session } = useAuth();
  const t = useTranslations("thAgent.call");
  const live = useLive();
  const on = live.phase === "connecting" || live.phase === "connected";
  const role = live.role;
  return (
    <section className={`thc-bar is-${live.phase}`} role="region" aria-label={t("barLabel")}>
      <span className="thc-bar__dot" aria-hidden="true" />
      <div className="thc-bar__t">
        <b role="status">
          {live.phase === "connecting" ? t("connecting") : live.phase === "connected" ? t("connected") : live.phase === "failed" ? t("failed") : t("ended")}
          {live.label ? <> · <CaseName text={live.label} /></> : null}
        </b>
        {on ? (
          <small>
            {live.listening ? <span className="thc-chip thc-chip--ok"><IconSparkle aria-hidden="true" />{t("listening")}</span> : null}
            {live.joined && role === "client" ? <span className="thc-chip"><IconUser aria-hidden="true" />{t("proJoined")}</span> : null}
            {live.muted ? <span className="thc-chip thc-chip--warn"><IconMicOff aria-hidden="true" />{t("mutedNote")}</span> : null}
          </small>
        ) : live.error ? (
          <small>{live.error === "mic" ? t("micDenied") : t("connectFailed")}</small>
        ) : null}
      </div>
      <div className="thc-acts">
        {on && live.audioBlocked ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => void enableAudio()}>{t("enableAudio")}</button>
        ) : null}
        {live.phase === "connected" ? (
          <button type="button" className="btn btn--line btn--sm" aria-pressed={live.muted} onClick={toggleMute}>
            {live.muted ? <IconMicOff aria-hidden="true" /> : <IconMic aria-hidden="true" />}
            {live.muted ? t("unmute") : t("mute")}
          </button>
        ) : null}
        {on ? (
          <Link className="btn btn--line btn--sm" href={role === "client" ? "/portal/client/cases" : `/portal/${session?.role}/agent?order=${encodeURIComponent(live.order)}&tab=case`}>{t("openCase")}</Link>
        ) : null}
        {on ? (
          <button type="button" className="btn btn--pri btn--sm thc-end" onClick={() => void hangUp()}>
            <IconPhone aria-hidden="true" />
            {t("hangup")}
          </button>
        ) : (
          <button type="button" className="btn btn--line btn--sm" aria-label={t("close")} onClick={forgetEnded}>
            <IconClose aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
