import { afterEach, describe, expect, it, vi } from "vitest";
import { normSupportTicket } from "@/lib/services/support";
import { consentOf } from "@/lib/services/workspaceSos";
import { markAwaiting } from "@/components/ccx/support/awaiting";
import { belongs, byCallback, callbackTone, consentWord, queryOf, sortTickets } from "@/components/ccx/support/model";

afterEach(() => vi.useRealTimers());

const ticket = (id: string, over: Record<string, unknown> = {}) => normSupportTicket({ id, status: "claimed", assigned_operator_user_id: "op-1", client_user_id: "c-1", ...over });
const talk = (id: string, ...from: ("client" | "operator" | "ai")[]) => ({ id, channel: "web", paused: false, until: "", messages: from.map((f) => ({ from: f, text: "x", at: "" })) });

describe("support ticket (§7.7)", () => {
  it("carries the AI handoff and its CRM inquiry from the payload", () => {
    const t = ticket("t1", { payload: { ai_handoff: true, ai_handoff_at: "2026-12-26T09:00:00+00:00", crm_lead_id: "lead-1" } });
    expect([t.aiHandoff, t.aiHandoffAt, t.crmLeadId]).toEqual([true, "2026-12-26T09:00:00+00:00", "lead-1"]);
    expect(ticket("t2").aiHandoff).toBe(false);
  });
});

describe("waiting for a reply (§7.1)", () => {
  it("is where the client wrote last; unread decides only when the conversation is unknown", () => {
    const list = markAwaiting(
      [ticket("asked"), ticket("answered", { unread_count: 2 }), ticket("unknown-new", { unread_count: 1 }), ticket("unknown-old"), ticket("empty", { unread_count: 1 }), ticket("shut", { status: "closed", unread_count: 1 })],
      [talk("asked", "operator", "client"), talk("answered", "client", "operator"), talk("empty")],
    );
    expect(list.filter((x) => x.awaiting).map((x) => x.id)).toEqual(["asked", "unknown-new", "empty"]);
  });
  it("holds only my open tickets, the longest wait first", () => {
    const waiting = { ...ticket("a"), awaiting: true };
    expect(belongs("reply", waiting, "op-1", false)).toBe(true);
    expect(belongs("reply", waiting, "op-2", false)).toBe(false);
    // Whoever supervises sees the team's, unless they ask for their own.
    expect(belongs("reply", waiting, "op-2", false, true)).toBe(true);
    expect(belongs("reply", waiting, "op-2", true, true)).toBe(false);
    expect(belongs("reply", { ...waiting, operatorUserId: "" }, "op-2", false, true)).toBe(false);
    expect(belongs("reply", { ...waiting, status: "closed" }, "op-1", false)).toBe(false);
    expect(belongs("reply", ticket("b"), "op-1", false)).toBe(false);
    expect(belongs("callback", waiting, "op-1", false)).toBe(false);
    expect(queryOf("reply", false)).toEqual({ status: "active", assignedToMe: true });
    const late = ticket("late", { last_message_at: "2026-12-26T10:00:00Z" });
    const early = ticket("early", { last_message_at: "2026-12-26T08:00:00Z" });
    expect(sortTickets("reply", [late, early], "old").map((x) => x.id)).toEqual(["early", "late"]);
  });
});

describe("callbacks and consent (§7.1)", () => {
  it("puts the most overdue first and marks it", () => {
    const rows = [{ nextActionAt: "2026-12-26T12:00:00Z" }, { nextActionAt: "2026-12-25T12:00:00Z" }].sort(byCallback);
    expect(rows[0].nextActionAt).toBe("2026-12-25T12:00:00Z");
    expect([callbackTone(-1), callbackTone(30), callbackTone(600), callbackTone(null)]).toEqual(["hot", "warn", "ok", "ok"]);
  });
  it("says one word for the client's answer, run-out time included", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T09:00:00Z"));
    const now = Date.now();
    const c = (status: string, expires = "2026-12-26T09:05:00+00:00") => consentWord(consentOf({ id: "k", ticket_id: "t", action: "plan", status, expires_at: expires }), now);
    expect(consentWord(null, now)).toBe("none");
    expect(["pending", "once", "session", "reject", "used", "revoke", "expired"].map((s) => c(s))).toEqual(["waiting", "once", "session", "rejected", "used", "revoked", "expired"]);
    expect(c("pending", "2026-12-26T08:59:00+00:00")).toBe("expired");
    expect(c("session", "2026-12-26T08:59:00+00:00")).toBe("expired");
  });
});
