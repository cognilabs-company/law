"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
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
// on a visible tab; any error stops that until the user refreshes.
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
  const [hidden, setHidden] = useState(false);
  const [text, setText] = useState("");
  const [tick, setTick] = useState(0);
  const once = useSameTickGuard();
  const live = useLive();
  const watch = !!item && (item.state === "processing" || item.state === "review" || callLive(item.app_call));

  // One read; the answer is applied only while this panel is current.
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await http<Interview>(path, { signal });
      if (signal?.aborted) return;
      setItem(clientView(data));
      reconcileCall(data);
      const ring = ringFromInterview(data);
      if (ring) showRing(ring, "");
    } catch (err) {
      if (signal?.aborted) return;
      const k = errKey(err);
      // The client sees nothing where there is no interview for them.
      if (k === "missing" || k === "denied") setHidden(true);
      else setWarning(k);
    }
  }, [path]);

  useEffect(() => {
    if (hidden || busy || warning || (item && !watch)) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      if (item && document.visibilityState !== "visible") setTick((n) => n + 1);
      else void load(ctrl.signal);
    }, item ? 6000 : 0);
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
    setWarning("");
    setItem(undefined);
  }

  async function act(action: ClientAction) {
    if (!item || busy || !once()) return;
    if (action === "decline") {
      const ok = await confirmDialog({ title: t("declineTitle"), text: t("declineText"), confirmLabel: t("declineOk"), cancelLabel: t("cancel"), tone: "danger" });
      if (!ok) return;
    }
    if (action === "reply" && !text.trim()) return;
    setBusy(true);
    try {
      const next = await serial(order, () => http<Interview>(path, { method: "POST", body: JSON.stringify({ action, revision: item.revision, ...(action === "reply" ? { text: text.trim() } : {}) }) }));
      setItem(next && next.order_id === order ? clientView(next) : undefined);
      setText("");
    } catch (err) {
      // Unsent text stays in the box; a 409 needs a fresh read first.
      const k = errKey(err);
      setWarning(k);
    } finally {
      setBusy(false);
    }
  }

  if (hidden) return null;
  if (warning) {
    return (
      <section className="thai-intake" aria-label={t("title")}>
        <b className="thai-intake__t"><IconSparkle aria-hidden="true" />{t("title")}</b>
        <p role="alert">{te(warning)}</p>
        <div className="thai-intake__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={refresh}><IconRefresh aria-hidden="true" />{t("refresh")}</button>
        </div>
      </section>
    );
  }
  if (!item || item.order_id !== order || item.state === "unavailable" || item.state === "requested" || item.state === "refused") return null;
  const state = item.state;
  const can = clientActions(item);
  const lines = recentLines(item, 4);
  const ring = live.ring?.order_id === order ? live.ring : null;
  const inRoom = live.order === order && (live.phase === "connected" || live.phase === "connecting");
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
          <textarea value={text} rows={3} maxLength={ANSWER_MAX} disabled={busy || inRoom} onChange={(e) => setText(e.target.value)} placeholder={t("answerPh")} />
          <small className="thai-intake__count">{t("count", { n: text.length, max: ANSWER_MAX })}</small>
        </label>
      ) : null}
      <div className="thai-intake__acts">
        {can.includes("consent") ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void act("consent")}>{t("consent")}</button> : null}
        {can.includes("reply") && item.question ? <button type="button" className="btn btn--pri btn--sm" disabled={busy || inRoom || !text.trim()} onClick={() => void act("reply")}>{t("send")}</button> : null}
        {can.includes("human") ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void act("human")}>{t("human")}</button> : null}
        {can.includes("decline") ? <button type="button" className="btn btn--line btn--sm thai-intake__no" disabled={busy} onClick={() => void act("decline")}>{t("decline")}</button> : null}
      </div>
    </section>
  );
}
