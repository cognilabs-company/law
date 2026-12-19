import { ApiError, asArr, asDict, asNum, asStr, errDetail, http, isConflict, isForbidden, isValidation } from "@/lib/http";

export type Interval = "once" | "daily" | "weekly" | "monthly" | "quarterly" | "yearly";
export type ExpenseStatus = "planned" | "partial" | "paid" | "cancelled";

export type Payment = { amount: number; reference: string; at: string };

export type Expense = {
  id: string;
  title: string;
  category: string;
  department: string;
  vendor: string;
  amount: number;
  currency: string;
  due_date: string;
  interval: Interval;
  until: string | null;
  budget: number;
  note: string;
  status: ExpenseStatus;
  paid: number;
  remaining?: number;
  series_id: string;
  payments: Payment[];
};

export type Desk = { totals?: Record<string, unknown>; manage: boolean; approve: boolean; items: Expense[] };

export type NewExpense = {
  installment_total?: number | null;
  title: string;
  category: string;
  department: string;
  vendor: string;
  amount: number;
  currency: string;
  due_date: string;
  interval: Interval;
  until: string | null;
  budget: number;
  note: string;
};

export type ExpenseAction = { action: "pay" | "cancel" | "stop"; amount?: number; reference?: string };

export const INTERVALS: Interval[] = ["once", "daily", "weekly", "monthly", "quarterly", "yearly"];
export const STATUSES: ExpenseStatus[] = ["planned", "partial", "paid", "cancelled"];
export const BASE_CURRENCIES = ["UZS", "USD", "EUR", "RUB"];
export const SOON_DAYS = 7;

export const INTERVAL_LABEL: Record<Interval, string> = {
  once: "Bir martalik",
  daily: "Har kuni",
  weekly: "Har hafta",
  monthly: "Har oy",
  quarterly: "Har chorak",
  yearly: "Har yil",
};

export const STATUS_LABEL: Record<ExpenseStatus, string> = {
  planned: "Kutilmoqda",
  partial: "Qisman to'langan",
  paid: "To'langan",
  cancelled: "Bekor qilingan",
};

const isInterval = (v: string): v is Interval => (INTERVALS as string[]).includes(v);
const isStatus = (v: string): v is ExpenseStatus => (STATUSES as string[]).includes(v);

function readPayment(v: unknown): Payment {
  const d = asDict(v);
  return { amount: asNum(d.amount), reference: asStr(d.reference), at: asStr(d.at) };
}

function readExpense(v: unknown): Expense {
  const d = asDict(v);
  const interval = asStr(d.interval, "once");
  const status = asStr(d.status, "planned");
  const until = asStr(d.until);
  return {
    id: asStr(d.id),
    title: asStr(d.title),
    category: asStr(d.category),
    department: asStr(d.department),
    vendor: asStr(d.vendor),
    amount: asNum(d.amount),
    currency: asStr(d.currency, "UZS").toUpperCase(),
    due_date: asStr(d.due_date).slice(0, 10),
    interval: isInterval(interval) ? interval : "once",
    until: until ? until.slice(0, 10) : null,
    budget: asNum(d.budget),
    note: asStr(d.note),
    status: isStatus(status) ? status : "planned",
    paid: asNum(d.paid),
    remaining: d.remaining == null ? undefined : asNum(d.remaining),
    series_id: asStr(d.series_id),
    payments: asArr(d.payments).map(readPayment),
  };
}

export async function loadDesk(signal?: AbortSignal): Promise<Desk> {
  const d = asDict(await http("/workspace/expenses", { signal }));
  return { totals: asDict(d.totals_by_currency), manage: d.manage === true, approve: d.approve === true, items: asArr(d.items).map(readExpense).filter((x) => x.id) };
}

export async function createExpense(input: NewExpense, requestId: string): Promise<void> {
  await http("/workspace/expenses", { method: "POST", body: JSON.stringify({ ...input, request_id: requestId }) });
}

export async function actOnExpense(id: string, body: ExpenseAction, requestId: string): Promise<void> {
  await http(`/workspace/expenses/${encodeURIComponent(id)}/action`, {
    method: "POST",
    body: JSON.stringify({ ...body, request_id: requestId }),
  });
}

export const newRequestId = (): string => crypto.randomUUID();

export type Failure = { kind: "forbidden" | "conflict" | "invalid" | "network" | "other"; message: string; fields: Record<string, string> };

export function failureOf(e: unknown): Failure {
  if (e instanceof ApiError) {
    const message = errDetail(e);
    if (isForbidden(e)) return { kind: "forbidden", message: message || "Bu amal uchun sizda ruxsat yo'q.", fields: {} };
    if (isConflict(e)) return { kind: "conflict", message: message || "Xarajat holati o'zgargan. Ro'yxat yangilandi, qaytadan urinib ko'ring.", fields: {} };
    if (isValidation(e)) return { kind: "invalid", message: message || "Kiritilgan ma'lumotlarni tekshiring.", fields: e.fieldErrors };
    if (e.status === 0) return { kind: "network", message: "Aloqa yo'q. Internetni tekshirib, qaytadan urinib ko'ring.", fields: {} };
    return { kind: "other", message: message || "So'rovni bajarib bo'lmadi. Birozdan so'ng qayta urinib ko'ring.", fields: {} };
  }
  return { kind: "other", message: "So'rovni bajarib bo'lmadi. Birozdan so'ng qayta urinib ko'ring.", fields: {} };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function todayYmd(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function dayNumber(ymd: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return NaN;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
}

export function daysFromToday(ymd: string, today: string): number {
  return dayNumber(ymd) - dayNumber(today);
}

export function addInterval(ymd: string, interval: Interval, times: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return ymd;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  if (interval === "daily" || interval === "weekly" || interval === "once") {
    const step = interval === "weekly" ? 7 : interval === "daily" ? 1 : 0;
    const t = new Date(Date.UTC(y, mo, d + step * times));
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  }
  const months = interval === "monthly" ? 1 : interval === "quarterly" ? 3 : 12;
  const total = y * 12 + mo + months * times;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

export const remainingOf = (x: Expense): number => (x.status === "cancelled" || x.status === "paid" ? 0 : Math.max(0, x.remaining ?? (Math.round(x.amount * 100) - Math.round(x.paid * 100)) / 100));
export const isOpen = (x: Expense): boolean => x.status === "planned" || x.status === "partial";

export type DueState = "overdue" | "today" | "soon" | "later" | "closed";

export function dueStateOf(x: Expense, today: string): DueState {
  if (!isOpen(x)) return "closed";
  const n = daysFromToday(x.due_date, today);
  if (Number.isNaN(n)) return "later";
  if (n < 0) return "overdue";
  if (n === 0) return "today";
  if (n <= SOON_DAYS) return "soon";
  return "later";
}

export function dueText(x: Expense, today: string): string {
  const n = daysFromToday(x.due_date, today);
  if (Number.isNaN(n)) return "";
  if (n < 0) return `${-n} kun kechikkan`;
  if (n === 0) return "Bugun";
  if (n === 1) return "Ertaga";
  return `${n} kundan keyin`;
}

export function moneyText(value: number, currency: string, locale: string): string {
  const n = Number.isFinite(value) ? value : 0;
  const digits = Number.isInteger(n) ? 0 : 2;
  let body: string;
  try {
    body = new Intl.NumberFormat(locale === "ru" ? "ru-RU" : locale === "en" ? "en-US" : "uz-UZ", { minimumFractionDigits: digits, maximumFractionDigits: 2 }).format(n);
  } catch {
    body = String(n);
  }
  return `${body} ${currency}`;
}

export function parseAmount(text: string): number {
  const cleaned = text.replace(/[\s ]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

export type CurrencyTotals = { currency: string; planned: number; open: number; overdue: number; soon: number; paid: number; count: number };

export function totalsByCurrency(items: Expense[], today: string, totals?: Record<string, unknown>): CurrencyTotals[] {
  const map = new Map<string, CurrencyTotals>();
  for (const x of items) {
    if (x.status === "cancelled") continue;
    const row = map.get(x.currency) ?? { currency: x.currency, planned: 0, open: 0, overdue: 0, soon: 0, paid: 0, count: 0 };
    row.planned += x.amount;
    row.paid += x.paid;
    row.count += 1;
    const left = remainingOf(x);
    if (left > 0) {
      row.open += left;
      const s = dueStateOf(x, today);
      if (s === "overdue") row.overdue += left;
      else if (s === "today" || s === "soon") row.soon += left;
    }
    map.set(x.currency, row);
  }
  for (const row of map.values()) {
    if (!totals?.[row.currency]) continue;
    const values = asDict(totals?.[row.currency]);
    row.planned = asNum(values.planned, row.planned);
    row.paid = asNum(values.paid, row.paid);
    row.open = asNum(values.remaining, row.open);
    row.overdue = asNum(values.overdue, row.overdue);
  }
  return [...map.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

export type DeptBudget = { department: string; currency: string; budget: number; planned: number; paid: number };

export function budgetsByDepartment(items: Expense[]): DeptBudget[] {
  const map = new Map<string, DeptBudget>();
  for (const x of items) {
    if (!x.department || x.status === "cancelled") continue;
    const key = `${x.department}\u0000${x.currency}`;
    const row = map.get(key) ?? { department: x.department, currency: x.currency, budget: 0, planned: 0, paid: 0 };
    if (x.budget > row.budget) row.budget = x.budget;
    row.planned += x.amount;
    row.paid += x.paid;
    map.set(key, row);
  }
  return [...map.values()].filter((r) => r.budget > 0).sort((a, b) => a.department.localeCompare(b.department) || a.currency.localeCompare(b.currency));
}

export function distinct(items: Expense[], pick: (x: Expense) => string): string[] {
  return [...new Set(items.map(pick).map((s) => s.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
