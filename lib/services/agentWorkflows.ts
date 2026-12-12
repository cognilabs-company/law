import { asArr, asDict, asStr, http } from "@/lib/http";

function workflowOf(value: unknown) {
  const row = asDict(value);
  return {
    id: asStr(row.id),
    goal: asStr(row.goal),
    status: asStr(row.status),
    items: asArr(row.items).map((value) => {
      const item = asDict(value);
      return { orderId: asStr(item.order_id), runId: asStr(item.run_id), status: asStr(item.status), error: asStr(item.error_code) };
    }),
  };
}

export type AgentWorkflow = ReturnType<typeof workflowOf>;

export async function listAgentWorkflows(signal?: AbortSignal) {
  return asArr(asDict(await http("/agent/workflows?limit=50", { signal })).items).map(workflowOf);
}

export async function startAgentWorkflow(orderIds: string[], goal: string, key: string) {
  return workflowOf(await http("/agent/workflows", {
    method: "POST",
    body: JSON.stringify({ order_ids: orderIds, goal, client_request_id: key }),
  }));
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
