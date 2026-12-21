import { describe, it, expect, vi } from "vitest";
import { http, setRefreshHandler } from "@/lib/http";
import { safeDestination, intakeEligible, intakePhone, agentMinutes } from "@/components/thAgent/model";

describe("TH AI Agent guidance", () => {
  it("preserves permitted filtered case URLs", () => {
    const dest = "/portal/advocate/files?client=abc-123";
    expect(safeDestination(dest, "advocate")).toBe(dest);
    expect(safeDestination("/portal/lawyer", "lawyer")).toBe("/portal/lawyer");
  });
  it.each([
    "https://example.org/portal/advocate",
    "//example.org",
    "/portal/lawyer/files",
    "/portal/advocate/../admin",
    "/portal/advocate/%2E%2E/admin",
    "/portal/advocate/%2fadmin",
    "/portal/advocate/files?token=x",
    "/portal/advocate/files?%72edirect=/admin",
    "/portal/advocate/unknown?submit=true",
    "/workspace/admin",
    "/portal/advocate/assistant#hidden",
    "/portal/advocate/files?client=abc#hidden",
  ])("blocks unsafe target %s", (path) =>
    expect(safeDestination(path, "advocate")).toBe(""),
  );
});

describe("TH AI Agent intake", () => {
  it.each(["accepted", "started", "in_progress", "assigned"])("allows %s only with an order", (status) => {
    expect(intakeEligible("order", status)).toBe(true);
    expect(intakeEligible("", status)).toBe(false);
  });
  it.each(["cancelled", "completed", "pending_payment", "new", ""])("hides %s", (status) => {
    expect(intakeEligible("order", status)).toBe(false);
  });
});

describe("TH AI Agent phone intake", () => {
  const item = { state: "active", can_request_call: true };
  it("offers a call only to the eligible client", () => {
    expect(intakePhone(false, item).allowed).toBe(true);
    expect(intakePhone(true, item).allowed).toBe(false);
    expect(intakePhone(false, { state: "active" }).allowed).toBe(false);
    expect(intakePhone(false, { ...item, can_request_call: false }).allowed).toBe(false);
  });
  it.each(["queued", "calling"])("polls without a second request when %s", (call_state) => {
    expect(intakePhone(false, { ...item, call_state })).toEqual({ allowed: false, busy: true });
  });
  it.each(["completed", "failed", "cancelled", ""])("stops polling when %s", (call_state) => {
    expect(intakePhone(false, { ...item, call_state }).busy).toBe(false);
  });
  it.each(["pending", "human", "declined", "completed", "unavailable"])("blocks %s", (state) => {
    expect(intakePhone(false, { ...item, state }).allowed).toBe(false);
  });
});

vi.mock("@/lib/client", () => ({ getToken: () => "expired" }));

it("does not replay intake call consent after an authentication error", async () => {
  const fetch = vi.fn(async () => new Response("{}", { status: 401 }));
  const refresh = vi.fn(async () => "renewed");
  vi.stubGlobal("fetch", fetch);
  setRefreshHandler(refresh);
  try {
    const path = "/agent/assistant/intake/order-1";
    await expect(http(path + "/call", {
      method: "POST",
      body: JSON.stringify({ revision: 3, consent: true }),
    })).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    await expect(http(path)).rejects.toMatchObject({ status: 401 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    setRefreshHandler(null);
    vi.unstubAllGlobals();
  }
});

describe("agent usage time", () => {
  it("distinguishes unavailable role statistics from zero usage", () => {
    expect(agentMinutes()).toBe("—");
    expect(agentMinutes(null)).toBe("—");
    expect(agentMinutes(0)).toBe("0 daq.");
  });
  it("formats daily minutes without rounding off fractional time", () => {
    expect(agentMinutes(12.25)).toBe("12,25 daq.");
  });
});
