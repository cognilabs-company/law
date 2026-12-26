// What the frontend knows about each metric of the reports, once per key
// (2026-12-21 web guide §11): the departments that have it, the filters the
// server really applies to it, and the page its records are opened on. The
// definitions shown to people are ws.reports.defs.<key>. A metric that is
// not here still works: its card has no definition and no link.
import type { FilterKey, Metric, ReportSpace } from "@/lib/services/workspaceReports";

type Place = { href: string; perms: readonly string[]; roles?: readonly string[] };
type Known = {
  // The server's own name, for a department whose figures cannot be read.
  label: string;
  spaces: readonly string[];
  filters: readonly FilterKey[];
  page?: Place;
};

const GROWTH = ["admin", "marketing"];
const PEOPLE: FilterKey[] = ["region", "role"];
const ACTIVE: FilterKey[] = ["region", "role", "platform"];
const ORDER: FilterKey[] = ["region", "role", "source", "status", "service"];

const ORDERS: Place = { href: "/admin/marketplace", perms: ["orders.manage"] };
const PAYMENTS: Place = { href: "/admin/payments", perms: ["payments.manage"] };
const LEADS: Place = { href: "/admin/crm/leads", perms: ["crm.leads.view"] };
const DOCS: Place = { href: "/admin/internal-documents", perms: ["workspace.legal", "workspace.publish"] };

const growth = (label: string, filters: readonly FilterKey[], page?: Place): Known => ({ label, spaces: GROWTH, filters, page });
const order = (label: string, page: Place = ORDERS): Known => ({ label, spaces: [...GROWTH, "web", "pro"], filters: ORDER, page });

export const METRICS: Record<string, Known> = {
  registered: growth("Yangi akkauntlar", PEOPLE),
  geography: growth("Hududlar bo‘yicha yangi akkauntlar", PEOPLE),
  accounts: growth("Davr oxirigacha ochilgan akkauntlar", PEOPLE),
  myid_attempts: growth("MyID urinishlari", ACTIVE),
  myid_verified: growth("MyID orqali ilk bor tasdiqlanganlar", ACTIVE),
  dau: growth("Oxirgi 1 kun faol akkauntlar", ACTIVE),
  wau: growth("Oxirgi 7 kun faol akkauntlar", ACTIVE),
  mau: growth("Oxirgi 30 kun faol akkauntlar", ACTIVE),
  stickiness: growth("Kunlik va oylik faollik nisbati", ACTIVE),
  returning: growth("Oldingi teng davrdan qaytganlar", ACTIVE),
  retention: growth("Oldingi teng davrda faol bo‘lganlardan qaytganlar", ACTIVE),
  installs: growth("Do‘kondan yuklashlar", []),
  uninstalls: growth("Ilovani o‘chirishlar", []),
  no_views: growth("Xizmat ko‘rishi qayd etilmagan yangi mijozlar", PEOPLE),
  anonymous_opens: growth("Kirish qayd etilgan, akkauntga bog‘lanmagan qurilmalar", []),
  entry_funnel: growth("Kirishdan xizmatgacha · aniqlangan mijozlar, joriy holat", ORDER),
  entry_conversion: growth("Kirishdan xizmat olishgacha yetganlar ulushi", ORDER),
  client_views: growth("Yangi mijozlar bosqichlari · joriy holat", ORDER),
  client_losses: growth("Yangi mijozlar qaysi bosqichda qolgan", ORDER),
  client_conversion: growth("Yangi mijozlardan xizmat olganlar ulushi", ORDER),
  abandoned: growth("Ko‘rishdan keyin buyurtma bermagan yangi mijozlar", ORDER),
  unpaid: growth("Buyurtma berib to‘lamagan", ORDER, ORDERS),
  pending: growth("To‘lagan, hali xizmat olmagan", ORDER, ORDERS),
  orders: order("Buyurtmalar"),
  order_source: order("Buyurtma manbalari"),
  order_payment: order("To‘lov holatlari"),
  order_new: order("Yangi"),
  order_accepted: order("Qabul qilingan"),
  order_in_progress: order("Bajarilmoqda"),
  order_completed: order("Bajarilgan"),
  order_cancelled: order("Bekor qilingan"),
  order_unpaid: order("To‘lov kutilayotgan buyurtmalar"),
  duration: order("Xizmatni bajarish uchun o‘rtacha vaqt"),
  duration_sample: order("Bajarish vaqti qayd etilgan buyurtmalar"),
  refunds: order("Davrda buyurtmalar uchun qaytarilgan pul", PAYMENTS),
  average: order("O‘rtacha buyurtma narxi"),
  cancellations: { label: "Bekor qilish sabablari", spaces: [...GROWTH, "crm"], filters: ["region", "role", "source", "service"], page: ORDERS },
  leads: { label: "Yangi murojaatlar", spaces: [...GROWTH, "crm"], filters: ["source"], page: LEADS },
  calls: { label: "Telefon qo‘ng‘iroqlari", spaces: ["admin", "crm"], filters: [], page: { href: "/admin/crm/calls", perms: ["crm.calls.start"] } },
  employees: { label: "Yangi xodimlar", spaces: ["admin", "hrm"], filters: [], page: { href: "/internal/employees", perms: ["internal_hr.manage"] } },
  salary: { label: "To‘langan oylik qoldiqlari", spaces: ["admin", "hrm"], filters: [], page: { href: "/internal/payroll", perms: ["internal_payroll.manage"] } },
  paid: { label: "Mijozlardan tushgan to‘lovlar", spaces: ["admin"], filters: [], page: PAYMENTS },
  sos: { label: "SOS murojaatlari", spaces: ["admin"], filters: [], page: { href: "/admin/call-center/sos", perms: ["callcenter.access"] } },
  expenses: { label: "To‘langan xarajatlar", spaces: ["admin"], filters: [], page: { href: "/admin/expenses", perms: ["workspace.expenses", "workspace.approve", "executive.analytics.view"] } },
  suggestion: { label: "Dasturchiga yuborilgan so‘rovlar", spaces: ["admin", "developer"], filters: [], page: { href: "/admin/reports?space=developer", perms: ["workspace.developer"] } },
  document: { label: "Davrda ochilgan hujjatlar · joriy holat", spaces: ["admin", "legal"], filters: [], page: DOCS },
  editions: { label: "Hujjat versiyalari", spaces: ["admin", "legal"], filters: [], page: DOCS },
};

// The page a metric's records are on, for whoever may open it.
export function placeOf(key: string, can: (perms: readonly string[]) => boolean): string {
  const page = Object.hasOwn(METRICS, key) ? METRICS[key].page : undefined;
  return page && can(page.perms) ? page.href : "";
}

// Chosen filters the server does not apply to this metric.
export function unheeded(key: string, chosen: readonly FilterKey[]): FilterKey[] {
  if (!Object.hasOwn(METRICS, key)) return [];
  const heeds = METRICS[key].filters;
  return chosen.filter((f) => !heeds.includes(f));
}

// What a developer may name as delivered: the figures of the department the
// request came from, live ones first, else those known to exist there.
export function deliverable(space: string, live: readonly Metric[]): { key: string; label: string }[] {
  const out = live.map((m) => ({ key: m.key, label: m.label }));
  if (out.length) return out;
  return Object.entries(METRICS)
    .filter(([, m]) => m.spaces.includes(space))
    .map(([key, m]) => ({ key, label: m.label }));
}

// ── Moving between departments ──────────────────────────────────────────
// Where each space of GET /workspace/spaces is worked in: the first page the
// account's own menu has. `open` answers for a path without its query.
const HOMES: Record<string, readonly string[]> = {
  admin: ["/admin", "/admin/reports?space=admin"],
  crm: ["/admin/crm", "/admin/call-center", "/admin/reports?space=crm"],
  marketing: ["/admin/marketing-inbox", "/admin/reports?space=marketing"],
  hrm: ["/internal", "/admin/reports?space=hrm"],
  legal: ["/admin/internal-documents", "/admin/reports?space=legal"],
  developer: ["/admin/reports?space=developer"],
};
export type SpaceHome = { space: string; href: string };
// `cabinet`: the account's own client or specialist cabinet, where it has one.
export function spaceHomes(spaces: readonly string[], open: (path: string) => boolean, cabinet: string): SpaceHome[] {
  return spaces.flatMap((space) => {
    if (space === "pro" || space === "web") return cabinet && (cabinet === "/portal/client") === (space === "web") ? [{ space, href: cabinet }] : [];
    const href = Object.hasOwn(HOMES, space) ? HOMES[space].find((h) => open(h.split("?")[0])) : undefined;
    return href ? [{ space, href }] : [];
  });
}
const PATHS: [string, ReportSpace][] = [
  ["/admin/crm", "crm"],
  ["/admin/call-center", "crm"],
  ["/admin/call-analytics", "crm"],
  ["/admin/marketing-inbox", "marketing"],
  ["/admin/internal-documents", "legal"],
  ["/internal", "hrm"],
];
// The department a page belongs to; the reports say it themselves.
export function spaceOfPath(path: string, named: string): string {
  if (path === "/admin/reports") return named;
  if (path.startsWith("/portal/")) return path === "/portal/client" || path.startsWith("/portal/client/") ? "web" : "pro";
  const hit = PATHS.find(([p]) => path === p || path.startsWith(`${p}/`));
  return hit ? hit[1] : "admin";
}
