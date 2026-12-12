"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError, errorCode, isConflict } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconLayers, IconRefresh, IconPause, IconPlay, IconClose, IconClock, IconAlert, IconShieldCheck } from "@/components/icons";
import {
  changeAgentWorkflow,
  getAgentWorkflow,
  listAgentWorkflows,
  WORKFLOW_PAGE,
  retryAgentWorkflowOrder,
  startAgentWorkflow,
  type AgentWorkflow,
  type AgentWorkflowItem,
  type Dependencies,
  type ExecutionPolicy,
} from "@/lib/services/agentWorkflows";
import { getAgentRun, getRunAuthority, type RunAuthority } from "@/lib/services/agentControls";
import {
  afterWorkflowError,
  canRetryItem,
  dependencyProblems,
  failedPrerequisites,
  pruneDependencies,
  RETRY_MAX_ATTEMPTS,
  toneOfCode,
  workflowActions,
  wouldCycle,
} from "@/lib/agentControls/rules";
import ApprovalReview from "./ApprovalReview";
import { OrderChip, Pill, useAgentText, useRequestKeys, useSellerOrders } from "./shared";

const MAX_ORDERS = 10;
const POLL_MS = 7000;
const RUN_CHECK_MS = 30_000;

// Durable agent workflows: pick owned orders, say the goal, choose whether
// they run one after another (serial, the default) or independently, and
// which order must wait for which. Progress keeps every waiting, blocked and
// stopped state visible — a denial or a failed prerequisite never reads as
// done.
export default function WorkflowsPanel({ onAvailability }: { onAvailability?: (on: boolean) => void }) {
  const { t, code, failure, statusPill } = useAgentText();
  const locale = useLocale();
  const orders = useSellerOrders();
  const keys = useRequestKeys();
  // The first page (polled) and older pages loaded on request (has_more).
  const [items, setItems] = useState<AgentWorkflow[]>();
  const [older, setOlder] = useState<AgentWorkflow[]>([]);
  const [firstHasMore, setFirstHasMore] = useState(false);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Orders whose retry the server refused as possibly repeating an effect:
  // never offered again here (`${workflowId}:${orderId}`).
  const [manual, setManual] = useState<Set<string>>(() => new Set());
  const [approvalOpen, setApprovalOpen] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [goal, setGoal] = useState("");
  const [policy, setPolicy] = useState<ExecutionPolicy>("serial");
  const [deps, setDeps] = useState<Dependencies>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [hidden, setHidden] = useState(false);
  const pending = useRef(false);
  // Why waiting runs wait (file processing / approval / question), read from
  // the run when the workflow item does not say it.
  const [waits, setWaits] = useState<Record<string, string>>({});
  const checked = useRef(new Map<string, number>());
  const [authority, setAuthority] = useState<Record<string, RunAuthority | "loading" | "error">>({});

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function refresh() {
      try {
        const page = await listAgentWorkflows({}, controller.signal);
        if (controller.signal.aborted) return;
        onAvailability?.(true);
        if (!pending.current) {
          setItems(page.items);
          setFirstHasMore(page.hasMore);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
          setHidden(true);
          onAvailability?.(false);
          return;
        }
        // Signed out: say so and stop asking until the page is opened again.
        if (error instanceof ApiError && error.status === 401) {
          setProblem(t("codes.signin"));
          return;
        }
        setProblem(t("loadFailed"));
      }
      timer = setTimeout(() => void refresh(), POLL_MS);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [onAvailability, t]);

  // A waiting run whose reason the item does not carry: read it from the
  // run, at most every 30 s per run (the run API allows 30 reads a minute).
  useEffect(() => {
    if (!items) return;
    const now = Date.now();
    const due = [...items, ...older]
      .flatMap((w) => w.items)
      .filter((i) => i.runId && !i.waitingKind && i.status === "waiting_lawyer")
      .filter((i) => now - (checked.current.get(i.runId) ?? 0) > RUN_CHECK_MS)
      .slice(0, 10);
    for (const i of due) {
      checked.current.set(i.runId, now);
      void getAgentRun(i.runId)
        .then((run) => setWaits((w) => (w[i.runId] === run.waitingKind ? w : { ...w, [i.runId]: run.waitingKind })))
        .catch(() => undefined);
    }
  }, [items, older]);

  // `about` names the workflow (and order) a refusal concerns, so a stale
  // state is re-read and a risky retry is never offered again.
  async function update(work: () => Promise<void>, about?: { workflowId: string; orderId?: string }) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (e) {
      const c = errorCode(e);
      setProblem(isConflict(e) && !c ? t("codes.request_conflict") : failure(e));
      const next = afterWorkflowError(c);
      if (next === "manual" && about?.orderId) setManual((m) => new Set(m).add(`${about.workflowId}:${about.orderId}`));
      if (next === "reselect") {
        setSelected([]);
        setDeps({});
      }
      if ((next === "refresh" || next === "manual") && about) {
        await getAgentWorkflow(about.workflowId).then(replace).catch(() => undefined);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function replace(workflow: AgentWorkflow) {
    if (older.some((w) => w.id === workflow.id)) {
      setOlder((list) => list.map((w) => (w.id === workflow.id ? workflow : w)));
      return;
    }
    setItems((previous) => {
      const list = previous ?? [];
      return list.some((w) => w.id === workflow.id) ? list.map((w) => (w.id === workflow.id ? workflow : w)) : [workflow, ...list];
    });
  }

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listAgentWorkflows({ offset: WORKFLOW_PAGE + older.length });
      setOlder((list) => [...list, ...page.items.filter((w) => !list.some((x) => x.id === w.id))]);
      setOlderHasMore(page.hasMore);
    } catch (e) {
      setProblem(failure(e));
    } finally {
      setLoadingMore(false);
    }
  }

  async function keyed(signature: string, perform: (key: string) => Promise<AgentWorkflow>, about?: { workflowId: string; orderId?: string }) {
    await update(async () => {
      const key = keys.keyFor(signature);
      try {
        replace(await perform(key));
        keys.done(signature);
      } catch (e) {
        // A refused request will not succeed with the same key.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) keys.done(signature);
        throw e;
      }
    }, about);
  }

  function toggleOrder(id: string) {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    setSelected(next);
    setDeps((d) => pruneDependencies(next, d));
  }

  function toggleDep(order: string, prereq: string) {
    setDeps((d) => {
      const cur = d[order] ?? [];
      const list = cur.includes(prereq) ? cur.filter((x) => x !== prereq) : [...cur, prereq];
      return pruneDependencies(selected, { ...d, [order]: list });
    });
  }

  async function change(w: AgentWorkflow, action: "pause" | "resume" | "cancel") {
    if (action === "cancel") {
      const ok = await confirmDialog({ tone: "danger", title: t("wf.cancelTitle"), text: t("wf.cancelText"), confirmLabel: t("wf.cancel"), cancelLabel: t("back") });
      if (!ok) return;
    }
    await update(async () => replace(await changeAgentWorkflow(w.id, action)), { workflowId: w.id });
  }

  if (hidden) return null;
  const shown = items ? [...items, ...older.filter((w) => !items.some((x) => x.id === w.id))] : undefined;
  const hasMore = olderHasMore ?? firstHasMore;
  const problems = dependencyProblems(selected, deps);
  const text = goal.trim();
  const label = (id: string) => orders.labelOf(id);

  const itemNote = (w: AgentWorkflow, i: AgentWorkflowItem): { text: string; tone: "stop" | "wait" | "" } => {
    if (manual.has(`${w.id}:${i.orderId}`)) return { text: t("wf.manualReview"), tone: "stop" };
    if (i.error === "dependency_failed") {
      const bad = failedPrerequisites(w.dependencies, w.items, i.orderId);
      return { text: bad.length ? t("wf.retryFirst", { orders: bad.map((b) => label(b).code).join(", ") }) : code(i.error), tone: "stop" };
    }
    if (i.error === "dependency_waiting") {
      const pre = (w.dependencies[i.orderId] ?? []).map((p) => label(p).code).join(", ");
      return { text: pre ? t("wf.waitsFor", { orders: pre }) : code(i.error), tone: "wait" };
    }
    if (i.error) return { text: code(i.error), tone: toneOfCode(i.error) === "wait" ? "wait" : "stop" };
    const kind = i.waitingKind || waits[i.runId] || "";
    if (i.status === "waiting_lawyer" && i.question) return { text: t("wf.question", { text: i.question }), tone: "wait" };
    if (i.status === "waiting_lawyer" && kind) return { text: t.has(`waiting.${kind}`) ? t(`waiting.${kind}`) : t("waiting.other"), tone: "wait" };
    if (i.status === "waiting_client") return { text: t("waiting.client_reply"), tone: "wait" };
    return { text: "", tone: "" };
  };

  async function loadAuthority(runId: string) {
    if (authority[runId] && authority[runId] !== "error") {
      setAuthority((a) => {
        const next = { ...a };
        delete next[runId];
        return next;
      });
      return;
    }
    setAuthority((a) => ({ ...a, [runId]: "loading" }));
    try {
      const got = await getRunAuthority(runId);
      setAuthority((a) => ({ ...a, [runId]: got }));
    } catch {
      setAuthority((a) => ({ ...a, [runId]: "error" }));
    }
  }

  return (
    <section className="lx-card agc-card" id="agc-workflows" aria-labelledby="agc-wf-h">
      <header className="lxs-h">
        <span className="lxs-h__ic" aria-hidden="true"><IconLayers /></span>
        <div className="lxs-h__t">
          <h2 id="agc-wf-h">{t("wf.title")}</h2>
          <small>{t("wf.lead")}</small>
        </div>
      </header>
      {problem ? <p className="agc-alert" role="alert">{problem}</p> : null}
      {items ? (
        <>
          <form
            className="agc-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!text || !selected.length || problems.length) return;
              const clean = pruneDependencies(selected, deps);
              void keyed(JSON.stringify([selected, text, policy, clean]), async (key) => {
                const workflow = await startAgentWorkflow({ orderIds: selected, goal: text, key, policy, dependencies: clean });
                setSelected([]);
                setGoal("");
                setDeps({});
                setPolicy("serial");
                return workflow;
              });
            }}
          >
            <div className="agc-field">
              <label className="agc-lbl" htmlFor="agc-wf-goal">{t("wf.goal")}</label>
              <textarea id="agc-wf-goal" className="agc-ta" required maxLength={2000} value={goal} disabled={busy} placeholder={t("wf.goalPh")} onChange={(event) => setGoal(event.target.value)} />
            </div>
            <fieldset className="agc-field" disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="agc-lbl">{t("wf.orders", { count: selected.length, max: MAX_ORDERS })}</legend>
              <div className="agc-picks">
                {orders.orders.map((order) => (
                  <button
                    type="button"
                    className="agc-pick"
                    key={order.id}
                    aria-pressed={selected.includes(order.id)}
                    disabled={selected.length >= MAX_ORDERS && !selected.includes(order.id)}
                    onClick={() => toggleOrder(order.id)}
                  >
                    <OrderChip code={order.workId || order.id} title={order.serviceTitle} />
                  </button>
                ))}
              </div>
              {orders.failed ? <p className="agc-hint">{t("ordersFailed")}</p> : null}
              {!orders.orders.length && !orders.loading && !orders.failed ? <p className="agc-hint">{t("noOrders")}</p> : null}
              {orders.more ? (
                <button type="button" className="btn btn--line btn--sm agc-more" disabled={orders.loading} onClick={() => void orders.load()}>
                  {orders.loading ? t("loading") : t("moreOrders")}
                </button>
              ) : null}
            </fieldset>

            <div className="agc-field">
              <span className="agc-lbl" id="agc-wf-pol">{t("wf.policy")}</span>
              <div className="agc-policy" role="radiogroup" aria-labelledby="agc-wf-pol">
                {(["serial", "independent"] as const).map((p) => (
                  <button type="button" role="radio" key={p} aria-checked={policy === p} disabled={busy} onClick={() => setPolicy(p)}>
                    <b>{t(`wf.policies.${p}`)}</b>
                    <small>{t(`wf.policies.${p}Hint`)}</small>
                  </button>
                ))}
              </div>
            </div>

            {selected.length >= 2 ? (
              <div className="agc-field">
                <span className="agc-lbl">{t("wf.deps")}</span>
                <p className="agc-hint">{t("wf.depsHint")}</p>
                <div className="agc-deps">
                  {selected.map((order) => (
                    <div className="agc-dep" key={order}>
                      <b>{t("wf.depWaits", { order: label(order).code })}</b>
                      <div className="agc-picks">
                        {selected.filter((p) => p !== order).map((p) => {
                          const on = (deps[order] ?? []).includes(p);
                          return (
                            <button
                              type="button"
                              className="agc-pick"
                              key={p}
                              aria-pressed={on}
                              disabled={busy || (!on && wouldCycle(deps, order, p))}
                              onClick={() => toggleDep(order, p)}
                            >
                              <b>{label(p).code}</b>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {problems.length ? <p className="agc-alert" role="alert">{t(`wf.problem.${problems[0].kind}`)}</p> : null}
            <div className="agc-acts">
              <button className="btn btn--pri" type="submit" disabled={busy || !selected.length || !text || !!problems.length}>{t("wf.start")}</button>
              <p className="agc-hint">{t("wf.startHint")} {t("wf.limits")}</p>
            </div>
          </form>

          {shown && shown.length ? (
            <ul className="agc-list" aria-label={t("wf.listTitle")}>
              {shown.map((w) => {
                const acts = workflowActions(w.status);
                return (
                <li className="agc-wf" key={w.id}>
                  <div className="agc-wf__h">
                    <b>{w.goal || t("wf.noGoal")}</b>
                    {statusPill(w.status)}
                  </div>
                  <div className="agc-meta">
                    <span>{t(`wf.policies.${w.policy}`)}</span>
                    {w.total > 0 ? <Pill tone={w.completedCount >= w.total ? "ok" : "info"}>{t("wf.progress", { done: w.completedCount, total: w.total })}</Pill> : null}
                    {w.createdAt ? <span><IconClock aria-hidden="true" />{shortDateTime(w.createdAt, locale)}</span> : null}
                    {w.waitingCount ? <Pill tone="wait">{t("wf.waitingCount", { n: w.waitingCount })}</Pill> : null}
                    {w.blockedCount ? <Pill tone="stop">{t("wf.blockedCount", { n: w.blockedCount })}</Pill> : null}
                    {w.failedCount ? <Pill tone="stop">{t("wf.failedCount", { n: w.failedCount })}</Pill> : null}
                  </div>
                  <ul className="agc-items">
                    {w.items.map((i) => {
                      const note = itemNote(w, i);
                      const lab = label(i.orderId);
                      const badPre = failedPrerequisites(w.dependencies, w.items, i.orderId);
                      const canRetry = canRetryItem(w.status, i, manual.has(`${w.id}:${i.orderId}`)) && !badPre.length;
                      const spent = i.status === "failed" && i.attempt >= RETRY_MAX_ATTEMPTS;
                      const auth = i.runId ? authority[i.runId] : undefined;
                      return (
                        <li className="agc-item" key={i.orderId}>
                          <div className="agc-item__m">
                            <b><code>{lab.code}</code>{lab.title ? ` ${lab.title}` : ""}</b>
                            {note.text ? <small className={note.tone ? `is-${note.tone}` : ""}>{note.tone === "stop" ? <IconAlert aria-hidden="true" /> : null}{note.text}</small> : null}
                            {i.attempt > 1 || spent ? <small>{spent ? t("wf.attemptsUsed") : t("wf.attempt", { n: i.attempt })}</small> : null}
                            {auth === "loading" ? <small>{t("loading")}</small> : null}
                            {auth === "error" ? <small className="is-stop">{t("wf.authorityFailed")}</small> : null}
                            {auth && typeof auth === "object" ? (
                              <small>{auth.authority ? t("wf.authorityBound", { title: auth.authority.title || t("au.untitled"), date: auth.authority.expiresAt ? shortDateTime(auth.authority.expiresAt, locale) : "—" }) : t("wf.authorityLegacy")}</small>
                            ) : null}
                          </div>
                          <div className="agc-item__r">
                            {i.error && toneOfCode(i.error) === "stop" && i.status !== "failed" ? <Pill tone="stop">{t("status.blocked")}</Pill> : statusPill(i.status)}
                            {i.runId ? (
                              <button type="button" className="btn btn--line btn--sm" aria-expanded={!!auth && auth !== "error"} onClick={() => void loadAuthority(i.runId)}>
                                <IconShieldCheck />{t("wf.authority")}
                              </button>
                            ) : null}
                            {i.status === "waiting_lawyer" && i.approvalId ? (
                              <button type="button" className="btn btn--pri btn--sm" aria-expanded={approvalOpen === i.approvalId} onClick={() => setApprovalOpen((a) => (a === i.approvalId ? "" : i.approvalId))}>
                                {t("wf.reviewApproval")}
                              </button>
                            ) : null}
                            {canRetry ? (
                              <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void keyed(`${w.id}:${i.orderId}:${i.attempt}`, (key) => retryAgentWorkflowOrder(w.id, i.orderId, key), { workflowId: w.id, orderId: i.orderId })}>
                                <IconRefresh />{t("wf.retry")}
                              </button>
                            ) : null}
                          </div>
                          {i.approvalId && approvalOpen === i.approvalId ? (
                            <ApprovalReview id={i.approvalId} onDecided={() => void getAgentWorkflow(w.id).then(replace).catch(() => undefined)} />
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {w.status === "cancelling" ? <p className="agc-hint" role="status">{t("wf.cancellingHint")}</p> : null}
                  {acts.pause || acts.resume || acts.cancel ? (
                    <div className="agc-acts">
                      {acts.pause ? (
                        <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void change(w, "pause")}><IconPause />{t("wf.pause")}</button>
                      ) : null}
                      {acts.resume ? (
                        <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void change(w, "resume")}><IconPlay />{t("wf.resume")}</button>
                      ) : null}
                      {acts.cancel ? (
                        <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void change(w, "cancel")}><IconClose />{t("wf.cancel")}</button>
                      ) : null}
                      {acts.pause ? <p className="agc-hint">{t("wf.pauseHint")}</p> : null}
                      {w.status === "attention" ? <p className="agc-hint">{t("wf.attentionHint")}</p> : null}
                    </div>
                  ) : null}
                </li>
                );
              })}
            </ul>
          ) : (
            <p className="agc-hint">{t("wf.empty")}</p>
          )}
          {hasMore ? (
            <button type="button" className="btn btn--line btn--sm agc-more" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? t("loading") : t("more")}
            </button>
          ) : null}
        </>
      ) : !problem ? (
        <p className="agc-hint" role="status">{t("loading")}</p>
      ) : null}
    </section>
  );
}
