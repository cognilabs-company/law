"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError, errorCode, isConflict } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import DatePicker from "@/components/DatePicker";
import TimePicker from "@/components/TimePicker";
import Select from "@/components/Select";
import { IconPlus, IconPlay, IconClock, IconClose, IconCalendar } from "@/components/icons";
import {
  listWorkflowTemplates,
  runWorkflowTemplate,
  saveWorkflowTemplate,
  scheduleWorkflowTemplate,
  stopWorkflowTemplateSchedule,
  type Cadence,
  type WorkflowTemplate,
} from "@/lib/services/agentWorkflows";
import { SCHEDULE_MAX_DAYS, SCHEDULE_MAX_RUNS, scheduleProblems, zoneOffsetMinutes, zonedTime } from "@/lib/agentControls/rules";
import { OrderChip, useAgentText, useRequestKeys, useSellerOrders } from "./shared";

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

// Saved commands (workflow templates): a goal over fixed orders, started by
// hand or on a bounded daily/weekly schedule in an explicit time zone. A
// schedule never grants anything — approvals are still asked for each
// external action — and stopping it leaves started workflows alone.
export default function TemplatesPanel({ onAvailability }: { onAvailability?: (on: boolean) => void }) {
  const { t, failure } = useAgentText();
  const locale = useLocale();
  const orders = useSellerOrders();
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
  const [scheduling, setScheduling] = useState("");

  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    listWorkflowTemplates(signal)
      .then((list) => {
        if (signal.aborted) return;
        setItems(list);
        onAvailability?.(true);
      })
      .catch((e) => {
        if (signal.aborted) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
          setHidden(true);
          onAvailability?.(false);
          return;
        }
        setProblem(t("loadFailed"));
      });
    return () => controller.abort();
  }, [version, onAvailability, t]);

  async function act(signature: string | null, work: (key: string) => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setProblem("");
    setNotice("");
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
  const show = (k: string) => tried && draftProblems.includes(k);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (draftProblems.length) return;
    const body = { title: title.trim(), orderIds: picked, goal: goal.trim() };
    void act(JSON.stringify(["tpl", body]), async (key) => {
      const saved = await saveWorkflowTemplate({ ...body, key });
      setItems((list) => [saved, ...(list ?? []).filter((x) => x.id !== saved.id)]);
      setOpen(false);
      setTried(false);
      setTitle("");
      setGoal("");
      setPicked([]);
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
      {notice ? <p className="agc-ok" role="status">{notice}</p> : null}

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
          <fieldset className="agc-field" disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="agc-lbl">{t("tp.orders", { count: picked.length, max: MAX_ORDERS })}</legend>
            <div className="agc-picks">
              {orders.orders.map((o) => (
                <button
                  type="button"
                  key={o.id}
                  className="agc-pick"
                  aria-pressed={picked.includes(o.id)}
                  disabled={picked.length >= MAX_ORDERS && !picked.includes(o.id)}
                  onClick={() => setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p, o.id]))}
                >
                  <OrderChip code={o.workId || o.id} title={o.serviceTitle} />
                </button>
              ))}
            </div>
            {orders.failed ? <p className="agc-hint">{t("ordersFailed")}</p> : null}
            {orders.more ? (
              <button type="button" className="btn btn--line btn--sm agc-more" disabled={orders.loading} onClick={() => void orders.load()}>
                {orders.loading ? t("loading") : t("moreOrders")}
              </button>
            ) : null}
            {show("orders") ? <p className="agc-hint is-err">{t("tp.problem.orders")}</p> : null}
          </fieldset>
          <div className="agc-acts">
            <button className="btn btn--pri" type="submit" disabled={busy}>{t("tp.save")}</button>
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
                  <span>{t("tp.ordersList", { list: tp.orderIds.map((o) => lab(o).code).join(", ") || "—" })}</span>
                  {tp.schedule ? (
                    <>
                      <span><IconCalendar aria-hidden="true" />{t(`tp.cadences.${tp.schedule.cadence}`)}</span>
                      {tp.schedule.nextAt ? <span><IconClock aria-hidden="true" />{t("tp.next", { date: shortDateTime(tp.schedule.nextAt, locale) })}</span> : null}
                      {tp.schedule.maxRuns ? <span>{t("tp.runsDone", { done: tp.schedule.runsCount, max: tp.schedule.maxRuns })}</span> : null}
                      {tp.schedule.timezone ? <span>{tp.schedule.timezone}</span> : null}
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
          <p className="agc-hint">{t("tp.empty")}</p>
        )
      ) : !problem ? (
        <p className="agc-hint" role="status">{t("loading")}</p>
      ) : null}
    </section>
  );
}

type ScheduleValue = { firstAt: string; timezone: string; cadence: Cadence; maxRuns: number };

function ScheduleForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (v: ScheduleValue) => void; onCancel: () => void }) {
  const { t } = useAgentText();
  const locale = useLocale();
  const [opened] = useState(() => Date.now());
  const [day, setDay] = useState(() => dayOf(new Date(opened + 86_400_000)));
  const [time, setTime] = useState("09:00");
  const [zone, setZone] = useState(DEFAULT_ZONE);
  const [cadence, setCadence] = useState<Cadence>("weekly");
  const [runs, setRuns] = useState("4");
  const [tried, setTried] = useState(false);

  // Tashkent first; the browser's own zone too when it differs. The zone is
  // always chosen explicitly and sent with the time's offset.
  const zones = useMemo(() => {
    let own = "";
    try {
      own = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch {
      own = "";
    }
    return [...new Set([DEFAULT_ZONE, own].filter(Boolean))].map((z) => ({ value: z, label: z }));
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
          <Select value={zone} onChange={setZone} options={zones} ariaLabel={t("tp.zone")} />
          {show("zone") ? <p className="agc-hint is-err">{t("tp.schedProblem.zone")}</p> : <p className="agc-hint">{offsetLabel(zone)}</p>}
        </div>
      </div>
      <div className="agc-field">
        <span className="agc-lbl" id="agc-tp-cad">{t("tp.cadence")}</span>
        <div className="agc-policy" role="radiogroup" aria-labelledby="agc-tp-cad">
          {(["daily", "weekly"] as const).map((c) => (
            <button type="button" role="radio" key={c} aria-checked={cadence === c} disabled={busy} onClick={() => setCadence(c)}>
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
            zone,
            cadence: t(`tp.cadences.${cadence}`).toLowerCase(),
            n: Number.isFinite(maxRuns) ? maxRuns : 0,
          })}
        </span>
      </div>
      <p className="agc-note">{t("tp.note")}</p>
      <div className="agc-acts">
        <button className="btn btn--pri" type="submit" disabled={busy}>{t("tp.saveSchedule")}</button>
        <button className="btn btn--line" type="button" disabled={busy} onClick={onCancel}>{t("back")}</button>
      </div>
    </form>
  );
}
