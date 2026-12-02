import type { Handler } from "../mock";

// «Natijalarim» (GET /marketplace/me/stats, backend 4f880c1, 2026-12-02):
// the weekly answer a seller dashboard reads, mocked. The weeks end on the
// current week (Monday, Asia/Tashkent = UTC+5) and follow ?weeks=N.

const DAY = 86_400_000;

// Monday of the current week in Tashkent, as "YYYY-MM-DD".
export function tashkentMonday(now = Date.now()): string {
  const local = new Date(now + 5 * 3_600_000);
  const back = (local.getUTCDay() + 6) % 7;
  return new Date(local.getTime() - back * DAY).toISOString().slice(0, 10);
}

const weekStarts = (n: number): string[] => {
  const last = new Date(`${tashkentMonday()}T00:00:00Z`).getTime();
  return Array.from({ length: n }, (_, i) => new Date(last - (n - 1 - i) * 7 * DAY).toISOString().slice(0, 10));
};

// 26 weeks of a working advocate, oldest first.
const ORDERS = [2, 3, 1, 4, 2, 3, 5, 2, 4, 3, 6, 4, 3, 5, 4, 6, 3, 5, 7, 4, 6, 5, 8, 6, 7, 5];
const DONE = [1, 2, 2, 3, 2, 2, 4, 3, 3, 3, 5, 4, 3, 4, 4, 5, 3, 4, 6, 4, 5, 5, 6, 6, 6, 3];
const RESPONSE: (number | null)[] = [900, 840, null, 780, 720, 760, 660, 700, 640, 600, 620, 580, 560, 600, 540, 520, 580, 500, 480, 540, 460, null, 420, 480, 440, 400];

export type StatsKind = "busy" | "new";

export function statsWeeks(kind: StatsKind, n: number) {
  const starts = weekStarts(n);
  return starts.map((week_start, i) => {
    const k = ORDERS.length - n + i;
    if (kind === "new") return { week_start, new_clients: 0, new_orders: 0, completed_orders: 0, gross_amount: 0, net_amount: 0, average_response_seconds: null, profile_views: i === n - 1 ? 3 : 0 };
    const orders = ORDERS[k] ?? 0;
    const gross = (DONE[k] ?? 0) * 350_000;
    return {
      week_start,
      new_clients: Math.max(0, orders - 1),
      new_orders: orders,
      completed_orders: DONE[k] ?? 0,
      gross_amount: gross,
      net_amount: Math.round(gross * 0.81),
      average_response_seconds: RESPONSE[k] ?? null,
      // Counting started on 2026-12-02: only the current week has views.
      profile_views: i === n - 1 ? 46 : 0,
    };
  });
}

export function statsAnswer(kind: StatsKind, n = 8) {
  const weeks = statsWeeks(kind, n);
  return {
    currency: "UZS",
    timezone: "Asia/Tashkent",
    totals:
      kind === "new"
        ? { clients: 0, orders: 0, completed_orders: 0, gross_amount: 0, net_amount: 0, average_response_seconds: null, profile_views: 3 }
        : { clients: 94, orders: 131, completed_orders: 104, gross_amount: 36_400_000, net_amount: 29_484_000, average_response_seconds: 540, profile_views: 46 },
    weeks,
  };
}

// The route handler: answers ?weeks=1..26, 422 outside it, like the backend.
export function statsRoute(kind: StatsKind): Handler {
  return (_body, url) => {
    const raw = url.searchParams.get("weeks");
    const n = raw === null ? 8 : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 26) return { status: 422, json: { detail: [{ loc: ["query", "weeks"], msg: "out of range" }] } };
    return { json: statsAnswer(kind, n) };
  };
}
