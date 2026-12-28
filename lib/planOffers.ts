import { isPremiumAiSlug } from "@/lib/aiPlans";
import { periodPrice, BILLING_PERIODS } from "@/lib/planPrice";
import { isGiftOnlyPlan, planForRole, type BackendPlan } from "@/lib/services/backend";

// The larger of a role's tariffs (Premium, YuridikAI Agent), by its slug and
// never by its place in the list or its title.
export const isTopPlanSlug = (slug: string | null | undefined): boolean => isPremiumAiSlug(slug) || /(^|-)premium$/.test((slug || "").toLowerCase());

/** The tariffs a role can buy for itself: on sale, priced, meant for it. */
export function plansForRole(plans: BackendPlan[], role: string): BackendPlan[] {
  return plans
    .filter((p) => p.isActive !== false && !isGiftOnlyPlan(p) && planForRole(p, role) && BILLING_PERIODS.some((x) => periodPrice(p, x) !== null))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.monthlyPrice - b.monthlyPrice);
}
