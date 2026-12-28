import { describe, expect, it } from "vitest";
import { offeredPeriods, periodPrice, sellsPeriod } from "@/lib/planPrice";

// A tariff's price for a billing period is the backend's own number for that
// period — never monthly × 6, never a per-month split.
const plan = (over: Partial<{ monthlyPrice: number; threeMonthPrice: number; sixMonthPrice: number; yearlyPrice: number; prepaidYearlyPrice: number; allowedBillingPeriods: string[] }> = {}) => ({
  monthlyPrice: 149000,
  threeMonthPrice: 440000,
  sixMonthPrice: 849300,
  yearlyPrice: 1609200,
  prepaidYearlyPrice: 1448280,
  allowedBillingPeriods: [] as string[],
  ...over,
});

describe("periodPrice", () => {
  it("reads the backend's price for each period", () => {
    const p = plan();
    expect(periodPrice(p, "monthly")).toBe(149000);
    expect(periodPrice(p, "three_month")).toBe(440000);
    expect(periodPrice(p, "six_month")).toBe(849300);
    expect(periodPrice(p, "yearly")).toBe(1609200);
    expect(periodPrice(p, "prepaid_yearly")).toBe(1448280);
  });
  it("never derives a missing price from the monthly one", () => {
    const p = plan({ sixMonthPrice: 0, yearlyPrice: 0, prepaidYearlyPrice: 0 });
    expect(periodPrice(p, "six_month")).toBeNull();
    expect(periodPrice(p, "yearly")).toBeNull();
    expect(periodPrice(p, "prepaid_yearly")).toBeNull();
    expect(periodPrice(null, "monthly")).toBeNull();
  });
});

describe("offeredPeriods / sellsPeriod", () => {
  it("offers only periods some plan has a price for, in the backend's order", () => {
    const a = plan({ yearlyPrice: 0, prepaidYearlyPrice: 0 });
    const b = plan({ sixMonthPrice: 0, prepaidYearlyPrice: 0 });
    expect(offeredPeriods([a, b])).toEqual(["monthly", "three_month", "six_month", "yearly"]);
  });
  it("respects allowed_billing_periods and a narrowed list", () => {
    const a = plan({ allowedBillingPeriods: ["monthly", "yearly"] });
    expect(offeredPeriods([a])).toEqual(["monthly", "yearly"]);
    expect(offeredPeriods([plan()], ["yearly"])).toEqual(["yearly"]);
    expect(sellsPeriod(a, "six_month")).toBe(false);
    expect(sellsPeriod(a, "yearly")).toBe(true);
  });
});
