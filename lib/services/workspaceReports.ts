// Workspace reports (2026-12-21 web guide §10–11): the metrics of one space
// for two periods, their Excel export, the person's own card layout and the
// requests for a metric that is not there yet. The server decides which
// spaces an account has; every call names one.
import { ApiError, asArr, asDict, asStr, http, httpBlobNamed, type Dict } from "@/lib/http";

export const REPORT_SPACES = ["admin", "crm", "marketing", "hrm", "legal", "developer"] as const;
export type ReportSpace = (typeof REPORT_SPACES)[number];

export type MetricRow = { label: string; value: number | null; previous: number | null };
export type Metric = MetricRow & { key: string; section: string; unit: string; rows: MetricRow[] };
export type DevRequest = { id: string; space: string; title: string; description: string; status: "new" | "doing" | "done"; unseen: boolean; metricKey: string };
export type Layout = { revision: number; config: Dict };
export type Overview = { metrics: Metric[]; layout: Layout; requests: DevRequest[]; developer: boolean };
export type ReportQuery = {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  region: string;
  platform: string;
  source: string;
  role: string;
  status: string;
  service: string;
};

// A missing value stays missing: it must never read as a measured zero.
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const rowOf = (v: unknown): MetricRow => {
  const d = asDict(v);
  return { label: asStr(d.label), value: num(d.value), previous: num(d.previous) };
};

export function overviewOf(raw: unknown): Overview {
  const d = asDict(raw);
  const layout = asDict(d.layout);
  return {
    metrics: asArr(d.metrics)
      .map((m) => ({ ...rowOf(m), key: asStr(asDict(m).key), section: asStr(asDict(m).section), unit: asStr(asDict(m).unit), rows: asArr(asDict(m).rows).map(rowOf) }))
      .filter((m) => m.key),
    layout: { revision: num(layout.revision) ?? 0, config: asDict(layout.config) },
    requests: asArr(d.requests)
      .map(asDict)
      .filter((r) => r.id)
      .map((r) => ({
        id: asStr(r.id),
        space: asStr(r.space),
        title: asStr(r.title),
        description: asStr(r.description),
        status: r.status === "doing" || r.status === "done" ? r.status : "new",
        unseen: r.unseen === true,
        metricKey: asStr(r.metric_key),
      })),
    developer: d.developer === true,
  };
}

// Every space of the account, the cabinets of clients and advocates too.
export async function getAllSpaces(signal?: AbortSignal): Promise<string[]> {
  return asArr(asDict(await http("/workspace/spaces", { signal })).spaces).map((s) => asStr(s)).filter(Boolean);
}
export async function getSpaces(signal?: AbortSignal): Promise<ReportSpace[]> {
  const list = await getAllSpaces(signal);
  return REPORT_SPACES.filter((s) => list.includes(s));
}

export function reportParams(space: ReportSpace, q: ReportQuery): string {
  const p = new URLSearchParams({ space, date_from: q.from, date_to: q.to, compare_from: q.prevFrom, compare_to: q.prevTo });
  const can = SPACE_FILTERS[space];
  for (const k of can) if (q[k]) p.set(k === "service" ? "service_id" : k, q[k]);
  return p.toString();
}
export async function getOverview(space: ReportSpace, q: ReportQuery, signal?: AbortSignal): Promise<Overview> {
  return overviewOf(await http(`/workspace/overview?${reportParams(space, q)}`, { signal }));
}

const XLSX = "spreadsheetml";
export async function exportReport(space: ReportSpace, q: ReportQuery, keys: string[]): Promise<{ blob: Blob; name: string }> {
  const file = await httpBlobNamed(`/workspace/export?${reportParams(space, q)}${keys.length ? `&metrics=${encodeURIComponent(keys.join(","))}` : ""}`);
  // An error page saved as .xlsx would only fail later, in Excel.
  if (!file.blob.type.includes(XLSX)) throw new ApiError(502, "not_xlsx");
  return { blob: file.blob, name: file.name || `Hisobot-${q.from}-${q.to}.xlsx` };
}

export async function saveLayout(space: ReportSpace, layout: Layout): Promise<Layout> {
  const d = asDict(await http(`/workspace/layout/${space}`, { method: "PUT", body: JSON.stringify(layout) }));
  return { revision: num(d.revision) ?? layout.revision + 1, config: asDict(d.config) };
}
export async function requestMetric(space: ReportSpace, title: string, description: string): Promise<void> {
  await http("/workspace/requests", { method: "POST", body: JSON.stringify({ space, title, description }) });
}
export async function resolveRequest(id: string, status: "doing" | "done" | "seen", metricKey = ""): Promise<void> {
  await http(`/workspace/requests/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status, metric_key: metricKey }) });
}

// ── What each space can be narrowed by ──────────────────────────────────
export const FILTER_KEYS = ["region", "role", "platform", "source", "status", "service"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export const SPACE_FILTERS: Record<ReportSpace, readonly FilterKey[]> = {
  admin: ["region", "role", "platform", "source", "status", "service"],
  marketing: ["region", "role", "platform", "source", "status", "service"],
  crm: ["region", "source", "service"],
  hrm: [],
  legal: [],
  developer: [],
};

// Order states in the server's own words (wsText puts them in the page's language).
export const ORDER_STATES: Record<string, string> = {
  new: "Yangi",
  pending_payment: "To‘lov kutilmoqda",
  waiting_payment: "To‘lov navbatida",
  paid: "To‘langan",
  sent_to_seller: "Mutaxassisga yuborilgan",
  seller_selection: "Mutaxassis tanlanmoqda",
  accepted: "Qabul qilingan",
  started: "Boshlangan",
  in_progress: "Bajarilmoqda",
  completed: "Yakunlangan",
  rated: "Baholangan",
  cancelled: "Bekor qilingan",
};

// ── Periods, in Tashkent calendar days ──────────────────────────────────
const DAY = 86_400_000;
export const todayTk = (now = Date.now()) => new Date(now + 5 * 3_600_000).toISOString().slice(0, 10);
export const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const span = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export const PERIODS = ["today", "week", "month", "d7", "d30", "d90", "custom"] as const;
export type Period = (typeof PERIODS)[number];
type Range = { from: string; to: string; prevFrom: string; prevTo: string };

// The equal stretch right before the chosen one.
export function before(from: string, to: string): Pick<Range, "prevFrom" | "prevTo"> {
  const prevTo = shift(from, -1);
  return { prevFrom: shift(prevTo, -span(from, to)), prevTo };
}
// "This week" and "this month" run up to today and stand against the same
// days of the week or month before, not against a whole one.
export function rangeOf(p: Exclude<Period, "custom">, today = todayTk()): Range {
  if (p === "week") {
    const from = shift(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
    return { from, to: today, prevFrom: shift(from, -7), prevTo: shift(today, -7) };
  }
  if (p === "month") {
    const from = `${today.slice(0, 7)}-01`;
    const last = shift(from, -1);
    const same = `${last.slice(0, 7)}-${today.slice(8)}`;
    return { from, to: today, prevFrom: `${last.slice(0, 7)}-01`, prevTo: same > last ? last : same };
  }
  const days = { today: 1, d7: 7, d30: 30, d90: 90 }[p];
  const from = shift(today, 1 - days);
  return { from, to: today, ...before(from, today) };
}

// ── Change against the previous period ──────────────────────────────────
// diff: absolute (percentage points for a share); pct: relative, only when
// there is something to divide by.
export function changeOf(m: Pick<Metric, "value" | "previous" | "unit">): { diff: number; pct: number | null } | null {
  if (m.value === null || m.previous === null) return null;
  const diff = m.value - m.previous;
  return { diff, pct: m.unit === "%" || !m.previous ? null : (diff * 100) / Math.abs(m.previous) };
}
const DOWN_IS_GOOD = new Set(["cancellations", "order_cancelled", "order_unpaid", "refunds", "unpaid", "pending", "abandoned", "no_views", "client_losses", "duration", "uninstalls"]);
const NEUTRAL = new Set(["expenses", "salary", "sos", "average", "duration_sample", "anonymous_opens", "employees", "suggestion", "document", "editions", "myid_attempts", "order_new", "order_accepted", "order_in_progress"]);
export function toneOf(key: string, diff: number): "good" | "bad" | "flat" {
  if (!diff || NEUTRAL.has(key)) return "flat";
  return diff > 0 === DOWN_IS_GOOD.has(key) ? "bad" : "good";
}
export const FUNNELS = new Set(["entry_funnel", "client_views"]);

// What each stage kept and lost against the one before it, and where the most
// people and the largest share of them were lost.
export type Stage = { row: MetricRow; ofFirst: number | null; kept: number | null; lost: number; lostPct: number | null; mostLost: boolean; worstShare: boolean };
export function stagesOf(rows: readonly MetricRow[]): Stage[] {
  const first = rows[0]?.value ?? 0;
  const out: Stage[] = rows.map((row, i) => {
    const prior = i ? rows[i - 1].value : null;
    const known = prior !== null && prior > 0 && row.value !== null;
    const lost = prior !== null && row.value !== null ? Math.max(0, prior - row.value) : 0;
    return { row, ofFirst: first && row.value !== null ? (row.value * 100) / first : null, kept: known ? (row.value! * 100) / prior : null, lost, lostPct: known ? (lost * 100) / prior : null, mostLost: false, worstShare: false };
  });
  const most = Math.max(0, ...out.map((s) => s.lost));
  const worst = Math.max(0, ...out.map((s) => s.lostPct ?? 0));
  for (const s of out) {
    s.mostLost = most > 0 && s.lost === most;
    s.worstShare = worst > 0 && s.lostPct === worst;
  }
  return out;
}
// Shares are shown only where the rows are parts of the total.
export function hasShares(m: Pick<Metric, "value" | "unit" | "rows" | "key">): boolean {
  if (FUNNELS.has(m.key) || m.unit === "%" || !m.value || m.rows.length < 2) return false;
  return Math.abs(m.rows.reduce((n, r) => n + (r.value ?? 0), 0) - m.value) < 0.5;
}
// Stages keep their order; anything else goes largest first.
export const rowsOf = (m: Pick<Metric, "key" | "rows">): MetricRow[] =>
  FUNNELS.has(m.key) || /^\d\. /.test(m.rows[0]?.label ?? "") ? m.rows : [...m.rows].sort((a, b) => (b.value ?? -1) - (a.value ?? -1));

// ── The person's own arrangement ────────────────────────────────────────
export const TONES = ["teal", "violet", "amber", "slate"] as const;
export const BACKDROPS = ["dawn", "dots", "lines"] as const;
// Pictures already published with the site; a layout names one of these and
// never carries an address of its own.
export const PHOTOS = ["law-library", "tashkent", "modern-office", "blue-wall"] as const;
export const CHARTS = ["bars", "columns", "table", "none"] as const;
export type Tone = (typeof TONES)[number];
export type Backdrop = (typeof BACKDROPS)[number] | (typeof PHOTOS)[number];
export type Chart = (typeof CHARTS)[number];
export type SavedPeriod = Exclude<Period, "custom">;

// A report put together by hand and kept under a name.
export const GROUPS = ["none", "section", "rows"] as const;
export const COLUMNS = ["now", "before", "diff", "pct", "share"] as const;
export const ORDERS = ["own", "change", "name"] as const;
export type Column = (typeof COLUMNS)[number];
export type Build = { keys: string[]; group: (typeof GROUPS)[number]; view: "table" | "bars" | "columns"; columns: Column[]; order: (typeof ORDERS)[number] };
export type Preset = Build & { name: string; period: SavedPeriod | ""; filters: Partial<Record<FilterKey, string>> };
export const BUILD: Build = { keys: [], group: "section", view: "table", columns: ["now", "before", "diff", "pct"], order: "own" };
export const PRESET_MAX = 20;
export const PRESET_NAME_MAX = 60;

// No tone is the usual blue, no backdrop the plain page, no chart the usual
// one, no period the last 30 days.
export type Arrangement = { hidden: string[]; order: string[]; wide: string[]; tones: Record<string, Tone>; charts: Record<string, Chart>; backdrop: Backdrop | ""; period: SavedPeriod | ""; presets: Preset[] };
export const PLAIN: Arrangement = { hidden: [], order: [], wide: [], tones: {}, charts: {}, backdrop: "", period: "", presets: [] };
const keys = (v: unknown) => asArr(v).filter((x): x is string => typeof x === "string");
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);
const known = <T extends string>(list: readonly T[], v: unknown): Record<string, T> =>
  Object.fromEntries(Object.entries(asDict(v)).flatMap(([k, x]) => { const hit = oneOf(list, x); return hit ? [[k, hit]] : []; }));
const periodOf = (v: unknown): SavedPeriod | "" => { const p = oneOf(PERIODS, v); return p && p !== "custom" ? p : ""; };

export function presetOf(raw: unknown): Preset | null {
  const d = asDict(raw);
  const name = asStr(d.name).trim().slice(0, PRESET_NAME_MAX);
  const list = [...new Set(keys(d.keys))];
  if (!name || !list.length) return null;
  const f = asDict(d.filters);
  const columns = COLUMNS.filter((c) => keys(d.columns).includes(c));
  return {
    name,
    keys: list,
    group: oneOf(GROUPS, d.group) ?? BUILD.group,
    view: oneOf(["table", "bars", "columns"] as const, d.view) ?? BUILD.view,
    columns: columns.length ? columns : BUILD.columns,
    order: oneOf(ORDERS, d.order) ?? BUILD.order,
    period: periodOf(d.period),
    filters: Object.fromEntries(FILTER_KEYS.flatMap((k) => (typeof f[k] === "string" && f[k] ? [[k, f[k]]] : []))),
  };
}
export const arrangementOf = (config: Dict): Arrangement => ({
  hidden: keys(config.hidden),
  order: keys(config.order),
  wide: keys(config.wide),
  tones: known(TONES, config.tones),
  charts: known(CHARTS, config.charts),
  backdrop: oneOf([...BACKDROPS, ...PHOTOS], config.backdrop) ?? "",
  period: periodOf(config.period),
  presets: asArr(config.presets).map(presetOf).filter((p): p is Preset => !!p).slice(0, PRESET_MAX),
});
// The server refuses a larger layout; said before sending, not after.
export const LAYOUT_MAX_BYTES = 307_200;
export const fitsLayout = (config: Dict): boolean => new TextEncoder().encode(JSON.stringify(config)).length <= LAYOUT_MAX_BYTES;

// Cards the layout does not know keep the server's order, after the known.
export function arrange(metrics: Metric[], a: Pick<Arrangement, "order">): Metric[] {
  const at = new Map(a.order.map((k, i) => [k, i]));
  return metrics
    .map((m, i) => ({ m, n: at.get(m.key) ?? a.order.length + i }))
    .sort((x, y) => x.n - y.n)
    .map((x) => x.m);
}

// ── The report put together by hand ─────────────────────────────────────
// Only chosen figures, in the chosen order; a key that is not in this
// answer (another filter, a right taken away) is simply not there.
export function built(metrics: readonly Metric[], b: Pick<Build, "keys" | "order">, say: (m: Metric) => string): Metric[] {
  const list = b.keys.flatMap((k) => metrics.find((m) => m.key === k) ?? []);
  if (b.order === "name") return list.sort((x, y) => say(x).localeCompare(say(y)));
  if (b.order === "change") {
    const size = (m: Metric) => { const c = changeOf(m); return c ? Math.abs(c.pct ?? (m.unit === "%" ? c.diff : c.diff ? Infinity : 0)) : -1; };
    return list.sort((x, y) => (size(y) === size(x) ? 0 : size(y) - size(x)));
  }
  return list;
}
// The report being put together lives in the address, so Back and a shared
// link bring it back as it was.
export const BUILD_PARAMS = ["keys", "group", "show", "cols", "sort"] as const;
export function buildOf(p: { get: (k: string) => string | null }): Build {
  const cut = (k: string) => (p.get(k) ?? "").split(",").filter(Boolean);
  const columns = COLUMNS.filter((c) => cut("cols").includes(c));
  return {
    keys: [...new Set(cut("keys"))],
    group: oneOf(GROUPS, p.get("group")) ?? BUILD.group,
    view: oneOf(["table", "bars", "columns"] as const, p.get("show")) ?? BUILD.view,
    columns: columns.length ? columns : BUILD.columns,
    order: oneOf(ORDERS, p.get("sort")) ?? BUILD.order,
  };
}
export const buildParams = (b: Build): Record<(typeof BUILD_PARAMS)[number], string> => ({
  keys: b.keys.join(","),
  group: b.group === BUILD.group ? "" : b.group,
  show: b.view === BUILD.view ? "" : b.view,
  cols: b.columns.join() === BUILD.columns.join() ? "" : b.columns.join(","),
  sort: b.order === BUILD.order ? "" : b.order,
});
