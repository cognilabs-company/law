import type { BackendPlan } from "@/lib/services/backend";

// What a tariff costs for one backend billing period — exactly the number the
// backend lists for that period, never derived in the browser (no "monthly ×
// 6", no per-month split, no computed saving). A period the backend gave no
// price for is not sold here: null.
export type BillingPeriod = "monthly" | "three_month" | "six_month" | "yearly" | "prepaid_yearly";
export const BILLING_PERIODS: BillingPeriod[] = ["monthly", "three_month", "six_month", "yearly", "prepaid_yearly"];

type Priced = Pick<BackendPlan, "monthlyPrice" | "threeMonthPrice" | "sixMonthPrice" | "yearlyPrice" | "prepaidYearlyPrice">;

export function periodPrice(plan: Priced | undefined | null, period: BillingPeriod): number | null {
  if (!plan) return null;
  const v = period === "three_month" ? plan.threeMonthPrice : period === "six_month" ? plan.sixMonthPrice : period === "yearly" ? plan.yearlyPrice : period === "prepaid_yearly" ? plan.prepaidYearlyPrice : plan.monthlyPrice;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The periods worth offering for a set of plans: those the plan allows
 * (allowed_billing_periods; all five when the backend did not say) and that
 * at least one plan has a price for. The order is the one the backend lists
 * the periods in.
 */
export function offeredPeriods(plans: (Priced & Pick<BackendPlan, "allowedBillingPeriods">)[], only?: BillingPeriod[] | null): BillingPeriod[] {
  const listed = plans.reduce<string[]>((best, p) => ((p.allowedBillingPeriods?.length ?? 0) > best.length ? p.allowedBillingPeriods : best), []);
  const at = (p: BillingPeriod) => (listed.includes(p) ? listed.indexOf(p) : listed.length + BILLING_PERIODS.indexOf(p));
  const base = [...BILLING_PERIODS].sort((a, b) => at(a) - at(b)).filter((p) => !only?.length || only.includes(p));
  return base.filter((p) => plans.some((plan) => (!plan.allowedBillingPeriods?.length || plan.allowedBillingPeriods.includes(p)) && periodPrice(plan, p) !== null));
}

// The billing period a gift of so many months is priced by (backend: a
// 12-month gift costs the year paid up front).
const GIFT_PERIOD: Record<number, BillingPeriod> = { 1: "monthly", 3: "three_month", 6: "six_month", 12: "prepaid_yearly" };
export function giftPrice(plan: Priced | undefined | null, months: number): number | null {
  const period = GIFT_PERIOD[months];
  return period ? periodPrice(plan, period) : null;
}
/** The gift terms a plan is sold for: the backend's list, each with a price. */
export function giftTerms(plan: (Priced & Pick<BackendPlan, "allowedGiftDurations">) | undefined | null): number[] {
  return plan ? plan.allowedGiftDurations.filter((m) => giftPrice(plan, m) !== null) : [];
}

/** Whether this plan can be bought for this period. */
export function sellsPeriod(plan: Priced & Pick<BackendPlan, "allowedBillingPeriods">, period: BillingPeriod): boolean {
  return (!plan.allowedBillingPeriods?.length || plan.allowedBillingPeriods.includes(period)) && periodPrice(plan, period) !== null;
}
