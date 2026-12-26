// Operating expenses (2026-12-21 web guide §9): one-off, repeating and
// instalment payments, kept apart from payroll. The server creates each due
// date of a series itself; the client only works out what is still ahead.
import { asArr, asDict, asStr, http, type Dict } from "@/lib/http";

export const INTERVALS = ["daily", "weekly", "monthly", "quarterly", "yearly"] as const;
export type Interval = "once" | (typeof INTERVALS)[number];
export type ExpenseStatus = "planned" | "partial" | "paid" | "cancelled";
export type ExpensePayment = { id: string; amount: number; reference: string; at: string };
export type Expense = {
  id: string;
  seriesId: string;
  title: string;
  category: string;
  department: string;
  vendor: string;
  note: string;
  amount: number;
  total: number | null;
  currency: string;
  dueDate: string;
  interval: Interval;
  until: string;
  budget: number;
  paid: number;
  remaining: number;
  overdue: boolean;
  overBudget: boolean;
  status: ExpenseStatus;
  payments: ExpensePayment[];
  next: number;
};
export type Totals = { planned: number; paid: number; remaining: number; overdue: number };
export type Expenses = { manage: boolean; approve: boolean; items: Expense[]; totals: Record<string, Totals> };

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const STATUSES = ["planned", "partial", "paid", "cancelled"];

export function expenseOf(raw: unknown): Expense {
  const d = asDict(raw);
  const interval = asStr(d.interval);
  const status = asStr(d.status);
  return {
    id: asStr(d.id),
    seriesId: asStr(d.series_id),
    title: asStr(d.title),
    category: asStr(d.category),
    department: asStr(d.department),
    vendor: asStr(d.vendor),
    note: asStr(d.note),
    amount: num(d.amount),
    total: d.installment_total == null ? null : num(d.installment_total),
    currency: asStr(d.currency) || "UZS",
    dueDate: asStr(d.due_date).slice(0, 10),
    interval: (INTERVALS as readonly string[]).includes(interval) ? (interval as Interval) : "once",
    until: asStr(d.until).slice(0, 10),
    budget: num(d.budget),
    paid: num(d.paid),
    remaining: num(d.remaining),
    overdue: d.overdue === true,
    overBudget: d.over_budget === true,
    status: STATUSES.includes(status) ? (status as ExpenseStatus) : "planned",
    payments: asArr(d.payments).map((p) => ({ id: asStr(asDict(p).request_id), amount: num(asDict(p).amount), reference: asStr(asDict(p).reference), at: asStr(asDict(p).at) })),
    next: Math.max(1, num(d.next) || 1),
  };
}
export function expensesOf(raw: unknown): Expenses {
  const d = asDict(raw);
  const totals: Record<string, Totals> = {};
  for (const [cur, v] of Object.entries(asDict(d.totals_by_currency))) {
    const x = asDict(v);
    totals[cur] = { planned: num(x.planned), paid: num(x.paid), remaining: num(x.remaining), overdue: num(x.overdue) };
  }
  return { manage: d.manage === true, approve: d.approve === true, items: asArr(d.items).map(expenseOf).filter((x) => x.id), totals };
}

export async function getExpenses(signal?: AbortSignal): Promise<Expenses> {
  return expensesOf(await http("/workspace/expenses", { signal }));
}

// ── Dates ───────────────────────────────────────────────────────────────
const MONTHS = { monthly: 1, quarterly: 3, yearly: 12 } as const;
// The n-th due date after the first; the 31st falls on the last day of a
// shorter month, always counted from the first date (as the server does).
export function occurrence(first: string, interval: Exclude<Interval, "once">, n: number): string {
  const [y, m, d] = first.split("-").map(Number);
  if (interval === "daily" || interval === "weekly") return new Date(Date.UTC(y, m - 1, d + n * (interval === "weekly" ? 7 : 1))).toISOString().slice(0, 10);
  const total = y * 12 + m - 1 + n * MONTHS[interval];
  const year = Math.floor(total / 12);
  const month = total % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
// Due dates from the n-th on, up to `until`, at most `max`.
export function upcoming(first: string, interval: Interval, until: string, from = 0, max = 4): string[] {
  if (!first) return [];
  if (interval === "once") return from ? [] : [first];
  const out: string[] = [];
  for (let n = from; out.length < max; n += 1) {
    const day = occurrence(first, interval, n);
    if (until && day > until) break;
    out.push(day);
  }
  return out;
}

// ── A new expense ───────────────────────────────────────────────────────
export const PLANS = ["once", "repeat", "parts"] as const;
export type Plan = (typeof PLANS)[number];
export const PARTS_MAX = 60;
export type ExpenseForm = {
  title: string;
  category: string;
  department: string;
  vendor: string;
  note: string;
  currency: string;
  plan: Plan;
  // The payment itself; the whole debt when it is paid in parts.
  amount: number | undefined;
  parts: number;
  interval: Exclude<Interval, "once">;
  dueDate: string;
  until: string;
  budget: number | undefined;
};
export const MONEY_MAX = 9_999_999_999_999.99;
// Equal parts rounded down to a tiyin; the last one carries the remainder.
export function partOf(total: number, parts: number): { each: number; last: number } {
  const cents = Math.round(total * 100);
  const each = Math.floor(cents / parts);
  return { each: each / 100, last: (cents - each * (parts - 1)) / 100 };
}
export type FormIssue = "title" | "category" | "amount" | "parts" | "dueDate" | "until";
export function issuesOf(f: ExpenseForm): FormIssue[] {
  const out: FormIssue[] = [];
  if (!f.title.trim()) out.push("title");
  if (!f.category.trim()) out.push("category");
  if (!f.amount || f.amount <= 0 || f.amount > MONEY_MAX || (f.plan === "parts" && f.parts >= 2 && partOf(f.amount, f.parts).each <= 0)) out.push("amount");
  if (f.plan === "parts" && !(Number.isInteger(f.parts) && f.parts >= 2 && f.parts <= PARTS_MAX)) out.push("parts");
  if (!f.dueDate) out.push("dueDate");
  if (f.plan === "repeat" && f.until && f.dueDate && f.until < f.dueDate) out.push("until");
  return out;
}
export function bodyOf(f: ExpenseForm): Dict {
  const amount = f.amount ?? 0;
  const parts = f.plan === "parts";
  return {
    title: f.title.trim(),
    category: f.category.trim(),
    department: f.department.trim(),
    vendor: f.vendor.trim(),
    note: f.note.trim(),
    currency: f.currency,
    amount: parts ? partOf(amount, f.parts).each : amount,
    installment_total: parts ? amount : null,
    due_date: f.dueDate,
    interval: f.plan === "once" ? "once" : f.interval,
    until: parts ? occurrence(f.dueDate, f.interval, f.parts - 1) : f.plan === "repeat" && f.until ? f.until : null,
    budget: f.budget ?? 0,
  };
}

// One id per intended operation: a retry of the same request keeps it, so
// the server never records it twice; changed content is another operation.
export function requestKey(): (content: Dict) => string {
  let seen = "";
  let id = "";
  return (content) => {
    const text = JSON.stringify(content);
    if (text !== seen) {
      seen = text;
      id = crypto.randomUUID();
    }
    return id;
  };
}
export async function createExpense(body: Dict, requestId: string): Promise<Expense> {
  return expenseOf(await http("/workspace/expenses", { method: "POST", body: JSON.stringify({ ...body, request_id: requestId }) }));
}
export type ExpenseAction = { action: "pay"; amount: number; reference: string } | { action: "cancel" } | { action: "stop" };
export async function actOnExpense(id: string, act: ExpenseAction, requestId: string): Promise<Expense> {
  return expenseOf(await http(`/workspace/expenses/${encodeURIComponent(id)}/action`, { method: "POST", body: JSON.stringify({ ...act, request_id: requestId }) }));
}
