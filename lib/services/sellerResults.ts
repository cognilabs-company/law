// «Natijalarim»: a seller's own results week by week (GET /marketplace/me/stats,
// backend 4f880c1, contract SELLER_STATS_NATIJALARIM_2026-12-02). The backend
// counts everything — which orders count (this seller's paid and accepted
// marketplace orders), net income after the platform commission and the
// provider fee, response time, profile views — and the page only shows it.

import { ApiError, asArr, asDict, asNum, asStr, http, isRouteMissing } from "@/lib/http";

// The periods the dashboard offers; the backend takes any whole 1..26.
export const RESULT_WEEKS = [8, 12, 26] as const;
export type ResultWeeks = (typeof RESULT_WEEKS)[number];

export type ResultsWeek = {
  // Monday of the week, Asia/Tashkent ("YYYY-MM-DD").
  weekStart: string;
  newClients: number;
  newOrders: number;
  completedOrders: number;
  // Whole so'm: what clients paid, and the seller's share of it.
  grossAmount: number;
  netAmount: number;
  // null: no answers that week.
  responseSeconds: number | null;
  profileViews: number;
};

export type SellerResults = {
  currency: string;
  timezone: string;
  totals: {
    clients: number;
    orders: number;
    completedOrders: number;
    grossAmount: number;
    netAmount: number;
    // null: no answers at all yet (the rating endpoint shows 0 then).
    responseSeconds: number | null;
    profileViews: number;
  };
  // Oldest first; the last one is the current week.
  weeks: ResultsWeek[];
};

// "ok", or why there is nothing to show: the route is not there (an older
// backend), the account is not verified yet, or it is not a seller.
export type ResultsAnswer = { state: "ok"; results: SellerResults } | { state: "missing" | "limited" | "role" };

const whole = (v: unknown): number => Math.max(0, Math.round(asNum(v)));
const seconds = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function clampWeeks(n: number): number {
  return Math.min(26, Math.max(1, Math.round(Number.isFinite(n) ? n : 8)));
}

function weekOf(v: unknown): ResultsWeek {
  const d = asDict(v);
  return {
    weekStart: asStr(d.week_start).slice(0, 10),
    newClients: whole(d.new_clients),
    newOrders: whole(d.new_orders),
    completedOrders: whole(d.completed_orders),
    grossAmount: whole(d.gross_amount),
    netAmount: whole(d.net_amount),
    responseSeconds: seconds(d.average_response_seconds),
    profileViews: whole(d.profile_views),
  };
}

export function sellerResultsOf(v: unknown): SellerResults {
  const d = asDict(v);
  const t = asDict(d.totals);
  const weeks = asArr(d.weeks).map(weekOf).filter((w) => w.weekStart);
  // The backend sends them oldest first; keep that order whatever comes.
  weeks.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  return {
    currency: asStr(d.currency) || "UZS",
    timezone: asStr(d.timezone) || "Asia/Tashkent",
    totals: {
      clients: whole(t.clients),
      orders: whole(t.orders),
      completedOrders: whole(t.completed_orders),
      grossAmount: whole(t.gross_amount),
      netAmount: whole(t.net_amount),
      responseSeconds: seconds(t.average_response_seconds),
      profileViews: whole(t.profile_views),
    },
    weeks,
  };
}

export async function getMySellerResults(weeks: number, signal?: AbortSignal): Promise<ResultsAnswer> {
  try {
    return { state: "ok", results: sellerResultsOf(await http(`/marketplace/me/stats?weeks=${clampWeeks(weeks)}`, { signal })) };
  } catch (e) {
    if (isRouteMissing(e)) return { state: "missing" };
    if (e instanceof ApiError && e.status === 403) {
      if (e.code === "seller_limited_access") return { state: "limited" };
      if (e.code === "seller_role_required") return { state: "role" };
    }
    throw e;
  }
}

// Sum of one weekly figure over the period shown.
export function sumWeeks(weeks: readonly ResultsWeek[], key: Exclude<keyof ResultsWeek, "weekStart" | "responseSeconds">): number {
  return weeks.reduce((s, w) => s + w[key], 0);
}

// No order work counted yet (a new seller sees real zeros). Profile views
// may already be there; they are not results of work.
export function resultsEmpty(r: SellerResults): boolean {
  const t = r.totals;
  return !t.clients && !t.orders && !t.completedOrders && !t.netAmount && !t.grossAmount && t.responseSeconds === null;
}

// "+3" for a gain, "0" for none.
export const gain = (text: string, n: number): string => (n > 0 ? `+${text}` : text);

// Bar heights in percent of the period's largest value; null stays null
// (a week with no answers), a positive value never drops below a sliver.
export function barHeights(values: readonly (number | null)[]): (number | null)[] {
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  return values.map((v) => (v === null ? null : max ? (v > 0 ? Math.max(6, Math.round((v / max) * 100)) : 0) : 0));
}
