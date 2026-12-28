import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, aiQuotaOf } from "@/lib/http";
import { periodMonths, renewalTerms } from "@/lib/planCheckout";
import { BILLING_PERIODS, giftPrice, giftTerms, offeredPeriods, periodPrice } from "@/lib/planPrice";
import { isTopPlanSlug, plansForRole } from "@/lib/planOffers";
import { planFaultKey, planFaultOf } from "@/lib/planPurchase";
import { planGateOf } from "@/lib/planGate";
import { assistPlanPeriods, assistPlanPrice } from "@/lib/services/supportAssist";
import { createUrgentRequest, getSubscriptionPlans, planQuoteOf } from "@/lib/services/backend";
import { purchasePlanWithClick } from "@/lib/services/clickCheckout";
import { purchasePlanVia } from "@/lib/services/planCheckout";
import { checkoutBody, normSelectionQuote } from "@/lib/services/serviceSelection";
import { getMyFeatures, isSpent } from "@/lib/services/subscriptionContract";

// TezkorHimoya_Web_SOS_Tariflar_2026-12-28.md, the tariff half.
const FIVE = ["monthly", "three_month", "six_month", "yearly", "prepaid_yearly"];
const raw = (slug: string, order: number, roles: string[], p: number[], gift: boolean) => ({
  id: `id-${slug}`, slug, title: slug, name: { uz: slug, ru: `${slug} ru`, en: slug }, sort_order: order, target_roles: roles, is_active: true, billing_type: "subscription",
  monthly_price: p[0], three_month_price: p[1], six_month_price: p[2], yearly_price: p[3], prepaid_yearly_price: p[4],
  allowed_billing_periods: FIVE, is_giftable: gift, allowed_gift_durations: gift ? [1, 3, 6, 12] : [],
  entitlement_contract: [{ feature_key: "ai_consultation", mode: "limited", limit: 5, reset_period: "rolling_30_days", unit: "use" }],
});
const PLANS = [
  raw("tezkor-himoya-ai-pro", 4, ["advokat", "yurist"], [99000, 294000, 576180, 1069200, 950400], false),
  raw("tezkor-himoya-ai-lite", 3, ["advokat", "yurist"], [49000, 145000, 285180, 529200, 470400], false),
  raw("shaxsiy-advokat-premium", 2, ["client"], [350000, 1000000, 2000000, 3780000, 3360000], true),
  raw("shaxsiy-advokat-standard", 1, ["client"], [200000, 590000, 1160000, 2160000, 1920000], true),
];
const calls: { url: string; body: Record<string, unknown> }[] = [];
function stub(answer: unknown, status = 200) {
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : {} });
    return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } });
  });
}
afterEach(() => vi.unstubAllGlobals());
const refusal = (status: number, detail: Record<string, unknown>) => new ApiError(status, undefined, undefined, { code: typeof detail.code === "string" ? detail.code : undefined, data: { detail } });

describe("the plans and their five terms", () => {
  it("each role gets its own two plans, whatever their titles or place", async () => {
    stub(PLANS);
    const all = await getSubscriptionPlans("ru");
    expect(plansForRole(all, "client").map((p) => p.slug)).toEqual(["shaxsiy-advokat-standard", "shaxsiy-advokat-premium"]);
    for (const role of ["lawyer", "advocate"]) expect(plansForRole(all, role).map((p) => p.slug)).toEqual(["tezkor-himoya-ai-lite", "tezkor-himoya-ai-pro"]);
    expect(all.filter((p) => isTopPlanSlug(p.slug)).map((p) => p.slug)).toEqual(["tezkor-himoya-ai-pro", "shaxsiy-advokat-premium"]);
    expect(all[0].name).toBe("tezkor-himoya-ai-pro ru");
    expect(all[0].contract?.[0]).toEqual({ key: "ai_consultation", mode: "limited", limit: 5, resetPeriod: "rolling_30_days", unit: "use" });
  });
  it("prices are the backend's for every term", async () => {
    stub(PLANS);
    const all = await getSubscriptionPlans("uz");
    for (const p of PLANS) {
      const plan = all.find((x) => x.id === p.id)!;
      expect(BILLING_PERIODS.map((x) => periodPrice(plan, x))).toEqual([p.monthly_price, p.three_month_price, p.six_month_price, p.yearly_price, p.prepaid_yearly_price]);
    }
    const std = all.find((p) => p.slug === "shaxsiy-advokat-standard")!;
    expect(periodPrice(std, "three_month")).toBe(590000);
    expect(periodPrice(std, "prepaid_yearly")).toBe(1920000);
  });
  it("keeps the order the backend lists the terms in", async () => {
    stub([{ ...PLANS[3], allowed_billing_periods: ["prepaid_yearly", "monthly", "three_month"] }]);
    const [p] = await getSubscriptionPlans("uz");
    expect(offeredPeriods([p])).toEqual(["prepaid_yearly", "monthly", "three_month"]);
    expect(assistPlanPeriods(p)).toEqual(["prepaid_yearly", "monthly", "three_month"]);
    expect(assistPlanPrice({ ...p, threeMonthPrice: 0 }, "three_month")).toBe(0);
  });
  it("a gift costs the plan's own term; twelve months cost the prepaid year", async () => {
    stub(PLANS);
    const std = (await getSubscriptionPlans("uz")).find((p) => p.slug === "shaxsiy-advokat-standard")!;
    expect(giftTerms(std)).toEqual([1, 3, 6, 12]);
    expect([1, 3, 6, 12, 5].map((m) => giftPrice(std, m))).toEqual([200000, 590000, 1160000, 1920000, null]);
    expect(giftTerms({ ...std, threeMonthPrice: 0 })).toEqual([1, 6, 12]);
  });
  it("three months are three months in the terms", () => {
    expect(periodMonths("three_month")).toBe(3);
    expect(renewalTerms("three_month", 590000)).toEqual({ months: 3, payNow: 590000, renewAt: 590000, promo: false });
  });
});

describe("quote, then purchase", () => {
  it("shows exactly the quote's amount", () => {
    expect(planQuoteOf({ months: 3, base_amount: 590000, discount_amount: 0, amount: 590000, amount_tiyin: 59000000 })).toMatchObject({ months: 3, amount: 590000 });
  });
  it("sends the period and the provider, never a price, months or relatives", async () => {
    stub({ status: "pending_payment", subscription_id: "s", payment: { id: "p", status: "pending", amount: 590000 } });
    await purchasePlanWithClick("plan", { billingPeriod: "three_month", autoRenew: false });
    await purchasePlanVia("plan", { billingPeriod: "three_month", provider: "", autoRenew: false });
    for (const c of calls) expect(c.body).toEqual({ billing_period: "three_month", provider: "click", currency: "UZS", auto_renew: false });
  });
  it("tells the refusals apart", async () => {
    stub([]);
    const key = async (e: unknown) => {
      const f = await planFaultOf(e, []);
      return f && planFaultKey(f);
    };
    expect(await key(refusal(403, { code: "plan_role_not_allowed" }))).toBe("notForRole");
    expect(await planFaultOf(refusal(422, { allowed_billing_periods: ["yearly", "three_month"] }), [])).toEqual({ kind: "period", allowed: ["three_month", "yearly"] });
    expect(await key(refusal(409, { code: "plan_price_unavailable" }))).toBe("priceUnavailable");
    expect(await planFaultOf(refusal(503, { code: "payment_provider_not_configured" }), [])).toBeNull();
    expect(calls).toHaveLength(0);
  });
  it("a lost answer reads the payments and buys nothing again", async () => {
    stub({ items: [{ id: "old", kind: "subscription_plan", status: "pending" }, { id: "new", kind: "subscription_plan", status: "pending" }] });
    const lost = new ApiError(0, "network_error");
    expect(await planFaultOf(lost, ["old"])).toEqual({ kind: "lost", found: true });
    expect(await planFaultOf(lost, ["old", "new"])).toEqual({ kind: "lost", found: false });
    expect(calls.every((c) => c.url.endsWith("/payments"))).toBe(true);
  });
});

describe("limits", () => {
  it("unlimited is not zero, and a spent limit keeps its numbers and date", async () => {
    stub({ subscription_id: "s", plan_id: "p", items: [
      { feature_key: "ai_consultation", mode: "unlimited", limit: null, used: null, remaining: null, allowed: true },
      { feature_key: "ai_documents", mode: "limited", limit: 5, used: 5, remaining: 0, allowed: false, resets_at: "2027-01-20T00:00:00Z" },
      { feature_key: "sos_call_minutes", mode: "limited", limit: 30, used: 4, remaining: 26, allowed: true, reset_at: "2027-01-21T00:00:00Z" },
    ] });
    const [chat, docs, sos] = (await getMyFeatures()).items;
    expect([chat.remaining, chat.allowed, isSpent(chat)]).toEqual([null, true, false]);
    expect([docs.used, docs.limit, docs.resetsAt, isSpent(docs)]).toEqual([5, 5, "2027-01-20T00:00:00Z", true]);
    expect([isSpent(sos), sos.resetsAt]).toEqual([false, "2027-01-21T00:00:00Z"]);
  });
  it("a 402 names the limit and when it renews", () => {
    const e = refusal(402, { code: "feature_limit_exhausted", feature_key: "ai_documents", limit: 5, used: 5, remaining: 0, resets_at: "2027-01-20T00:00:00Z" });
    expect(planGateOf(e)).toMatchObject({ featureKey: "ai_documents", limit: 5, remaining: 0, resetsAt: "2027-01-20T00:00:00Z" });
    expect(aiQuotaOf(e)).toEqual({ plan: "", monthlyLimit: 5, used: 5, resetsAt: "2027-01-20T00:00:00Z" });
    expect(planGateOf(refusal(402, { code: "agent_subscription_required" }))?.code).toBe("agent_subscription_required");
    expect(planGateOf(refusal(402, { code: "regular_consultation_not_in_plan" }))?.code).toBe("regular_consultation_not_in_plan");
  });
  it("the plan's own consultation carries its request id; a paid one carries neither", async () => {
    stub({ id: "u1" });
    const base = { serviceKind: "video_consultation", channel: "video", need: "Mehnat nizosi haqida", directionPath: ["bilmayman"] };
    await createUrgentRequest({ ...base, subscription: { requestId: "consult-1234" } });
    await createUrgentRequest(base);
    expect(calls[0].body).toMatchObject({ service_kind: "video_consultation", channel: "video", use_subscription: true, request_id: "consult-1234", direction_path: ["bilmayman"] });
    expect("use_subscription" in calls[1].body || "request_id" in calls[1].body).toBe(false);
  });
});

describe("the plan's discount on a service", () => {
  const q = normSelectionQuote({ quote: { base_price: 100000, total_price: 104000, tier_fee: 30000, breakdown: [{ id: "specialist_tier", title: "x", amount: 30000 }, { id: "subscription_discount", title: "Obuna chegirmasi", amount: -26000 }], plan_discount: { discount_percent: 20, discount_amount: 26000, subtotal: 130000 } } });
  it("is shown, and never taken off the final total again", () => {
    expect(q.planDiscount).toEqual({ percent: 20, amount: 26000 });
    expect(q.totalPrice).toBe(104000);
    expect(q.breakdown.map((l) => l.amount)).toEqual([30000, -26000]);
    expect(checkoutBody({ service_id: "s" }, q)).toEqual({ service_id: "s", confirmed_total: 104000, confirmed_tier_fee: 30000 });
  });
  it("is absent when the plan gave none", () => {
    expect(normSelectionQuote({ quote: { base_price: 1, total_price: 1 } }).planDiscount).toBeNull();
  });
});
