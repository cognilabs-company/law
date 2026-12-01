// Tezkor Himoya AI plans by slug (contract 2026-12-01 §1). Two plans are
// sold: Standart (tezkor-himoya-ai-lite) and Premium (tezkor-himoya-ai-pro).
// The slugs are stable ids only — names, prices and benefits always come
// from GET /subscription-plans. The older lexgo-ai-* slugs and the retired
// free tier are still recognised, so an old subscription keeps resolving.
export type AiTier = "free" | "standard" | "premium";

const AI_PLAN = /^(?:lexgo|tezkor-himoya)-ai-(free|lite|pro)$/;
const TIER: Record<string, AiTier> = { free: "free", lite: "standard", pro: "premium" };
const CANON: Record<AiTier, string> = { free: "tezkor-himoya-ai-free", standard: "tezkor-himoya-ai-lite", premium: "tezkor-himoya-ai-pro" };

export function aiTierOf(slug: string | null | undefined): AiTier | null {
  const m = AI_PLAN.exec((slug || "").trim().toLowerCase());
  return m ? TIER[m[1]] : null;
}
/** A Tezkor Himoya AI plan, the retired free tier included. */
export const isAiPlanSlug = (slug: string | null | undefined) => aiTierOf(slug) !== null;
/** One of the two plans on sale (Standart, Premium). */
export const isSoldAiPlanSlug = (slug: string | null | undefined) => {
  const t = aiTierOf(slug);
  return t === "standard" || t === "premium";
};
export const isPremiumAiSlug = (slug: string | null | undefined) => aiTierOf(slug) === "premium";
export const isFreeAiSlug = (slug: string | null | undefined) => aiTierOf(slug) === "free";
/** The same key for a legacy and a current slug: page ids, tour targets. */
export function aiPlanKey(slug: string): string {
  const t = aiTierOf(slug);
  return t ? CANON[t] : slug;
}
