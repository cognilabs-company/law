import { http, httpBlobNamed } from "@/lib/http";
import { saveBlob } from "@/lib/download";

export const SPACES = ["admin", "crm", "marketing", "hrm", "pro", "web", "legal", "developer"] as const;
export type Space = (typeof SPACES)[number];
export const isSpace = (v: string): v is Space => (SPACES as readonly string[]).includes(v);

export const SPACE_LABEL: Record<Space, string> = {
  admin: "Boshqaruv",
  crm: "CRM",
  marketing: "Marketing",
  hrm: "Kadrlar",
  pro: "Mutaxassislar",
  web: "Veb-sayt",
  legal: "Yuridik",
  developer: "Dasturchi",
};

export const SPACE_LEAD: Record<Space, string> = {
  admin: "Moliya, xarajatlar va umumiy ko'rsatkichlar bir joyda.",
  crm: "Mijozlar, murojaatlar va savdo jarayoni natijalari.",
  marketing: "Reklama, manbalar va murojaatlar samaradorligi.",
  hrm: "Xodimlar, davomat va jamoa ko'rsatkichlari.",
  pro: "Yurist va advokatlar faoliyati hamda daromadi.",
  web: "Sayt tashrifchilari va xizmatlarga qiziqish.",
  legal: "Hujjatlar, shartnomalar va yuridik ishlar holati.",
  developer: "Tizim holati va ishlab chiqish so'rovlari.",
};

export type QuickLink = { space: Space; href: string; label: string; hint: string };
export const QUICK_LINKS: QuickLink[] = [
  {space:"pro",href:"/workspace/pro/agent",label:"TH AI Agent",hint:"Ovoz, vazifalar va eslatmalar"},
  {space:"admin",href:"/workspace/admin/agent",label:"TH AI Agent",hint:"Foydalanish va tahrirlar"},
  { space: "admin", href: "/workspace/admin/attendance", label: "Tergov va sud tariflari", hint: "SOS maslahat va qatnashish narxlari" },
  { space: "web", href: "/workspace/web/attendance", label: "Advokat chaqirish", hint: "Tergov yoki sudda shoshilinch ishtirok" },
  { space: "pro", href: "/workspace/pro/attendance", label: "Tergov va sud", hint: "SOS maslahatlari va manzilga chiqish" },
  { space:"admin", href:"/workspace/admin/urgent-documents", label:"SOS tariflari", hint:"Hujjatlar narxi va muddati" },
  { space:"web", href:"/workspace/web/urgent-documents", label:"SOS hujjatlari", hint:"Shoshilinch hujjat buyurtmasi" },
  { space:"pro", href:"/workspace/pro/urgent-documents", label:"SOS hujjatlari", hint:"Biriktirilgan hujjatlarni tayyorlash" },
  { space: "crm", href: "/workspace/crm/sos", label: "SOS navbati", hint: "Shoshilinch murojaatlar" },
  { space: "pro", href: "/workspace/pro/sos", label: "SOS takliflari", hint: "Navbatchi advokat uchun" },
  { space: "developer", href: "/workspace/developer/inbox", label: "AI tasdiqlari", hint: "Marketing sozlamalarini tekshirish" },
  { space: "pro", href: "/workspace/pro/practice", label: "Navbatchilik", hint: "Yo‘nalishlar va SOS" },
  { space: "admin", href: "/workspace/admin/practice", label: "Yo‘nalishlar", hint: "Mutaxassislar arizalarini tekshirish" },
  { space: "legal", href: "/workspace/legal/documents", label: "Hujjatlar", hint: "Yuridik hujjatlar ro'yxati" },
  { space: "admin", href: "/workspace/admin/expenses", label: "Xarajatlar", hint: "Xarajatlar hisobi" },
  { space: "marketing", href: "/workspace/marketing/inbox", label: "Marketing qutisi", hint: "Kelgan murojaatlar" },
  { space: "crm", href: "/workspace/crm/inbox", label: "CRM qutisi", hint: "Mijozlar murojaatlari" },
];

export type Row = { label: string; value: number; previous: number };
export type Metric = {
  key: string;
  label: string;
  section: string;
  value: number | null;
  previous: number | null;
  unit: string;
  rows: Row[];
};
export type WsRequest = {
  id: string;
  title: string;
  description: string;
  space: string;
  status: string;
  metricKey: string;
  unseen: boolean;
};
export type Overview = {
  spaces: string[];
  revision: number;
  config: Record<string, unknown>;
  metrics: Metric[];
  requests: WsRequest[];
  developer: boolean;
  canRouteDocuments?: boolean;
};

export type WidgetKind = "kpi" | "bars" | "donut" | "table";
export type WidgetSize = "s" | "m" | "l";
export type DetailMode = "table" | "bars";
export type Widget = {
  id: string;
  metric: string;
  kind: WidgetKind;
  size: WidgetSize;
  color: string;
  detail: DetailMode;
};

export const KIND_LABEL: Record<WidgetKind, string> = {
  kpi: "Raqam",
  bars: "Ustunlar",
  donut: "Doira",
  table: "Jadval",
};
export const SIZE_LABEL: Record<WidgetSize, string> = { s: "Kichik", m: "O'rta", l: "Katta" };
export const COLORS: { id: string; label: string }[] = [
  { id: "teal", label: "Indigo" },
  { id: "blue", label: "Havorang" },
  { id: "violet", label: "Binafsha" },
  { id: "amber", label: "Sariq" },
  { id: "rose", label: "Pushti" },
  { id: "slate", label: "Kulrang" },
];
const COLOR_IDS = COLORS.map((c) => c.id);

export type Filters = {
  date_from: string;
  date_to: string;
  compare_from: string;
  compare_to: string;
  region: string;
  platform: string;
  source: string;
  role: string;
  status: string;
  service_id: string;
};
export const FILTER_KEYS: (keyof Filters)[] = [
  "date_from",
  "date_to",
  "compare_from",
  "compare_to",
  "region",
  "platform",
  "source",
  "role",
  "status",
  "service_id",
];
export const EMPTY_FILTERS: Filters = {
  date_from: "",
  date_to: "",
  compare_from: "",
  compare_to: "",
  region: "",
  platform: "",
  source: "",
  role: "",
  status: "",
  service_id: "",
};
export const EXTRA_FILTERS: { key: keyof Filters; label: string; hint: string }[] = [
  { key: "region", label: "Hudud", hint: "Masalan, Toshkent" },
  { key: "platform", label: "Platforma", hint: "Veb, Android, iOS" },
  { key: "source", label: "Manba", hint: "Reklama yoki yo'naltiruvchi" },
  { key: "role", label: "Rol", hint: "Mijoz, yurist, advokat" },
  { key: "status", label: "Holat", hint: "Masalan, yangi" },
  { key: "service_id", label: "Xizmat raqami", hint: "Xizmat identifikatori" },
];

export type Template = {
  id: string;
  name: string;
  sections: string[];
  metrics: string[];
  filters: Filters;
};
export type Background = { image: string; veil: number };
export type Config = {
  widgets: Widget[] | null;
  bg: Background | null;
  templates: Template[];
  extra: Record<string, unknown>;
};

export const MAX_CONFIG_BYTES = 300 * 1024;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function newId(prefix: string): string {
  const rnd =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rnd}`;
}

export function normFilters(v: unknown): Filters {
  const d = isObj(v) ? v : {};
  const out = { ...EMPTY_FILTERS };
  for (const k of FILTER_KEYS) out[k] = str(d[k]);
  return out;
}

function normWidget(v: unknown, i: number): Widget | null {
  if (!isObj(v)) return null;
  const metric = str(v.metric);
  if (!metric) return null;
  const kind = (["kpi", "bars", "donut", "table"] as const).find((k) => k === v.kind) ?? "kpi";
  const size = (["s", "m", "l"] as const).find((k) => k === v.size) ?? "s";
  const color = COLOR_IDS.includes(str(v.color)) ? str(v.color) : "teal";
  const detail = v.detail === "bars" ? "bars" : "table";
  return { id: str(v.id) || `w${i}-${metric}`, metric, kind, size, color, detail };
}

export function parseConfig(raw: unknown): Config {
  const d = isObj(raw) ? raw : {};
  const widgets = Array.isArray(d.widgets)
    ? d.widgets.map(normWidget).filter((w): w is Widget => w !== null)
    : null;
  const bgRaw = isObj(d.bg) ? d.bg : null;
  const bg =
    bgRaw && typeof bgRaw.image === "string" && bgRaw.image.startsWith("data:image/")
      ? { image: bgRaw.image, veil: Math.min(90, Math.max(0, num(bgRaw.veil) || 55)) }
      : null;
  const templates = Array.isArray(d.templates)
    ? d.templates
        .map((t): Template | null => {
          if (!isObj(t) || !str(t.name)) return null;
          return {
            id: str(t.id) || newId("t"),
            name: str(t.name),
            sections: strList(t.sections),
            metrics: strList(t.metrics),
            filters: normFilters(t.filters),
          };
        })
        .filter((t): t is Template => t !== null)
    : [];
  const extra: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(d)) {
    if (k !== "widgets" && k !== "bg" && k !== "templates" && k !== "v") extra[k] = val;
  }
  return { widgets, bg, templates, extra };
}

export function serializeConfig(c: Config): Record<string, unknown> {
  return { ...c.extra, v: 1, widgets: c.widgets, bg: c.bg, templates: c.templates };
}

export function configBytes(c: Config): number {
  return new Blob([JSON.stringify(serializeConfig(c))]).size;
}

export function sameConfig(a: Config, b: Config): boolean {
  return JSON.stringify(serializeConfig(a)) === JSON.stringify(serializeConfig(b));
}

export function defaultWidgets(metrics: Metric[]): Widget[] {
  return metrics.map((m, i) => {
    const kind: WidgetKind = m.rows.length > 1 ? "bars" : "kpi";
    return {
      id: `d${i}-${m.key}`,
      metric: m.key,
      kind,
      size: kind === "bars" ? "m" : "s",
      color: "teal",
      detail: "table",
    };
  });
}

export function normalizeOverview(raw: unknown): Overview {
  const d = isObj(raw) ? raw : {};
  const layout = isObj(d.layout) ? d.layout : {};
  const metrics = (Array.isArray(d.metrics) ? d.metrics : [])
    .filter(isObj)
    .map(
      (m): Metric => ({
        key: str(m.key),
        label: str(m.label, str(m.key)),
        section: str(m.section, "Umumiy"),
        value: numOrNull(m.value),
        previous: numOrNull(m.previous),
        unit: str(m.unit),
        rows: (Array.isArray(m.rows) ? m.rows : [])
          .filter(isObj)
          .map((r): Row => ({ label: str(r.label), value: num(r.value), previous: num(r.previous) })),
      }),
    )
    .filter((m) => m.key);
  const requests = (Array.isArray(d.requests) ? d.requests : []).filter(isObj).map(
    (r): WsRequest => ({
      id: str(r.id),
      title: str(r.title),
      description: str(r.description),
      space: str(r.space),
      status: str(r.status, "new"),
      metricKey: str(r.metric_key),
      unseen: r.unseen === true,
    }),
  );
  return {
    spaces: strList(d.spaces),
    revision: num(layout.revision),
    config: isObj(layout.config) ? layout.config : {},
    metrics,
    requests,
    developer: d.developer === true,
    canRouteDocuments: d.can_route_documents === true,
  };
}

export function buildQuery(filters: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  for (const k of FILTER_KEYS) {
    const v = filters[k].trim();
    if (v) p.set(k, v);
  }
  return p.toString();
}

export async function fetchOverview(space: Space, filters: Filters, signal: AbortSignal): Promise<Overview> {
  const raw = await http<unknown>(`/workspace/overview?${buildQuery(filters, { space })}`, { signal });
  return normalizeOverview(raw);
}

export async function putLayout(
  space: Space,
  revision: number,
  config: Config,
): Promise<{ revision: number; config: Record<string, unknown> }> {
  const raw = await http<unknown>(`/workspace/layout/${space}`, {
    method: "PUT",
    body: JSON.stringify({ revision, config: serializeConfig(config) }),
  });
  const d = isObj(raw) ? raw : {};
  return { revision: num(d.revision), config: isObj(d.config) ? d.config : serializeConfig(config) };
}

export async function postRequest(space: Space, title: string, description: string): Promise<void> {
  await http("/workspace/requests", { method: "POST", body: JSON.stringify({ space, title, description }) });
}

export async function patchRequest(id: string, status: "doing" | "done" | "seen", metricKey?: string): Promise<void> {
  const body: Record<string, string> = { status };
  if (metricKey) body.metric_key = metricKey;
  await http(`/workspace/requests/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
}

export async function downloadXlsx(space: Space, filters: Filters, keys: string[] | null): Promise<void> {
  const extra: Record<string, string> = { space };
  if (keys && keys.length) extra.metrics = keys.join(",");
  const { blob, name } = await httpBlobNamed(`/workspace/export?${buildQuery(filters, extra)}`);
  saveBlob(blob, name || `hisobot-${space}.xlsx`);
}

export function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const spanDays = (a: Date, b: Date): number => Math.round((b.getTime() - a.getTime()) / 86400000) + 1;

export type CompareMode = "previous" | "year" | "custom";
export const COMPARE_LABEL: Record<CompareMode, string> = {
  previous: "Oldingi davr bilan",
  year: "O'tgan yilning shu davri bilan",
  custom: "Qo'lda tanlash",
};

export function compareRange(from: string, to: string, mode: CompareMode): { compare_from: string; compare_to: string } {
  const a = parseDay(from);
  const b = parseDay(to);
  if (!a || !b || b < a || mode === "custom") return { compare_from: "", compare_to: "" };
  if (mode === "year") {
    return {
      compare_from: isoDay(new Date(a.getFullYear() - 1, a.getMonth(), a.getDate())),
      compare_to: isoDay(new Date(b.getFullYear() - 1, b.getMonth(), b.getDate())),
    };
  }
  const n = spanDays(a, b);
  const end = addDays(a, -1);
  return { compare_from: isoDay(addDays(end, -(n - 1))), compare_to: isoDay(end) };
}

export type Preset = "7" | "30" | "90" | "month";
export const PRESET_LABEL: Record<Preset, string> = {
  "7": "7 kun",
  "30": "30 kun",
  "90": "90 kun",
  month: "Joriy oy",
};

export function presetRange(p: Preset, mode: CompareMode = "previous"): Pick<Filters, "date_from" | "date_to" | "compare_from" | "compare_to"> {
  const today = new Date();
  const to = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const from = p === "month" ? new Date(to.getFullYear(), to.getMonth(), 1) : addDays(to, -(Number(p) - 1));
  const date_from = isoDay(from);
  const date_to = isoDay(to);
  return { date_from, date_to, ...compareRange(date_from, date_to, mode === "custom" ? "previous" : mode) };
}

export function fmtNumber(v: number, locale: string): string {
  const abs = Math.abs(v);
  const digits = abs >= 100 || Number.isInteger(v) ? 0 : abs >= 10 ? 1 : 2;
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(v);
  } catch {
    return String(Math.round(v));
  }
}

export function fmtValue(v: number | null, unit: string, locale: string): string {
  if (v === null) return "—";
  const n = fmtNumber(v, locale);
  if (!unit) return n;
  return unit === "%" ? `${n}%` : `${n} ${unit}`;
}

export function fmtCompact(v: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(v);
  } catch {
    return fmtNumber(v, locale);
  }
}

export function niceTicks(max: number, count = 4): number[] {
  const top = max > 0 ? max : 1;
  const raw = top / count;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / pow;
  const step = (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10) * pow;
  const out: number[] = [];
  for (let v = 0; v <= top + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

export function periodLabel(f: Filters): string {
  if (f.date_from && f.date_to) return `${f.date_from} — ${f.date_to}`;
  if (f.date_from) return `${f.date_from} dan`;
  if (f.date_to) return `${f.date_to} gacha`;
  return "Oxirgi 30 kun";
}

export function changePct(value: number | null, previous: number | null): number | null {
  if (value === null || previous === null || previous === 0) return null;
  return ((value - previous) / Math.abs(previous)) * 100;
}

export function fmtPct(p: number, locale: string): string {
  const abs = Math.abs(p);
  const n = fmtNumber(abs, locale);
  return `${p > 0 ? "+" : p < 0 ? "−" : ""}${n}%`;
}

export const STATUS_STEPS = ["new", "doing", "done", "seen"] as const;
export const STATUS_LABEL: Record<string, string> = {
  new: "Yangi",
  doing: "Ishlanmoqda",
  done: "Tayyor",
  seen: "Ko'rildi",
};
export const stepOf = (status: string): number => {
  const i = (STATUS_STEPS as readonly string[]).indexOf(status);
  return i < 0 ? 0 : i;
};
export const isFresh = (r: WsRequest): boolean => r.status === "done" && r.unseen;

export async function compressImage(file: File, maxBytes = 170 * 1024): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image"));
      el.src = url;
    });
    let side = 1600;
    let quality = 0.78;
    for (let i = 0; i < 9; i++) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * k));
      canvas.height = Math.max(1, Math.round(img.height * k));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL("image/jpeg", quality);
      if (out.length * 0.75 <= maxBytes) return out;
      if (quality > 0.5) quality -= 0.1;
      else side = Math.round(side * 0.75);
    }
    throw new Error("too_large");
  } finally {
    URL.revokeObjectURL(url);
  }
}
