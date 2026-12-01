// Seller working hours (T0-20 / T4-01): GET/PUT /lawyers/me/availability.
// Backend shape: {timezone, always_available, weekly:[{day 0..6 (0 = Monday),
// enabled, start, end}], exceptions:[{date, enabled, start, end}],
// response_deadlines_minutes:{manual, auto, sos}}, source "default" | "custom".
// Days are exposed here as mon..sun keys.
// 2026-11-27 §3: `always_available: true` is 24/7 (the server sets every day
// to 00:00–24:00); each deadline is a whole number of minutes from 1 to 30,
// sent as a number — larger values are refused (422), never clamped. PUT
// replaces the whole definition, so the date exceptions read are sent back.
import { http, asDict, asStr, asNum, asArr, ApiError } from "@/lib/http";

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];
export type WeeklyDay = { day: DayKey; enabled: boolean; start: string; end: string };
export type ResponseDeadlines = { manual: number; auto: number; sos: number };
export type SellerAvailability = {
  timezone: string;
  alwaysAvailable: boolean;
  weekly: WeeklyDay[];
  exceptions: Record<string, unknown>[];
  deadlines: ResponseDeadlines;
  source: "default" | "custom";
};

export const DEFAULT_DEADLINES: ResponseDeadlines = { manual: 30, auto: 15, sos: 5 };
export const DEADLINE_MIN = 1;
export const DEADLINE_MAX = 30;
export const DEADLINE_KEYS = ["manual", "auto", "sos"] as const;
export type DeadlineKey = (typeof DEADLINE_KEYS)[number];

// A typed deadline: a whole number of minutes within 1..30, else null.
export function parseDeadline(raw: string | number): number | null {
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= DEADLINE_MIN && n <= DEADLINE_MAX ? n : null;
}

// 422 availability_response_deadline_invalid → the field it names
// ("manual", "response_deadlines_minutes.auto"…), for the error next to it.
export function deadlineErrorField(e: unknown): DeadlineKey | "any" | null {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const detail = asDict(e.data.detail);
  const code = e.code || asStr(detail.code);
  if (code !== "availability_response_deadline_invalid") return null;
  const field = asStr(detail.field);
  return DEADLINE_KEYS.find((k) => field === k || field.endsWith(`.${k}`)) ?? "any";
}

function normAvailability(v: unknown): SellerAvailability {
  const d = asDict(v);
  const a = asDict(d.availability ?? d);
  const dl = asDict(a.response_deadlines_minutes);
  const weeklyRaw = asArr(a.weekly).map((x) => asDict(x));
  const weekly: WeeklyDay[] = DAY_KEYS.map((key, i) => {
    const row = weeklyRaw.find((r) => asNum(r.day) === i);
    return { day: key, enabled: row ? row.enabled !== false : i < 6, start: asStr(row?.start, "09:00"), end: asStr(row?.end, "19:00") };
  });
  return {
    timezone: asStr(a.timezone, "Asia/Tashkent"),
    alwaysAvailable: a.always_available === true,
    weekly,
    exceptions: asArr(a.exceptions).map((x) => asDict(x)),
    deadlines: { manual: asNum(dl.manual) || 30, auto: asNum(dl.auto) || 15, sos: asNum(dl.sos) || 5 },
    source: asStr(d.source) === "custom" ? "custom" : "default",
  };
}

export async function getMyAvailability(): Promise<SellerAvailability> {
  return normAvailability(await http("/lawyers/me/availability"));
}

export async function putMyAvailability(a: { timezone?: string; alwaysAvailable?: boolean; weekly: WeeklyDay[]; exceptions?: Record<string, unknown>[]; deadlines: ResponseDeadlines }): Promise<SellerAvailability> {
  const body = {
    timezone: a.timezone || "Asia/Tashkent",
    always_available: a.alwaysAvailable === true,
    weekly: a.weekly.map((w) => ({ day: DAY_KEYS.indexOf(w.day), enabled: w.enabled, start: w.start, end: w.end })),
    exceptions: a.exceptions ?? [],
    response_deadlines_minutes: { manual: Math.trunc(a.deadlines.manual), auto: Math.trunc(a.deadlines.auto), sos: Math.trunc(a.deadlines.sos) },
  };
  return normAvailability(await http("/lawyers/me/availability", { method: "PUT", body: JSON.stringify(body) }));
}

// Helpers for the simple editor (one start/end for all enabled days).
export const enabledDays = (a: SellerAvailability): DayKey[] => a.weekly.filter((w) => w.enabled).map((w) => w.day);
export const weeklyFrom = (days: string[], start: string, end: string): WeeklyDay[] =>
  DAY_KEYS.map((day) => ({ day, enabled: days.includes(day), start: start || "09:00", end: end || "19:00" }));
