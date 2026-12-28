"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { http } from "@/lib/http";
import type { BackendOrder } from "@/lib/services/backend";
import { IconAlert, IconCircleCheck, IconCircleX, IconClock, IconClose, IconRefresh, IconSliders } from "@/components/icons";
import { BriefcaseBusiness, CalendarX2, Clock3, Megaphone } from "lucide-react";
import { Tile } from "@/components/ui/fresh";
import { monthNames, weekdays } from "@/lib/date";
import { errKey, errText, useHold, write, type Decision } from "./model";
import { CaseName, Lines } from "./bits";
import { orderLabel } from "./Inbox";
import { PLANNER, failedWhy, outcomeOf, pingDesk, plannerChange, tk, tkWhen, useDeskRefresh, type Outcome, type PlannerChange } from "./plan";

import { humanText } from "@/lib/humanText";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SETTLE = 6;

// One agent.planner.change (contract 2026-12-22): an appointment, a global
// permission or a one-off report, previewed from the server's own payload.
// A decision leaves only from the two buttons, once, with the current hash;
// the outcome is then read back, and only "executed" is called applied.
export function PlannerCard({ id, orders, back, focus = false, onClose, onDone, onOther, onRead }: {
  id: string;
  orders?: BackendOrder[];
  // Where the keyboard returns once the card is settled or closed.
  back: () => HTMLElement | null;
  focus?: boolean;
  onClose?: () => void;
  onDone?: (outcome: Outcome, why: string) => void;
  onOther?: () => void;
  // The card has its content for the first time.
  onRead?: (card: HTMLElement) => void;
}) {
  const t = useTranslations("thAgent.change");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const path = `/agent/approvals/${encodeURIComponent(id)}`;
  const [d, setD] = useState<Decision>();
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  // After an unknown outcome nothing can be pressed until a read succeeds.
  const [unsure, setUnsure] = useState(false);
  const [mine, setMine] = useState(false);
  const [late, setLate] = useState(false);
  const [held, hold] = useHold();
  const card = useRef<HTMLElement>(null);
  const alive = useRef(true);
  const inFlight = useRef(false);
  const settled = useRef(false);

  const read = useCallback(async (): Promise<Decision | undefined> => {
    try {
      const next = await http<Decision>(path);
      if (!alive.current) return undefined;
      setD(next);
      settled.current = !["pending", "running", "unknown"].includes(outcomeOf(next));
      setUnsure(false);
      return next;
    } catch (e) {
      if (!alive.current) return undefined;
      const k = errKey(e);
      if (k === "denied" || k === "missing" || k === "auth") setD(undefined);
      setFailure(errText(te, e));
      return undefined;
    }
  }, [path, te]);
  const quietRead = useCallback(() => {
    if (!inFlight.current && !settled.current) void read();
  }, [read]);

  useEffect(() => {
    alive.current = true;
    const first = setTimeout(() => void read(), 0);
    return () => {
      alive.current = false;
      clearTimeout(first);
    };
  }, [read]);
  useDeskRefresh(quietRead);
  // The keyboard comes here once, when the card appears; coming back to the
  // chat later never pulls it to an old card.
  const arrive = useRef(focus);
  useEffect(() => {
    if (!arrive.current) return;
    arrive.current = false;
    card.current?.focus();
  }, []);

  const first = !!d || !!failure;
  useEffect(() => {
    if (first && card.current) onRead?.(card.current);
  }, [first, onRead]);

  const expires = d?.expires_at ? Date.parse(d.expires_at) : NaN;
  useEffect(() => {
    if (Number.isNaN(expires)) return;
    const timer = setTimeout(() => setLate(true), Math.min(Math.max(0, expires - Date.now()), 2_000_000_000));
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [expires]);

  async function decide(decision: "approve" | "reject") {
    if (!d || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure("");
    let last: Outcome = "unknown";
    let why = "";
    try {
      await write(`${path}/decision`, { decision, channel: "in_app", payload_hash: d.payload_hash });
      if (alive.current) setMine(true);
      // The decision is in; now read what became of it. Reads only.
      setUnsure(true);
      for (let i = 0; i < SETTLE && alive.current; i++) {
        const now = await read();
        last = outcomeOf(now);
        why = failedWhy(now);
        if (now && last !== "running" && last !== "pending") break;
        await wait(1200);
      }
    } catch (e) {
      if (!alive.current) return;
      const k = errKey(e);
      setFailure(errText(te, e));
      hold(e);
      // 401, 409 and unknown outcomes: the current state first, then a new decision.
      if (k !== "invalid" && k !== "busy") {
        setUnsure(true);
        last = outcomeOf(await read());
      }
    } finally {
      inFlight.current = false;
      if (alive.current) {
        setBusy(false);
        pingDesk();
        if (last !== "pending" && last !== "unknown") {
          onDone?.(last, why);
          back()?.focus();
        }
      }
    }
  }

  function close() {
    onClose?.();
    back()?.focus();
  }

  let inner: ReactNode;
  if (!d) {
    inner = failure ? (
      <div className="tha-row">
        <p className="tha-warn tha-row__grow" role="alert">{failure}</p>
        <button type="button" className="btn btn--line btn--sm" onClick={() => { setFailure(""); void read(); }}><IconRefresh aria-hidden="true" />{t("check")}</button>
      </div>
    ) : (
      <p className="tha-mute" role="status">{t("loading")}</p>
    );
  } else if (d.action_type !== PLANNER) {
    inner = (
      <div className="tha-row">
        <p className="tha-row__grow tha-change__sum">{d.summary}</p>
        {onOther ? <button type="button" className="btn btn--line btn--sm" onClick={onOther}>{t("openApprovals")}</button> : null}
      </div>
    );
  } else {
    const outcome = outcomeOf(d);
    const change = plannerChange(d);
    const said = outcome === "failed" && failedWhy(d) ? t(`why.${failedWhy(d)}`) : t(`out.${outcome}`);
    inner = (
      <>
        <Preview change={change} settled={outcome !== "pending"} summary={d.summary} orders={orders} />
        {outcome === "pending" ? (
          <>
            {late ? <p className="tha-warn" role="alert">{t("late")}</p> : <p className="tha-change__note" title={change.type === "event" ? t("noteEvent", { at: d.expires_at ? tkWhen(d.expires_at, locale) : "—" }) : undefined}>{t("note", { at: d.expires_at ? tkWhen(d.expires_at, locale) : "—" })}</p>}
            {failure ? <p className="tha-warn" role="alert">{failure}</p> : null}
            {mine && !busy ? <p className="tha-mute" role="status">{t("running")}</p> : null}
            {unsure || late || mine ? (
              <button type="button" className="btn btn--line btn--sm tha-change__check" disabled={busy} onClick={() => void read()}><IconRefresh aria-hidden="true" />{busy ? t("checking") : t("check")}</button>
            ) : (
              <div className="tha-decide">
                <button type="button" className="btn btn--pri" disabled={busy || held || !d.payload_hash} onClick={() => void decide("approve")}><IconCircleCheck aria-hidden="true" />{t("approve")}</button>
                <button type="button" className="btn btn--line" disabled={busy || held || !d.payload_hash} onClick={() => void decide("reject")}><IconCircleX aria-hidden="true" />{t("reject")}</button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className={`tha-change__out is-${outcome}`} role="status">
              {outcome === "applied" ? <IconCircleCheck aria-hidden="true" /> : outcome === "running" ? <IconClock aria-hidden="true" /> : <IconAlert aria-hidden="true" />}
              <span>{mine || outcome === "running" ? said : `${t("elsewhere")} ${said}`}</span>
            </p>
            {outcome === "running" ? <button type="button" className="btn btn--line btn--sm tha-change__check" disabled={busy} onClick={() => void read()}><IconRefresh aria-hidden="true" />{busy ? t("checking") : t("check")}</button> : null}
          </>
        )}
      </>
    );
  }
  return (
    <section ref={card} tabIndex={-1} className="tha-change" aria-label={t("title")} aria-busy={busy}>
      <div className="tha-change__h">
        <b>{t("title")}</b>
        {onClose ? <button type="button" className="tha-change__x" aria-label={t("close")} title={t("closeHint")} disabled={busy} onClick={close}><IconClose /></button> : null}
      </div>
      {inner}
    </section>
  );
}

// A day torn off the calendar.
export function DayTile({ day }: { day?: string }) {
  const locale = useLocale();
  if (!day) return null;
  const [, m, d] = day.split("-").map(Number);
  const week = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return <span className="tha-date"><small>{weekdays(locale)[week]}</small><b className="sx-num">{d}</b><small>{monthNames(locale)[m - 1]}</small></span>;
}

// The change itself, in words: what, when, for which case, what it touches.
function Preview({ change, settled, summary, orders }: { change: PlannerChange; settled: boolean; summary: string; orders?: BackendOrder[] }) {
  const t = useTranslations("thAgent.change");
  const ts = useTranslations("thAgent.settings");
  const tc = useTranslations("thAgent.schedule");
  const ta = useTranslations("thAgent");
  const locale = useLocale();
  if (change.type === "event") {
    const order = change.order ? orders?.find((o) => o.id === change.order) : undefined;
    const at = tk(change.start);
    const end = at && change.minutes ? tk(new Date(at.ms + change.minutes * 60_000).toISOString())?.hm : "";
    return (
      <>
        <div className="tha-tick">
          <DayTile day={at?.day} />
          <div className="tha-tick__m">
            <b>{change.title || summary}</b>
            <span><Clock3 aria-hidden="true" /><strong className="sx-num">{at?.hm}{end ? ` – ${end}` : ""}</strong>{change.minutes ? <small>{t("minutes", { n: change.minutes })}</small> : null}</span>
            {order || change.order ? <span><BriefcaseBusiness aria-hidden="true" /><span>{order ? <CaseName text={orderLabel(order, ta("orders.untitled"))} /> : t("caseUnknown")}</span></span> : null}
          </div>
        </div>
        {!settled && change.conflict ? (
          <p className="tha-warn tha-warn--ic" role="alert">
            <CalendarX2 aria-hidden="true" />
            <span>{change.clashes.length ? t("conflictWith", { list: change.clashes.join(", ") }) : t("conflict")}
            {change.suggestion ? ` ${t("suggest", { at: tkWhen(change.suggestion, locale) })}` : ""}</span>
          </p>
        ) : null}
      </>
    );
  }
  if (change.type === "permission") {
    return (
      <>
        <ul className="tha-change__sw">
          {change.switches.map((s) => (
            <li key={s.key}>
              <Tile tone={s.on ? "green" : "slate"} px={38}><IconSliders /></Tile>
              <span><b>{ts(`rule.${s.key}`)}</b><small>{ts(`ruleHint.${s.key}`)}</small></span>
              <span className={`tha-tag${s.on ? " tha-tag--low" : ""}`}>{s.on ? t("turnOn") : t("turnOff")}</span>
            </li>
          ))}
        </ul>
        <p className="tha-warn">{t("global")}</p>
      </>
    );
  }
  if (change.type === "report") {
    return (
      <>
        <div className="tha-tick">
          <DayTile day={change.date} />
          <div className="tha-tick__m">
            <b>{tc(change.slot === "evening" ? "slot.evening" : "slot.briefing")}</b>
            {change.time ? <span><Clock3 aria-hidden="true" /><strong className="sx-num">{change.time}</strong></span> : null}
            {change.channels ? <span><Megaphone aria-hidden="true" />{change.channels.length ? change.channels.map((c) => (tc.has(`ch.${c}`) ? tc(`ch.${c}`) : humanText(c))).join(", ") : tc("skipped")}</span> : null}
          </div>
        </div>
        <p className="tha-mute">{change.reset ? t("reportReset") : t("reportOnce")}</p>
      </>
    );
  }
  return (
    <>
      <p className="tha-change__sum"><b>{summary}</b></p>
      <Lines data={change.data} />
      <p className="tha-mute">{t("maybeGlobal")}</p>
    </>
  );
}
