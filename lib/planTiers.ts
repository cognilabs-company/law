// Subscription tiers (TEZKOR_HIMOYA_ACCOUNT_SETTINGS 2026-11-28 §1).
//
// Outside the personal-advocate family ("Shaxsiy advokatim") the catalog sells
// the Tezkor Himoya AI tiers — today Standart (slug tezkor-himoya-ai-lite,
// the former Lite) and Premium (tezkor-himoya-ai-pro, the former Pro). The
// slugs are stable ids kept for compatibility, never display names: every
// name, price and benefit shown comes from GET /subscription-plans, and the
// actual feature set from GET /subscriptions/me/features. Nothing here knows
// how many tiers there are or what they are called.

type PlanLike = { slug: string; monthlyPrice?: number };

// The AI family by its stable slug: the current tezkor-himoya-ai-* ids and
// the older lexgo-ai-free / -lite / -pro ones an older backend still sends.
const AI_TIER_SLUG = /^(tezkor-himoya-ai-[a-z0-9-]+|lexgo-ai-(free|lite|pro))$/;
// The top tier of the family (the former Pro, now Premium) is the one the
// pages recommend; a catalog without it recommends its last tier instead.
const TOP_TIER_SLUG = /^(tezkor-himoya-ai-pro|lexgo-ai-pro)$/;

export const isAiTierPlan = (p: PlanLike): boolean => AI_TIER_SLUG.test((p.slug || "").trim().toLowerCase());

/** The tier the page recommends among `tiers` (already in display order). */
export function featuredTierSlug(tiers: PlanLike[]): string {
  const top = tiers.find((p) => TOP_TIER_SLUG.test((p.slug || "").toLowerCase()));
  if (top) return top.slug;
  return tiers.length > 1 ? tiers[tiers.length - 1].slug : "";
}

/** A tier without a price is the free one (no longer sold, kept for older data). */
export const isFreeTier = (p: PlanLike): boolean => isAiTierPlan(p) && !(p.monthlyPrice && p.monthlyPrice > 0);

/** Which picture / icon a tier gets: by its rank in the family, not its name. */
export function tierRank(slug: string): "top" | "base" | "free" | "" {
  const s = (slug || "").toLowerCase();
  if (!AI_TIER_SLUG.test(s)) return "";
  if (TOP_TIER_SLUG.test(s)) return "top";
  if (/-free$/.test(s)) return "free";
  return "base";
}
