import { afterEach, describe, expect, it, vi } from "vitest";
import {
  approvalMatchesPackage,
  authorityProblems,
  authorityState,
  briefingRemindAt,
  cycleOf,
  dependencyProblems,
  failedPrerequisites,
  offsetIso,
  packageSelectionProblem,
  pruneDependencies,
  reminderCancelPath,
  toneOfCode,
  toneOfStatus,
  wouldCycle,
  PACKAGE_MAX_BYTES,
} from "@/lib/agentControls/rules";
import { workflowBody, workflowOf } from "@/lib/services/agentWorkflows";
import {
  authorityBody,
  briefingOf,
  briefingReminderOf,
  decideAgentApproval,
  downloadDocumentPackage,
  getRunAuthority,
  packageOf,
  startAgentRun,
} from "@/lib/services/agentControls";

// Contract "Advocate Agent: Web Backend Completion" (backend db255a0).

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown; raw?: BodyInit; headers?: Record<string, string> }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      const status = a.status ?? 200;
      return new Response(a.raw ?? (a.body === undefined ? null : JSON.stringify(a.body)), { status, headers: a.headers ?? { "content-type": "application/json" } });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
const bodyOf = (c: Call) => JSON.parse(String(c.init?.body ?? "null"));

describe("workflows: policy and dependencies", () => {
  it("keeps the old request when nothing new is chosen (serial default, no dependencies key)", () => {
    expect(workflowBody({ orderIds: ["a"], goal: "g", key: "k" })).toEqual({ order_ids: ["a"], goal: "g", client_request_id: "k", execution_policy: "serial" });
  });
  it("sends only dependencies between selected orders", () => {
    const body = workflowBody({ orderIds: ["a", "b"], goal: "g", key: "k", policy: "independent", dependencies: { b: ["a", "a", "x", "b"], z: ["a"] } });
    expect(body).toEqual({ order_ids: ["a", "b"], goal: "g", client_request_id: "k", execution_policy: "independent", dependencies: { b: ["a"] } });
  });
  it("reads counts, policy, the graph and item waits", () => {
    const w = workflowOf({ id: "w", status: "running", execution_policy: "independent", dependencies: { b: ["a"], c: [] }, waiting_count: 1, failed_count: 2, blocked_count: 3, items: [{ order_id: "a", run_id: "r", status: "waiting_lawyer", error_code: "", waiting: { kind: "files_ready" } }] });
    expect(w.policy).toBe("independent");
    expect(w.dependencies).toEqual({ b: ["a"] });
    expect([w.waitingCount, w.failedCount, w.blockedCount]).toEqual([1, 2, 3]);
    expect(w.items[0].waitingKind).toBe("files_ready");
    expect(workflowOf({ execution_policy: "weird" }).policy).toBe("serial");
  });
  it("finds unknown, self, duplicate and cyclic dependencies", () => {
    expect(dependencyProblems(["a", "b"], { b: ["a"] })).toEqual([]);
    expect(dependencyProblems(["a", "b"], { b: ["x"] }).map((p) => p.kind)).toContain("unknown");
    expect(dependencyProblems(["a"], { a: ["a"] }).map((p) => p.kind)).toContain("self");
    expect(dependencyProblems(["a", "b"], { b: ["a", "a"] }).map((p) => p.kind)).toContain("duplicate");
    expect(dependencyProblems(["a", "b", "c"], { a: ["c"], b: ["a"], c: ["b"] }).map((p) => p.kind)).toContain("cycle");
    expect(cycleOf({ a: ["b"], b: ["c"] })).toBe("");
  });
  it("does not offer a choice that would close a loop", () => {
    expect(wouldCycle({ b: ["a"] }, "a", "b")).toBe(true);
    expect(wouldCycle({ b: ["a"] }, "c", "b")).toBe(false);
    expect(wouldCycle({}, "a", "a")).toBe(true);
  });
  it("drops dependencies on orders that left the selection", () => {
    expect(pruneDependencies(["a", "b"], { b: ["a", "c"], c: ["a"] })).toEqual({ b: ["a"] });
  });
  it("names the prerequisites to retry first", () => {
    expect(failedPrerequisites({ b: ["a", "c"] }, [{ orderId: "a", status: "failed" }, { orderId: "c", status: "completed" }], "b")).toEqual(["a"]);
  });
  it("authority denials and failed prerequisites are stops; dependency_waiting is a wait", () => {
    for (const c of ["authority_expired", "authority_revoked", "authority_order_denied", "authority_tool_denied", "authority_call_limit", "dependency_failed", "run_already_active"]) expect(toneOfCode(c)).toBe("stop");
    expect(toneOfCode("dependency_waiting")).toBe("wait");
    expect(toneOfStatus("completed")).toBe("ok");
    expect(toneOfStatus("attention")).toBe("stop");
  });
});

describe("scoped authority", () => {
  const now = new Date("2026-12-12T12:00:00+05:00");
  const base = { title: "T", orderIds: ["a"], tools: ["search_law"], supportedTools: ["search_law", "create_task"], expiresAt: new Date("2026-12-19T18:00:00+05:00"), maxCalls: 50 };
  it("accepts a complete grant", () => {
    expect(authorityProblems(base, now)).toEqual([]);
  });
  it("refuses past or over-30-day expiry, unsupported or no tools, 0 or 11 orders, a 0/501 cap", () => {
    expect(authorityProblems({ ...base, expiresAt: new Date("2026-12-12T11:00:00+05:00") }, now)).toContain("expiry");
    expect(authorityProblems({ ...base, expiresAt: new Date("2027-01-12T13:00:00+05:00") }, now)).toContain("expiry");
    expect(authorityProblems({ ...base, tools: ["shell"] }, now)).toContain("tools");
    expect(authorityProblems({ ...base, tools: [] }, now)).toContain("tools");
    expect(authorityProblems({ ...base, orderIds: [] }, now)).toContain("orders");
    expect(authorityProblems({ ...base, orderIds: Array.from({ length: 11 }, (_, i) => `o${i}`) }, now)).toContain("orders");
    expect(authorityProblems({ ...base, maxCalls: 0 }, now)).toContain("calls");
    expect(authorityProblems({ ...base, maxCalls: 501 }, now)).toContain("calls");
  });
  it("writes the time with its UTC offset", () => {
    expect(offsetIso(new Date())).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    const d = new Date("2026-12-19T13:00:00Z");
    expect(Date.parse(offsetIso(d))).toBe(d.getTime());
  });
  it("sends distinct orders and tools", () => {
    expect(authorityBody({ title: " T ", orderIds: ["a", "a"], allowedTools: ["x", "x"], expiresAt: "e", maxToolCalls: 3, key: "k" })).toEqual({ title: "T", order_ids: ["a"], allowed_tools: ["x"], expires_at: "e", max_tool_calls: 3, client_request_id: "k" });
  });
  it("derives expired / revoked when the grant names no status", () => {
    expect(authorityState({ status: "", expiresAt: "2000-01-01T00:00:00Z", revokedAt: "" })).toBe("expired");
    expect(authorityState({ status: "active", expiresAt: "2999-01-01T00:00:00Z", revokedAt: "2026-12-01T00:00:00Z" })).toBe("revoked");
    expect(authorityState({ status: "", expiresAt: "2999-01-01T00:00:00Z", revokedAt: "" })).toBe("active");
  });
  it("binds a run to the grant", async () => {
    const calls = serve({ status: 201, body: { id: "r1", status: "queued", authority_id: "g1" } });
    const run = await startAgentRun({ orderId: "o", goal: "g", authorityId: "g1", key: "k" });
    expect(bodyOf(calls[0])).toEqual({ order_id: "o", goal: "g", client_request_id: "k", authority_id: "g1" });
    expect(run.authorityId).toBe("g1");
  });
  it("reads a run's grant or the legacy default", async () => {
    serve({ body: { legacy_default: true, authority: null } });
    expect(await getRunAuthority("r")).toEqual({ authority: null, legacyDefault: true });
    serve({ body: { authority: { id: "g", title: "T", order_ids: ["a"], allowed_tools: ["search_law"], expires_at: "2026-12-19T18:00:00+05:00", max_tool_calls: 5 } } });
    const got = await getRunAuthority("r");
    expect(got.authority?.id).toBe("g");
    expect(got.legacyDefault).toBe(false);
  });
});

describe("document packages", () => {
  it("limits a selection to 20 files and 50 MiB", () => {
    expect(packageSelectionProblem([])).toBe("empty");
    expect(packageSelectionProblem(Array.from({ length: 21 }, () => ({ size: 1 })))).toBe("count");
    expect(packageSelectionProblem([{ size: PACKAGE_MAX_BYTES }, { size: 1 }])).toBe("size");
    expect(packageSelectionProblem([{ size: PACKAGE_MAX_BYTES }])).toBe("");
  });
  it("reads the manifest", () => {
    const p = packageOf({ id: "p", state: "draft", manifest_hash: "m", approval_id: "ap", submitted: false, documents: [{ file_id: "f", file_name: "a.pdf", archive_name: "01_a.pdf", size: 10, sha256: "h" }] });
    expect(p).toMatchObject({ id: "p", state: "draft", manifestHash: "m", approvalId: "ap", submitted: false, count: 1, totalSize: 10 });
    expect(p.documents[0]).toEqual({ fileId: "f", name: "a.pdf", archiveName: "01_a.pdf", size: 10, sha256: "h" });
  });
  it("offers only an approval for this package and manifest", () => {
    const hash = "a".repeat(64);
    const ok = { actionType: "agent.package.confirm", payloadHash: hash, payload: { package_id: "p", manifest_hash: "m" } };
    expect(approvalMatchesPackage(ok, { id: "p", manifestHash: "m" })).toBe(true);
    expect(approvalMatchesPackage({ ...ok, payload: { package_id: "p", manifest_hash: "other" } }, { id: "p", manifestHash: "m" })).toBe(false);
    expect(approvalMatchesPackage({ ...ok, payload: { package_id: "q", manifest_hash: "m" } }, { id: "p", manifestHash: "m" })).toBe(false);
    expect(approvalMatchesPackage({ ...ok, actionType: "agent.client_message.send" }, { id: "p", manifestHash: "m" })).toBe(false);
    expect(approvalMatchesPackage({ ...ok, payloadHash: "short" }, { id: "p", manifestHash: "m" })).toBe(false);
  });
  it("confirms in the app with the exact hash", async () => {
    const calls = serve({ body: { id: "ap", status: "executed" } });
    await decideAgentApproval("ap", "approve", "h".repeat(64));
    expect(calls[0].url).toMatch(/\/agent\/approvals\/ap\/decision$/);
    expect(bodyOf(calls[0])).toEqual({ decision: "approve", payload_hash: "h".repeat(64), channel: "in_app" });
  });
  it("downloads through the authenticated helper, with no token or query in the URL", async () => {
    const calls = serve({ raw: "PK", headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="p.zip"' } });
    const got = await downloadDocumentPackage("p1");
    expect(got.name).toBe("p.zip");
    expect(calls[0].url).toMatch(/\/agent\/document-packages\/p1\/download$/);
    expect(calls[0].url).not.toContain("?");
    expect(calls[0].init?.cache).toBe("no-store");
  });
});

describe("meeting briefing", () => {
  it("rings only in the future, 1..1440 minutes before", () => {
    const now = Date.parse("2026-12-12T12:00:00Z");
    expect(briefingRemindAt("2026-12-12T15:00:00Z", 60, now)?.toISOString()).toBe("2026-12-12T14:00:00.000Z");
    expect(briefingRemindAt("2026-12-12T12:30:00Z", 60, now)).toBeNull();
    expect(briefingRemindAt("2026-12-12T15:00:00Z", 0, now)).toBeNull();
    expect(briefingRemindAt("2026-12-14T15:00:00Z", 1441, now)).toBeNull();
  });
  it("reads the preview's sources, cached marks and truncation", () => {
    const b = briefingOf({ event_id: "e", text: "t", spoken_summary: "s", spoken_summary_truncated: true, lawyer_review_required: true, sources: [{ type: "case_brief", id: "1", title: "B", cached: true }] });
    expect(b).toMatchObject({ eventId: "e", text: "t", spoken: "s", spokenTruncated: true, reviewRequired: true });
    expect(b.sources[0]).toEqual({ type: "case_brief", id: "1", title: "B", cached: true });
  });
  it("cancels only through the existing reminder endpoint", () => {
    expect(reminderCancelPath("/agent/reminders/r1/cancel", "r1")).toBe("/agent/reminders/r1/cancel");
    expect(reminderCancelPath("https://evil.example/x", "r1")).toBe("/agent/reminders/r1/cancel");
    expect(reminderCancelPath("/admin/delete", "")).toBe("");
    expect(briefingReminderOf({ created: true, reminder: { id: "r9", remind_at: "x" }, cancel_path: "/agent/reminders/r9/cancel" })).toMatchObject({ created: true, reminderId: "r9", cancelPath: "/agent/reminders/r9/cancel" });
  });
});
