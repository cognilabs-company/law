import { useCallback, useEffect } from "react";
import { fmtDate } from "@/lib/date";
import { ALERT_EVENT } from "./interview";
import { CHANNELS, RULES, useData, type Decision, type RuleKey, type Schedule } from "./model";

// TH AI Agent web planner (contract 2026-12-22, backend bf8d77e): the day
// agenda, the work watch list, agent.planner.change previews and the report
// timetable. Everything is read and shown in Asia/Tashkent (UTC+5, no
// daylight saving), whatever zone the browser is in. The server stays the
// authority: these helpers never decide that a change was applied.

export const HORIZON = 30;
const TK = 5 * 3_600_000;
const DAY = 86_400_000;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

// ---- Tashkent time ----------------------------------------------------------

export type Moment = { day: string; hm: string; ms: number };
// A date stays a date (no invented midnight); a stamp without a zone is the
// server's own Tashkent clock.
export function tk(value: unknown): Moment | null {
  const s = str(value);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { day: s, hm: "", ms: Date.parse(`${s}T00:00:00+05:00`) };
  const iso = s.replace(" ", "T");
  const ms = Date.parse(/(z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}+05:00`);
  if (Number.isNaN(ms)) return null;
  const at = new Date(ms + TK).toISOString();
  return { day: at.slice(0, 10), hm: at.slice(11, 16), ms };
}
export const tkToday = (now = Date.now()) => new Date(now + TK).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const dayOffset = (day: string, now = Date.now()) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${tkToday(now)}T00:00:00Z`)) / DAY);
export function tkWhen(value: unknown, locale: string): string {
  const m = tk(value);
  if (!m) return str(value);
  return m.hm ? `${fmtDate(m.day, locale)}, ${m.hm}` : fmtDate(m.day, locale);
}

// ---- agenda -----------------------------------------------------------------

export type AgendaEvent = { id: string; order_id?: string | null; title: string; start: string; end?: string | null; estimated?: boolean; conflict?: boolean };
export type AgendaTask = { id: string; title: string; order_id?: string | null; due_at?: string | null; overdue?: boolean };
export type Agenda = { date: string; events?: AgendaEvent[]; tasks?: AgendaTask[]; free_at?: string | null; conflicts?: number | unknown[] };

export function conflictCount(a: Pick<Agenda, "events" | "conflicts">): number {
  if (typeof a.conflicts === "number") return a.conflicts;
  if (Array.isArray(a.conflicts)) return a.conflicts.length;
  return (a.events ?? []).filter((e) => e.conflict).length;
}

// ---- watch list -------------------------------------------------------------

export const WATCH_KINDS = ["overlap", "late_task", "legal_deadline", "requested", "review", "human", "order_due", "idle"] as const;
export type WatchItem = { kind: string; id: string; order_id?: string | null; at?: string | null };
const ORDER_KINDS = new Set(["requested", "review", "human", "order_due", "idle"]);

export type WatchTarget =
  | { type: "event"; id: string; order: string; at: string }
  | { type: "task"; id: string; order: string }
  | { type: "deadline"; id: string; order: string }
  | { type: "order"; order: string; tab: "case" | "approvals" };

// The id is an order id only for the order kinds; for the rest the order, if
// any, comes in order_id.
export function watchTarget(i: WatchItem): WatchTarget | null {
  const order = str(i.order_id) || (ORDER_KINDS.has(i.kind) ? str(i.id) : "");
  if (i.kind === "overlap") return { type: "event", id: i.id, order, at: str(i.at) };
  if (i.kind === "late_task") return { type: "task", id: i.id, order };
  if (i.kind === "legal_deadline") return order ? { type: "deadline", id: i.id, order } : null;
  return order ? { type: "order", order, tab: i.kind === "review" ? "approvals" : "case" } : null;
}

export const WATCH_GROUPS = ["now", "waiting", "today", "later", "check"] as const;
export type WatchGroup = (typeof WATCH_GROUPS)[number];
// Urgency, then local time. "idle" is only a prompt to look at the work: it
// is never put among the late or urgent ones.
export function watchGroup(i: WatchItem, now = Date.now()): WatchGroup {
  if (i.kind === "idle") return "check";
  if (i.kind === "late_task") return "now";
  if (["requested", "review", "human"].includes(i.kind)) return "waiting";
  if (!(WATCH_KINDS as readonly string[]).includes(i.kind)) return "check";
  const m = tk(i.at);
  if (!m) return "today";
  const today = tkToday(now);
  if (m.day < today || (m.day === today && (i.kind === "legal_deadline" || (!!m.hm && m.ms <= now)))) return "now";
  return m.day === today ? "today" : "later";
}
export function groupWatch(items: WatchItem[], now = Date.now()): { group: WatchGroup; items: WatchItem[] }[] {
  const at = (i: WatchItem) => tk(i.at)?.ms ?? Number.MAX_SAFE_INTEGER;
  return WATCH_GROUPS.map((group) => ({ group, items: items.filter((i) => watchGroup(i, now) === group).sort((a, b) => at(a) - at(b)) })).filter((g) => g.items.length);
}

// ---- agent.planner.change ---------------------------------------------------

export const PLANNER = "agent.planner.change";

export type PlannerChange =
  | { type: "event"; title: string; start: string; end: string; minutes: number; order: string; conflict: boolean; clashes: string[]; suggestion: string }
  | { type: "permission"; switches: { key: RuleKey; on: boolean }[] }
  | { type: "report"; date: string; slot: "morning" | "evening"; channels: string[] | null; time: string; reset: boolean }
  | { type: "other"; data: unknown };

const isRule = (k: string): k is RuleKey => (RULES as readonly string[]).includes(k);
const first = (o: Obj, keys: string[]) => keys.map((k) => o[k]).find((v) => v != null && v !== "");

export function plannerChange(d: Pick<Decision, "payload"> & { order_id?: string | null }): PlannerChange {
  const p = obj(d.payload);
  if (!p) return { type: "other", data: d.payload };
  const inner = obj(p.change) ?? p;

  const o = obj(inner.override) ?? (inner.slot && inner.date ? inner : null);
  if (o && str(o.date)) {
    return { type: "report", date: str(o.date), slot: str(o.slot) === "evening" ? "evening" : "morning", channels: Array.isArray(o.channels) ? o.channels.map(str).filter(Boolean) : null, time: str(o.time).slice(0, 5), reset: o.reset === true };
  }

  const flags = obj(inner.permissions);
  const switches = flags ? Object.entries(flags).flatMap(([k, v]) => (isRule(k) && typeof v === "boolean" ? [{ key: k, on: v }] : [])) : [];
  const one = str(first(inner, ["permission", "key", "flag", "switch", "name"]));
  if (!switches.length && isRule(one)) {
    const v = first(inner, ["enabled", "value", "on"]);
    if (typeof v === "boolean") switches.push({ key: one, on: v });
  }
  if (switches.length) return { type: "permission", switches };

  const e = obj(inner.event) ?? obj(inner.appointment) ?? inner;
  const start = str(first(e, ["start", "start_at", "starts_at", "at"]));
  if (tk(start)) {
    const end = str(first(e, ["end", "end_at", "ends_at"]));
    const given = Number(first(e, ["duration_minutes", "duration", "minutes"]));
    const span = tk(end) ? Math.round((tk(end)!.ms - tk(start)!.ms) / 60_000) : 0;
    const raw = first(e, ["conflicts", "conflict"]) ?? first(inner, ["conflicts", "conflict"]);
    const list = Array.isArray(raw) ? raw : [];
    return {
      type: "event",
      title: str(first(e, ["title", "name"])),
      start,
      end,
      minutes: given > 0 ? given : span > 0 ? span : 0,
      order: str(first(e, ["order_id"])) || str(inner.order_id) || str(d.order_id),
      conflict: Array.isArray(raw) ? raw.length > 0 : typeof raw === "number" ? raw > 0 : raw === true,
      clashes: list.map((c) => str(obj(c)?.title ?? (typeof c === "string" ? c : ""))).filter(Boolean),
      suggestion: str(first(e, ["suggested_at", "suggested_start", "suggestion", "free_at"]) ?? first(inner, ["suggested_at", "suggested_start", "suggestion", "free_at"])),
    };
  }
  return { type: "other", data: d.payload };
}

// Only "executed" means the change is in place. "approved" is a decision
// that has not been carried out yet; unknown words are shown as unknown.
export type Outcome = "pending" | "running" | "applied" | "rejected" | "expired" | "failed" | "unknown";
const OUTCOMES: Record<string, Outcome> = {
  pending: "pending",
  approved: "running", executing: "running", running: "running", queued: "running", processing: "running",
  executed: "applied", done: "applied",
  rejected: "rejected", declined: "rejected",
  expired: "expired",
  failed: "failed", cancelled: "failed", canceled: "failed", error: "failed", stale: "failed", revoked: "failed", superseded: "failed",
};
export function outcomeOf(d: unknown): Outcome {
  const o = obj(d);
  const status = OUTCOMES[str(o?.status).toLowerCase()] ?? "unknown";
  if (status !== "running") return status;
  // A failed execution keeps the status "approved": only execution_state says it.
  const run = str(o?.execution_state).toLowerCase();
  return run ? (OUTCOMES[run] ?? "running") : status;
}

// Why an approved change was not carried out, as a key under thAgent.change.why.
const WHY = new Set(["calendar_busy", "profile_changed", "planner_stopped", "payload_changed", "task_scope_changed", "task_command_stopped"]);
export function failedWhy(d: unknown): string {
  const code = str(obj(obj(d)?.result)?.error);
  return WHY.has(code) ? code : "";
}

export type ApprovalRef = { id: string; type: string };
// The reply's approvals array: objects or bare ids.
export function approvalRefs(list: unknown): ApprovalRef[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((x) => {
    const o = obj(x);
    const id = o ? str(o.id ?? o.approval_id) : str(x);
    return id ? [{ id, type: o ? str(o.action_type) : "" }] : [];
  });
}

// ---- report timetable -------------------------------------------------------

export type SlotName = "morning" | "evening";
export type OneOff = { date: string; slot: SlotName; channels: string[]; time: string };
const slotOf = (s: SlotName) => (s === "morning" ? "briefing" : "evening") as "briefing" | "evening";
const hm = (v: unknown) => str(v).slice(0, 5);

// What a slot does on one day: the one-off change first, the timetable next.
export function slotOn(s: Schedule, day: string, slot: SlotName): { channels: string[]; time: string; once: boolean } {
  const key = `${day}:${slot}`;
  const k = slotOf(slot);
  const only = s.overrides?.[key];
  const at = hm(s.override_times?.[key]);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
  const regular = s[`${k}_opt_in`] && (s.work_days ?? []).includes(weekday) ? (s[`${k}_channels`] ?? []) : [];
  return { channels: Array.isArray(only) ? only : regular, time: at || hm(s[`${k}_time`]), once: Array.isArray(only) || !!at };
}
// The channels this account can really use. A call in the app needs the
// agent's voice; the server never says whether it can ring a telephone, so
// that one is only offered to whoever has it on already. A channel chosen
// earlier always stays visible, to be switched off.
export function offeredChannels(s: Schedule, calls: boolean): string[] {
  const chosen = new Set([...(s.briefing_channels ?? []), ...(s.evening_channels ?? []), ...Object.values(s.overrides ?? {}).flat()]);
  return CHANNELS.filter((c) => chosen.has(c) || (c === "in_app_call" ? calls : c === "phone" ? s.phone_consent === true : true));
}
// Calls are paused until this time ("" when they are not).
export function pausedUntil(s: Pick<Schedule, "calls_paused_until">, now = Date.now()): string {
  const m = tk(s.calls_paused_until);
  return m && m.ms > now ? str(s.calls_paused_until) : "";
}
export function oneOffs(s: Schedule, now = Date.now()): OneOff[] {
  const keys = new Set([...Object.keys(s.overrides ?? {}), ...Object.keys(s.override_times ?? {})]);
  return Array.from(keys)
    .flatMap((key) => {
      const m = /^(\d{4}-\d{2}-\d{2}):(morning|evening)$/.exec(key);
      if (!m || m[1] < tkToday(now)) return [];
      const slot = m[2] as SlotName;
      const { channels, time } = slotOn(s, m[1], slot);
      return [{ date: m[1], slot, channels, time }];
    })
    .sort((a, b) => (a.date + (a.slot === "evening" ? 1 : 0)).localeCompare(b.date + (b.slot === "evening" ? 1 : 0)));
}
export type Delivery = OneOff & { once: boolean; quiet: boolean };
export function nextDelivery(s: Schedule, now = Date.now()): Delivery | null {
  const today = tkToday(now);
  const all: (Delivery & { ms: number })[] = [];
  for (let i = 0; i <= HORIZON; i++) {
    const date = addDays(today, i);
    for (const slot of ["morning", "evening"] as const) {
      const on = slotOn(s, date, slot);
      const ms = Date.parse(`${date}T${on.time}:00+05:00`);
      if (!on.channels.length || Number.isNaN(ms) || ms <= now) continue;
      all.push({ date, slot, ...on, quiet: inQuiet(on.time, hm(s.quiet_start), hm(s.quiet_end)), ms });
    }
    if (all.length) break;
  }
  const best = all.sort((a, b) => a.ms - b.ms)[0];
  if (!best) return null;
  return { date: best.date, slot: best.slot, channels: best.channels, time: best.time, once: best.once, quiet: best.quiet };
}
export function inQuiet(time: string, from: string, to: string): boolean {
  if (!time || !from || !to || from === to) return false;
  return from < to ? time >= from && time < to : time >= from || time < to;
}

// ---- strategy ---------------------------------------------------------------

// The professional-only suggestions arrive as free JSON; one flat list of
// readable steps. Multi-line text becomes separate steps.
export function strategySteps(data: unknown): string[] {
  if (data == null) return [];
  if (typeof data === "string") return data.split(/\n+/).map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean);
  if (Array.isArray(data)) return data.flatMap(strategySteps);
  const o = obj(data);
  if (!o) return [];
  const own = str(first(o, ["text", "title", "step", "advice"]));
  if (own) return [own];
  return Object.entries(o).filter(([k]) => !/(secret|token|hash|password|_id$|^id$|revision|_at$)/i.test(k)).flatMap(([, v]) => (typeof v === "string" || typeof v === "object" ? strategySteps(v) : []));
}

// ---- refresh ----------------------------------------------------------------

// Something that changes the day happened in a panel (a task, a decision, a
// case switch): the overview reads itself again.
export const DESK_EVENT = "th-agent:desk";
export const pingDesk = () => window.dispatchEvent(new Event(DESK_EVENT));

// Runs `read` on focus, on the network coming back, on an agent notification
// and after a change made on this page.
export function useDeskRefresh(read: () => void) {
  useEffect(() => {
    const kick = () => document.visibilityState === "visible" && read();
    window.addEventListener("focus", kick);
    window.addEventListener("online", kick);
    window.addEventListener(ALERT_EVENT, read);
    window.addEventListener(DESK_EVENT, read);
    return () => {
      window.removeEventListener("focus", kick);
      window.removeEventListener("online", kick);
      window.removeEventListener(ALERT_EVENT, read);
      window.removeEventListener(DESK_EVENT, read);
    };
  }, [read]);
}
export function useDesk<T>(path: string | null) {
  const q = useData<T>(path, true);
  const { reload } = q;
  useDeskRefresh(useCallback(() => reload(), [reload]));
  return q;
}
