import { beforeEach, describe, expect, it, vi } from "vitest";

// 2026-11-21 contract §1.3: POST …/extension-payment-request answers the
// request (its own id, payment, pause_expires_at) with the call inside it.
// The room must show the call — paused, with the pending request — not read
// the outer object as a call (which used to drop both until a socket event).
const http = vi.hoisted(() => vi.fn());
vi.mock("@/lib/http", async (orig) => ({ ...(await orig<typeof import("@/lib/http")>()), http }));

import { requestCallExtensionPayment } from "@/lib/services/backend";

beforeEach(() => http.mockReset());

describe("requestCallExtensionPayment", () => {
  it("reads the call inside the answer", async () => {
    http.mockResolvedValue({
      id: "req-9",
      status: "pending_client",
      payment_id: "pay-3",
      amount: 30000,
      minutes: 10,
      pause_expires_at: "2026-12-26T10:05:00Z",
      provider: "click",
      payment_url: "https://my.click.uz/x",
      call: {
        id: "call-1",
        room_id: "room-1",
        status: "active",
        paused: true,
        pause_expires_at: "2026-12-26T10:05:00Z",
        pending_extension_request: { id: "req-9", status: "pending_client", minutes: 10, amount: 30000, payment_url: "https://my.click.uz/x" },
      },
    });
    const c = await requestCallExtensionPayment("room-1", "call-1", 10, "click");
    expect(c.id).toBe("call-1");
    expect(c.paused).toBe(true);
    expect(c.pendingExtensionRequest).not.toBeNull();
    expect(JSON.parse(http.mock.calls[0][1].body)).toEqual({ minutes: 10, provider: "click" });
  });

  it("still reads an older answer that is the call itself", async () => {
    http.mockResolvedValue({ id: "call-1", room_id: "room-1", status: "active", paused: false });
    const c = await requestCallExtensionPayment("room-1", "call-1", 10);
    expect(c.id).toBe("call-1");
    expect(c.paused).toBe(false);
  });
});
