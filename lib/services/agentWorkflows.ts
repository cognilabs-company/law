import { asArr, asDict, asNum, asStr, http } from "@/lib/http";

// Durable agent workflows (contract "Advocate Agent: Web Backend Completion",
// backend db255a0): several owned orders worked through by the agent, either
// one after another (`serial`, the default) or `independent` — another order
// may start while one waits for an approval or the client. `dependencies`
// maps an order to the orders that must finish before it launches.

export type ExecutionPolicy = "serial" | "independent";
export type Dependencies = Record<string, string[]>;

export type AgentWorkflowItem = {
  orderId: string;
  runId: string;
  status: string;
  error: string;
  attempt: number;
  // Why a waiting run waits, when the backend says so on the item:
  // files_ready (file processing), approval, lawyer_reply, client_reply.
  waitingKind: string;
  // The handoff (2026-12-12): `waiting` may carry an approval id or the
  // agent's question to the lawyer.
  approvalId: string;
  question: string;
};

export type AgentWorkflow = {
  id: string;
  goal: string;
  status: string;
  policy: ExecutionPolicy;
  dependencies: Dependencies;
  waitingCount: number;
  failedCount: number;
  blockedCount: number;
  // Finished orders out of all orders; -1 when the server did not say.
  completedCount: number;
  total: number;
  createdAt: string;
  items: AgentWorkflowItem[];
};

export function dependenciesOf(value: unknown): Dependencies {
  const out: Dependencies = {};
  for (const [order, list] of Object.entries(asDict(value))) {
    const prereqs = asArr(list).map((x) => asStr(x)).filter(Boolean);
    if (order && prereqs.length) out[order] = prereqs;
  }
  return out;
}

// Reads an item's `waiting` object. The kind is inferred when only an
// approval id or a question is present.
export function waitingOf(value: unknown): { kind: string; approvalId: string; question: string } {
  const w = asDict(value);
  const approvalId = asStr(w.approval_id ?? asDict(w.approval).id);
  const q = w.question;
  const question = (typeof q === "string" ? q : asStr(asDict(q).text ?? asDict(q).question)) || asStr(w.text ?? w.message);
  const kind = asStr(w.kind) || (approvalId ? "approval" : question ? "lawyer_reply" : "");
  return { kind, approvalId, question: question.trim() };
}

const countOr = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export function workflowOf(value: unknown): AgentWorkflow {
  const row = asDict(value);
  return {
    id: asStr(row.id),
    goal: asStr(row.goal),
    status: asStr(row.status),
    policy: asStr(row.execution_policy) === "independent" ? "independent" : "serial",
    dependencies: dependenciesOf(row.dependencies),
    waitingCount: asNum(row.waiting_count),
    failedCount: asNum(row.failed_count),
    blockedCount: asNum(row.blocked_count),
    completedCount: -1,
    total: -1,
    createdAt: asStr(row.created_at),
    items: asArr(row.items).map((value) => {
      const item = asDict(value);
      const waiting = waitingOf(item.waiting);
      return {
        orderId: asStr(item.order_id),
        runId: asStr(item.run_id),
        status: asStr(item.status),
        error: asStr(item.error_code),
        attempt: asNum(item.attempt) || 1,
        waitingKind: waiting.kind,
        approvalId: waiting.approvalId,
        question: waiting.question,
      };
    }),
  };
}

// Progress from the server's counts; without them, from the items.
export function withProgress(w: AgentWorkflow, row: Record<string, unknown>): AgentWorkflow {
  const total = countOr(row.total, w.items.length);
  const done = countOr(row.completed_count, w.items.filter((i) => i.status === "completed").length);
  return { ...w, total, completedCount: Math.min(done, total) };
}

const readWorkflow = (value: unknown) => withProgress(workflowOf(value), asDict(value));

export const WORKFLOW_PAGE = 50;

export type WorkflowPage = { items: AgentWorkflow[]; hasMore: boolean };

export async function listAgentWorkflows(page: { offset?: number } = {}, signal?: AbortSignal): Promise<WorkflowPage> {
  const offset = page.offset ?? 0;
  const d = asDict(await http(`/agent/workflows?limit=${WORKFLOW_PAGE}&offset=${offset}`, { signal }));
  const items = asArr(d.items).map(readWorkflow);
  return { items, hasMore: d.has_more === true };
}

export async function getAgentWorkflow(id: string) {
  return readWorkflow(await http(`/agent/workflows/${encodeURIComponent(id)}`));
}

export type WorkflowStart = {
  orderIds: string[];
  goal: string;
  key: string;
  policy?: ExecutionPolicy;
  dependencies?: Dependencies;
};

// The creation body. `serial` stays the default; dependencies are sent only
// for selected orders and only when there are any, so an old-style request
// stays exactly what it was.
export function workflowBody(input: WorkflowStart): Record<string, unknown> {
  const deps: Dependencies = {};
  for (const [order, prereqs] of Object.entries(input.dependencies ?? {})) {
    const list = prereqs.filter((p) => input.orderIds.includes(p) && p !== order);
    if (input.orderIds.includes(order) && list.length) deps[order] = [...new Set(list)];
  }
  return {
    order_ids: input.orderIds,
    goal: input.goal,
    client_request_id: input.key,
    execution_policy: input.policy ?? "serial",
    ...(Object.keys(deps).length ? { dependencies: deps } : {}),
  };
}

export async function startAgentWorkflow(input: WorkflowStart) {
  return readWorkflow(await http("/agent/workflows", { method: "POST", body: JSON.stringify(workflowBody(input)) }));
}

export async function changeAgentWorkflow(id: string, action: "pause" | "resume" | "cancel") {
  return readWorkflow(await http(`/agent/workflows/${encodeURIComponent(id)}/${action}`, { method: "POST" }));
}

export async function retryAgentWorkflowOrder(id: string, orderId: string, key: string) {
  return readWorkflow(await http(`/agent/workflows/${encodeURIComponent(id)}/retry`, {
    method: "POST",
    body: JSON.stringify({ order_id: orderId, client_request_id: key }),
  }));
}

// ── Saved commands (workflow templates, handoff 2026-12-12) ──────────
// A saved goal over fixed orders, run by hand or on a bounded schedule
// (daily/weekly, 1–30 runs, first time in the future and within a year).
// A schedule never authorizes external actions; stopping it does not
// cancel a workflow it already started.

export type Cadence = "daily" | "weekly";

export type TemplateSchedule = {
  firstAt: string;
  timezone: string;
  cadence: Cadence;
  maxRuns: number;
  runsCount: number;
  nextAt: string;
  active: boolean;
};

export type WorkflowTemplate = {
  id: string;
  title: string;
  orderIds: string[];
  goal: string;
  createdAt: string;
  policy: ExecutionPolicy;
  dependencies: Dependencies;
  schedule: TemplateSchedule | null;
};

export function scheduleOf(value: unknown): TemplateSchedule | null {
  const d = asDict(value);
  const firstAt = asStr(d.first_at);
  const nextAt = asStr(d.next_run_at ?? d.next_at ?? d.next_occurrence_at);
  if (!firstAt && !nextAt) return null;
  const status = asStr(d.status);
  const active = typeof d.active === "boolean" ? d.active : !["cancelled", "completed", "stopped", "exhausted"].includes(status);
  if (!active) return null;
  return {
    firstAt,
    timezone: asStr(d.timezone),
    cadence: asStr(d.cadence) === "weekly" ? "weekly" : "daily",
    maxRuns: asNum(d.max_runs),
    runsCount: asNum(d.runs_count ?? d.run_count ?? d.occurrences_created),
    nextAt: nextAt || firstAt,
    active,
  };
}

export function templateOf(value: unknown): WorkflowTemplate {
  const d = asDict(value);
  return {
    id: asStr(d.id),
    title: asStr(d.title),
    orderIds: asArr(d.order_ids).map((x) => asStr(x)).filter(Boolean),
    goal: asStr(d.goal),
    createdAt: asStr(d.created_at),
    policy: asStr(d.execution_policy) === "independent" ? "independent" : "serial",
    dependencies: dependenciesOf(d.dependencies),
    schedule: scheduleOf(d.schedule),
  };
}

export async function listWorkflowTemplates(signal?: AbortSignal, offset = 0) {
  const d = await http(`/agent/workflow-templates?limit=${WORKFLOW_PAGE}&offset=${offset}`, { signal });
  return { items: asArr(Array.isArray(d) ? d : asDict(d).items).map(templateOf), hasMore: asDict(d).has_more === true };
}

// Takes the same order mode and dependencies as a workflow.
export async function saveWorkflowTemplate(input: WorkflowStart & { title: string }) {
  return templateOf(await http("/agent/workflow-templates", {
    method: "POST",
    body: JSON.stringify({ title: input.title, ...workflowBody(input) }),
  }));
}

// Starts a workflow from the saved command; the answer is the workflow (or
// a wrapper holding it).
export async function runWorkflowTemplate(id: string, key: string) {
  const d = asDict(await http(`/agent/workflow-templates/${encodeURIComponent(id)}/run`, {
    method: "POST",
    body: JSON.stringify({ client_request_id: key }),
  }));
  const inner = d.workflow ?? d;
  return readWorkflow(inner);
}

export type ScheduleInput = { firstAt: string; timezone: string; cadence: Cadence; maxRuns: number; key: string };

export function scheduleBody(input: ScheduleInput) {
  return { first_at: input.firstAt, timezone: input.timezone, cadence: input.cadence, max_runs: input.maxRuns, client_request_id: input.key };
}

export async function scheduleWorkflowTemplate(id: string, input: ScheduleInput) {
  return http(`/agent/workflow-templates/${encodeURIComponent(id)}/schedule`, { method: "POST", body: JSON.stringify(scheduleBody(input)) });
}

export async function stopWorkflowTemplateSchedule(id: string) {
  return http(`/agent/workflow-templates/${encodeURIComponent(id)}/schedule`, { method: "DELETE" });
}
