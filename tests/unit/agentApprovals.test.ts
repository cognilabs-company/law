import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toApiError } from "@/lib/http";
import {
  agentApprovalsUnavailable,
  approvalConflictOf,
  approvalFields,
  lacksMessageText,
  approveOutcomeOf,
  decideApproval,
  listPendingApprovals,
  normApproval,
  resetAgentApprovals,
} from "@/lib/services/agentApprovals";

// Handoff 2026-12-06 §5.4: agent approvals with the payload_hash round trip.

const HASH = "3c9b".padEnd(64, "a");
const ROW = {
  id: "ap1",
  action_type: "agent.client_message.send",
  risk: "external",
  summary: "Mijozga tayyorlangan xabarni yuborish",
  status: "pending",
  channel: "in_app",
  payload_hash: HASH,
  requested_by_kind: "agent",
  requested_at: "2026-12-06T10:10:00+00:00",
  expires_at: "2026-12-06T10:40:00+00:00",
  execution_state: "",
  payload: { content_hash: "ab12".padEnd(64, "b"), draft_id: "DRAFT_ID" },
  result: {},
};

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
const apiErr = (status: number, body: unknown) => toApiError(new Response(JSON.stringify(body), { status }));
beforeEach(() => resetAgentApprovals());
afterEach(() => vi.unstubAllGlobals());

describe("agent approvals", () => {
  it("lists the pending ones", async () => {
    const calls = serve({ body: { items: [ROW, { ...ROW, id: "ap2", status: "expired" }], total: 2, limit: 50, offset: 0 } });
    const rows = await listPendingApprovals();
    expect(calls[0].url).toMatch(/\/agent\/approvals\?status=pending/);
    expect(rows.map((r) => r.id)).toEqual(["ap1"]);
    expect(rows[0]).toMatchObject({ actionType: "agent.client_message.send", risk: "external", payloadHash: HASH });
  });
  it("hides itself for the rest of the page load when the agent is off", async () => {
    const calls = serve({ status: 404, body: { detail: { code: "agent_core_disabled" } } });
    expect(await listPendingApprovals()).toEqual([]);
    expect(agentApprovalsUnavailable()).toBe(true);
    expect(await listPendingApprovals()).toEqual([]);
    expect(calls).toHaveLength(1);
  });
  it("hides itself for a role without an agent", async () => {
    serve({ status: 403, body: { detail: { code: "agent_lawyer_required" } } });
    expect(await listPendingApprovals()).toEqual([]);
    expect(agentApprovalsUnavailable()).toBe(true);
  });
  it("a server failure is an error, not 'off'", async () => {
    serve({ status: 500, body: { detail: "boom" } });
    await expect(listPendingApprovals()).rejects.toBeTruthy();
    expect(agentApprovalsUnavailable()).toBe(false);
  });
  it("echoes the payload_hash it was shown, on the in_app channel", async () => {
    const calls = serve({ body: { ...ROW, status: "executed", execution_state: "done" } });
    const r = await decideApproval(normApproval(ROW), "approve");
    expect(calls[0].url).toMatch(/\/agent\/approvals\/ap1\/decision$/);
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ decision: "approve", payload_hash: HASH, channel: "in_app", note: "" });
    expect(approveOutcomeOf(r)).toBe("executed");
  });
  it("reads the outcome of an approve", () => {
    expect(approveOutcomeOf(normApproval({ ...ROW, status: "approved", execution_state: "failed", result: { error: "payload_changed" } }))).toBe("failed");
    expect(approveOutcomeOf(normApproval({ ...ROW, status: "approved", execution_state: "running" }))).toBe("pending");
  });
  it("names the conflicts that need a refetch", async () => {
    expect(approvalConflictOf(await apiErr(409, { detail: { code: "payload_hash_mismatch", message: "x" } }))).toBe("changed");
    expect(approvalConflictOf(await apiErr(409, { detail: { code: "approval_expired" } }))).toBe("expired");
    expect(approvalConflictOf(await apiErr(409, { detail: { code: "approval_already_decided", status: "approved" } }))).toBe("decided");
    expect(approvalConflictOf(await apiErr(404, { detail: { code: "approval_not_found" } }))).toBe("gone");
    expect(approvalConflictOf(await apiErr(500, { detail: "x" }))).toBe("");
  });
  it("shows the payload without hashes", () => {
    const a = normApproval({ ...ROW, payload: { title: "Reja", content: "Matn", content_hash: "h", request_id: "r", empty: "" } });
    expect(approvalFields(a)).toEqual([
      { key: "title", value: "Reja", kind: "text" },
      { key: "content", value: "Matn", kind: "text" },
    ]);
  });

  it("shows the order as one link, formats values and hides internal ids", () => {
    expect(
      approvalFields({
        payload: { entity_type: "service_order", entity_id: "so-1", order_id: "so-1", draft_id: "d1", id: "x", amount: 1250000, fee: 0, due_at: "2026-12-10", notify: true },
      }),
    ).toEqual([
      { key: "order_id", value: "so-1", kind: "order" },
      { key: "amount", value: "1250000", kind: "money" },
      { key: "due_at", value: "2026-12-10", kind: "date" },
      { key: "notify", value: "true", kind: "bool" },
    ]);
  });

  it("says when a message to the client came without its text", () => {
    const actionType = "agent.client_message.send";
    expect(lacksMessageText({ actionType, payload: { draft_id: "d1", content_hash: "h" } })).toBe(true);
    expect(lacksMessageText({ actionType, payload: { content: "Assalomu alaykum" } })).toBe(false);
    expect(lacksMessageText({ actionType: "agent.task.create", payload: {} })).toBe(false);
    // The text beside the payload counts, and is shown with the details.
    const beside = normApproval({ id: "a", action_type: actionType, payload_hash: "h", payload: { message: "" }, client_message: { body_text: "Hujjatlarni yuboring" } });
    expect(lacksMessageText(beside)).toBe(false);
    expect(approvalFields(beside)).toContainEqual({ key: "message", value: "Hujjatlarni yuboring", kind: "text" });
  });
});
