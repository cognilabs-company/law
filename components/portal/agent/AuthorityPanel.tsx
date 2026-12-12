"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import CheckBox from "@/components/CheckBox";
import DatePicker from "@/components/DatePicker";
import TimePicker from "@/components/TimePicker";
import { IconShieldCheck, IconPlus, IconClock, IconPlay, IconClose } from "@/components/icons";
import {
  createAgentAuthority,
  getAgentRun,
  listAgentAuthorities,
  revokeAgentAuthority,
  startAgentRun,
  RUN_ACTIVE,
  type AgentAuthority,
  type AgentRun,
} from "@/lib/services/agentControls";
import {
  AUTHORITY_MAX_CALLS,
  AUTHORITY_MAX_DAYS,
  AUTHORITY_MAX_ORDERS,
  authorityProblems,
  authorityState,
  offsetIso,
  toneOfCode,
} from "@/lib/agentControls/rules";
import { OrderChip, Pill, useAgentText, useRequestKeys, useSellerOrders } from "./shared";

const PAGE = 20;
// Tools that act outside the lawyer's own workspace: even under a grant
// each send still needs its own payload approval.
const EXTERNAL = new Set(["send_client_message", "draft_document"]);

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Owner-issued, expiring tool authority: the lawyer names the exact orders,
// the tools and the per-run call cap, sees all of it before granting, and
// can revoke. Nothing here is ever granted by the agent or as a fallback.
export default function AuthorityPanel({ onAvailability }: { onAvailability?: (on: boolean) => void }) {
  const { t, code, failure, statusPill } = useAgentText();
  const locale = useLocale();
  const orders = useSellerOrders();
  const keys = useRequestKeys();
  const [items, setItems] = useState<AgentAuthority[]>();
  const [total, setTotal] = useState(0);
  const [supported, setSupported] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  // Fixed when the panel opens: the date limits and the default end (a week).
  const [opened] = useState(() => Date.now());
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [tools, setTools] = useState<string[]>([]);
  const [day, setDay] = useState(() => dayOf(new Date(opened + 7 * 86_400_000)));
  const [time, setTime] = useState("18:00");
  const [calls, setCalls] = useState("50");
  const [tried, setTried] = useState(false);

  const load = useCallback(async (offset: number) => {
    try {
      const page = await listAgentAuthorities({ limit: PAGE, offset });
      onAvailability?.(true);
      setItems((prev) => (offset ? [...(prev ?? []), ...page.items.filter((x) => !(prev ?? []).some((p) => p.id === x.id))] : page.items));
      setTotal(page.total);
      if (page.supportedTools.length) setSupported(page.supportedTools);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
        setHidden(true);
        onAvailability?.(false);
        return;
      }
      setProblem(t("loadFailed"));
    }
  }, [onAvailability, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first page on mount
    void load(0);
  }, [load]);

  if (hidden) return null;

  const expires = day && time ? new Date(`${day}T${time}:00`) : null;
  const maxCalls = Number(calls);
  const issues = authorityProblems({ title, orderIds: picked, tools, supportedTools: supported, expiresAt: expires, maxCalls });
  const show = (k: string) => tried && issues.includes(k as never);
  const toolName = (x: string) => (t.has(`tools.${x}`) ? t(`tools.${x}`) : x);
  const lab = (id: string) => orders.labelOf(id);
  const maxDay = dayOf(new Date(opened + AUTHORITY_MAX_DAYS * 86_400_000));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (issues.length || !expires || busy) return;
    const body = { title: title.trim(), orderIds: picked, allowedTools: tools, expiresAt: offsetIso(expires), maxToolCalls: maxCalls };
    const sig = JSON.stringify(body);
    setBusy(true);
    setProblem("");
    try {
      const made = await createAgentAuthority({ ...body, key: keys.keyFor(sig) });
      keys.done(sig);
      setItems((prev) => [made, ...(prev ?? []).filter((x) => x.id !== made.id)]);
      setTotal((n) => n + 1);
      setOpen(false);
      setTried(false);
      setTitle("");
      setPicked([]);
      setTools([]);
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) keys.done(sig);
      setProblem(failure(err));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(a: AgentAuthority) {
    const ok = await confirmDialog({ tone: "danger", title: t("au.revokeTitle"), text: t("au.revokeText", { title: a.title || t("au.untitled") }), confirmLabel: t("au.revoke"), cancelLabel: t("back") });
    if (!ok) return;
    setBusy(true);
    setProblem("");
    try {
      const next = await revokeAgentAuthority(a.id);
      // Keep what the answer leaves out; the state is what changed.
      setItems((prev) => (prev ?? []).map((x) => (x.id === a.id ? { ...x, status: next.status || "revoked", revokedAt: next.revokedAt || new Date().toISOString() } : x)));
    } catch (err) {
      setProblem(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lx-card agc-card" id="agc-authorities" aria-labelledby="agc-au-h">
      <header className="lxs-h">
        <span className="lxs-h__ic" aria-hidden="true"><IconShieldCheck /></span>
        <div className="lxs-h__t">
          <h2 id="agc-au-h">{t("au.title")}</h2>
          <small>{t("au.lead")}</small>
        </div>
        {items && !open ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => setOpen(true)} disabled={!supported.length}>
            <IconPlus />{t("au.new")}
          </button>
        ) : null}
      </header>
      {problem ? <p className="agc-alert" role="alert">{problem}</p> : null}
      {items && !supported.length ? <p className="agc-hint">{t("au.noTools")}</p> : null}

      {open ? (
        <form className="agc-form" onSubmit={submit} noValidate>
          <div className="agc-field">
            <label className="agc-lbl" htmlFor="agc-au-title">{t("au.name")}</label>
            <input id="agc-au-title" className="agc-in" maxLength={200} value={title} placeholder={t("au.namePh")} onChange={(e) => setTitle(e.target.value)} aria-invalid={show("title")} />
            {show("title") ? <p className="agc-hint is-err">{t("au.problem.title")}</p> : null}
          </div>
          <fieldset className="agc-field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="agc-lbl">{t("au.orders", { count: picked.length, max: AUTHORITY_MAX_ORDERS })}</legend>
            <div className="agc-picks">
              {orders.orders.map((o) => (
                <button
                  type="button"
                  key={o.id}
                  className="agc-pick"
                  aria-pressed={picked.includes(o.id)}
                  disabled={picked.length >= AUTHORITY_MAX_ORDERS && !picked.includes(o.id)}
                  onClick={() => setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p, o.id]))}
                >
                  <OrderChip code={o.workId || o.id} title={o.serviceTitle} />
                </button>
              ))}
            </div>
            {orders.more ? (
              <button type="button" className="btn btn--line btn--sm agc-more" disabled={orders.loading} onClick={() => void orders.load()}>
                {orders.loading ? t("loading") : t("moreOrders")}
              </button>
            ) : null}
            {show("orders") ? <p className="agc-hint is-err">{t("au.problem.orders")}</p> : null}
          </fieldset>
          <fieldset className="agc-field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="agc-lbl">{t("au.tools")}</legend>
            <div className="agc-tools">
              {supported.map((x) => (
                <div key={x}>
                  <CheckBox checked={tools.includes(x)} onChange={(on) => setTools((cur) => (on ? [...cur, x] : cur.filter((y) => y !== x)))} hint={EXTERNAL.has(x) ? t("au.externalTool") : undefined}>
                    {toolName(x)}
                  </CheckBox>
                </div>
              ))}
            </div>
            {show("tools") ? <p className="agc-hint is-err">{t("au.problem.tools")}</p> : null}
          </fieldset>
          <div className="agc-row2">
            <div className="agc-field">
              <span className="agc-lbl">{t("au.expires")}</span>
              <div className="agc-row2">
                <DatePicker value={day} onChange={setDay} placeholder={t("au.day")} ariaLabel={t("au.day")} min={dayOf(new Date(opened))} max={maxDay} />
                <TimePicker value={time} onChange={setTime} placeholder={t("au.time")} ariaLabel={t("au.time")} step={15} />
              </div>
              {show("expiry") ? <p className="agc-hint is-err">{t("au.problem.expiry", { days: AUTHORITY_MAX_DAYS })}</p> : null}
            </div>
            <div className="agc-field">
              <label className="agc-lbl" htmlFor="agc-au-calls">{t("au.calls")}</label>
              <input id="agc-au-calls" className="agc-in" type="number" inputMode="numeric" min={1} max={AUTHORITY_MAX_CALLS} value={calls} onChange={(e) => setCalls(e.target.value)} aria-invalid={show("calls")} />
              <p className={`agc-hint${show("calls") ? " is-err" : ""}`}>{t("au.callsHint", { max: AUTHORITY_MAX_CALLS })}</p>
            </div>
          </div>

          <div className="agc-sum" aria-live="polite">
            <b>{t("au.summary")}</b>
            <ul>
              <li>{t("au.sumExpiry", { date: expires && Number.isFinite(expires.getTime()) ? shortDateTime(expires.toISOString(), locale) : "—" })}</li>
              <li>{t("au.sumOrders", { list: picked.map((p) => lab(p).code).join(", ") || "—" })}</li>
              <li>{t("au.sumTools", { list: tools.map(toolName).join(", ") || "—" })}</li>
              <li>{t("au.sumCalls", { n: Number.isFinite(maxCalls) ? maxCalls : 0 })}</li>
            </ul>
          </div>
          <p className="agc-note">{t("au.note")}</p>
          <div className="agc-acts">
            <button className="btn btn--pri" type="submit" disabled={busy}>{t("au.grant")}</button>
            <button className="btn btn--line" type="button" disabled={busy} onClick={() => { setOpen(false); setTried(false); }}>{t("back")}</button>
          </div>
        </form>
      ) : null}

      {items ? (
        items.length ? (
          <ul className="agc-list">
            {items.map((a) => (
              <Grant key={a.id} a={a} busy={busy} onRevoke={() => void revoke(a)} label={lab} toolName={toolName} code={code} statusPill={statusPill} />
            ))}
          </ul>
        ) : (
          <p className="agc-hint">{t("au.empty")}</p>
        )
      ) : !problem ? (
        <p className="agc-hint" role="status">{t("loading")}</p>
      ) : null}
      {items && items.length < total ? (
        <button type="button" className="btn btn--line btn--sm agc-more" onClick={() => void load(items.length)}>{t("more")}</button>
      ) : null}
    </section>
  );
}

function Grant({
  a,
  busy,
  onRevoke,
  label,
  toolName,
  code,
  statusPill,
}: {
  a: AgentAuthority;
  busy: boolean;
  onRevoke: () => void;
  label: (id: string) => { code: string; title: string };
  toolName: (x: string) => string;
  code: (c: string) => string;
  statusPill: (s: string) => React.ReactNode;
}) {
  const { t, failure } = useAgentText();
  const locale = useLocale();
  const keys = useRequestKeys();
  const state = authorityState(a);
  const [runOpen, setRunOpen] = useState(false);
  const [order, setOrder] = useState(a.orderIds[0] ?? "");
  const [goal, setGoal] = useState("");
  const [run, setRun] = useState<AgentRun | null>(null);
  const [err, setErr] = useState("");
  const [starting, setStarting] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Follow the started run until it settles (files processing included).
  useEffect(() => {
    if (!run || !RUN_ACTIVE.has(run.status)) return;
    const timer = setTimeout(() => {
      void getAgentRun(run.id).then((r) => alive.current && setRun(r)).catch(() => undefined);
    }, run.status === "waiting_lawyer" || run.status === "waiting_client" ? 15_000 : 4000);
    return () => clearTimeout(timer);
  }, [run]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!order || starting) return;
    // The grant is part of the request: a retry never swaps it.
    const sig = JSON.stringify([a.id, order, goal.trim()]);
    setStarting(true);
    setErr("");
    try {
      setRun(await startAgentRun({ orderId: order, goal: goal.trim(), authorityId: a.id, key: keys.keyFor(sig) }));
      keys.done(sig);
    } catch (x) {
      if (x instanceof ApiError && x.status >= 400 && x.status < 500) keys.done(sig);
      setErr(failure(x));
    } finally {
      setStarting(false);
    }
  }

  const runNote = run
    ? run.errorCode
      ? code(run.errorCode)
      : run.status === "waiting_lawyer" && run.waitingKind
        ? (t.has(`waiting.${run.waitingKind}`) ? t(`waiting.${run.waitingKind}`) : t("waiting.other"))
        : ""
    : "";

  return (
    <li className="agc-wf">
      <div className="agc-wf__h">
        <b>{a.title || t("au.untitled")}</b>
        {statusPill(state)}
      </div>
      <div className="agc-meta">
        <span><IconClock aria-hidden="true" />{t("au.until", { date: a.expiresAt ? shortDateTime(a.expiresAt, locale) : "—" })}</span>
        <span>{t("au.cap", { n: a.maxToolCalls })}</span>
      </div>
      <div className="agc-meta">
        {a.orderIds.map((o) => <span className="agc-code" key={o}>{label(o).code}</span>)}
      </div>
      <p className="agc-hint">{t("au.toolsList", { list: a.allowedTools.map(toolName).join(", ") || "—" })}</p>
      {run ? (
        <div className="agc-item">
          <div className="agc-item__m">
            <b>{t("au.runOf", { order: label(run.orderId || order).code })}</b>
            {runNote ? <small className={run.errorCode && toneOfCode(run.errorCode) === "stop" ? "is-stop" : "is-wait"}>{runNote}</small> : null}
            {run.summary ? <small>{run.summary}</small> : null}
          </div>
          <div className="agc-item__r">{run.errorCode && toneOfCode(run.errorCode) === "stop" && run.status !== "failed" ? <Pill tone="stop">{t("status.blocked")}</Pill> : statusPill(run.status)}</div>
        </div>
      ) : null}
      {runOpen && state === "active" ? (
        <form className="agc-form" onSubmit={start}>
          <div className="agc-field" role="radiogroup" aria-labelledby={`agc-run-o-${a.id}`}>
            <span className="agc-lbl" id={`agc-run-o-${a.id}`}>{t("au.runOrder")}</span>
            <div className="agc-picks">
              {a.orderIds.map((o) => (
                <button type="button" role="radio" key={o} className="agc-pick" aria-checked={order === o} onClick={() => setOrder(o)}>
                  <OrderChip code={label(o).code} title={label(o).title} />
                </button>
              ))}
            </div>
          </div>
          <div className="agc-field">
            <label className="agc-lbl" htmlFor={`agc-run-${a.id}`}>{t("wf.goal")}</label>
            <input id={`agc-run-${a.id}`} className="agc-in" maxLength={2000} value={goal} placeholder={t("au.runGoalPh")} onChange={(e) => setGoal(e.target.value)} />
          </div>
          {err ? <p className="agc-alert" role="alert">{err}</p> : null}
          <div className="agc-acts">
            <button className="btn btn--pri btn--sm" type="submit" disabled={starting || !order}><IconPlay />{t("au.runStart")}</button>
            <button className="btn btn--line btn--sm" type="button" onClick={() => setRunOpen(false)}>{t("back")}</button>
          </div>
        </form>
      ) : null}
      {state === "active" ? (
        <div className="agc-acts">
          {!runOpen ? <button type="button" className="btn btn--line btn--sm" onClick={() => setRunOpen(true)}><IconPlay />{t("au.run")}</button> : null}
          <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={onRevoke}><IconClose />{t("au.revoke")}</button>
        </div>
      ) : null}
    </li>
  );
}
