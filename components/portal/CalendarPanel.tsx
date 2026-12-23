"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { shortDateTime, monthTitle, weekdays, fmtDate } from "@/lib/date";
import {
  listCalendarEvents,
  calculateDeadline,
  downloadEventIcal,
  type DeadlineKind,
  type DeadlineResult,
  createCalendarEvent,
  deleteCalendarEvent,
  listMyTasks,
  createTask,
  updateTaskStatus,
  type CalendarEvent,
  type WorkTask,
} from "@/lib/services/backend";
import { Link } from "@/i18n/navigation";
import "@/components/portal/dash/seller1920.css";
import "@/components/portal/pdf1920.css";
import { useResource } from "@/lib/useResource";
import { useAiReveal } from "@/lib/guide/targets";
import { aiId, aiSeg } from "@/lib/ai/ids";
import { useAiField } from "@/lib/ai/registry";
import { calendarParams, isYmd } from "@/lib/agent/params";
import { dropAgentQuery, useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters } from "@/lib/agent/selection";
import { Skeleton, EmptyState, ErrorState } from "./DataState";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import TimePicker from "@/components/TimePicker";
import { IconCalendar, IconPlus, IconClock, IconMapPin, IconClose, IconBell, IconDownload, IconChevronLeft, IconChevronRight, IconCheck, IconClipboardCheck, IconBriefcase, IconSparkle } from "@/components/icons";
import MeetingBriefing from "@/components/portal/agent/MeetingBriefing";

// GM T1B-04: court hearing, investigative action, meeting, filing deadline, appeal deadline.
const TYPES = ["hearing", "investigative", "meeting", "filing_deadline", "appeal_deadline"] as const;
// Reminder presets in minutes before the event ("" = no reminder).
const REMINDERS = ["", "15", "30", "60", "1440"] as const;
const DEADLINE_KINDS = ["appeal", "document", "complaint", "general"] as const;
const PRIORITIES = ["low", "medium", "high"] as const;

// One row on the calendar: a calendar event, or one of the seller's own tasks
// with a due date (owner's PDF 2026-11-27: add and see tasks from here).
type Item = CalendarEvent & { task?: WorkTask };
const taskItem = (tk: WorkTask): Item | null =>
  tk.dueDate ? ({ id: `task-${tk.id}`, type: "task", title: tk.title, startsAt: tk.dueDate, task: tk } as unknown as Item) : null;

const caseOf = (it: Item) => (it.task ? it.task.caseId : it.caseId) ?? "";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
// Monday of the week a "YYYY-MM-DD" day falls in.
function mondayOf(k: string): string {
  const [y, m, d] = k.split("-").map((x) => parseInt(x, 10));
  const x = new Date(y, m - 1, d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return iso(x.getFullYear(), x.getMonth(), x.getDate());
}

// Query parameters an agent link may carry (?day=&date_from=&date_to=&case=&focus=).
const AGENT_KEYS = ["day", "date_from", "date_to", "case", "focus"] as const;
const EVENT_AI = "advocate.calendar.event";
const MODES = ["month", "week", "list"] as const;
type Mode = (typeof MODES)[number];
// Local calendar day of an ISO timestamp ("YYYY-MM-DD").
function dayKey(ts: string): string {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts.slice(0, 10) : iso(d.getFullYear(), d.getMonth(), d.getDate());
}
function timeOf(ts: string): string {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? "" : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// Blob → browser download (the .ics comes from the API with a token, so an <a href> can't fetch it).
function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Court calendar + deadlines, shared by the advocate and lawyer portals:
// a month grid in the site's own style (events as coloured chips), the
// selected day's agenda beside it, and an upcoming list; adding an event,
// the deadline calculator and the .ics export stay in modals.
export default function CalendarPanel({ ns }: { ns: string }) {
  const t = useTranslations(ns);
  const tc = useTranslations("portal.common.calendar");
  const locale = useLocale();
  const wd = weekdays(locale);
  const fmt = (ts: string) => shortDateTime(ts, locale);
  const tr = useTranslations("portal.common.reminder");
  const tn = useTranslations("common.notify");
  const [reloadKey, setReloadKey] = useState(0);
  const res = useResource<CalendarEvent>(() => listCalendarEvents(), [reloadKey]);
  const tasks = useResource<WorkTask>(() => listMyTasks(), [reloadKey]);
  const tt = useTranslations("portal.tasks");
  const ta = useTranslations("agent");
  const reload = () => setReloadKey((k) => k + 1);

  const now = new Date();
  const todayKey = iso(now.getFullYear(), now.getMonth(), now.getDate());
  const [vy, setVy] = useState(now.getFullYear());
  const [vm, setVm] = useState(now.getMonth());
  const [sel, setSel] = useState(todayKey);
  const [mode, setMode] = useState<Mode>("month");
  // Agent link state, local only: the case filter, and an event to bring on
  // screen once the lists are here.
  const [agentCase, setAgentCase] = useState("");
  const [focusId, setFocusId] = useState("");
  const [kindAdd, setKindAdd] = useState<"event" | "task">("event");
  const [priority, setPriority] = useState<string>("medium");
  useAiReveal(/^calendar:(month|agenda)$/, () => setMode("month"));
  useAiReveal("calendar:list", () => setMode("list"));

  const [open, setOpen] = useState(false);
  const [type, setType] = useState<string>("hearing");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [location, setLocation] = useState("");
  const [reminder, setReminder] = useState<string>("30");
  const [busy, setBusy] = useState(false);
  // T1B-04 deadline calculator
  const td = useTranslations("portal.common.deadlineCalc");
  const [calcOpen, setCalcOpen] = useState(false);
  const [kind, setKind] = useState<DeadlineKind>("appeal");
  const [baseDate, setBaseDate] = useState("");
  const [calcTitle, setCalcTitle] = useState("");
  const [addEvent, setAddEvent] = useState(true);
  const [calcBusy, setCalcBusy] = useState(false);
  const [calcRes, setCalcRes] = useState<DeadlineResult | null>(null);
  const [icalBusy, setIcalBusy] = useState<string | null>(null);
  // Agent pre-meeting briefing (contract 2026-12-12): offered on a future,
  // case-linked event; the backend decides whether it qualifies.
  const [briefFor, setBriefFor] = useState<CalendarEvent | null>(null);
  const tb = useTranslations("agentControls.br");
  const canBrief = (ev: CalendarEvent) => !!ev.caseId && !["cancelled", "canceled", "done", "deleted"].includes(ev.status) && new Date(ev.startsAt).getTime() > new Date().getTime();

  // Events and open tasks with a due date, grouped by local day, by time.
  const allItems = useMemo<Item[]>(
    () => [...res.data, ...(tasks.status === "ready" ? tasks.data.filter((tk) => tk.status !== "done").map(taskItem).filter((x): x is Item => !!x) : [])],
    [res.data, tasks.status, tasks.data],
  );
  const items = useMemo(() => (agentCase ? allItems.filter((it) => caseOf(it) === agentCase) : allItems), [allItems, agentCase]);
  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>();
    const sorted = [...items].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    for (const ev of sorted) {
      const k = dayKey(ev.startsAt);
      m.set(k, [...(m.get(k) ?? []), ev]);
    }
    return m;
  }, [items]);
  const upcoming = useMemo(() => {
    const nowIso = new Date().toISOString();
    return [...items].filter((e) => e.startsAt >= nowIso || dayKey(e.startsAt) >= todayKey).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 8);
  }, [items, todayKey]);

  // The week of the selected day, Monday first.
  const week = useMemo(() => {
    const [y, m, d] = sel.split("-").map((x) => parseInt(x, 10));
    const base = new Date(y, m - 1, d);
    const mon = new Date(base);
    mon.setDate(base.getDate() - ((base.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => {
      const x = new Date(mon);
      x.setDate(mon.getDate() + i);
      return { key: iso(x.getFullYear(), x.getMonth(), x.getDate()), d: x.getDate() };
    });
  }, [sel]);
  function stepWeek(delta: number) {
    const [y, m, d] = sel.split("-").map((x) => parseInt(x, 10));
    const x = new Date(y, m - 1, d + delta * 7);
    const k = iso(x.getFullYear(), x.getMonth(), x.getDate());
    setSel(k);
    setVy(x.getFullYear());
    setVm(x.getMonth());
  }

  const firstDow = (new Date(vy, vm, 1).getDay() + 6) % 7; // Monday-first
  const daysIn = new Date(vy, vm + 1, 0).getDate();
  const prevDays = new Date(vy, vm, 0).getDate();
  const cells: { key: string; d: number; other: boolean }[] = [];
  for (let i = firstDow - 1; i >= 0; i--) { const d = prevDays - i; const m = vm === 0 ? 11 : vm - 1; const y = vm === 0 ? vy - 1 : vy; cells.push({ key: iso(y, m, d), d, other: true }); }
  for (let d = 1; d <= daysIn; d++) cells.push({ key: iso(vy, vm, d), d, other: false });
  for (let d = 1; cells.length % 7 !== 0; d++) { const m = vm === 11 ? 0 : vm + 1; const y = vm === 11 ? vy + 1 : vy; cells.push({ key: iso(y, m, d), d, other: true }); }

  function step(delta: number) {
    let m = vm + delta, y = vy;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setVm(m); setVy(y);
  }
  function showDay(k: string) {
    const [y, m] = k.split("-").map((x) => parseInt(x, 10));
    setSel(k);
    setVy(y);
    setVm(m - 1);
  }
  const clearCase = () => {
    setAgentCase("");
    dropAgentQuery(["case"]);
  };

  // An agent link: the day (or the range: one day, one week, else the month
  // of its first day), the case filter and the event to show, applied once.
  useAgentQuery(AGENT_KEYS, (sp) => {
    const p = calendarParams(sp);
    const from = p.day || p.range?.from || "";
    if (from) {
      showDay(from);
      if (p.day || !p.range || p.range.from === p.range.to) setMode((m) => (m === "list" ? "month" : m));
      else setMode(mondayOf(p.range.from) === mondayOf(p.range.to) ? "week" : "month");
    }
    if (sp.has("case")) setAgentCase(p.case);
    if (p.focus) setFocusId(p.focus);
  });
  const loaded = res.status !== "loading" && tasks.status !== "loading";
  useEffect(() => {
    if (!focusId || !loaded) return;
    const hit = allItems.find((it) => aiSeg(it.id) === aiSeg(focusId));
    /* eslint-disable react-hooks/set-state-in-effect -- applied once per agent link */
    setFocusId("");
    if (!hit) return;
    const k = dayKey(hit.startsAt);
    const [y, m] = k.split("-").map((x) => parseInt(x, 10));
    setSel(k);
    setVy(y);
    setVm(m - 1);
    setAgentCase((c) => (c && c !== caseOf(hit) ? "" : c));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [focusId, loaded, allItems]);
  // The agent wants an event that is not on screen: open its day.
  useAiReveal(/^advocate\.calendar\.event\./, (id) => {
    const s = id.slice(EVENT_AI.length + 1);
    const hit = allItems.find((it) => aiSeg(it.id) === s);
    if (!hit) return;
    if (agentCase && caseOf(hit) !== agentCase) clearCase();
    if (mode !== "list") showDay(dayKey(hit.startsAt));
  });
  useAiField("advocate.calendar.mode", {
    get: () => mode,
    set: (v) => {
      const m = v.trim().toLowerCase();
      if ((MODES as readonly string[]).includes(m)) setMode(m as Mode);
    },
  });
  useAiField("advocate.calendar.day", {
    get: () => sel,
    set: (v) => {
      if (isYmd(v.trim())) showDay(v.trim());
    },
  });
  useAgentFilters({ mode: mode === "month" ? "" : mode, day: sel === todayKey ? "" : sel, case: agentCase });
  const caseName = agentCase ? tasks.data.find((tk) => tk.caseId === agentCase && tk.caseTitle)?.caseTitle || "" : "";
  const caseLabel = caseName && ta.has("filter.case") ? ta("filter.case", { name: caseName }) : ta.has("filter.caseAny") ? ta("filter.caseAny") : ta("filter.label");

  function goToday() { setVy(now.getFullYear()); setVm(now.getMonth()); setSel(todayKey); }
  function openAdd(day?: string, kind: "event" | "task" = "event") {
    if (day) setDate(day);
    else if (!date) setDate(sel);
    setKindAdd(kind);
    setOpen(true);
  }

  async function calc(e: React.FormEvent) {
    e.preventDefault();
    if (calcBusy || !baseDate) return;
    setCalcBusy(true);
    try {
      const r = await calculateDeadline({ kind, baseDate, createEvent: addEvent, title: calcTitle.trim() || td(`kinds.${kind}`) });
      notify.dismiss("calendar-calc");
      setCalcRes(r);
      if (r.event) reload();
    } catch (err) {
      setCalcRes(null);
      notify.error(td("error"), { id: "calendar-calc", error: err });
    } finally {
      setCalcBusy(false);
    }
  }
  async function ical(ev: CalendarEvent) {
    if (icalBusy) return;
    setIcalBusy(ev.id);
    try {
      saveBlob(await downloadEventIcal(ev.id), `${ev.title.replace(/[^\w\d-]+/g, "_").slice(0, 40) || "event"}.ics`);
      notify.dismiss(`calendar-ical-${ev.id}`);
    } catch (err) {
      notify.error(td("icalError"), { id: `calendar-ical-${ev.id}`, error: err, action: { label: tn("retry"), onClick: () => void ical(ev) } });
    } finally {
      setIcalBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !title.trim() || !date) return;
    setBusy(true);
    const name = title.trim();
    const when = fmtDate(date, locale);
    try {
      if (kindAdd === "task") {
        await createTask({ title: name, status: "todo", priority, due_date: new Date(`${date}T${time || "18:00"}`).toISOString() });
        notify.success(tt("created"), { id: "calendar-add", body: [name, time ? `${when}, ${time}` : when].filter(Boolean).join(" · ") });
      } else {
        await createCalendarEvent({
          type,
          title: name,
          starts_at: new Date(`${date}T${time || "09:00"}`).toISOString(),
          location: location.trim() || undefined,
          ...(reminder ? { reminder_minutes_before: parseInt(reminder, 10) } : {}),
        });
        notify.success(t("created"), { id: "calendar-add", body: [name, time ? `${when}, ${time}` : when].filter(Boolean).join(" · ") });
      }
      setSel(date);
      const [y, m] = date.split("-").map((x) => parseInt(x, 10));
      if (y && m) { setVy(y); setVm(m - 1); }
      setTitle("");
      setDate("");
      setTime("");
      setLocation("");
      reload();
      setOpen(false);
    } catch (err) {
      notify.error(kindAdd === "task" ? tt("createFailed") : tc("createFailed"), { id: "calendar-add", error: err });
    } finally {
      setBusy(false);
    }
  }

  async function taskDone(tk: WorkTask) {
    const nid = `calendar-task-${tk.id}`;
    try {
      await updateTaskStatus(tk.id, "done");
      tasks.setData((cur) => cur.map((x) => (x.id === tk.id ? { ...x, status: "done" } : x)));
      notify.success(tc("taskDone"), { id: nid, body: tk.title || undefined });
    } catch (err) {
      notify.error(tt("statusFailed"), { id: nid, error: err });
    }
  }

  async function askRemove(ev: CalendarEvent) {
    const nid = `calendar-del-${ev.id}`;
    const ok = await confirmDialog({
      tone: "danger",
      title: t("remove"),
      text: tc("removeText", { title: ev.title }),
      confirmLabel: t("remove"),
      cancelLabel: tc("cancel"),
      onConfirm: async () => {
        try {
          await deleteCalendarEvent(ev.id);
          return true;
        } catch (err) {
          notify.error(tc("deleteFailed"), { id: nid, error: err });
          return false;
        }
      },
    });
    if (!ok) return;
    res.setData((cur) => cur.filter((e) => e.id !== ev.id));
    notify.success(tc("deleted"), { id: nid, body: ev.title || undefined });
  }

  const typeOpts = TYPES.map((v) => ({ value: v, label: t(v) }));
  const typeLabel = (v: string) => (v === "task" ? tc("task") : t.has(v) ? t(v) : v);
  // "30 daqiqa oldin" / "1 soat oldin" / "1 kun oldin".
  const beforeLabel = (min: number) =>
    min > 0 && min % 1440 === 0
      ? tr("days", { n: min / 1440 })
      : min > 0 && min % 60 === 0
        ? tr("hours", { n: min / 60 })
        : tr("minutes", { n: min });
  const reminderOpts = REMINDERS.map((v) => ({ value: v, label: v ? beforeLabel(parseInt(v, 10)) : tr("none") }));
  const selEvents = byDay.get(sel) ?? [];

  const taskRow = (it: Item, withDate: boolean) => (
    <div className="calev calev--task" key={it.id} data-ai-id={aiId(EVENT_AI, it.id)}>
      <span className="calev__type calev__type--task">{tc("task")}</span>
      <div className="calev__m">
        <b>{it.title}</b>
        <span>
          <IconClock />
          {withDate ? fmt(it.startsAt) : timeOf(it.startsAt)}
          {it.task?.priority ? <>{" · "}{tt.has(`priority.${it.task.priority}`) ? tt(`priority.${it.task.priority}`) : it.task.priority}</> : null}
        </span>
      </div>
      {it.task ? (
        <button className="calev__ical" type="button" title={tc("markDone")} aria-label={tc("markDone")} onClick={() => void taskDone(it.task!)}>
          <IconCheck />
        </button>
      ) : null}
      <Link className="calev__ical" href={ns.includes("lawyer") ? "/portal/lawyer/tasks" : "/portal/advocate/tasks"} title={tc("openTasks")} aria-label={tc("openTasks")}>
        <IconClipboardCheck />
      </Link>
    </div>
  );
  const eventRow = (ev: Item, withDate: boolean) => ev.task ? taskRow(ev, withDate) : (
    <div className={`calev calev--${ev.type}`} key={ev.id} data-ai-id={aiId(EVENT_AI, ev.id)}>
      <span className={`calev__type calev__type--${ev.type}`}>{typeLabel(ev.type)}</span>
      <div className="calev__m">
        <b>{ev.title}</b>
        <span>
          <IconClock />
          {withDate ? fmt(ev.startsAt) : timeOf(ev.startsAt)}
          {ev.location ? (<>{" · "}<IconMapPin />{ev.location}</>) : null}
          {ev.reminderScheduled && ev.reminderMinutesBefore != null ? (<>{" · "}<IconBell />{beforeLabel(ev.reminderMinutesBefore)}</>) : null}
        </span>
      </div>
      {canBrief(ev) ? (
        <button className="calev__ical calev__brief" type="button" title={tb("open")} aria-label={tb("open")} onClick={() => setBriefFor(ev)}>
          <IconSparkle />
        </button>
      ) : null}
      <button className="calev__ical" type="button" title={td("ical")} aria-label={td("ical")} disabled={icalBusy === ev.id} onClick={() => ical(ev)}>
        <IconDownload />
      </button>
      <button className="calev__x" type="button" aria-label={t("remove")} onClick={() => void askRemove(ev)}>
        <IconClose />
      </button>
    </div>
  );

  const weekNow = (() => {
    const d = new Date();
    const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7);
    return [iso(mon.getFullYear(), mon.getMonth(), mon.getDate()), iso(sun.getFullYear(), sun.getMonth(), sun.getDate())];
  })();
  const weekCount = items.filter((x) => { const k = dayKey(x.startsAt); return k >= weekNow[0] && k < weekNow[1]; }).length;
  const soonDeadlines = items.filter((x) => /deadline/.test(x.type) && dayKey(x.startsAt) >= todayKey && dayKey(x.startsAt) < weekNow[1]).length;
  const openTasks = tasks.status === "ready" ? tasks.data.filter((x) => x.status !== "done").length : 0;
  const todayCount = (byDay.get(todayKey) ?? []).length;

  // Rebuilt in the dashboard's language (owner's PDF 2026-11-27, K2): the
  // day's numbers on top, the calendar in its own card, the day and the
  // upcoming items with the quick actions in the right column.
  return (
    <div className="lxp calp">
      <div className="lxs-kpis lxp-kpis">
        <button type="button" className="lxs-kpi lxs-kpi--pri" onClick={goToday}>
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><IconCalendar /></span></span>
          <span className="lxs-kpi__l">{tc("kpiToday")}</span>
          <b className="lxs-kpi__v sx-num">{todayCount}</b>
          <span className="lxs-kpi__note">{fmtDate(todayKey, locale)}</span>
        </button>
        <button type="button" className="lxs-kpi" onClick={() => { goToday(); setMode("week"); }}>
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><IconClock /></span></span>
          <span className="lxs-kpi__l">{tc("kpiWeek")}</span>
          <b className="lxs-kpi__v sx-num">{weekCount}</b>
          <span className="lxs-kpi__note">{tc("kpiWeekNote")}</span>
        </button>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><IconBell /></span></span>
          <span className="lxs-kpi__l">{tc("kpiDeadlines")}</span>
          <b className="lxs-kpi__v sx-num">{soonDeadlines}</b>
          <span className="lxs-kpi__note">{tc("kpiDeadlinesNote")}</span>
        </div>
        <Link className="lxs-kpi" href={ns.includes("lawyer") ? "/portal/lawyer/tasks" : "/portal/advocate/tasks"}>
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><IconClipboardCheck /></span></span>
          <span className="lxs-kpi__l">{tc("kpiTasks")}</span>
          <b className="lxs-kpi__v sx-num">{openTasks}</b>
          <span className="lxs-kpi__note">{tc("openTasks")}</span>
        </Link>
      </div>

      <div className="lxs-grid lxp-grid">
        <section className="lx-card lxp-main calp-main" aria-labelledby="calp-h">
          <div className="lxs-h">
            <span className="lxs-h__ic"><IconCalendar /></span>
            <div className="lxs-h__t">
              <h2 id="calp-h">{t("title")}</h2>
            </div>
            <div className="lxs-seg calp-seg" role="tablist" aria-label={tc("view")} data-ai-target="calendar:view">
              <button type="button" role="tab" className={mode === "month" ? "on" : ""} aria-selected={mode === "month"} onClick={() => setMode("month")}>{tc("month")}</button>
              <button type="button" role="tab" className={mode === "week" ? "on" : ""} aria-selected={mode === "week"} onClick={() => setMode("week")}>{tc("week")}</button>
              <button type="button" role="tab" className={mode === "list" ? "on" : ""} aria-selected={mode === "list"} onClick={() => setMode("list")}>{tc("list")}</button>
            </div>
            <button className="btn btn--pri btn--sm" type="button" onClick={() => openAdd()} data-ai-target="button:add-event">
              <IconPlus />
              {t("add")}
            </button>
          </div>
          {agentCase ? (
            <div className="agt-chips" role="group" aria-label={ta("filter.label")} data-ai-id="advocate.calendar.agent-filters">
              <span className="agt-chip">
                <IconBriefcase aria-hidden="true" />
                <span>{caseLabel}</span>
                <button type="button" onClick={clearCase} aria-label={`${ta("filter.clear")}: ${caseLabel}`} title={ta("filter.clear")}>
                  <IconClose aria-hidden="true" />
                </button>
              </span>
            </div>
          ) : null}
          {res.status === "loading" ? (
            <Skeleton rows={3} />
          ) : res.status === "error" ? (
            <ErrorState error={res.error} onRetry={() => res.refresh()} />
          ) : mode === "list" ? (
        !items.length ? (
          <EmptyState icon={<IconCalendar />} title={t("empty")} text={t("emptyText")} />
        ) : (
          <div className="calist" data-ai-target="calendar:list" data-ai-label={tc("list")}>
            {[...items].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((ev) => eventRow(ev, true))}
          </div>
        )
          ) : mode === "week" ? (
        <div className="calweek" data-ai-target="calendar:week">
          <div className="calgrid__nav">
            <button type="button" aria-label={tc("prevWeek")} onClick={() => stepWeek(-1)}><IconChevronLeft /></button>
            <b>{`${fmtDate(week[0].key, locale)} — ${fmtDate(week[6].key, locale)}`}</b>
            <button type="button" aria-label={tc("nextWeek")} onClick={() => stepWeek(1)}><IconChevronRight /></button>
            <button type="button" className="calgrid__today" onClick={goToday}>{t("today")}</button>
          </div>
          <div className="calweek__cols">
            {week.map((w, i) => {
              const evs = byDay.get(w.key) ?? [];
              return (
                <section key={w.key} className={["calweek__day", w.key === todayKey ? "today" : "", i >= 5 ? "we" : ""].filter(Boolean).join(" ")} aria-label={fmtDate(w.key, locale)}>
                  <header className="calweek__h">
                    <span>{wd[i]}</span>
                    <b>{w.d}</b>
                    <button type="button" className="aitem__act" aria-label={`${t("add")} · ${fmtDate(w.key, locale)}`} title={t("add")} onClick={() => openAdd(w.key)}><IconPlus /></button>
                  </header>
                  {evs.length ? evs.map((ev) => (
                    <button type="button" key={ev.id} className={`calweek__ev calgrid__ev--${ev.type}`} onClick={() => setSel(w.key)} title={ev.title}>
                      <em>{timeOf(ev.startsAt)}</em>
                      <span>{ev.title}</span>
                    </button>
                  )) : <p className="calweek__none">—</p>}
                </section>
              );
            })}
          </div>
        </div>
          ) : (
          <div className="calgrid" data-ai-target="calendar:month">
            <div className="calgrid__nav">
              <button type="button" aria-label={tc("prev")} onClick={() => step(-1)}><IconChevronLeft /></button>
              <b>{monthTitle(vy, vm, locale)}</b>
              <button type="button" aria-label={tc("next")} onClick={() => step(1)}><IconChevronRight /></button>
              <button type="button" className="calgrid__today" onClick={goToday}>{t("today")}</button>
            </div>
            <div className="calgrid__wd">{wd.map((w, i) => <span key={i} className={i >= 5 ? "we" : ""}>{w}</span>)}</div>
            <div className="calgrid__cells">
              {cells.map((c, i) => {
                const evs = byDay.get(c.key) ?? [];
                const cls = ["calgrid__d", c.other ? "other" : "", c.key === todayKey ? "today" : "", c.key === sel ? "sel" : "", i % 7 >= 5 ? "we" : ""].filter(Boolean).join(" ");
                return (
                  <button
                    type="button"
                    key={c.key}
                    className={cls}
                    onClick={() => { setSel(c.key); if (c.other) { const [y, m] = c.key.split("-").map((x) => parseInt(x, 10)); setVy(y); setVm(m - 1); } }}
                    onDoubleClick={() => openAdd(c.key)}
                    aria-label={`${fmtDate(c.key, locale)}${evs.length ? ` · ${evs.length}` : ""}`}
                    aria-pressed={c.key === sel}
                  >
                    <span className="calgrid__n">{c.d}</span>
                    <span className="calgrid__evs">
                      {evs.slice(0, 2).map((ev) => (
                        <i key={ev.id} className={`calgrid__ev calgrid__ev--${ev.type}`} title={ev.title}><em>{timeOf(ev.startsAt)}</em>{ev.title}</i>
                      ))}
                      {evs.length > 2 ? <i className="calgrid__more">+{evs.length - 2}</i> : null}
                    </span>
                    {evs.length ? <span className="calgrid__dots" aria-hidden>{evs.slice(0, 3).map((ev) => <b key={ev.id} className={`calgrid__dot--${ev.type}`} />)}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
          )}
        </section>

        <aside className="lxs-col">
          <section className="lx-card lxp-rail calp-day" data-ai-target="calendar:agenda">
            <div className="calside__h">
              <b>{sel === todayKey ? t("today") : fmtDate(sel, locale)}</b>
              <button type="button" className="aitem__act" aria-label={t("add")} title={t("add")} onClick={() => openAdd(sel)}><IconPlus /></button>
            </div>
            {selEvents.length ? (
              <div className="calist">{selEvents.map((ev) => eventRow(ev, false))}</div>
            ) : (
              <p className="calside__empty">{tc("noneDay")}</p>
            )}
          </section>
          <section className="lx-card lxp-rail">
            <h2 className="lxs-h3">{tc("upcoming")}</h2>
            {upcoming.length ? (
              <ul className="calup">
                {upcoming.map((ev) => (
                  <li key={ev.id}>
                    <button type="button" onClick={() => { const k = dayKey(ev.startsAt); setSel(k); const [y, m] = k.split("-").map((x) => parseInt(x, 10)); setVy(y); setVm(m - 1); }}>
                      <b className={`calgrid__dot--${ev.type}`} />
                      <span className="calup__m"><b>{ev.title}</b><small>{fmt(ev.startsAt)}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="calside__empty">{t("empty")}</p>
            )}
          </section>
          <section className="lx-card lxp-rail">
            <h2 className="lxs-h3">{tc("quick")}</h2>
            <div className="calp-quick">
              <button className="calp-q" type="button" onClick={() => openAdd(undefined, "task")} data-ai-target="button:add-task">
                <span><IconClipboardCheck /></span>
                <b>{tt("add")}</b>
              </button>
              <button className="calp-q" type="button" onClick={() => { setCalcRes(null); setCalcOpen(true); }} data-ai-target="button:deadline-calculator">
                <span><IconClock /></span>
                <b>{td("open")}</b>
              </button>
            </div>
          </section>
        </aside>
      </div>

      <Modal open={!!briefFor} onClose={() => setBriefFor(null)} title={tb("title")} icon={<IconSparkle />}>
        {briefFor ? <MeetingBriefing key={briefFor.id} eventId={briefFor.id} startsAt={briefFor.startsAt} title={briefFor.title} /> : null}
      </Modal>

      <Modal open={calcOpen} onClose={() => setCalcOpen(false)} title={td("title")}>
        <form className="cform" style={{ maxWidth: "none" }} onSubmit={calc}>
          <p className="advmuted">{td("lead")}</p>
          <div>
            <label>{td("kind")}</label>
            <Select value={kind} onChange={(v) => setKind(v as DeadlineKind)} options={DEADLINE_KINDS.map((k) => ({ value: k, label: `${td(`kinds.${k}`)} — ${td(`rules.${k}`)}` }))} ariaLabel={td("kind")} />
          </div>
          <div>
            <label>{td("baseDate")}</label>
            <DatePicker value={baseDate} onChange={setBaseDate} placeholder={td("baseDate")} ariaLabel={td("baseDate")} />
          </div>
          <div>
            <label>{td("eventTitle")}</label>
            <input value={calcTitle} onChange={(e) => setCalcTitle(e.target.value)} placeholder={td("eventTitlePh")} />
          </div>
          <label className={`vac${addEvent ? " on" : ""}`} style={{ justifySelf: "start" }}>
            <input type="checkbox" checked={addEvent} onChange={(e) => setAddEvent(e.target.checked)} />
            {td("addToCalendar")}
          </label>
          {calcRes ? (
            <div className="rf__benefit">
              <b>{td("result", { date: shortDateTime(`${calcRes.deadline}T09:00:00`, locale).replace(/,?\s*\d{1,2}:\d{2}$/, "") })}</b>
              <p>{calcRes.event ? td("eventAdded") : td("notAdded")}</p>
            </div>
          ) : null}
          <button className="btn btn--pri btn--full" type="submit" disabled={calcBusy || !baseDate}>
            {calcBusy ? td("calculating") : td("calculate")}
          </button>
        </form>
      </Modal>

      <Modal open={open} onClose={() => setOpen(false)} title={kindAdd === "task" ? tc("newTask") : t("addTitle")}>
        <form className="cform" style={{ maxWidth: "none" }} onSubmit={submit}>
          <div className="segs segs--sm calkind" role="tablist" aria-label={tc("kind")}>
            <button type="button" role="tab" className="seg" aria-selected={kindAdd === "event"} onClick={() => setKindAdd("event")}>{tc("kindEvent")}</button>
            <button type="button" role="tab" className="seg" aria-selected={kindAdd === "task"} onClick={() => setKindAdd("task")}>{tc("task")}</button>
          </div>
          {kindAdd === "event" ? (
            <div>
              <label>{t("typeLabel")}</label>
              <Select value={type} onChange={setType} options={typeOpts} ariaLabel={t("typeLabel")} />
            </div>
          ) : (
            <div>
              <label>{tt("priorityLabel")}</label>
              <Select value={priority} onChange={setPriority} options={PRIORITIES.map((v) => ({ value: v, label: tt(`priority.${v}`) }))} ariaLabel={tt("priorityLabel")} />
            </div>
          )}
          <div>
            <label>{t("titleLabel")}</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kindAdd === "task" ? tt("taskTitlePh") : t("titlePh")} />
          </div>
          <div>
            <label>{t("dateLabel")}</label>
            <div className="cal__dt">
              <DatePicker value={date} onChange={setDate} placeholder={t("dateLabel")} ariaLabel={t("dateLabel")} />
              <TimePicker value={time} onChange={setTime} placeholder={tc("time")} ariaLabel={tc("time")} />
            </div>
          </div>
          {kindAdd === "event" ? (
            <>
              <div>
                <label>{t("locationLabel")}</label>
                <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t("locationPh")} />
              </div>
              <div>
                <label>{tr("label")}</label>
                <Select value={reminder} onChange={setReminder} options={reminderOpts} ariaLabel={tr("label")} />
              </div>
            </>
          ) : null}
          <button className="btn btn--pri btn--full" type="submit" disabled={busy || !title.trim() || !date}>
            {busy ? t("saving") : t("save")}
          </button>
        </form>
      </Modal>
    </div>
  );
}
