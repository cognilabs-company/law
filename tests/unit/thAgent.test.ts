import { describe, it, expect, vi } from "vitest";
import { http, setRefreshHandler, ApiError } from "@/lib/http";
import { safeDestination, intakeEligible, agentMinutes, unchangedShare, linesOf, profileBody, errKey, dueIso, type Profile } from "@/components/thAgent/model";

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
    expect(linesOf({ court: "Yunusobod", access_token: "x" })).toEqual([{ text: "Yunusobod", field: "court" }]);
    // Codes stay apart from prose, a list inside is read too, ids are not.
    expect(linesOf({ title: "b", status: "open" })).toEqual([{ text: "b", word: "open" }]);
    expect(linesOf({ documents: ["Da'vo arizasi", { title: "Ishonchnoma", id: "d-2" }], client_id: "u-1", order: "MP-1" })).toEqual([
      { text: "Da'vo arizasi", field: "documents" },
      { text: "Ishonchnoma", id: "d-2", field: "documents" },
      { text: "MP-1", field: "order" },
    ]);
    expect(linesOf({ title: "Paket", files: ["a.pdf"] })).toEqual([{ text: "Paket" }, { text: "a.pdf", field: "files" }]);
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
  it("names what is wrong instead of calling it changed data", async () => {
    // Through http(), so both shapes of `detail` are read as they arrive.
    const named = async (status: number, detail: unknown) => {
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ detail }), { status, headers: { "content-type": "application/json" } }));
      return errKey(await http("/agent/x").catch((e) => e));
    };
    try {
      expect(await named(409, { code: "briefing_opt_in_required" })).toBe("optIn");
      expect(await named(409, "client_required")).toBe("clientNeeded");
      expect(await named(422, "sensitive_memory")).toBe("sensitive");
      expect(await named(422, "chat_policy")).toBe("contacts");
      // The reports alone are off: never the whole page.
      expect(await named(404, { code: "agent_outreach_disabled" })).toBe("reportsOff");
      expect(await named(409, "refresh_required")).toBe("stale");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("builds a task due time from the picked date and time", () => {
    expect(dueIso("", "10:00")).toBe("");
    // Tashkent time, whatever zone the browser is in.
    expect(dueIso("2026-12-24", "10:30")).toBe("2026-12-24T05:30:00.000Z");
    expect(dueIso("2026-12-24", "")).toBe("2026-12-24T04:00:00.000Z");
  });
});
