// Login history and the personal activity journal (TEZKOR_HIMOYA_ACCOUNT_
// SETTINGS 2026-11-28 §3–4). Both are the signed-in user's own records; no
// admin audit endpoint is ever asked for here.
//
//   GET /auth/login-history          → newest first, at most 200 sign-ins
//   GET /auth/security-events        → the same answer, for an older backend
//   GET /users/me/activity?limit&offset → {items, has_more, offset, limit}
//
// Raw security payloads, token families and API paths are never shown: a
// login row is its title, device and time; an activity row is its time,
// section, action and the changed fields with their labels.
import { ApiError, asArr, asDict, asNum, asStr, http } from "@/lib/http";

// ── Login history ─────────────────────────────────────────────────
export type LoginEvent = {
  id: string;
  /** "login" | "login_failed" | anything newer (shown by its title). */
  type: string;
  /** "success" | "failed" | … */
  status: string;
  /** The backend's own (Uzbek) words, e.g. "Kirish amalga oshmadi". */
  title: string;
  deviceName: string;
  ip: string;
  /** "password" | "otp" | "two_factor" | "telegram" | "totp" | … */
  method: string;
  createdAt: string;
};

export const isFailedLogin = (e: Pick<LoginEvent, "type" | "status">): boolean => e.type === "login_failed" || /^(failed|failure|denied|blocked)$/i.test(e.status);

export function normLoginEvent(v: unknown): LoginEvent {
  const d = asDict(v);
  const text = (x: unknown) => (typeof x === "string" ? x.trim() : "");
  return {
    id: asStr(d.id),
    type: text(d.type) || text(d.action) || text(d.event),
    status: text(d.status) || text(d.outcome),
    title: text(d.title) || text(d.title_uz),
    deviceName: text(d.device_name) || text(d.device_label) || text(d.device),
    ip: text(d.ip) || text(d.ip_address),
    method: text(d.authentication_method) || text(d.auth_method),
    createdAt: asStr(d.created_at ?? d.timestamp),
  };
}

const missingRoute = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);

export async function listLoginHistory(): Promise<LoginEvent[]> {
  let raw: unknown;
  try {
    raw = await http("/auth/login-history");
  } catch (e) {
    if (!missingRoute(e)) throw e;
    raw = await http("/auth/security-events");
  }
  const d = asDict(raw);
  const list = Array.isArray(raw) ? raw : asArr(d.items ?? d.data ?? d.events);
  return list.map(normLoginEvent).filter((e) => e.id || e.createdAt);
}

// ── Personal activity journal ─────────────────────────────────────
/** A field value as sent: string, number, boolean, array, object or null. */
export type ChangeValue = unknown;
export type ActivityChange = { field: string; label: string; before: ChangeValue; after: ChangeValue };
export type JournalEntry = {
  id: string;
  action: string;
  /** The backend's title (Uzbek) — title_uz first. */
  title: string;
  /** Uzbek one-line description ("Ma'lumot o'zgartirildi: Hudud"). */
  description: string;
  /** Where in the app it happened, e.g. "Kasbiy profil". Never an API path. */
  section: string;
  outcome: string;
  changes: ActivityChange[];
  createdAt: string;
};
export type JournalPage = { items: JournalEntry[]; hasMore: boolean; offset: number; limit: number };

export const JOURNAL_PAGE = 50;
export const JOURNAL_MAX_LIMIT = 200;

// An API path ("/lawyers/me", "PATCH /x") is not a place a person knows.
const looksLikePath = (s: string) => /^(GET|POST|PUT|PATCH|DELETE)?\s*\/[\w/{}.:-]*$/i.test(s.trim());

export function normChange(v: unknown): ActivityChange | null {
  const d = asDict(v);
  const field = asStr(d.field ?? d.key ?? d.name);
  const label = asStr(d.label ?? d.title);
  if (!field && !label) return null;
  return { field, label, before: d.before ?? d.old ?? null, after: d.after ?? d.new ?? null };
}

export function normJournalEntry(v: unknown): JournalEntry {
  const d = asDict(v);
  const text = (x: unknown) => (typeof x === "string" ? x.trim() : "");
  const section = [d.section, d.detail].map(text).find((s) => s && !looksLikePath(s)) || "";
  const description = [d.description_uz, d.description, typeof d.details === "string" ? d.details : ""].map(text).find((s) => s && !looksLikePath(s)) || "";
  return {
    id: asStr(d.id),
    action: text(d.action) || text(d.type) || text(d.event),
    title: text(d.title_uz) || text(d.title),
    description,
    section,
    outcome: text(d.outcome),
    changes: asArr(d.changes)
      .map(normChange)
      .filter((c): c is ActivityChange => !!c),
    createdAt: asStr(d.created_at ?? d.createdAt ?? d.timestamp),
  };
}

export async function listMyActivityPage(offset = 0, limit = JOURNAL_PAGE): Promise<JournalPage> {
  const lim = Math.min(JOURNAL_MAX_LIMIT, Math.max(1, Math.floor(limit) || JOURNAL_PAGE));
  const off = Math.max(0, Math.floor(offset) || 0);
  const raw = await http(`/users/me/activity?limit=${lim}&offset=${off}`);
  const d = asDict(raw);
  const list = Array.isArray(raw) ? raw : asArr(d.items ?? d.data ?? d.logs);
  const items = list.map(normJournalEntry);
  // An older backend answers a bare list with no paging: nothing more to ask.
  const hasMore = !Array.isArray(raw) && d.has_more === true && items.length > 0;
  return { items, hasMore, offset: d.offset != null ? asNum(d.offset) : off, limit: d.limit != null ? asNum(d.limit) : lim };
}

// ── Showing a changed value ───────────────────────────────────────
// Plain text only (React escapes it; nothing is ever injected as HTML), never
// raw JSON: null / empty → an em dash, booleans → Yes/No, arrays → a comma
// list, objects → "key: value" pairs, long text cut with an ellipsis.
export type ValueWords = { yes: string; no: string; empty?: string };
export const EM_DASH = "—";
const MAX_TEXT = 280;

export function formatChangeValue(v: ChangeValue, words: ValueWords, depth = 0): string {
  const empty = words.empty ?? EM_DASH;
  if (v === null || v === undefined) return empty;
  if (typeof v === "boolean") return v ? words.yes : words.no;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : empty;
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return empty;
    return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s;
  }
  if (Array.isArray(v)) {
    const parts = v.map((x) => formatChangeValue(x, words, depth + 1)).filter((x) => x && x !== empty);
    return parts.length ? parts.join(", ") : empty;
  }
  if (typeof v === "object") {
    if (depth > 1) return "…";
    const parts = Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => {
        const s = formatChangeValue(x, words, depth + 1);
        return s && s !== empty ? `${k}: ${s}` : "";
      })
      .filter(Boolean);
    return parts.length ? parts.join("; ") : empty;
  }
  return empty;
}
