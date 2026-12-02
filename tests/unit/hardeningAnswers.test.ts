import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import { cancelReasonOf, isPendingExpired, orderPaymentInfoOf, paymentInfoOf, reopenRefused } from "@/lib/services/clickCheckout";
import { atmosExpired, atmosOrderStateOf, atmosOutcomeOf } from "@/lib/services/atmosCheckout";
import { nextStatusesFor, statusRefusalOf } from "@/lib/orderStatus";
import { DENIAL_FRAME_MS, noteSocketFrame, socketCloseKind } from "@/lib/socketClose";

// WEB_HARDENING_ANSWERS_2026-12-02.md (backend 081b002): what the web now
// reads from the backend's answers.

describe("Q1.2: cancel_reason lives in provider_payload", () => {
  const expired = { status: "cancelled", provider_payload: { cancel_reason: "pending_expired", expired_at: "2026-11-26T09:00:00Z", status_before_expiry: "pending" } };
  it("is read from provider_payload, and still from the top level", () => {
    expect(cancelReasonOf(expired)).toBe("pending_expired");
    expect(cancelReasonOf({ cancel_reason: "Pending_Expired" })).toBe("pending_expired");
    expect(cancelReasonOf({ provider_payload: {} })).toBe("");
    expect(cancelReasonOf(null)).toBe("");
  });
  it("GET /payments/{id}", () => {
    expect(isPendingExpired(paymentInfoOf({ id: "p1", ...expired }))).toBe(true);
  });
  it("the order's payment in GET /marketplace/me/orders/{id}", () => {
    const info = orderPaymentInfoOf({ id: "o1", status: "waiting_payment", payment_status: "cancelled", payment: { id: "p1", ...expired } }, "o1", "p1");
    expect(info.cancelReason).toBe("pending_expired");
    expect(isPendingExpired(info)).toBe(true);
    const atmos = atmosOrderStateOf({ order: { id: "o1", status: "waiting_payment", payment_status: "cancelled" }, payment: { id: "p1", ...expired } });
    expect(atmosExpired(atmos)).toBe(true);
  });
  it("a reopened payment is pending again: nothing expired about it", () => {
    const reopened = { id: "p1", status: "pending", provider_payload: { reopened_at: "2026-12-02T10:00:00Z", expiry_history: [{ expired_at: "2026-11-26T09:00:00Z" }] } };
    expect(isPendingExpired(paymentInfoOf(reopened))).toBe(false);
  });
});

describe("Q1.1/Q1.3: reopening an expired payment", () => {
  it("a 409 payment_not_payable on the reopen means the order is closed", () => {
    expect(reopenRefused(true, "notPayable")).toBe(true);
    expect(reopenRefused(true, "unavailable")).toBe(false);
    // An ordinary payment refused this way keeps its own error.
    expect(reopenRefused(false, "notPayable")).toBe(false);
  });
  it("the order status alone does not close it (expiry only touches the payment)", () => {
    const info = orderPaymentInfoOf({ id: "o1", status: "waiting_payment", payment: { id: "p1", status: "cancelled", provider_payload: { cancel_reason: "pending_expired" } } }, "o1", "p1");
    expect(info.orderClosed).toBe(false);
  });
  it("every order status the backend calls closed is closed here too", () => {
    for (const status of ["completed", "rated", "cancelled", "declined", "refunded", "refund_pending", "lost", "closed", "archived"]) {
      const info = orderPaymentInfoOf({ id: "o1", status, payment: { id: "p1", status: "cancelled", provider_payload: { cancel_reason: "pending_expired" } } }, "o1", "p1");
      expect(info.orderClosed, status).toBe(true);
      const atmos = atmosOrderStateOf({ order: { id: "o1", status }, payment: { id: "p1", status: "cancelled", provider_payload: { cancel_reason: "pending_expired" } } });
      expect(atmosExpired(atmos), status).toBe(false);
      expect(atmosOutcomeOf(atmos), status).toBe("failed");
    }
  });
});

describe("Q3: who may set which order status", () => {
  it("a seller: the role list within the transition table", () => {
    expect(nextStatusesFor("seller", "new")).toEqual(["waiting_info", "waiting_docs", "accepted", "cancelled"]);
    // sent_to_seller is past the "before payment" statuses: no cancelling.
    expect(nextStatusesFor("seller", "sent_to_seller")).toEqual(["accepted", "declined"]);
    expect(nextStatusesFor("seller", "paid")).toEqual(["accepted", "started", "in_progress"]);
    expect(nextStatusesFor("seller", "accepted")).toEqual(["started", "in_progress", "result_ready"]);
    expect(nextStatusesFor("seller", "started")).toEqual(["in_progress", "result_ready"]);
    expect(nextStatusesFor("seller", "in_progress")).toEqual(["result_ready", "delivered"]);
    expect(nextStatusesFor("seller", "result_ready")).toEqual(["delivered"]);
    expect(nextStatusesFor("seller", "quality_check")).toEqual(["delivered", "in_progress"]);
    expect(nextStatusesFor("seller", "delivered")).toEqual([]);
  });
  it("quality_check is staff-only; cancelling after payment is not a status move", () => {
    for (const from of Object.keys({ in_progress: 1, result_ready: 1 })) expect(nextStatusesFor("seller", from)).not.toContain("quality_check");
    for (const from of ["paid", "accepted", "started", "in_progress"]) {
      expect(nextStatusesFor("seller", from)).not.toContain("cancelled");
      expect(nextStatusesFor("client", from)).not.toContain("cancelled");
    }
  });
  it("a client: completes, cancels only before payment, never sets paid", () => {
    expect(nextStatusesFor("client", "new")).toEqual(["cancelled"]);
    expect(nextStatusesFor("client", "waiting_payment")).toEqual(["cancelled"]);
    expect(nextStatusesFor("client", "delivered")).toEqual(["completed"]);
    for (const from of ["new", "waiting_payment", "sent_to_seller"]) expect(nextStatusesFor("client", from)).not.toContain("paid");
  });
  it("staff still sees every legal move", () => {
    expect(nextStatusesFor("staff", "result_ready")).toEqual(["quality_check", "delivered", "client_confirmation"]);
  });
});

describe("Q3.3: a refused status move", () => {
  const refuse = (status: number, detail: unknown) => new ApiError(status, undefined, undefined, { data: { detail }, code: typeof detail === "object" && detail ? String((detail as { code?: string }).code ?? "") : undefined });
  it("409 order_status_transition_invalid, still the status on screen: a step not allowed from here", () => {
    const r = statusRefusalOf(refuse(409, { code: "order_status_transition_invalid", current_status: "accepted", requested_status: "delivered", allowed_next_statuses: ["started", "in_progress", "result_ready"] }), "accepted");
    expect(r).toEqual({ kind: "transition", current: "accepted", requested: "delivered", allowed: ["started", "in_progress", "result_ready"], moved: false });
  });
  it("409 with another current status: someone else moved the order", () => {
    const r = statusRefusalOf(refuse(409, { code: "order_status_transition_invalid", current_status: "in_progress", requested_status: "started", allowed_next_statuses: ["result_ready", "delivered"] }), "accepted");
    expect(r?.moved).toBe(true);
    expect(r?.current).toBe("in_progress");
  });
  it("403 order_status_forbidden_for_role: this side may never set it", () => {
    const r = statusRefusalOf(refuse(403, { code: "order_status_forbidden_for_role", current_status: "waiting_payment", requested_status: "paid", allowed_next_statuses: ["cancelled"] }), "waiting_payment");
    expect(r?.kind).toBe("role");
    expect(r?.allowed).toEqual(["cancelled"]);
  });
  it("anything else is not a step refusal", () => {
    expect(statusRefusalOf(refuse(409, "order_status_transition_not_allowed"), "accepted")).toBeNull();
    expect(statusRefusalOf(refuse(403, { code: "forbidden" }), "accepted")).toBeNull();
    expect(statusRefusalOf(new Error("x"), "accepted")).toBeNull();
  });
});

describe("Q4: the frame before a 1008 close", () => {
  it("401 is the token: refresh and reconnect once", () => {
    const sock = {};
    noteSocketFrame(sock, JSON.stringify({ event: "error", detail: "Login qiling", status_code: 401 }), 1000);
    expect(socketCloseKind(1008, sock, 1100)).toBe("auth");
  });
  it("403 is no access: not retried", () => {
    const sock = {};
    noteSocketFrame(sock, '{"event":"error","detail":"Ruxsat yo\'q","status_code":403}', 1000);
    expect(socketCloseKind(1008, sock, 1100)).toBe("denied");
  });
  it("no frame (a token that expired while connected) is the token too", () => {
    expect(socketCloseKind(1008, {}, 1000)).toBe("auth");
    expect(socketCloseKind(1008)).toBe("auth");
  });
  it("an old 403 (a refused send long before) says nothing about a later close", () => {
    const sock = {};
    noteSocketFrame(sock, { event: "error", status_code: 403 }, 1000);
    expect(socketCloseKind(1008, sock, 1000 + DENIAL_FRAME_MS + 1)).toBe("auth");
  });
  it("only error frames count, and other close codes keep their meaning", () => {
    const sock = {};
    noteSocketFrame(sock, { event: "message", status_code: 403 }, 1000);
    noteSocketFrame(sock, "not json", 1000);
    expect(socketCloseKind(1008, sock, 1100)).toBe("auth");
    noteSocketFrame(sock, { event: "error", status_code: 403 }, 1000);
    expect(socketCloseKind(1013, sock, 1100)).toBe("slow");
    expect(socketCloseKind(1006, sock, 1100)).toBe("other");
  });
});
