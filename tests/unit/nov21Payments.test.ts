import { afterEach, describe, expect, it, vi } from "vitest";
import { gateLinkReady } from "@/components/payments/useGatePay";
import { CHECKOUT_TTL_MS } from "@/lib/services/clickCheckout";
import { planCheckoutOf, purchasePlanVia } from "@/lib/services/planCheckout";
import { normDocLawyerSubmit } from "@/lib/services/backend";

// TEZKOR_HIMOYA_FRONTEND_UPDATE_2026_11_21.md §1: every payment is Click or
// ATMOS; the plan purchase answers with the payment and its payment_url, or
// "approved" for a free plan that is already active.
describe("plan purchase through Click or ATMOS (§1.3)", () => {
  it("reads the payment, its provider and its link", () => {
    const r = planCheckoutOf({
      id: "req-1",
      work_id: "SUB-AB12C",
      status: "awaiting_payment",
      payment_id: "pay-9",
      subscription_id: "sub-1",
      amount: 99000,
      provider: "atmos",
      payment_url: "https://checkout.atmos.uz/invoice/opaque",
      payment: { id: "pay-9", status: "pending", amount: 99000, currency: "UZS", provider: "atmos" },
    });
    expect(r.approved).toBe(false);
    expect(r.provider).toBe("atmos");
    expect(r.paymentId).toBe("pay-9");
    expect(r.paymentUrl).toBe("https://checkout.atmos.uz/invoice/opaque");
    expect(r.payment?.url).toBe("https://checkout.atmos.uz/invoice/opaque");
    expect(r.workId).toBe("SUB-AB12C");
  });
  it("a free plan is approved at once, with nothing to open", () => {
    const r = planCheckoutOf({ status: "approved", amount: 0, provider: "click", payment_url: "" });
    expect(r.approved).toBe(true);
    expect(r.paymentUrl).toBe("");
  });
  it("never follows a link that is not https", () => {
    expect(planCheckoutOf({ status: "awaiting_payment", payment_url: "javascript:alert(1)" }).paymentUrl).toBe("");
    expect(planCheckoutOf({ status: "awaiting_payment", payment_url: "http://my.click.uz/x" }).paymentUrl).toBe("");
  });
});


describe("document review fee: Click or ATMOS, no Telegram (§1.3)", () => {
  it("the gate carries its provider and payment_url; the top-level payment fills a missing link", () => {
    const r = normDocLawyerSubmit({
      request: { id: "dr-1", status: "payment_required" },
      payment_required: true,
      payment_gate: { id: "g1", status: "pending", payment_id: "pay-7", amount: 45000, currency: "UZS", page_count: 14, included_pages: 10, extra_pages: 4, provider: "click" },
      payment: { id: "pay-7", provider: "click", payment_url: "https://lexgo.api.cognilabs.org/payments/click/checkout/opaque" },
    });
    expect(r.gate?.provider).toBe("click");
    expect(r.gate?.paymentUrl).toBe("https://lexgo.api.cognilabs.org/payments/click/checkout/opaque");
    expect(r.gate?.extraPages).toBe(4);
    expect(r.gate && "telegramSent" in r.gate).toBe(false);
  });
});

describe("a gate's Click link is renewed unless it was just issued here (§1.2)", () => {
  const gate = { paymentId: "pay-1", amount: 50000, provider: "click", paymentUrl: "https://my.click.uz/services/pay?x=1" };
  const now = 1_800_000_000_000;
  it("read back later, its age is unknown: a new one is asked for", () => {
    expect(gateLinkReady(gate, "", now)).toBe(false);
  });
  it("just issued on this screen, it opens as given, once and within its life", () => {
    expect(gateLinkReady({ ...gate, issuedAt: now - 1000 }, "", now)).toBe(true);
    expect(gateLinkReady({ ...gate, issuedAt: now - 1000 }, gate.paymentUrl, now)).toBe(false);
    expect(gateLinkReady({ ...gate, issuedAt: now - CHECKOUT_TTL_MS - 1 }, "", now)).toBe(false);
  });
  it("no link → renewed; a link with no payment to renew opens as given", () => {
    expect(gateLinkReady({ ...gate, paymentUrl: "" }, "", now)).toBe(false);
    expect(gateLinkReady({ ...gate, paymentId: "" }, "", now)).toBe(true);
  });
});

describe("the plan purchase always names its provider", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("Click when the provider list did not load (the backend alone would take ATMOS)", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ status: "awaiting_payment", payment_id: "p" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await purchasePlanVia("plan-1", { billingPeriod: "monthly", provider: "", autoRenew: false });
    await purchasePlanVia("plan-1", { billingPeriod: "monthly", provider: "atmos", autoRenew: true });
    expect(bodies.map((b) => b.provider)).toEqual(["click", "atmos"]);
  });
});
