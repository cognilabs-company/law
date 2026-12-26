import { afterEach, describe, expect, it, vi } from "vitest";

const http = vi.fn();
vi.mock("@/lib/http", async (orig) => ({ ...(await orig<typeof import("@/lib/http")>()), http: (...a: unknown[]) => http(...a) }));
import { URGENT_CANCEL_MAX, cancelMyUrgentRequest, cancelUrgentRequest } from "@/lib/services/backend";
import { cancelIssue } from "@/lib/services/workspaceSos";

// Quick Advocate cancel: the client's own route, apart from the operator's
// (/call-center/… answers a client 403).
describe("Quick Advocate cancel", () => {
  afterEach(() => http.mockReset());
  it("sends the client's cancel to the client route with a text reason", async () => {
    http.mockResolvedValue({ id: "ur-1", status: "cancelled" });
    await cancelMyUrgentRequest("ur-1", "  Narxi qimmat ");
    expect(http).toHaveBeenCalledWith("/urgent-advokat/requests/ur-1/cancel", { method: "POST", body: JSON.stringify({ reason: "Narxi qimmat" }) });
  });
  it("keeps the reason within what the route stores", async () => {
    http.mockResolvedValue({});
    await cancelMyUrgentRequest("ur-1", "a".repeat(1200));
    expect(JSON.parse(http.mock.calls[0][1].body).reason).toHaveLength(URGENT_CANCEL_MAX);
    expect(cancelIssue("other", "a".repeat(1001), URGENT_CANCEL_MAX)).toBe("long");
    expect(cancelIssue("other", "a".repeat(1001))).toBe("");
  });
  it("leaves the operator on the call-center route", async () => {
    http.mockResolvedValue({});
    await cancelUrgentRequest("ur-1", "Mijoz so‘radi");
    expect(http.mock.calls[0][0]).toBe("/call-center/urgent-advokat/requests/ur-1/cancel");
  });
});
