"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { useAuth } from "@/lib/auth";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import DatePicker from "@/components/DatePicker";
import TimePicker from "@/components/TimePicker";
import { IconAlert, IconCheck, IconCircleCheck, IconCircleX, IconClock, IconEdit, IconHourglass, IconPhone, IconRefresh, IconSparkle, IconUser } from "@/components/icons";
import { ChevronDown, Hourglass, Lightbulb, MessageSquareText, MessagesSquare } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";
import { errKey, intakeEligible, root, type ErrKey } from "./model";
import {
  EDIT_MAX,
  callLive,
  isInterviewState,
  originalQuestion,
  proActions,
  proCallActions,
  recentLines,
  retryAtIso,
  retryPending,
  serial,
  toMs,
  type Interview,
  type ProAction,
  ALERT_EVENT,
} from "./interview";
import { callErr, enterCall, hangUp, useLive } from "./liveCall";
import { Lines } from "./bits";
import { addDays, pingDesk, strategySteps, tkToday, tkWhen } from "./plan";
import "./intake.css";

const enc = encodeURIComponent;

type Load = { data?: Interview; error?: ErrKey };
const RETRY_DAYS = 7;
const CALL_MS = 5000;

// The professional's read of one order's interview: the review-only fields
// (draft, kind, summary, room). Re-read after an alert for this order, on
// focus, on the network coming back, every few seconds while a call is live
// (its state and revision move without us) and after every action. A passing failure keeps the last answer (and
// a half-edited draft) on screen beside the error; losing access removes it.
// Never cached across orders or accounts.
export function useInterview(order: string) {
  const [load, setLoad] = useState<Load>({});
  const [count, tick] = useState(0);
  const reload = useCallback(() => tick((n) => n + 1), []);
  const reading = useRef(false);
  useEffect(() => {
    const ctrl = new AbortController();
    reading.current = true;
    http<Interview>(`${root}/intake/${enc(order)}`, { signal: ctrl.signal })
      // A read that left before an action was answered never takes it back.
      .then((data) => !ctrl.signal.aborted && setLoad((old) => ({ data: old.data?.order_id === data.order_id && old.data.revision > data.revision ? old.data : data })))
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        const error = errKey(e);
        const gone = error === "off" || error === "auth" || error === "denied" || error === "missing";
        setLoad((old) => ({ error, data: gone || old.data?.order_id !== order ? undefined : old.data }));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) reading.current = false;
      });
    return () => ctrl.abort();
  }, [order, count]);
  useEffect(() => {
    const onAlert = (e: Event) => {
      const id = (e as CustomEvent<{ order_id?: string }>).detail?.order_id;
      if (!id || id === order) reload();
    };
    const onFocus = () => document.visibilityState === "visible" && reload();
    window.addEventListener(ALERT_EVENT, onAlert);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      window.removeEventListener(ALERT_EVENT, onAlert);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
    };
  }, [order, reload]);
  const calling = callLive(load.data?.app_call);
  useEffect(() => {
    if (!calling) return;
    const timer = setInterval(() => document.visibilityState === "visible" && !reading.current && reload(), CALL_MS);
    return () => clearInterval(timer);
  }, [calling, reload]);
  return { ...load, reload, set: (data: Interview) => setLoad({ data }) };
}

// POST /agent/assistant/cases/{order}/interview, one at a time per order.
export function proAct(order: string, body: { action: ProAction; revision: number; text?: string; retry_at?: string }) {
  return serial(order, () => http<Interview | { interview?: Interview }>(`${root}/cases/${enc(order)}/interview`, { method: "POST", body: JSON.stringify(body) })).finally(pingDesk);
}
const asInterview = (r: unknown, order: string): Interview | undefined => {
  const o = r as { interview?: Interview } & Partial<Interview>;
  const iv = o?.interview ?? o;
  return iv && iv.order_id === order && typeof iv.revision === "number" && typeof iv.state === "string" ? (iv as Interview) : undefined;
};

// Ish kartasi: state, answers, the professional's decisions and the live room.
export function ProInterview({ order, label, status, calls = true }: { order: string; label: string; status: string; calls?: boolean }) {
  const t = useTranslations("thAgent.interview");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const q = useInterview(order);
  const live = useLive();
  const me = useAuth().session?.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrKey | "">("");
  const [locked, setLocked] = useState(false);
  const [refused, setRefused] = useState<readonly ProAction[]>([]);
  const [timed, setTimed] = useState(false);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [atError, setAtError] = useState(false);

  async function act(action: ProAction, extra: { text?: string; retry_at?: string } = {}) {
    const iv = q.data;
    if (!iv || busy) return false;
    setBusy(true);
    setError("");
    try {
      const next = asInterview(await proAct(order, { action, revision: iv.revision, ...extra }), order);
      if (next) q.set(next);
      else q.reload();
      return true;
    } catch (e) {
      const k = errKey(e);
      setError(k);
      // A 403 takes away the action it refused, a 404 all of them; 409 and
      // unknown outcomes re-read.
      if (k === "denied" || k === "callOff") setRefused((old) => [...old, action]);
      if (k === "missing") setLocked(true);
      if (k !== "auth" && k !== "invalid") q.reload();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function invite() {
    if (!q.data || busy) return;
    const ok = await confirmDialog({ title: t("inviteTitle"), text: t("inviteText"), confirmLabel: t("a.invite"), cancelLabel: t("cancel"), tone: "primary" });
    if (!ok) return;
    if (q.data.state === "requested") return void act("invite");
    // The direct invitation, only from this deliberate click.
    setBusy(true);
    setError("");
    try {
      const next = asInterview(await serial(order, () => http(`${root}/cases/${enc(order)}/intake`, { method: "POST", body: "{}" })), order);
      if (next) q.set(next);
      else q.reload();
    } catch (e) {
      setError(errKey(e));
      q.reload();
    } finally {
      setBusy(false);
    }
  }

  async function confirmThen(action: ProAction, key: string, tone: "primary" | "danger" = "danger") {
    const ok = await confirmDialog({ title: t(`${key}Title`), text: t(`${key}Text`), confirmLabel: t(`a.${action}`), cancelLabel: t("cancel"), tone });
    if (ok) await act(action);
  }

  async function call() {
    let retry: string | undefined;
    if (timed) {
      const r = retryAtIso(day ? `${day}T${time || "09:00"}` : "");
      if ("error" in r) return setAtError(true);
      retry = r.iso;
    }
    setAtError(false);
    const ok = await confirmDialog({ title: t("callTitle"), text: retry ? t("callTextAt", { at: tkWhen(retry, locale) }) : t("callText"), confirmLabel: t("a.call"), cancelLabel: t("cancel"), tone: "primary" });
    if (ok && (await act("call", retry ? { retry_at: retry } : {}))) {
      setTimed(false);
      setDay("");
      setTime("");
    }
  }

  async function room(action: "join" | "takeover" | "hangup") {
    const iv = q.data;
    const c = iv?.app_call;
    if (!iv || !c) return;
    if (action === "hangup") {
      await hangUp();
      q.reload();
      return;
    }
    setBusy(true);
    setError("");
    try {
      // The revision on screen may be seconds old; the room wants the latest.
      const now = await http<Interview>(`${root}/intake/${enc(order)}`);
      q.set(now);
      if (now.app_call?.id !== c.id || !callLive(now.app_call)) return setError("stale");
      const err = await enterCall({ order, label, callId: c.id, revision: now.revision, role: "pro", action });
      if (err && err !== "mic") setError(callErr(err));
      q.reload();
    } catch (e) {
      setError(errKey(e));
    } finally {
      setBusy(false);
    }
  }

  if (!intakeEligible(order, status)) return null;
  if (!q.data) {
    if (!q.error) return <p className="tha-mute">{t("loading")}</p>;
    if (q.error === "missing" || q.error === "denied" || q.error === "off") return null;
    return (
      <section className="thai-intake" aria-label={t("title")}>
        <b className="thai-intake__t"><IconSparkle aria-hidden="true" />{t("title")}</b>
        <p role="alert">{te(q.error === "generic" ? "load" : q.error)}</p>
        <div className="thai-intake__acts"><button type="button" className="btn btn--line btn--sm" onClick={q.reload}><IconRefresh aria-hidden="true" />{t("refresh")}</button></div>
      </section>
    );
  }
  const iv = q.data;
  const known = isInterviewState(iv.state);
  const allowed = locked ? [] : proActions(iv).filter((a) => !refused.includes(a));
  // Calls to clients are a global switch of this professional.
  const actions = calls ? allowed : allowed.filter((a) => a !== "call");
  const inRoom = live.order === order && live.callId === iv.app_call?.id && (live.phase === "connected" || live.phase === "connecting");
  const roomActs = locked ? [] : proCallActions(iv.app_call, inRoom);
  const c = iv.app_call;
  const lines = recentLines(iv, (id) => !!me && id !== me);
  const has = (a: ProAction) => actions.includes(a);
  const steps = strategySteps(iv.strategy);
  const asked = iv.state === "active" && !!iv.question;
  const words = !!iv.answers?.length || (lines.length > 0 && iv.state !== "review") || asked;

  return (
    <section className="thai-intake thai-pro" aria-busy={busy} aria-labelledby={`thai-h-${order}`}>
      <header className="thai-pro__h">
        <Tile tone={TONE[iv.state] ?? "teal"} solid={iv.state === "review" || iv.state === "requested"} px={46}><StateIcon state={iv.state} /></Tile>
        <div className="thai-pro__state">
          <h3 id={`thai-h-${order}`}>{t("title")}{iv.kind && t.has(`kind.${iv.kind}`) ? <span className="fx-pill t-violet">{t(`kind.${iv.kind}`)}</span> : null}</h3>
          <p role="status">{known ? t(`state.${iv.state}`) : t("state.unknown")}</p>
        </div>
        <button type="button" className="tha-ico tha-ico--quiet" aria-label={t("refresh")} title={t("refresh")} disabled={busy} onClick={q.reload}><IconRefresh aria-hidden="true" /></button>
      </header>
      {c ? (
        <p className={`thai-intake__call ${callLive(c) ? "t-green" : retryPending(c) ? "t-amber" : "t-slate"}`} role="status">
          <IconPhone aria-hidden="true" />
          {t.has(`call.${c.state}`) ? t(`call.${c.state}`) : t("call.other")}
          {retryPending(c) ? ` · ${t("retryAt", { at: tkWhen(new Date(toMs(c.retry_at)).toISOString(), locale) })}` : ""}
          {c.joined && c.state !== "human" ? ` · ${t("youJoined")}` : ""}
        </p>
      ) : null}
      {c?.state === "human" && !inRoom && live.callId !== c.id ? <p className="tha-mute">{t("callAway")}</p> : null}
      {iv.summary && (iv.state === "completed" || iv.state === "review" || iv.state === "human") ? (
        <div className="thai-pro__sum">
          <b>{t("summary")}</b>
          <Lines data={typeof iv.summary === "string" ? iv.summary.split("\n").map((l) => l.trim()).filter(Boolean) : iv.summary} />
        </div>
      ) : null}
      <div className={steps.length && words ? "thai-pro__cols" : "thai-pro__one"}>
      {words ? (
      <div className="thai-pro__said">
      {steps.length ? <h4><MessageSquareText aria-hidden="true" />{t("clientSaid")}</h4> : null}
      {iv.answers?.length ? (
        <details open={steps.length > 0} className="thai-intake__ans">
          <summary><MessagesSquare aria-hidden="true" />{t("answers", { n: iv.answers.length })}<ChevronDown aria-hidden="true" /></summary>
          {iv.answers.map(({ question, text }, i) => (
            <div key={i}>
              <b>{question}</b>
              <p>{text}</p>
            </div>
          ))}
        </details>
      ) : null}
      {lines.length && iv.state !== "review" ? (
        <ul className="thai-log" aria-label={t("recent")}>
          {lines.map((l, i) => (
            <li key={i} className={l.mine ? "is-client" : ""}>
              <small className="sr-only">{l.mine ? t("client") : t("agent")}</small>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {asked ? <p className="thai-pro__q"><b>{t("currentQ")}</b> {iv.question}</p> : null}
      </div>
      ) : null}
      {steps.length ? (
        <div className="thai-pro__plan">
          <h4><Lightbulb aria-hidden="true" />{t("strategy")}</h4>
          <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <small>{t("strategyNote")}</small>
        </div>
      ) : null}
      </div>

      {iv.state === "review" && !locked ? (
        <div className="thai-pro__pending">
          <h4><Hourglass aria-hidden="true" />{t("pendingReply")}</h4>
          <ReviewBox iv={iv} busy={busy} act={act} />
        </div>
      ) : null}

      {has("call") && timed ? (
        <fieldset className="thai-pro__at">
          <legend>{t("retryLabel")}</legend>
          <div className="tha-times">
            <DatePicker value={day} onChange={(v) => (setDay(v), setAtError(false))} min={tkToday()} max={addDays(tkToday(), RETRY_DAYS)} placeholder={t("datePh")} ariaLabel={t("date")} disabled={busy} />
            <TimePicker value={time} onChange={(v) => (setTime(v), setAtError(false))} placeholder="09:00" ariaLabel={t("time")} disabled={busy || !day} />
          </div>
          {atError ? <small className="tha-danger" role="alert">{t("retryRange")}</small> : <small className="tha-mute">{t("retryHint")}</small>}
        </fieldset>
      ) : null}

      {!calls && allowed.includes("call") ? <p className="tha-mute">{t("callsOff")}</p> : null}
      <div className="thai-intake__acts">
        {iv.state === "unavailable" && !locked ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void invite()}>{t("a.invite")}</button> : null}
        {has("invite") ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void invite()}>{t("a.invite")}</button> : null}
        {has("refuse") ? <button type="button" className="btn btn--line btn--sm thai-intake__no" disabled={busy} onClick={() => void confirmThen("refuse", "refuse")}>{t("a.refuse")}</button> : null}
        {has("call") ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void call()}>
              <IconPhone aria-hidden="true" />
              {timed ? t("a.callAt") : t("a.call")}
            </button>
            <button type="button" className="btn btn--line btn--sm" aria-pressed={timed} disabled={busy} onClick={() => (setTimed((v) => !v), setAtError(false))}>
              <IconClock aria-hidden="true" />
              {timed ? t("now") : t("pickTime")}
            </button>
          </>
        ) : null}
        {roomActs.includes("join") ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void room("join")}><IconPhone aria-hidden="true" />{t("a.join")}</button> : null}
        {roomActs.includes("takeover") ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void room("takeover")}><IconUser aria-hidden="true" />{t("a.roomTakeover")}</button> : null}
        {roomActs.includes("hangup") ? <button type="button" className="btn btn--line btn--sm thai-intake__no" disabled={busy} onClick={() => void room("hangup")}>{t("a.hangup")}</button> : null}
        {has("cancel_call") && !inRoom ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void act("cancel_call")}>{callLive(c) ? t("a.cancel_call") : t("a.cancel_retry")}</button> : null}
        {has("finish") ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void confirmThen("finish", "finish", "primary")}><IconCheck aria-hidden="true" />{t("a.finish")}</button> : null}
        {has("takeover") && iv.state !== "review" ? <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void confirmThen("takeover", "takeover")}><IconUser aria-hidden="true" />{t("a.takeover")}</button> : null}
      </div>
      {error ? <p className="tha-warn" role="alert">{te(error)}</p> : q.error ? <p className="tha-warn" role="alert">{t("old")}</p> : null}
      {live.error === "mic" && live.order === order ? <p className="tha-warn" role="alert">{t("micDenied")}</p> : null}
    </section>
  );
}

const TONE: Record<string, Tone> = { review: "amber", requested: "amber", completed: "green", refused: "slate", declined: "slate", human: "blue", unavailable: "blue" };

function StateIcon({ state }: { state: string }) {
  if (state === "review" || state === "requested") return <IconAlert aria-hidden="true" />;
  if (state === "completed") return <IconCircleCheck aria-hidden="true" />;
  if (state === "refused" || state === "declined") return <IconCircleX aria-hidden="true" />;
  if (state === "human") return <IconUser aria-hidden="true" />;
  return <IconHourglass aria-hidden="true" />;
}

// One private review: the client's original question (immutable) beside the
// draft. Every send states exactly what the client will read; delegate is
// one send of this draft, never a standing permission.
export function ReviewBox({ iv, busy, act }: { iv: Interview; busy: boolean; act: (a: ProAction, extra?: { text?: string }) => Promise<boolean> }) {
  const t = useTranslations("thAgent.interview");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(iv.draft ?? "");
  const original = originalQuestion(iv);
  const draft = iv.draft ?? "";
  // A newer draft replaces the shown one; text already being edited stays and
  // says that the draft behind it has moved on.
  const [base, setBase] = useState(draft);
  const [moved, setMoved] = useState(false);
  if (base !== draft) {
    setBase(draft);
    if (editing && text.trim() !== base.trim()) setMoved(true);
    else setText(draft);
  }
  const changed = editing && text.trim() !== draft.trim();

  async function delegate() {
    const ok = await confirmDialog({ title: t("delegateTitle"), text: t("delegateText"), confirmLabel: t("a.delegate"), cancelLabel: t("cancel"), tone: "primary" });
    if (ok) await act("delegate");
  }
  async function reject() {
    const ok = await confirmDialog({ title: t("rejectTitle"), text: t("rejectText"), confirmLabel: t("a.reject"), cancelLabel: t("cancel"), tone: "danger" });
    if (ok) await act("reject");
  }
  async function takeover() {
    const ok = await confirmDialog({ title: t("takeoverTitle"), text: t("takeoverText"), confirmLabel: t("a.takeover"), cancelLabel: t("cancel"), tone: "danger" });
    if (ok) await act("takeover");
  }

  return (
    <div className="thai-rev" data-unsaved={changed}>
      <div className="thai-rev__cols">
        <figure className="thai-rev__c">
          <figcaption>{t("original")}</figcaption>
          <blockquote>{original || t("noOriginal")}</blockquote>
        </figure>
        <div className="thai-rev__c thai-rev__c--draft">
          {editing ? (
            <label className="tha-field">
              <span>{t("editLabel")}</span>
              <textarea value={text} rows={6} maxLength={EDIT_MAX} disabled={busy} onChange={(e) => setText(e.target.value)} />
              <small className="tha-mute">{t("count", { n: text.length, max: EDIT_MAX })}</small>
            </label>
          ) : (
            <figure className="thai-rev__c thai-rev__c--plain">
              <figcaption>{t("draft")}</figcaption>
              <p>{draft || t("noDraft")}</p>
            </figure>
          )}
        </div>
      </div>
      {moved ? (
        <figure className="thai-rev__c thai-rev__c--plain">
          <figcaption role="alert">{t("draftMoved")}</figcaption>
          <p>{draft || t("noDraft")}</p>
        </figure>
      ) : null}
      <p className="thai-rev__exact"><IconEdit aria-hidden="true" />{editing ? t("exactEdit") : t("exactDraft")}</p>
      <div className="thai-intake__acts">
        {editing ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || !text.trim()} onClick={async () => { if (await act("edit_send", { text: text.trim() })) { setEditing(false); setMoved(false); } }}>
              <IconCircleCheck aria-hidden="true" />
              {t("a.edit_send")}
            </button>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => { setEditing(false); setText(draft); setMoved(false); }}>{t("cancel")}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || !draft.trim()} onClick={() => void act("approve")}>
              <IconCircleCheck aria-hidden="true" />
              {t("a.approve")}
            </button>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => setEditing(true)}><IconEdit aria-hidden="true" />{t("a.edit")}</button>
          </>
        )}
      </div>
      <div className="thai-rev__more">
        {editing ? null : <button type="button" className="thai-quiet" disabled={busy || !draft.trim()} onClick={() => void delegate()}><IconSparkle aria-hidden="true" />{t("a.delegate")}</button>}
        <button type="button" className="thai-quiet" disabled={busy} onClick={() => void takeover()}><IconUser aria-hidden="true" />{t("a.takeover")}</button>
        <button type="button" className="thai-quiet thai-quiet--no" disabled={busy} onClick={() => void reject()}><IconCircleX aria-hidden="true" />{t("a.reject")}</button>
      </div>
    </div>
  );
}
