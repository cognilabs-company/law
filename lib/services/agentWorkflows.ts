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
  // Why a waiting run waits, when the backend says so on the item:
  // files_ready (file processing), approval, lawyer_reply, client_reply.
  waitingKind: string;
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
    createdAt: asStr(row.created_at),
    items: asArr(row.items).map((value) => {
      const item = asDict(value);
      return {
        orderId: asStr(item.order_id),
        runId: asStr(item.run_id),
        status: asStr(item.status),
        error: asStr(item.error_code),
        waitingKind: asStr(asDict(item.waiting).kind),
      };
    }),
  };
}

export async function listAgentWorkflows(signal?: AbortSignal) {
  return asArr(asDict(await http("/agent/workflows?limit=50", { signal })).items).map(workflowOf);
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
  return workflowOf(await http("/agent/workflows", { method: "POST", body: JSON.stringify(workflowBody(input)) }));
}

export async function changeAgentWorkflow(id: string, action: "pause" | "resume" | "cancel") {
  return workflowOf(await http(`/agent/workflows/${encodeURIComponent(id)}/${action}`, { method: "POST" }));
}

export async function retryAgentWorkflowOrder(id: string, orderId: string, key: string) {
  return workflowOf(await http(`/agent/workflows/${encodeURIComponent(id)}/retry`, {
    method: "POST",
    body: JSON.stringify({ order_id: orderId, client_request_id: key }),
  }));
}
