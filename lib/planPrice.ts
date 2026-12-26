import type { BackendPlan } from "@/lib/services/backend";

// What a tariff costs for one backend billing period — exactly the number the
// backend lists for that period, never derived in the browser (no "monthly ×
// 6", no per-month split, no computed saving). A period the backend gave no
// price for is not sold here: null.
export type BillingPeriod = "monthly" | "six_month" | "yearly" | "prepaid_yearly";
export const BILLING_PERIODS: BillingPeriod[] = ["monthly", "six_month", "yearly", "prepaid_yearly"];

type Priced = Pick<BackendPlan, "monthlyPrice" | "sixMonthPrice" | "yearlyPrice" | "prepaidYearlyPrice">;

export function periodPrice(plan: Priced | undefined | null, period: BillingPeriod): number | null {
  if (!plan) return null;
  const v = period === "six_month" ? plan.sixMonthPrice : period === "yearly" ? plan.yearlyPrice : period === "prepaid_yearly" ? plan.prepaidYearlyPrice : plan.monthlyPrice;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The periods worth offering for a set of plans: those the plan allows
 * (allowed_billing_periods; all four when the backend did not say) and that
 * at least one plan has a price for. Order is the backend's period order.
 */
export function offeredPeriods(plans: (Priced & Pick<BackendPlan, "allowedBillingPeriods">)[], only?: BillingPeriod[] | null): BillingPeriod[] {
  const base = only?.length ? BILLING_PERIODS.filter((p) => only.includes(p)) : BILLING_PERIODS;
  return base.filter((p) => plans.some((plan) => (!plan.allowedBillingPeriods?.length || plan.allowedBillingPeriods.includes(p)) && periodPrice(plan, p) !== null));
}

/** Whether this plan can be bought for this period. */
export function sellsPeriod(plan: Priced & Pick<BackendPlan, "allowedBillingPeriods">, period: BillingPeriod): boolean {
  return (!plan.allowedBillingPeriods?.length || plan.allowedBillingPeriods.includes(period)) && periodPrice(plan, period) !== null;
}
