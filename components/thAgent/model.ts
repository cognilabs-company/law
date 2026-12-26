import { useCallback, useEffect, useRef, useState } from "react";
import { http, ApiError, errorCode, isOffline } from "@/lib/http";
import { fmtNum } from "@/lib/date";

// TH AI Agent (backend contract 2026-12-21, PR1 a729eb8): the professional's
// personal agent, the client's order interview and the usage report. The
// server is the authority on every gate; these helpers only keep the page
// from offering what can never work.

export const root = "/agent/assistant";
export const outreach = "/agent/outreach";
export const enc = encodeURIComponent;

export const RULES = ["intake", "client_calls", "screen_guidance", "auto_memory", "voice_approvals", "copilot", "reminders"] as const;
export type RuleKey = (typeof RULES)[number];
export type Rules = Record<RuleKey, boolean>;

export type Profile = {
  revision: number;
  enabled: boolean;
  display_name: string;
  name?: string;
  permissions: Rules;
  telegram_linked: boolean;
  telegram_available: boolean;
};

export type Note = {
  id: string;
  text: string;
  source: string;
  updated_at: string;
  revision: number;
  order_id?: string | null;
  order_title?: string;
  share_with_client_orders?: boolean;
};

export type CaseCard = {
  status: string;
  override: boolean | null;
  enabled: boolean | null;
  revision: number;
  brief_ready?: boolean;
  summary: unknown;
  facts: unknown;
  risks: unknown;
  deadlines: unknown;
  tasks: unknown;
  missing: unknown;
  advice: unknown;
  related_notes?: Note[];
};

export type Decision = {
  id: string;
  action_type: string;
  summary: string;
  status: string;
  risk: string;
  payload_hash: string;
  expires_at: string;
  requested_at?: string | null;
  client_message?: { body_text: string; client_id: string; client_name?: string };
  payload?: unknown;
  execution_state?: string | null;
  result?: unknown;
};
// The order a decision belongs to: the server keeps it inside the payload.
export function orderOf(d: Pick<Decision, "payload">): string {
  const p = (d.payload && typeof d.payload === "object" ? d.payload : {}) as { order_id?: unknown; scope_order_id?: unknown };
  return String(p.scope_order_id || p.order_id || "");
}

export const CHANNELS = ["in_app", "push", "telegram", "in_app_call", "phone"] as const;
export type Schedule = {
  work_start: string;
  work_end: string;
  work_days: number[];
  quiet_start: string;
  quiet_end: string;
  calls_enabled: boolean;
  phone_consent: boolean;
  briefing_opt_in: boolean;
  briefing_time: string;
  briefing_channels: string[];
  evening_opt_in: boolean;
  evening_time: string;
  evening_channels: string[];
  // One-off changes, keyed "YYYY-MM-DD:morning" or "YYYY-MM-DD:evening".
  overrides?: Record<string, string[]>;
  override_times?: Record<string, string>;
  // Set by telling the agent "no calls until 15:00"; empty when not paused.
  calls_paused_until?: string;
};

export type Command = { type: string; href?: string; target?: string; text?: string; payload?: { action_ids?: string[] } };
export type Reply = {
  reply: string;
  run_id: string;
  conversation_id?: string;
  ui_render?: { web?: Command[] };
  error_code?: string;
  status?: string;
  suggestions?: string[];
  approvals?: unknown;
};

export type AgentTask = { id: string; title: string; due_at?: string | null; remind_at?: string; status: string; reminder_minutes_before?: number | null };

export type Report = {
  active_users: number;
  advocates: number;
  jurists: number;
  active_now: number;
  runs: number;
  completed: number;
  daily_average: number;
  avg_agent_minutes: number | null;
  avg_advocate_minutes: number | null;
  avg_jurist_minutes: number | null;
  avg_voice_minutes: number | null;
  edited: number;
  unchanged: number;
  unknown_baseline: number;
  avg_change_percent: number | null;
  tasks: number;
  voice_users: number;
  daily: { date: string; users: number; runs: number; completed: number; voice_minutes: number }[];
};

// The error table of the contract, as a key under thAgent.err.
// "off": the agent is switched off on the server, for everyone; asking again
// does not help ("reportsOff": the reports alone, the rest works). The others
// are answers that say exactly what is wrong.
export type ErrKey = "auth" | "denied" | "missing" | "stale" | "invalid" | "busy" | "down" | "generic" | "off" | "reportsOff" | "callOff" | "callBusy" | "memoryFull" | "optIn" | "clientNeeded" | "sensitive" | "contacts";
const CODES: Record<string, ErrKey> = {
  agent_core_required: "off",
  agent_core_disabled: "off",
  agent_orchestrator_disabled: "off",
  agent_kill_switch: "off",
  interview_call_disabled: "callOff",
  call_busy: "callBusy",
  memory_full: "memoryFull",
  agent_outreach_disabled: "reportsOff",
  briefing_opt_in_required: "optIn",
  client_required: "clientNeeded",
  sensitive_memory: "sensitive",
  chat_policy: "contacts",
};
// Asking again answers the same.
export const switchedOff = (k?: ErrKey) => k === "off" || k === "reportsOff";
// The account may no longer see what it saw: nothing old stays on screen.
export const lostAccess = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404);
export function errKey(e: unknown): ErrKey {
  if (e instanceof ApiError) {
    const named = CODES[errorCode(e)];
    if (named) return named;
    if (e.status === 401) return "auth";
    if (e.status === 403) return "denied";
    if (e.status === 404) return "missing";
    if (e.status === 409) return "stale";
    if (e.status === 422) return "invalid";
    if (e.status === 429) return "busy";
    if (e.status === 503) return "down";
  }
  return isOffline(e) ? "down" : "generic";
}

// The error sentence, with the server's own waiting time on a 429.
type ErrText = (key: ErrKey | "busyIn", values?: { s: number }) => string;
export function errText(te: ErrText, e: unknown): string {
  const s = e instanceof ApiError && e.status === 429 ? Math.ceil(e.retryAfter ?? 0) : 0;
  return s > 0 ? te("busyIn", { s }) : te(errKey(e));
}

// Retry-After: the control stays off until the server's time has passed.
export function useHold(): [boolean, (e: unknown) => void] {
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hold = useCallback((e: unknown) => {
    const s = e instanceof ApiError && e.status === 429 ? (e.retryAfter ?? 0) : 0;
    if (s <= 0) return;
    clearTimeout(timer.current);
    setHeld(true);
    timer.current = setTimeout(() => setHeld(false), Math.min(s, 3600) * 1000);
  }, []);
  return [held, hold];
}

// One GET, keyed by its path: a stale answer for another path is never shown.
// With `keep`, a passing failure (network, 429, 5xx) leaves the last answer on
// screen beside the error; losing access (401, 403, 404) always removes it.
export function useData<T>(path: string | null, keep = false) {
  const [state, set] = useState<{ path: string; data?: T; error?: ErrKey; status?: number }>();
  const [count, tick] = useState(0);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    http<T>(path, { signal: abort.signal })
      .then((data) => {
        if (!abort.signal.aborted) set({ path, data });
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        const error = errKey(e);
        const status = e instanceof ApiError ? e.status : 0;
        const gone = lostAccess(e);
        set((old) => ({ path, error, status, data: keep && !gone && old?.path === path ? old.data : undefined }));
      });
    return () => abort.abort();
  }, [path, count, keep]);
  const mine = !!path && state?.path === path;
  const reload = useCallback(() => tick((n) => n + 1), []);
  return {
    data: mine ? state.data : undefined,
    error: mine ? state.error : undefined,
    status: mine ? state.status : undefined,
    reload,
  };
}

export function write<T>(path: string, body: unknown, method = "POST") {
  return http<T>(path, { method, body: JSON.stringify(body) });
}

// The profile PUT takes exactly four writable fields; every returned flag is
// kept so an edit never drops one the page does not know about.
export function profileBody(p: Profile) {
  return { revision: p.revision, enabled: p.enabled, display_name: p.display_name.trim(), permissions: { ...p.permissions } };
}

// A guided preview may only open the professional's own portal pages, with
// no fragment, traversal, encoded separators or redirect-like parameters.
export function safeDestination(href: string, role: string) {
  if (!href || href.includes("#") || /[\\\s#]|%2e|%2f|%5c|\.\./i.test(href.split("?")[0])) return "";
  const [path, query = ""] = href.split("?");
  if (!["advocate", "lawyer"].includes(role) || !(path === "/portal/" + role || path.startsWith("/portal/" + role + "/"))) return "";
  if (!/^\/portal\/[a-z]+(\/[a-zA-Z0-9_-]+)*$/.test(path)) return "";
  if (/(?:redirect|returnto|callback|token|next|url|action|submit)/i.test(Array.from(new URLSearchParams(query).keys()).join(" "))) return "";
  return href;
}

export const INTAKE_STATUSES = ["accepted", "started", "in_progress", "assigned"];
export function intakeEligible(order: string, status: string) {
  return Boolean(order) && INTAKE_STATUSES.includes(status);
}

// Minutes per active professional-day; a missing denominator is no data, not zero.
export function agentMinutes(value: number | null | undefined, locale: string, unit: string) {
  return value == null || !Number.isFinite(value) ? "—" : `${fmtNum(value, locale, 2) || "0"} ${unit}`;
}

// Share of reused texts kept unchanged; the unknown baseline stays apart.
export function unchangedShare(r: Pick<Report, "edited" | "unchanged">): number | null {
  const total = r.edited + r.unchanged;
  return total > 0 ? Math.round((100 * r.unchanged) / total) : null;
}

// The case card's sections arrive as free JSON (a string, a list of strings
// or of objects). Pull out readable lines; hide anything secret-looking and
// bare record ids. `word` is a server code (a status, a severity) and `field`
// the key a value came under: the page puts both into words, never raw.
export type Line = { text: string; note?: string; word?: string; field?: string; at?: string; id?: string };
const TEXT_KEYS = ["title", "text", "label", "name", "summary", "description", "question", "value"];
const NOTE_KEYS = ["detail", "details", "reason", "note", "answer"];
const WORD_KEYS = ["status", "severity", "risk", "priority"];
const AT_KEYS = ["due_at", "deadline_at", "date", "at", "due", "deadline"];
const SECRET = /(secret|token|hash|password)/i;
const OPAQUE = /(^id$|_ids?$|^revision$)/i;
export function linesOf(data: unknown): Line[] {
  if (data == null || data === "") return [];
  if (typeof data === "string" || typeof data === "number") return [{ text: String(data) }];
  if (Array.isArray(data)) return data.flatMap(linesOf);
  if (typeof data === "object") {
    const o = data as Record<string, unknown>;
    const pick = (keys: string[]) => keys.map((k) => o[k]).find((v) => typeof v === "string" && v.trim()) as string | undefined;
    const text = pick(TEXT_KEYS);
    if (text) {
      const line: Line = { text, note: pick(NOTE_KEYS), at: pick(AT_KEYS), id: typeof o.id === "string" ? o.id : undefined };
      const word = pick(WORD_KEYS);
      if (word) line.word = word;
      // A list inside (the documents of a package) is part of what is read.
      const inside = Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? under(k, v) : []));
      return [line, ...inside];
    }
    return Object.entries(o).flatMap(([k, v]) => under(k, v));
  }
  return [];
}
function under(key: string, v: unknown): Line[] {
  if (v == null || v === "" || SECRET.test(key) || OPAQUE.test(key)) return [];
  if (typeof v !== "object") return [{ text: String(v), field: key }];
  return linesOf(v).map((l) => (l.field ? l : { ...l, field: key }));
}

// A Tashkent date + time → ISO, whatever zone the browser is in; empty when
// no date was picked.
export function dueIso(date: string, time: string): string {
  if (!date) return "";
  const at = new Date(`${date}T${time || "09:00"}:00+05:00`);
  return Number.isNaN(at.getTime()) ? "" : at.toISOString();
}
