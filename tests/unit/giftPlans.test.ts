import { describe, expect, it } from "vitest";
import { canGiftPlan, isGiftOnlyPlan } from "@/lib/services/backend";

// Spec 2026-12-28: a plan is given as a gift only where the backend marks it
// is_giftable (the two "Shaxsiy advokat" plans; YuridikAI is not).
const plan = (x: Partial<{ isActive: boolean; billingType: string; isGiftable: boolean }>) => ({ isActive: true, billingType: "subscription", isGiftable: false, ...x });

describe("gift plans", () => {
  it("offers only active giftable plans", () => {
    expect(canGiftPlan(plan({ isGiftable: true }))).toBe(true);
    expect(canGiftPlan(plan({}))).toBe(false);
    expect(canGiftPlan(plan({ isGiftable: true, isActive: false }))).toBe(false);
    expect(canGiftPlan(plan({ billingType: "gift" }))).toBe(true);
  });
  it("keeps only the gift-only billing type off self-purchase", () => {
    expect(isGiftOnlyPlan(plan({ billingType: "gift" }))).toBe(true);
    expect(isGiftOnlyPlan(plan({ isGiftable: true }))).toBe(false);
  });
});
