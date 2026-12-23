import { afterEach, describe, expect, it, vi } from "vitest";
import {
  afterWorkflowError,
  approvalAction,
  approvalDraftId,
  approvalPreview,
  canRetryItem,
  draftMatchesApproval,
  scheduleProblems,
  toneOfStatus,
  workflowActions,
  zonedTime,
} from "@/lib/agentControls/rules";
import {
  listAgentWorkflows,
  listWorkflowTemplates,
  retryAgentWorkflowOrder,
  runWorkflowTemplate,
  scheduleBody,
  scheduleOf,
  scheduleWorkflowTemplate,
  stopWorkflowTemplateSchedule,
  templateOf,
  waitingOf,
  withProgress,
  workflowOf,
} from "@/lib/services/agentWorkflows";
import { runOf } from "@/lib/services/agentControls";

// Advocate Agent web handoff (2026-12-12, backend a0eb1ba): workflow
// progress and states, safe retries, saved commands and their schedules.

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
const bodyOf = (c: Call) => JSON.parse(String(c.init?.body ?? "null"));

describe("what a parked run waits for", () => {
  it("finds the question in the step the run is parked on", () => {
    const run = runOf({ id: "r", status: "waiting_lawyer", waiting: { kind: "lawyer_reply", step_seq: 2 }, steps: [{ seq: 1, output: { question: "old" } }, { seq: 2, output: { question: "Qaysi sud?" } }] });
    expect(run.question).toBe("Qaysi sud?");
    expect(runOf({ id: "r", waiting: { kind: "approval", approval_id: "ap" } }).approvalId).toBe("ap");
  });
  it("ties a client message approval to the exact draft text", () => {
    const payload = { draft_id: "d1", content_hash: "h1" };
    expect(approvalDraftId(payload)).toBe("d1");
    expect(draftMatchesApproval(payload, "h1")).toBe(true);
    expect(draftMatchesApproval(payload, "h2")).toBe(false);
    expect(approvalAction("agent.client_message.send")).toBe("send_client_message");
  });
});

describe("workflow items and progress", () => {
  it("reads an approval id or a lawyer question from `waiting`", () => {
    expect(waitingOf({ approval_id: "ap1" })).toEqual({ kind: "approval", approvalId: "ap1", question: "" });
    expect(waitingOf({ question: " Qachon? " })).toEqual({ kind: "lawyer_reply", approvalId: "", question: "Qachon?" });
    expect(waitingOf({ kind: "files_ready" })).toEqual({ kind: "files_ready", approvalId: "", question: "" });
    expect(waitingOf(null)).toEqual({ kind: "", approvalId: "", question: "" });
  });

  it("takes progress from the server, else counts completed items", () => {
    const row = { status: "running", completed_count: 1, total: 3, items: [{ order_id: "a", status: "completed", attempt: 2 }] };
    const w = withProgress(workflowOf(row), row);
    expect([w.completedCount, w.total, w.items[0].attempt]).toEqual([1, 3, 2]);
    const bare = { items: [{ order_id: "a", status: "completed" }, { order_id: "b", status: "pending" }] };
    const b = withProgress(workflowOf(bare), bare);
    expect([b.completedCount, b.total, b.items[1].attempt]).toEqual([1, 2, 1]);
  });

  it("lists a page with has_more and asks for the next offset", async () => {
    const calls = serve({ body: { items: [{ id: "w1", completed_count: 0, total: 1 }], limit: 50, offset: 50, has_more: true } });
    const page = await listAgentWorkflows({ offset: 50 });
    expect(calls[0].url).toContain("/agent/workflows?limit=50&offset=50");
    expect(page.hasMore).toBe(true);
    expect(page.items[0]).toMatchObject({ id: "w1", total: 1, completedCount: 0 });
  });

  it("retries one order with its own request id", async () => {
    const calls = serve({ body: { id: "w1", status: "running", items: [] } });
    await retryAgentWorkflowOrder("w1", "o1", "key-1");
    expect(calls[0].url).toContain("/agent/workflows/w1/retry");
    expect(bodyOf(calls[0])).toEqual({ order_id: "o1", client_request_id: "key-1" });
  });
});

describe("workflow actions", () => {
  it("offers pause only before the next order, resume for paused/attention, nothing while cancelling", () => {
    expect(workflowActions("running")).toEqual({ pause: true, resume: false, cancel: true });
    expect(workflowActions("queued")).toEqual({ pause: true, resume: false, cancel: true });
    expect(workflowActions("paused")).toEqual({ pause: false, resume: true, cancel: true });
    expect(workflowActions("attention")).toEqual({ pause: false, resume: true, cancel: true });
    for (const s of ["cancelling", "cancelled", "completed", "failed"]) expect(workflowActions(s)).toEqual({ pause: false, resume: false, cancel: false });
    expect(toneOfStatus("cancelling")).toBe("wait");
  });

  it("never retries a completed order, a spent one or one with a possible side effect", () => {
    expect(canRetryItem("attention", { status: "failed", attempt: 1 }, false)).toBe(true);
    expect(canRetryItem("attention", { status: "completed", attempt: 1 }, false)).toBe(false);
    expect(canRetryItem("attention", { status: "failed", attempt: 3 }, false)).toBe(false);
    expect(canRetryItem("attention", { status: "failed", attempt: 1 }, true)).toBe(false);
    expect(canRetryItem("running", { status: "failed", attempt: 1 }, false)).toBe(false);
  });

  it("maps refusals to what the panel does next", () => {
    expect(afterWorkflowError("workflow_transition_invalid")).toBe("refresh");
    expect(afterWorkflowError("workflow_retry_side_effect")).toBe("manual");
    expect(afterWorkflowError("context_mismatch")).toBe("reselect");
    expect(afterWorkflowError("workflow_limit")).toBe("");
  });

  it("previews the text an approval would send", () => {
    expect(approvalPreview({ text: " Salom " })).toBe("Salom");
    expect(approvalPreview({ message: "Hi", text: "" })).toBe("Hi");
    expect(approvalPreview({ order_id: "o" })).toBe("");
  });
});

describe("saved commands and schedules", () => {
  it("turns a chosen wall time into an offset-aware time in the chosen zone", () => {
    expect(zonedTime("2026-12-14", "09:00", "Asia/Tashkent")).toEqual({ ms: Date.UTC(2026, 11, 14, 4, 0), iso: "2026-12-14T09:00:00+05:00" });
    expect(zonedTime("2026-07-01", "09:30", "Europe/Berlin").iso).toBe("2026-07-01T09:30:00+02:00");
    expect(zonedTime("2026-12-01", "09:00", "America/New_York").iso).toBe("2026-12-01T09:00:00-05:00");
    expect(zonedTime("2026-12-14", "", "Asia/Tashkent").iso).toBe("");
    expect(zonedTime("2026-12-14", "09:00", "Not/AZone").iso).toBe("");
  });

  it("checks the schedule like the server: future, within a year, 1–30 runs, a zone", () => {
    const now = Date.UTC(2026, 11, 12, 12, 0);
    const ok = { date: "2026-12-13", time: "09:00", timeZone: "Asia/Tashkent", maxRuns: 4 };
    expect(scheduleProblems(ok, now)).toEqual([]);
    expect(scheduleProblems({ ...ok, date: "2026-12-12", time: "10:00" }, now)).toEqual(["past"]);
    expect(scheduleProblems({ ...ok, date: "2028-01-01" }, now)).toEqual(["far"]);
    expect(scheduleProblems({ ...ok, maxRuns: 31 }, now)).toEqual(["runs"]);
    expect(scheduleProblems({ ...ok, maxRuns: 0 }, now)).toEqual(["runs"]);
    expect(scheduleProblems({ ...ok, timeZone: "" }, now)).toContain("zone");
  });

  it("sends the schedule body the contract names", () => {
    expect(scheduleBody({ firstAt: "2026-12-14T09:00:00+05:00", timezone: "Asia/Tashkent", cadence: "weekly", maxRuns: 8, key: "k" })).toEqual({
      first_at: "2026-12-14T09:00:00+05:00",
      timezone: "Asia/Tashkent",
      cadence: "weekly",
      max_runs: 8,
      client_request_id: "k",
    });
  });

  it("reads templates and treats a stopped schedule as none", () => {
    const tp = templateOf({ id: "t", title: "T", order_ids: ["a", ""], goal: "g", schedule: { first_at: "x", cadence: "weekly", max_runs: 8, runs_count: 2, timezone: "Asia/Tashkent" } });
    expect(tp).toMatchObject({ id: "t", orderIds: ["a"], schedule: { cadence: "weekly", maxRuns: 8, runsCount: 2, nextAt: "x", timezone: "Asia/Tashkent" } });
    expect(scheduleOf({ first_at: "x", active: false })).toBeNull();
    expect(scheduleOf({ first_at: "x", status: "cancelled" })).toBeNull();
    expect(scheduleOf(null)).toBeNull();
  });

  it("calls the template endpoints with a request id", async () => {
    const calls = serve(
      { body: { items: [{ id: "t1", title: "A" }], has_more: false } },
      { body: { workflow: { id: "w9", status: "queued", completed_count: 0, total: 2, items: [] } } },
      { body: { ok: true } },
      { status: 204 },
    );
    expect((await listWorkflowTemplates()).items.map((x) => x.id)).toEqual(["t1"]);
    const w = await runWorkflowTemplate("t1", "run-key");
    expect(w).toMatchObject({ id: "w9", status: "queued", total: 2 });
    expect(bodyOf(calls[1])).toEqual({ client_request_id: "run-key" });
    await scheduleWorkflowTemplate("t1", { firstAt: "2026-12-14T09:00:00+05:00", timezone: "Asia/Tashkent", cadence: "daily", maxRuns: 3, key: "s" });
    expect(calls[2].url).toContain("/agent/workflow-templates/t1/schedule");
    expect(calls[2].init?.method).toBe("POST");
    await stopWorkflowTemplateSchedule("t1");
    expect(calls[3].init?.method).toBe("DELETE");
  });
});
