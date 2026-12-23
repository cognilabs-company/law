import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";
import { barHeights, clampWeeks, gain, getMySellerResults, resultsEmpty, sellerResultsOf, sumWeeks } from "@/lib/services/sellerResults";

// SELLER_STATS_NATIJALARIM_2026-12-02.md (backend 4f880c1):
// GET /marketplace/me/stats?weeks=N for «Natijalarim».

type Call = { url: string; init?: RequestInit };
function serve(status: number, body: unknown): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const EXAMPLE = {
  currency: "UZS",
  timezone: "Asia/Tashkent",
  totals: { clients: 12, orders: 30, completed_orders: 20, gross_amount: 9500000, net_amount: 7695000, average_response_seconds: 540, profile_views: 210 },
  weeks: [
    { week_start: "2026-10-19", new_clients: 1, new_orders: 2, completed_orders: 0, gross_amount: 0, net_amount: 0, average_response_seconds: null, profile_views: 0 },
    { week_start: "2026-10-12", new_clients: 2, new_orders: 3, completed_orders: 1, gross_amount: 450000, net_amount: 364500, average_response_seconds: 600, profile_views: 25 },
  ],
};

describe("the answer, read as the contract names it", () => {
  it("reads totals and weeks; weeks oldest first", () => {
    const r = sellerResultsOf(EXAMPLE);
    expect(r.currency).toBe("UZS");
    expect(r.timezone).toBe("Asia/Tashkent");
    expect(r.totals).toEqual({ clients: 12, orders: 30, completedOrders: 20, grossAmount: 9500000, netAmount: 7695000, responseSeconds: 540, profileViews: 210 });
    expect(r.weeks.map((w) => w.weekStart)).toEqual(["2026-10-12", "2026-10-19"]);
    expect(r.weeks[0]).toEqual({ weekStart: "2026-10-12", newClients: 2, newOrders: 3, completedOrders: 1, grossAmount: 450000, netAmount: 364500, responseSeconds: 600, profileViews: 25 });
  });
  it("a week with no answers keeps null, never 0", () => {
    const r = sellerResultsOf(EXAMPLE);
    expect(r.weeks[1].responseSeconds).toBeNull();
    expect(sellerResultsOf({ totals: { average_response_seconds: null } }).totals.responseSeconds).toBeNull();
    expect(sellerResultsOf({ totals: {} }).totals.responseSeconds).toBeNull();
    expect(sellerResultsOf({ totals: { average_response_seconds: 0 } }).totals.responseSeconds).toBe(0);
  });
  it("money stays whole so'm; a broken or missing field is 0", () => {
    const r = sellerResultsOf({ totals: { net_amount: "7695000.4", gross_amount: null, clients: -2 }, weeks: [{ week_start: "2026-11-30T00:00:00+05:00", net_amount: 1.6 }, { new_orders: 2 }] });
    expect(r.totals.netAmount).toBe(7695000);
    expect(r.totals.grossAmount).toBe(0);
    expect(r.totals.clients).toBe(0);
    // A week without its start date cannot be placed and is dropped.
    expect(r.weeks).toHaveLength(1);
    expect(r.weeks[0]).toMatchObject({ weekStart: "2026-11-30", netAmount: 2 });
    expect(sellerResultsOf(null)).toMatchObject({ currency: "UZS", timezone: "Asia/Tashkent", weeks: [] });
  });
});

describe("what the dashboard shows from it", () => {
  it("sums one figure over the weeks shown", () => {
    const r = sellerResultsOf(EXAMPLE);
    expect(sumWeeks(r.weeks, "newOrders")).toBe(5);
    expect(sumWeeks(r.weeks, "netAmount")).toBe(364500);
  });
  it("a seller with no order work yet is 'empty', even with profile views", () => {
    expect(resultsEmpty(sellerResultsOf({ totals: { profile_views: 3, average_response_seconds: null } }))).toBe(true);
    expect(resultsEmpty(sellerResultsOf({ totals: { orders: 1 } }))).toBe(false);
    expect(resultsEmpty(sellerResultsOf({ totals: { average_response_seconds: 300 } }))).toBe(false);
  });
  it("bars: percent of the largest week, a sliver for small values, null kept", () => {
    expect(barHeights([0, 5, 10, null])).toEqual([0, 50, 100, null]);
    expect(barHeights([1, 100])).toEqual([6, 100]);
    expect(barHeights([0, 0])).toEqual([0, 0]);
    expect(barHeights([null, null])).toEqual([null, null]);
  });
  it("a gain reads +N, none reads 0", () => {
    expect(gain("3", 3)).toBe("+3");
    expect(gain("0", 0)).toBe("0");
  });
  it("weeks stay within the backend's 1..26", () => {
    expect(clampWeeks(8)).toBe(8);
    expect(clampWeeks(40)).toBe(26);
    expect(clampWeeks(0)).toBe(1);
    expect(clampWeeks(Number.NaN)).toBe(8);
  });
});

describe("GET /marketplace/me/stats", () => {
  it("asks for the chosen number of weeks", async () => {
    const calls = serve(200, EXAMPLE);
    const a = await getMySellerResults(12);
    expect(calls[0].url).toMatch(/\/marketplace\/me\/stats\?weeks=12$/);
    expect(a.state).toBe("ok");
    expect(a.state === "ok" && a.results.totals.netAmount).toBe(7695000);
  });
  it("an older backend without the route: 'missing', the block stays away", async () => {
    serve(404, { detail: "Not Found" });
    expect(await getMySellerResults(8)).toEqual({ state: "missing" });
    serve(405, { detail: "Method Not Allowed" });
    expect(await getMySellerResults(8)).toEqual({ state: "missing" });
  });
  it("403 by its detail.code: not verified yet, or not a seller", async () => {
    serve(403, { detail: { code: "seller_limited_access" } });
    expect(await getMySellerResults(8)).toEqual({ state: "limited" });
    serve(403, { detail: { code: "seller_role_required" } });
    expect(await getMySellerResults(8)).toEqual({ state: "role" });
  });
  it("any other failure is an error the page offers to retry", async () => {
    serve(500, { detail: "boom" });
    await expect(getMySellerResults(8)).rejects.toBeInstanceOf(ApiError);
    serve(403, { detail: { code: "something_else" } });
    await expect(getMySellerResults(8)).rejects.toBeInstanceOf(ApiError);
  });
});
