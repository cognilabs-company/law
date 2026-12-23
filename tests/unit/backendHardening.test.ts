import { describe, expect, it } from "vitest";
import { isPendingExpired, isTerminal, orderPaymentInfoOf, paymentInfoOf, payStatusOf } from "@/lib/services/clickCheckout";
import { atmosExpired, atmosOrderStateOf, atmosOutcomeOf } from "@/lib/services/atmosCheckout";
import { nextStatusesFor } from "@/lib/orderStatus";

// BACKEND_HARDENING_CLIENT_IMPACT_2026-12-02.md: what the web reads from the
// new payment values and the order-status rule (sockets are in
// socketHardening.test.ts).

describe("payment status partially_refunded (§1)", () => {
  it("is its own final status, never 'pending'", () => {
    expect(payStatusOf("partially_refunded")).toBe("partially_refunded");
    expect(isTerminal("partially_refunded")).toBe(true);
    // A full refund stays refunded.
    expect(payStatusOf("refunded")).toBe("refunded");
  });
  it("a closed order does not turn a partial refund into a cancellation", () => {
    const info = orderPaymentInfoOf({ id: "o1", status: "cancelled", payment_status: "partially_refunded", payment: { id: "p1", status: "partially_refunded", amount: 1000 } }, "o1", "p1");
    expect(info.status).toBe("partially_refunded");
  });
  it("ATMOS treats it as a finished payment, not one still waiting", () => {
    const s = atmosOrderStateOf({ order: { id: "o1", status: "completed", payment_status: "partially_refunded" }, payment: { id: "p1", status: "partially_refunded" } });
    expect(atmosOutcomeOf(s)).not.toBe("pending");
  });
});

describe("expired pending payments (§1)", () => {
  it("cancelled with cancel_reason pending_expired is an expired checkout", () => {
    const info = paymentInfoOf({ id: "p1", status: "cancelled", cancel_reason: "pending_expired" });
    expect(info.cancelReason).toBe("pending_expired");
    expect(isPendingExpired(info)).toBe(true);
  });
  it("an ordinary cancellation is not", () => {
    expect(isPendingExpired(paymentInfoOf({ id: "p1", status: "cancelled" }))).toBe(false);
    expect(isPendingExpired(paymentInfoOf({ id: "p1", status: "pending", cancel_reason: "pending_expired" }))).toBe(false);
  });
  it("is read from the order's own payment", () => {
    const own = orderPaymentInfoOf({ id: "o1", status: "pending_payment", payment_status: "cancelled", payment: { id: "p1", status: "cancelled", cancel_reason: "pending_expired" } }, "o1", "p1");
    expect(isPendingExpired(own)).toBe(true);
    // Another payment on the order says nothing about this one.
    const other = orderPaymentInfoOf({ id: "o1", status: "pending_payment", payment_status: "cancelled", payment: { id: "p2", status: "cancelled", cancel_reason: "pending_expired" } }, "o1", "p1");
    expect(other.cancelReason).toBe("");
  });
  it("ATMOS offers a new checkout only while the order itself is open", () => {
    const open = atmosOrderStateOf({ order: { id: "o1", status: "pending_payment", payment_status: "cancelled" }, payment: { id: "p1", status: "cancelled", cancel_reason: "pending_expired" } });
    expect(atmosExpired(open)).toBe(true);
    const closed = atmosOrderStateOf({ order: { id: "o1", status: "cancelled", payment_status: "cancelled" }, payment: { id: "p1", status: "cancelled", cancel_reason: "pending_expired" } });
    expect(atmosExpired(closed)).toBe(false);
    const plain = atmosOrderStateOf({ order: { id: "o1", status: "pending_payment" }, payment: { id: "p1", status: "cancelled" } });
    expect(atmosExpired(plain)).toBe(false);
  });
});

describe("a seller cannot skip order steps (§2)", () => {
  it("offers only the nearest work step", () => {
    expect(nextStatusesFor("seller", "paid")).toEqual(["started"]);
    expect(nextStatusesFor("seller", "accepted")).toEqual(["started"]);
    expect(nextStatusesFor("seller", "started")).toEqual(["in_progress"]);
    expect(nextStatusesFor("seller", "in_progress")).toEqual(["result_ready"]);
    expect(nextStatusesFor("seller", "result_ready")).toEqual(["delivered"]);
  });
  it("keeps the request steps that are not skips", () => {
    expect(nextStatusesFor("seller", "new")).toEqual(["waiting_info", "waiting_docs"]);
  });
  it("staff can still move an order anywhere legal", () => {
    expect(nextStatusesFor("staff", "accepted")).toEqual(["started", "in_progress", "result_ready", "cancelled"]);
  });
});
