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

export async function getSpaces(signal?: AbortSignal): Promise<ReportSpace[]> {
  const list = asArr(asDict(await http("/workspace/spaces", { signal })).spaces).map((s) => asStr(s));
  return REPORT_SPACES.filter((s) => list.includes(s));
}

export function reportParams(space: ReportSpace, q: ReportQuery): string {
  const p = new URLSearchParams({ space, date_from: q.from, date_to: q.to, compare_from: q.prevFrom, compare_to: q.prevTo });
  const can = SPACE_FILTERS[space];
  for (const k of can) if (q[k]) p.set(k, q[k]);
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
type FilterKey = "region" | "platform" | "source" | "role";
export const SPACE_FILTERS: Record<ReportSpace, readonly FilterKey[]> = {
  admin: ["region", "role", "platform", "source"],
  marketing: ["region", "role", "platform", "source"],
  crm: ["region", "source"],
  hrm: [],
  legal: [],
  developer: [],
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

// ── The person's own arrangement ────────────────────────────────────────
export const TONES = ["teal", "violet", "amber", "slate"] as const;
export const BACKDROPS = ["dawn", "dots", "lines"] as const;
export type Tone = (typeof TONES)[number];
export type Backdrop = (typeof BACKDROPS)[number];
// No tone is the usual blue, no backdrop the plain page.
export type Arrangement = { hidden: string[]; order: string[]; wide: string[]; tones: Record<string, Tone>; backdrop: Backdrop | "" };
export const PLAIN: Arrangement = { hidden: [], order: [], wide: [], tones: {}, backdrop: "" };
const keys = (v: unknown) => asArr(v).filter((x): x is string => typeof x === "string");
export const arrangementOf = (config: Dict): Arrangement => ({
  hidden: keys(config.hidden),
  order: keys(config.order),
  wide: keys(config.wide),
  tones: Object.fromEntries(Object.entries(asDict(config.tones)).flatMap(([k, v]) => TONES.filter((x) => x === v).map((x) => [k, x]))),
  backdrop: BACKDROPS.find((x) => x === config.backdrop) ?? "",
});
// Cards the layout does not know keep the server's order, after the known.
export function arrange(metrics: Metric[], a: Arrangement): Metric[] {
  const at = new Map(a.order.map((k, i) => [k, i]));
  return metrics
    .map((m, i) => ({ m, n: at.get(m.key) ?? a.order.length + i }))
    .sort((x, y) => x.n - y.n)
    .map((x) => x.m);
}
