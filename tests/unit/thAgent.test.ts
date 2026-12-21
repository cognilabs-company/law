import { describe, it, expect, vi } from "vitest";
import { http, setRefreshHandler, ApiError } from "@/lib/http";
import { safeDestination, intakeEligible, intakePhone, agentMinutes, unchangedShare, linesOf, profileBody, errKey, dueIso, type Profile } from "@/components/thAgent/model";

// TH AI Agent (contract 2026-12-21). Partly the backend developer's own
// checks from feat/th-agent-1221, kept as they were.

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
    "/admin/ceo",
    "/portal/advocate/assistant#hidden",
    "/portal/advocate/files?client=abc#hidden",
  ])("blocks unsafe target %s", (path) => expect(safeDestination(path, "advocate")).toBe(""));
  it("never guides a client or an admin", () => {
    expect(safeDestination("/portal/client", "client")).toBe("");
    expect(safeDestination("/portal/advocate", "client")).toBe("");
  });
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
    await expect(http(path + "/call", { method: "POST", body: JSON.stringify({ revision: 3, consent: true }) })).rejects.toMatchObject({ status: 401 });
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
    expect(agentMinutes(undefined, "uz", "daq")).toBe("—");
    expect(agentMinutes(null, "uz", "daq")).toBe("—");
    expect(agentMinutes(0, "uz", "daq")).toBe("0 daq");
  });
  it("formats daily minutes without rounding off fractional time", () => {
    expect(agentMinutes(12.25, "uz", "daq")).toBe("12,25 daq");
    expect(agentMinutes(12.25, "en", "min")).toBe("12.25 min");
  });
  it("keeps the unknown baseline out of the unchanged share", () => {
    expect(unchangedShare({ edited: 1, unchanged: 3 })).toBe(75);
    expect(unchangedShare({ edited: 0, unchanged: 0 })).toBeNull();
  });
});

describe("agent profile and case card", () => {
  it("sends only the four writable fields and keeps every returned flag", () => {
    const p = { revision: 3, enabled: true, display_name: "  Aziz ", name: "Aziz Karimov", telegram_linked: true, telegram_available: true, permissions: { intake: true, client_calls: false, screen_guidance: true, auto_memory: false, voice_approvals: false, copilot: false, reminders: true, future_flag: true } } as unknown as Profile;
    const body = profileBody(p);
    expect(Object.keys(body).sort()).toEqual(["display_name", "enabled", "permissions", "revision"]);
    expect(body.display_name).toBe("Aziz");
    expect((body.permissions as Record<string, boolean>).future_flag).toBe(true);
  });
  it("reads case sections as lines and hides secret-looking fields", () => {
    expect(linesOf("Bitta gap")).toEqual([{ text: "Bitta gap" }]);
    expect(linesOf(["a", { title: "b", detail: "c", due_at: "2026-12-24" }])).toEqual([{ text: "a" }, { text: "b", note: "c", at: "2026-12-24" }]);
    expect(linesOf({ court: "Yunusobod", access_token: "x" })).toEqual([{ text: "Yunusobod", note: "court" }]);
    expect(linesOf(null)).toEqual([]);
  });
  it("maps the contract's error table", () => {
    expect(errKey(new ApiError(409))).toBe("stale");
    expect(errKey(new ApiError(422))).toBe("invalid");
    expect(errKey(new ApiError(429))).toBe("busy");
    expect(errKey(new ApiError(503))).toBe("down");
    expect(errKey(new TypeError("Failed to fetch"))).toBe("down");
    expect(errKey(new ApiError(500))).toBe("generic");
  });
  it("builds a task due time from the picked date and time", () => {
    expect(dueIso("", "10:00")).toBe("");
    expect(new Date(dueIso("2026-12-24", "10:30")).getHours()).toBe(10);
    expect(new Date(dueIso("2026-12-24", "")).getHours()).toBe(9);
  });
});
