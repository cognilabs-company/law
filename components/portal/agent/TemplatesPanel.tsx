"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError, errorCode, isConflict } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import DatePicker from "@/components/DatePicker";
import TimePicker from "@/components/TimePicker";
import Select from "@/components/Select";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconPlus, IconPlay, IconClock, IconClose, IconCalendar } from "@/components/icons";
import {
  listWorkflowTemplates,
  runWorkflowTemplate,
  saveWorkflowTemplate,
  scheduleWorkflowTemplate,
  stopWorkflowTemplateSchedule,
  WORKFLOW_PAGE,
  type Cadence,
  type Dependencies,
  type ExecutionPolicy,
  type WorkflowTemplate,
} from "@/lib/services/agentWorkflows";
import { SCHEDULE_MAX_DAYS, dependencyProblems, pruneDependencies, SCHEDULE_MAX_RUNS, scheduleProblems, zoneOffsetMinutes, zonedTime } from "@/lib/agentControls/rules";
import { FlowFields, OrderPicker, arrowKeys, useAgentOrders, useAgentText, useRequestKeys } from "./shared";

const MAX_ORDERS = 10;
const DEFAULT_ZONE = "Asia/Tashkent";

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// "UTC+05:00" for a zone right now.
function offsetLabel(zone: string): string {
  try {
    const m = zoneOffsetMinutes(Date.now(), zone);
    const a = Math.abs(m);
    return `UTC${m < 0 ? "-" : "+"}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  } catch {
    return "";
  }
}

// A zone in words: "Toshkent (UTC+05:00)", not its technical id.
function useZoneLabel() {
  const { t } = useAgentText();
  return (zone: string) => {
    const city = zone === DEFAULT_ZONE ? t("tp.tashkent") : (zone.split("/").pop() ?? zone).replace(/_/g, " ");
    const off = offsetLabel(zone);
    return off ? `${city} (${off})` : city;
  };
}

// Saved commands (workflow templates): a goal over fixed orders, started by
// hand or on a bounded daily/weekly schedule in an explicit time zone. A
// schedule never grants anything — approvals are still asked for each
// external action — and stopping it leaves started workflows alone.
export default function TemplatesPanel({ onAvailability, onStarted, onShowWorkflows }: { onAvailability?: (on: boolean) => void; onStarted?: () => void; onShowWorkflows?: () => void }) {
  const { t, failure } = useAgentText();
  const locale = useLocale();
  const orders = useAgentOrders();
  const keys = useRequestKeys();
  const [items, setItems] = useState<WorkflowTemplate[]>();
  const [hidden, setHidden] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  const [open, setOpen] = useState(false);
  const [tried, setTried] = useState(false);
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [policy, setPolicy] = useState<ExecutionPolicy>("serial");
  const [deps, setDeps] = useState<Dependencies>({});
  const [scheduling, setScheduling] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [runStarted, setRunStarted] = useState(false);
  const zoneLabel = useZoneLabel();

  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    listWorkflowTemplates(signal)
      .then((list) => {
        if (signal.aborted) return;
        setItems(list.items);
        setHasMore(list.hasMore);
        setLoadFailed(false);
        onAvailability?.(true);
      })
      .catch((e) => {
        if (signal.aborted) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
          setHidden(true);
          onAvailability?.(false);
          return;
        }
        setLoadFailed(true);
      });
    return () => controller.abort();
  }, [version, onAvailability]);

  const { need } = orders;
  useEffect(() => {
    if (items) need(items.flatMap((x) => x.orderIds));
  }, [items, need]);

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const offset = Math.ceil((items?.length ?? 0) / WORKFLOW_PAGE) * WORKFLOW_PAGE;
      const page = await listWorkflowTemplates(undefined, offset);
      setItems((list) => [...(list ?? []), ...page.items.filter((x) => !(list ?? []).some((y) => y.id === x.id))]);
      setHasMore(page.hasMore);
    } catch (e) {
      setProblem(failure(e));
    } finally {
      setLoadingMore(false);
    }
  }

  async function act(signature: string | null, work: (key: string) => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setProblem("");
    setNotice("");
    setRunStarted(false);
    const key = signature ? keys.keyFor(signature) : "";
    try {
      await work(key);
      if (signature) keys.done(signature);
    } catch (e) {
      // A refused request will not succeed with the same key; a lost answer
      // keeps it, so sending again cannot start a second workflow.
      if (signature && e instanceof ApiError && e.status >= 400 && e.status < 500) keys.done(signature);
      setProblem(isConflict(e) && !errorCode(e) ? t("codes.request_conflict") : failure(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const draftProblems = [
    ...(title.trim() ? [] : ["title"]),
    ...(goal.trim() ? [] : ["goal"]),
    ...(picked.length >= 1 && picked.length <= MAX_ORDERS ? [] : ["orders"]),
  ];
  const flowProblems = dependencyProblems(picked, deps);
  const show = (k: string) => tried && draftProblems.includes(k);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (draftProblems.length || flowProblems.length) return;
    const body = { title: title.trim(), orderIds: picked, goal: goal.trim(), policy, dependencies: pruneDependencies(picked, deps) };
    void act(JSON.stringify(["tpl", body]), async (key) => {
      const saved = await saveWorkflowTemplate({ ...body, key });
      setItems((list) => [saved, ...(list ?? []).filter((x) => x.id !== saved.id)]);
      setOpen(false);
      setTried(false);
      setTitle("");
      setGoal("");
      setPicked([]);
      setPolicy("serial");
      setDeps({});
      setNotice(t("tp.saved"));
    });
  }

  async function stop(tp: WorkflowTemplate) {
    const ok = await confirmDialog({ tone: "danger", title: t("tp.stopTitle"), text: t("tp.stopText"), confirmLabel: t("tp.stop"), cancelLabel: t("back") });
    if (!ok) return;
    await act(null, async () => {
      await stopWorkflowTemplateSchedule(tp.id);
      setItems((list) => list?.map((x) => (x.id === tp.id ? { ...x, schedule: null } : x)));
      setNotice(t("tp.stopped"));
    });
  }

  if (hidden) return null;
  const lab = (id: string) => orders.labelOf(id);

  return (
    <section className="lx-card agc-card" id="agc-templates" aria-labelledby="agc-tp-h">
      <header className="lxs-h">
        <span className="lxs-h__ic" aria-hidden="true"><IconClock /></span>
        <div className="lxs-h__t">
          <h2 id="agc-tp-h">{t("tp.title")}</h2>
          <small>{t("tp.lead")}</small>
        </div>
        {items && !open ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => setOpen(true)}>
            <IconPlus />{t("tp.new")}
          </button>
        ) : null}
      </header>
      {problem ? <p className="agc-alert" role="alert">{problem}</p> : null}
      {notice ? (
        <div className="agc-ok" role="status">
          <span>{notice}</span>
          {runStarted && onShowWorkflows ? <button type="button" className="btn btn--line btn--sm" onClick={onShowWorkflows}>{t("tp.openWorkflows")}</button> : null}
        </div>
      ) : null}

      {open ? (
        <form className="agc-form" onSubmit={submit} noValidate>
          <div className="agc-field">
            <label className="agc-lbl" htmlFor="agc-tp-title">{t("tp.name")}</label>
            <input id="agc-tp-title" className="agc-in" maxLength={200} value={title} disabled={busy} placeholder={t("tp.namePh")} onChange={(e) => setTitle(e.target.value)} aria-invalid={show("title")} />
            {show("title") ? <p className="agc-hint is-err">{t("tp.problem.title")}</p> : null}
          </div>
          <div className="agc-field">
            <label className="agc-lbl" htmlFor="agc-tp-goal">{t("tp.goal")}</label>
            <textarea id="agc-tp-goal" className="agc-ta" maxLength={2000} value={goal} disabled={busy} placeholder={t("tp.goalPh")} onChange={(e) => setGoal(e.target.value)} aria-invalid={show("goal")} />
            {show("goal") ? <p className="agc-hint is-err">{t("tp.problem.goal")}</p> : null}
          </div>
          <OrderPicker
            label={t("tp.orders", { count: picked.length, max: MAX_ORDERS })}
            max={MAX_ORDERS}
            value={picked}
            disabled={busy}
            error={show("orders") ? t("tp.problem.orders") : ""}
            onToggle={(id) => {
              const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
              setPicked(next);
              setDeps((d) => pruneDependencies(next, d));
            }}
          />
          <FlowFields selected={picked} policy={policy} deps={deps} onPolicy={setPolicy} onDeps={(d) => setDeps(pruneDependencies(picked, d))} disabled={busy} />
          {flowProblems.length ? <p className="agc-alert" role="alert">{t(`wf.problem.${flowProblems[0].kind}`)}</p> : null}
          <div className="agc-acts">
            <button className="btn btn--pri" type="submit" disabled={busy}>{busy ? t("sending") : t("tp.save")}</button>
            <button className="btn btn--line" type="button" disabled={busy} onClick={() => { setOpen(false); setTried(false); }}>{t("back")}</button>
          </div>
        </form>
      ) : null}

      {items ? (
        items.length ? (
          <ul className="agc-list" aria-label={t("tp.title")}>
            {items.map((tp) => (
              <li className="agc-wf" key={tp.id}>
                <div className="agc-wf__h">
                  <b>{tp.title || t("tp.untitled")}</b>
                </div>
                {tp.goal ? <p className="agc-goal">{tp.goal}</p> : null}
                <div className="agc-meta">
                  {tp.orderIds.length > 1 ? <span>{t(`wf.policies.${tp.policy}`)}</span> : null}
                  <span>{t("tp.ordersList", { list: tp.orderIds.map((o) => lab(o).code).join(", ") || "—" })}</span>
                  {tp.schedule ? (
                    <>
                      <span><IconCalendar aria-hidden="true" />{t(`tp.cadences.${tp.schedule.cadence}`)}</span>
                      {tp.schedule.nextAt ? <span><IconClock aria-hidden="true" />{t("tp.next", { date: shortDateTime(tp.schedule.nextAt, locale) })}</span> : null}
                      {tp.schedule.maxRuns ? <span>{t("tp.runsDone", { done: tp.schedule.runsCount, max: tp.schedule.maxRuns })}</span> : null}
                      {tp.schedule.timezone ? <span>{zoneLabel(tp.schedule.timezone)}</span> : null}
                    </>
                  ) : (
                    <span>{t("tp.noSchedule")}</span>
                  )}
                </div>
                <div className="agc-acts">
                  <button
                    type="button"
                    className="btn btn--pri btn--sm"
                    disabled={busy}
                    onClick={() => void act(`run:${tp.id}`, async (key) => {
                      await runWorkflowTemplate(tp.id, key);
                      setNotice(t("tp.started"));
                      setRunStarted(true);
                      onStarted?.();
                    })}
                  >
                    <IconPlay />{t("tp.run")}
                  </button>
                  {tp.schedule ? (
                    <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void stop(tp)}><IconClose />{t("tp.stop")}</button>
                  ) : (
                    <button type="button" className="btn btn--line btn--sm" aria-expanded={scheduling === tp.id} disabled={busy} onClick={() => setScheduling((s) => (s === tp.id ? "" : tp.id))}>
                      <IconCalendar />{t("tp.schedule")}
                    </button>
                  )}
                </div>
                {scheduling === tp.id && !tp.schedule ? (
                  <ScheduleForm
                    busy={busy}
                    onCancel={() => setScheduling("")}
                    onSave={(input) =>
                      void act(JSON.stringify(["sched", tp.id, input]), async (key) => {
                        await scheduleWorkflowTemplate(tp.id, { ...input, key });
                        setScheduling("");
                        setNotice(t("tp.scheduled"));
                        reload();
                      })
                    }
                  />
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          open ? null : <EmptyState icon={<IconClock />} title={t("tp.empty")} text={t("tp.emptyText")} action={{ label: t("tp.new"), onClick: () => setOpen(true) }} />
        )
      ) : loadFailed ? (
        <ErrorState title={t("listFailed")} onRetry={() => { setLoadFailed(false); reload(); }} />
      ) : (
        <Skeleton rows={2} height={110} label={t("loading")} />
      )}
      {items && hasMore ? (
        <button type="button" className="btn btn--line btn--sm agc-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? t("loading") : t("more")}</button>
      ) : null}
    </section>
  );
}

type ScheduleValue = { firstAt: string; timezone: string; cadence: Cadence; maxRuns: number };

function ScheduleForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (v: ScheduleValue) => void; onCancel: () => void }) {
  const { t } = useAgentText();
  const locale = useLocale();
  const zoneLabel = useZoneLabel();
  const [opened] = useState(() => Date.now());
  const [day, setDay] = useState(() => dayOf(new Date(opened + 86_400_000)));
  const [time, setTime] = useState("09:00");
  const [zone, setZone] = useState(DEFAULT_ZONE);
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const [runs, setRuns] = useState("4");
  const [tried, setTried] = useState(false);

  // Tashkent first; the browser's own zone too when it differs. The zone is
  // always chosen explicitly and sent with the time's offset.
  const zoneIds = useMemo(() => {
    let own = "";
    try {
      own = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch {
      own = "";
    }
    return [...new Set([DEFAULT_ZONE, own].filter(Boolean))];
  }, []);

  const maxRuns = Number(runs);
  const problems = scheduleProblems({ date: day, time, timeZone: zone, maxRuns });
  const show = (k: string) => tried && problems.includes(k as never);
  const first = zonedTime(day, time, zone);

  return (
    <form
      className="agc-form agc-sched"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (problems.length || !first.iso) return;
        onSave({ firstAt: first.iso, timezone: zone, cadence, maxRuns });
      }}
    >
      <div className="agc-sched__when">
        <div className="agc-field">
          <span className="agc-lbl">{t("tp.first")}</span>
          <div className="agc-row2">
            <DatePicker value={day} onChange={setDay} placeholder={t("tp.day")} ariaLabel={t("tp.day")} min={dayOf(new Date(opened))} max={dayOf(new Date(opened + SCHEDULE_MAX_DAYS * 86_400_000))} />
            <TimePicker value={time} onChange={setTime} placeholder={t("tp.time")} ariaLabel={t("tp.time")} step={15} />
          </div>
          {show("time") || show("past") || show("far") ? (
            <p className="agc-hint is-err">{t(`tp.schedProblem.${show("time") ? "time" : show("past") ? "past" : "far"}`)}</p>
          ) : null}
        </div>
        <div className="agc-field">
          <span className="agc-lbl">{t("tp.zone")}</span>
          <Select value={zone} onChange={setZone} options={zoneIds.map((z) => ({ value: z, label: zoneLabel(z) }))} ariaLabel={t("tp.zone")} />
          {show("zone") ? <p className="agc-hint is-err">{t("tp.schedProblem.zone")}</p> : null}
        </div>
      </div>
      <div className="agc-field">
        <span className="agc-lbl" id="agc-tp-cad">{t("tp.cadence")}</span>
        <div className="agc-policy" role="radiogroup" aria-labelledby="agc-tp-cad" onKeyDown={arrowKeys}>
          {(["daily", "weekly"] as const).map((c) => (
            <button type="button" role="radio" key={c} aria-checked={cadence === c} tabIndex={cadence === c ? 0 : -1} disabled={busy} onClick={() => setCadence(c)}>
              <b>{t(`tp.cadences.${c}`)}</b>
              <small>{t(`tp.cadences.${c}Hint`)}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="agc-field agc-runs">
        <label className="agc-lbl" htmlFor="agc-tp-runs">{t("tp.runs")}</label>
        <input id="agc-tp-runs" className="agc-in" type="number" inputMode="numeric" min={1} max={SCHEDULE_MAX_RUNS} value={runs} onChange={(e) => setRuns(e.target.value)} aria-invalid={show("runs")} />
        <p className={`agc-hint${show("runs") ? " is-err" : ""}`}>{show("runs") ? t("tp.schedProblem.runs") : t("tp.runsHint", { max: SCHEDULE_MAX_RUNS })}</p>
      </div>
      <div className="agc-sum" aria-live="polite">
        <span>
          {t("tp.summary", {
            date: Number.isFinite(first.ms) ? shortDateTime(`${day}T${time}:00`, locale) : "—",
            zone: zoneLabel(zone),
            cadence: t(`tp.cadences.${cadence}`).toLowerCase(),
            n: Number.isFinite(maxRuns) ? maxRuns : 0,
          })}
        </span>
      </div>
      <p className="agc-note">{t("tp.note")}</p>
      <div className="agc-acts">
        <button className="btn btn--pri" type="submit" disabled={busy}>{busy ? t("sending") : t("tp.saveSchedule")}</button>
        <button className="btn btn--line" type="button" disabled={busy} onClick={onCancel}>{t("back")}</button>
      </div>
    </form>
  );
}
