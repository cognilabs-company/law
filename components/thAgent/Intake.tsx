"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { useAuth } from "@/lib/auth";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconPhone, IconRefresh, IconSparkle } from "@/components/icons";
import { errKey, intakeEligible, root, type ErrKey } from "./model";
import { ANSWER_MAX, ALERT_EVENT, callLive, clientActions, clientView, isInterviewState, recentLines, ringFromInterview, serial, type ClientAction, type Interview } from "./interview";
import { reconcileCall, showRing, useLive } from "./liveCall";
import { RingCard } from "./CallWatcher";
import "./intake.css";

// The client's order interview (guide 2026-12-21): the server's disclosure
// and consent first, then one question at a time in text, with a human
// option always open. No telephone button: an incoming in-app call from the
// professional rings here and on every cabinet page. While a reply is
// processed, under review or a call is live, the state is re-read every 6 s
// on a visible tab, otherwise (an invitation or a call may come) every 40 s
// until the interview is over. A failed read stops that until a good one (a refresh, the
// tab or the network coming back), but what is on screen and the typed answer
// stay. After a failed send the state is read first: nothing goes twice.
const FAST_MS = 6000;
const IDLE_MS = 40_000;
const OVER = ["human", "declined", "completed", "refused"];

export function IntakePanel({ order, status }: { order: string; status: string }) {
  if (!intakeEligible(order, status)) return null;
  return <ClientInterview key={order} order={order} />;
}

function ClientInterview({ order }: { order: string }) {
  const t = useTranslations("thAgent.intake");
  const te = useTranslations("thAgent.err");
  const path = `${root}/intake/${encodeURIComponent(order)}`;
  const [item, setItem] = useState<Interview>();
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<ErrKey | "">("");
  const [failure, setFailure] = useState<ErrKey | "">("");
  const [hidden, setHidden] = useState(false);
  const [text, setText] = useState("");
  const [tick, setTick] = useState(0);
  const once = useSameTickGuard();
  const live = useLive();
  const me = useAuth().session?.id;
  const watch = !!item && (item.state === "processing" || item.state === "review" || callLive(item.app_call));

  // One read; the answer is applied only while this panel is current.
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await http<Interview>(path, { signal });
      if (signal?.aborted) return;
      setItem(clientView(data));
      setWarning("");
      reconcileCall(data);
      const ring = ringFromInterview(data);
      if (ring) showRing(ring, "");
    } catch (err) {
      if (signal?.aborted) return;
      const k = errKey(err);
      // The client sees nothing where there is no interview for them.
      if (k === "missing" || k === "denied" || k === "off") setHidden(true);
      else setWarning(k);
      if (k === "auth") setItem(undefined);
    }
  }, [path]);

  useEffect(() => {
    if (hidden || busy || warning || (item && !watch && OVER.includes(item.state))) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      if (item && document.visibilityState !== "visible") setTick((n) => n + 1);
      else void load(ctrl.signal);
    }, item ? (watch ? FAST_MS : IDLE_MS) : 0);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [hidden, busy, warning, item, watch, tick, load]);

  // A notification about this order, focus or the network back: read again.
  useEffect(() => {
    const again = (e: Event) => {
      const id = (e as CustomEvent<{ order_id?: string }>).detail?.order_id;
      if (id && id !== order) return;
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener(ALERT_EVENT, again);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      window.removeEventListener(ALERT_EVENT, again);
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, [order, load]);

  function refresh() {
    setFailure("");
    setWarning("");
    // With nothing on screen the read above starts again by itself.
    if (item) void load();
  }

  async function act(action: ClientAction) {
    if (!item || busy || !once()) return;
    if (action === "decline") {
      const ok = await confirmDialog({ title: t("declineTitle"), text: t("declineText"), confirmLabel: t("declineOk"), cancelLabel: t("cancel"), tone: "danger" });
      if (!ok) return;
    }
    if (action === "reply" && !text.trim()) return;
    setBusy(true);
    setFailure("");
    try {
      const next = await serial(order, () => http<Interview>(path, { method: "POST", body: JSON.stringify({ action, revision: item.revision, ...(action === "reply" ? { text: text.trim() } : {}) }) }));
      setItem(next && next.order_id === order ? clientView(next) : undefined);
      if (action === "reply") setText("");
    } catch (err) {
      // Unsent text stays in the box; the state is read before a new try.
      const k = errKey(err);
      setFailure(k);
      if (k !== "invalid" && k !== "busy") await load();
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;
  if (warning && !item) {
    return (
      <section className="thai-intake" aria-label={t("title")}>
        <b className="thai-intake__t"><IconSparkle aria-hidden="true" />{t("title")}</b>
        <p role="alert">{te(warning === "generic" ? "load" : warning)}</p>
        <div className="thai-intake__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={refresh}><IconRefresh aria-hidden="true" />{t("refresh")}</button>
        </div>
      </section>
    );
  }
  // Without a good read the answer to the last action is unknown.
  const off = busy || !!warning;
  if (!item || item.order_id !== order || item.state === "unavailable" || item.state === "requested" || item.state === "refused") return null;
  const state = item.state;
  const can = clientActions(item);
  const lines = recentLines(item, (id) => id === me, 4);
  const ring = live.ring?.order_id === order ? live.ring : null;
  const inRoom = live.order === order && (live.phase === "connected" || live.phase === "connecting");
  // A call this page is not in: it was reloaded, or answered elsewhere.
  const away = !inRoom && !ring && callLive(item.app_call) && item.app_call?.state !== "ringing" && (live.callId !== item.app_call?.id || !!live.error);
  const stateKey = isInterviewState(state) ? `state.${state}` : "state.unknown";
  return (
    <section className="thai-intake" aria-busy={busy} aria-label={t("title")}>
      <b className="thai-intake__t"><IconSparkle aria-hidden="true" />{t("title")}</b>
      {state === "pending" ? (
        <>
          <p>{item.disclosure || t("state.pendingClient")}</p>
          <p className="thai-intake__hint">{t("textFirst")}</p>
        </>
      ) : (
        <p role="status">{t.has(stateKey) ? t(stateKey) : ""}</p>
      )}
      {ring && !inRoom ? <RingCard key={ring.call_id} ring={ring} inline /> : null}
      {inRoom ? <p className="thai-intake__call" role="status"><IconPhone aria-hidden="true" />{t("inCall")}</p> : null}
      {away ? <p className="thai-intake__call" role="status"><IconPhone aria-hidden="true" />{t(item.app_call?.state === "human" ? "callHuman" : "callAway")}</p> : null}
      {item.answers?.length ? (
        <details className="thai-intake__ans">
          <summary>{t("answers", { n: item.answers.length })}</summary>
          {item.answers.map(({ question, text: a }, i) => (
            <div key={i}>
              <b>{question}</b>
              <p>{a}</p>
            </div>
          ))}
        </details>
      ) : null}
      {lines.length ? (
        <ul className="thai-log" aria-label={t("recent")}>
          {lines.map((l, i) => (
            <li key={i} className={l.mine ? "is-client" : ""}>
              <small>{l.mine ? t("you") : t("agent")}</small>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {item.last_reply && state !== "pending" ? (
        <p className="thai-intake__reply">
          <small>{t("agent")}</small>
          <span>{item.last_reply}</span>
        </p>
      ) : null}
      {state === "active" && item.question ? (
        <label className="thai-intake__q">
          <span>{item.question}</span>
          <textarea value={text} rows={3} maxLength={ANSWER_MAX} disabled={busy || inRoom} onChange={(e) => (setText(e.target.value), setFailure(""))} placeholder={t("answerPh")} />
          <small className="thai-intake__count">{t("count", { n: text.length, max: ANSWER_MAX })}</small>
        </label>
      ) : null}
      {warning || failure ? <p className="thai-intake__warn" role="alert">{te(failure || (warning === "generic" ? "load" : warning || "load"))}</p> : null}
      <div className="thai-intake__acts">
        {warning ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={refresh}><IconRefresh aria-hidden="true" />{t("refresh")}</button> : null}
        {can.includes("consent") ? <button type="button" className="btn btn--pri btn--sm" disabled={off} onClick={() => void act("consent")}>{t("consent")}</button> : null}
        {can.includes("reply") && item.question ? <button type="button" className="btn btn--pri btn--sm" disabled={off || inRoom || !text.trim()} onClick={() => void act("reply")}>{t("send")}</button> : null}
        {can.includes("human") ? <button type="button" className="btn btn--line btn--sm" disabled={off} onClick={() => void act("human")}>{t("human")}</button> : null}
        {can.includes("decline") ? <button type="button" className="btn btn--line btn--sm thai-intake__no" disabled={off} onClick={() => void act("decline")}>{t("decline")}</button> : null}
      </div>
    </section>
  );
}
