import { useEffect, useState } from "react";
import { http, ApiError, isOffline } from "@/lib/http";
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

export type Note = { id: string; text: string; source: string; updated_at: string; revision: number };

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
};

export type Decision = {
  id: string;
  action_type: string;
  summary: string;
  status: string;
  risk: string;
  payload_hash: string;
  expires_at: string;
  client_message?: { body_text: string; client_id: string; client_name?: string };
  payload?: unknown;
};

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
};

export type AgentTask = { id: string; title: string; due_at?: string; remind_at?: string; status: string };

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

export type IntakeState = "unavailable" | "pending" | "active" | "human" | "declined" | "completed";
export type CallState = "queued" | "calling" | "failed" | "completed" | "cancelled" | "";
export type Intake = {
  order_id: string;
  state: IntakeState;
  revision: number;
  can_request_call?: boolean;
  call_state?: CallState;
  disclosure: string;
  question: string;
  answers: { question: string; text: string }[];
};

// The error table of the contract, as a key under thAgent.err.
export type ErrKey = "auth" | "denied" | "missing" | "stale" | "invalid" | "busy" | "down" | "generic";
export function errKey(e: unknown): ErrKey {
  if (e instanceof ApiError) {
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

// One GET, keyed by its path: a stale answer for another path is never shown.
export function useData<T>(path: string | null) {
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
        if (!abort.signal.aborted) set({ path, error: errKey(e), status: e instanceof ApiError ? e.status : 0 });
      });
    return () => abort.abort();
  }, [path, count]);
  const mine = !!path && state?.path === path;
  return {
    data: mine ? state.data : undefined,
    error: mine ? state.error : undefined,
    status: mine ? state.status : undefined,
    reload: () => tick((n) => n + 1),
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

// The client's phone answer: only for an active interview the server says
// can be called, never for the professional, never twice while one runs.
export function intakePhone(pro: boolean, item?: { state: string; call_state?: string; can_request_call?: boolean }) {
  const busy = item?.call_state === "queued" || item?.call_state === "calling";
  return { busy, allowed: !pro && !busy && item?.state === "active" && item.can_request_call === true };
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
// or of objects). Pull out readable lines; hide anything secret-looking.
export type Line = { text: string; note?: string; at?: string };
const TEXT_KEYS = ["title", "text", "label", "name", "summary", "description", "question", "value"];
const NOTE_KEYS = ["detail", "details", "reason", "note", "status", "severity", "answer"];
const AT_KEYS = ["due_at", "deadline_at", "date", "at", "due", "deadline"];
const SECRET = /(secret|token|hash|password)/i;
export function linesOf(data: unknown): Line[] {
  if (data == null || data === "") return [];
  if (typeof data === "string" || typeof data === "number") return [{ text: String(data) }];
  if (Array.isArray(data)) return data.flatMap(linesOf);
  if (typeof data === "object") {
    const o = data as Record<string, unknown>;
    const pick = (keys: string[]) => keys.map((k) => o[k]).find((v) => typeof v === "string" && v.trim()) as string | undefined;
    const text = pick(TEXT_KEYS);
    if (text) return [{ text, note: pick(NOTE_KEYS), at: pick(AT_KEYS) }];
    return Object.entries(o)
      .filter(([k, v]) => !SECRET.test(k) && v != null && v !== "" && typeof v !== "object")
      .map(([k, v]) => ({ text: String(v), note: k.replaceAll("_", " ") }));
  }
  return [];
}

// Local date + time → ISO; empty when no date was picked.
export function dueIso(date: string, time: string): string {
  if (!date) return "";
  const at = new Date(`${date}T${time || "09:00"}:00`);
  return Number.isNaN(at.getTime()) ? "" : at.toISOString();
}
