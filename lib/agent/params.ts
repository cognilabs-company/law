// Query parameters the agent's navigate hrefs carry (section F, "Parameter
// semantics"), read by each page once when it mounts or when they change.
// Pure: no React, no DOM.

const MAX = 200;
const clean = (v: string | null | undefined) => (v ?? "").trim().slice(0, MAX);

type Search = URLSearchParams | string;
const sp = (s: Search) => (typeof s === "string" ? new URLSearchParams(s.startsWith("?") ? s.slice(1) : s) : s);

// Every parameter the agent may put on a web href.
export const AGENT_PARAMS = ["folder", "case", "client", "file", "q", "type", "page", "range", "status", "payment_status", "date", "date_from", "date_to", "focus", "day", "room", "order"] as const;

export function agentParams(s: Search): Record<string, string> {
  const p = sp(s);
  const out: Record<string, string> = {};
  for (const k of AGENT_PARAMS) {
    const v = clean(p.get(k));
    if (v) out[k] = v;
  }
  return out;
}

// The page's own query string without the agent's parameters (`tab` and
// anything else stay).
export function withoutAgentParams(search: string, keys: readonly string[] = AGENT_PARAMS): string {
  const p = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const k of keys) p.delete(k);
  const q = p.toString();
  return q ? `?${q}` : "";
}

// ── Dates: Asia/Tashkent is UTC+5 all year ────────────────────────────────
const TZ_MS = 5 * 3600_000;
const DAY_MS = 86_400_000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isYmd(v: string): boolean {
  const m = YMD.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// 00:00 of a Tashkent calendar day, as epoch ms.
export function tashkentStart(ymd: string): number {
  const m = YMD.exec(ymd);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) - TZ_MS;
}

export function tashkentYmd(ms: number): string {
  return new Date(ms + TZ_MS).toISOString().slice(0, 10);
}

export type DayRange = { from: string; to: string; startMs: number; endMs: number };

// [from 00:00, to 24:00) in Tashkent; the pair may come in either order.
export function tashkentRange(from: string, to: string): DayRange | null {
  const a = isYmd(from) ? from : isYmd(to) ? to : "";
  const b = isYmd(to) ? to : a;
  if (!a) return null;
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return { from: lo, to: hi, startMs: tashkentStart(lo), endMs: tashkentStart(hi) + DAY_MS };
}

export const DATE_PRESETS = ["today", "yesterday", "week", "month"] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];
export const isPreset = (v: string): v is DatePreset => (DATE_PRESETS as readonly string[]).includes(v);

// Only when the server sent the label without the explicit pair (it should
// not): today, yesterday, this week from Monday, this month from the 1st.
export function presetRange(label: string, now = Date.now()): DayRange | null {
  const today = tashkentYmd(now);
  if (label === "today") return tashkentRange(today, today);
  if (label === "yesterday") {
    const y = tashkentYmd(now - DAY_MS);
    return tashkentRange(y, y);
  }
  if (label === "week") {
    const dow = (new Date(tashkentStart(today) + TZ_MS).getUTCDay() + 6) % 7;
    return tashkentRange(tashkentYmd(tashkentStart(today) - dow * DAY_MS), today);
  }
  if (label === "month") return tashkentRange(`${today.slice(0, 8)}01`, today);
  return null;
}

export function inRange(iso: string, r: DayRange | null): boolean {
  if (!r) return true;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return false;
  return t >= r.startMs && t < r.endMs;
}

// The date filter of an href: the explicit pair wins, `date` is the chip's
// label (and the range only when no pair came).
export type DateFilter = { label: DatePreset | ""; range: DayRange };
export function dateFilterOf(s: Search, now = Date.now()): DateFilter | null {
  const p = agentParams(s);
  const label = p.date && isPreset(p.date) ? p.date : "";
  const range = p.date_from || p.date_to ? tashkentRange(p.date_from ?? "", p.date_to ?? "") : label ? presetRange(label, now) : null;
  return range ? { label, range } : null;
}

// ── Per page ──────────────────────────────────────────────────────────────
export const ORDER_TABS = ["all", "pending", "active", "completed", "cancelled"] as const;
export type OrderTab = (typeof ORDER_TABS)[number];

export type OrderParams = { status: OrderTab | null; paymentStatus: string; date: DateFilter | null; client: string; q: string; focus: string };
export function orderParams(s: Search, now = Date.now()): OrderParams {
  const p = agentParams(s);
  const st = (p.status ?? "").toLowerCase();
  return {
    status: (ORDER_TABS as readonly string[]).includes(st) ? (st as OrderTab) : null,
    paymentStatus: (p.payment_status ?? "").toLowerCase(),
    date: dateFilterOf(s, now),
    client: p.client ?? "",
    q: p.q ?? "",
    focus: p.focus ?? "",
  };
}

export const TASK_STATUSES = ["all", "todo", "doing", "review", "done", "open"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskParams = { status: TaskStatus | null; focus: string; client: string; case: string; q: string };
export function taskParams(s: Search): TaskParams {
  const p = agentParams(s);
  const st = (p.status ?? "").toLowerCase();
  return { status: (TASK_STATUSES as readonly string[]).includes(st) ? (st as TaskStatus) : null, focus: p.focus ?? "", client: p.client ?? "", case: p.case ?? "", q: p.q ?? "" };
}

// `range`: "start-end" character offsets into the extracted text.
export function charRange(v: string): [number, number] | null {
  const m = /^(\d{1,9})\s*-\s*(\d{1,9})$/.exec((v || "").trim());
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return b > a ? [a, b] : null;
}

export type FileParams = { folder: string; client: string; file: string; q: string; type: string; page: number | null; range: [number, number] | null };
export function fileParams(s: Search): FileParams {
  const p = agentParams(s);
  const page = /^\d{1,5}$/.test(p.page ?? "") ? Number(p.page) : null;
  return { folder: p.folder ?? "", client: p.client ?? "", file: p.file ?? "", q: p.q ?? "", type: (p.type ?? "").toLowerCase().replace(/^\./, ""), page: page && page > 0 ? page : null, range: charRange(p.range ?? "") };
}

// The file type filter: an extension ("pdf") or a family ("image", "doc").
export function fileTypeMatches(ext: string, type: string): boolean {
  if (!type) return true;
  const e = (ext || "").toLowerCase().replace(/^\./, "");
  if (e === type) return true;
  if (type === "image") return /^(png|jpe?g|gif|webp|heic)$/.test(e);
  if (type === "doc" || type === "word") return /^(docx?|rtf|odt|txt)$/.test(e);
  if (type === "sheet" || type === "excel") return /^(xlsx?|csv|ods)$/.test(e);
  if (type === "jpg" || type === "jpeg") return /^jpe?g$/.test(e);
  return false;
}

export type CalendarParams = { day: string; range: DayRange | null; case: string; focus: string };
export function calendarParams(s: Search): CalendarParams {
  const p = agentParams(s);
  const day = isYmd(p.day ?? "") ? (p.day as string) : "";
  return { day, range: p.date_from || p.date_to ? tashkentRange(p.date_from ?? "", p.date_to ?? "") : null, case: p.case ?? "", focus: p.focus ?? "" };
}
