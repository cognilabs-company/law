// Lawyer agent approvals (handoff 2026-12-06 §5.4). The agent never acts on
// a draft/external action by itself: it leaves an approval the lawyer decides
// in the app. The decision echoes `payload_hash` from the same object whose
// summary and payload were shown — the server's proof of what was approved.
//
// Behind the `agent_core_enabled` flag: when it is off every /agent route
// answers 404 {detail:{code:"agent_core_disabled"}}, and clients and staff get
// 403 agent_lawyer_required. Either way the inbox stays hidden, without an
// error, for the rest of the page load (§16 "Flag-off handler").
import { ApiError, asArr, asDict, asStr, http, isRouteMissing } from "@/lib/http";

export type ApprovalRisk = "draft" | "external" | string;
export type Approval = {
  id: string;
  actionType: string;
  risk: ApprovalRisk;
  summary: string;
  status: string;
  channel: string;
  payloadHash: string;
  requestedBy: string;
  requestedAt: string;
  expiresAt: string;
  decidedAt: string;
  executionState: string;
  decisionNote: string;
  payload: Record<string, unknown>;
  result: Record<string, unknown>;
};

// The text of a message to the client travels beside the payload
// (`client_message`, contract 2026-12-21); shown with the other details. Only
// the payload's hash goes back to the server, never this object.
function withMessage(payload: Record<string, unknown>, text: string): Record<string, unknown> {
  return text.trim() && !hasMessageText(payload) ? { ...payload, message: text } : payload;
}
const hasMessageText = (payload: Record<string, unknown>) => ["text", "content", "final_content", "body", "message"].some((k) => typeof payload[k] === "string" && !!String(payload[k]).trim());

export function normApproval(v: unknown): Approval {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    actionType: asStr(d.action_type),
    risk: asStr(d.risk).toLowerCase(),
    summary: asStr(d.summary),
    status: asStr(d.status).toLowerCase(),
    channel: asStr(d.channel),
    payloadHash: asStr(d.payload_hash),
    requestedBy: asStr(d.requested_by_kind),
    requestedAt: asStr(d.requested_at),
    expiresAt: asStr(d.expires_at),
    decidedAt: asStr(d.decided_at),
    executionState: asStr(d.execution_state),
    decisionNote: asStr(d.decision_note),
    payload: withMessage(asDict(d.payload), asStr(asDict(d.client_message).body_text)),
    result: asDict(d.result),
  };
}

let unavailable = false;
export const agentApprovalsUnavailable = () => unavailable;
export function resetAgentApprovals(): void {
  unavailable = false;
}

// The flag is off, the route is not deployed, or this role has no agent.
export function isAgentOff(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  const code = e.code ?? "";
  if (code === "agent_core_disabled" || code === "agent_lawyer_required") return true;
  return isRouteMissing(e) || (e.status === 403 && /agent_/.test(code));
}

export async function listPendingApprovals(signal?: AbortSignal): Promise<Approval[]> {
  if (unavailable) return [];
  try {
    const d = await http("/agent/approvals?status=pending&limit=50&offset=0", { signal });
    return (Array.isArray(d) ? d : asArr(asDict(d).items))
      .map(normApproval)
      .filter((a) => a.id && a.status === "pending");
  } catch (e) {
    if (isAgentOff(e)) {
      unavailable = true;
      return [];
    }
    throw e;
  }
}

export async function getApproval(id: string, signal?: AbortSignal): Promise<Approval> {
  return normApproval(await http(`/agent/approvals/${encodeURIComponent(id)}`, { signal }));
}

export async function decideApproval(a: Pick<Approval, "id" | "payloadHash">, decision: "approve" | "reject", note = ""): Promise<Approval> {
  const body: Record<string, string> = { decision, channel: "in_app", note: note.trim().slice(0, 500) };
  // Always echoed when the server gave one (it is 64 hex characters).
  if (a.payloadHash) body.payload_hash = a.payloadHash;
  return normApproval(await http(`/agent/approvals/${encodeURIComponent(a.id)}/decision`, { method: "POST", body: JSON.stringify(body) }));
}

// After an approve: executed, failed (final; the agent must ask again) or
// still settling (refetch).
export type ApproveOutcome = "executed" | "failed" | "pending";
export function approveOutcomeOf(a: Approval): ApproveOutcome {
  if (a.status === "executed") return "executed";
  if (a.executionState === "failed" || a.status === "rejected") return "failed";
  return "pending";
}

// The 409/403/404 answers that mean "what you saw is no longer current":
// the list is read again and the person sees why.
export type ApprovalConflict = "changed" | "expired" | "decided" | "gone" | "";
export function approvalConflictOf(e: unknown): ApprovalConflict {
  if (!(e instanceof ApiError)) return "";
  const code = e.code ?? "";
  // payload_hash_required (422): the server now insists on the hash this
  // copy did not carry — read the approval again and let the lawyer re-look.
  if (code === "payload_hash_mismatch" || code === "payload_hash_required" || code === "payload_changed" || code === "approval_integrity_failed" || code === "action_forbidden" || code === "channel_not_allowed_for_risk") return "changed";
  if (code === "approval_expired") return "expired";
  if (code === "approval_already_decided" || code === "approval_already_executed") return "decided";
  if (code === "approval_not_found" || (e.status === 404 && !isRouteMissing(e))) return "gone";
  if (e.status === 409) return "decided";
  return "";
}

// Payload fields worth showing. Hashes and internal ids say nothing to a
// lawyer; the order's id becomes a link to that order instead.
export type ApprovalField = { key: string; value: string; kind: "text" | "money" | "date" | "bool" | "order" };
const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}.*)?$/;
const MONEY = /(?:^|_)(?:amount|price|sum|fee|total)$/;
export function approvalFields(a: Pick<Approval, "payload">): ApprovalField[] {
  const out: ApprovalField[] = [];
  const order = (id: string) => {
    if (id.trim() && !out.some((f) => f.kind === "order")) out.push({ key: "order_id", value: id.trim(), kind: "order" });
  };
  const type = String(a.payload.entity_type ?? "");
  for (const [k, v] of Object.entries(a.payload)) {
    if (typeof v === "string" ? !v.trim() : typeof v !== "number" && typeof v !== "boolean") continue;
    if (k === "order_id" || (k === "entity_id" && type === "service_order")) {
      order(String(v));
      continue;
    }
    if (/hash$|(?:^|_)ids?$|^entity_type$/.test(k)) continue;
    const s = String(v);
    const kind = typeof v === "boolean" ? "bool" : MONEY.test(k) && Number.isFinite(Number(s)) ? "money" : DATE.test(s) ? "date" : "text";
    // The server fills a zero amount where money plays no part.
    if (kind === "money" && Number(s) === 0) continue;
    out.push({ key: k, value: s, kind });
  }
  return out.slice(0, 12);
}

// Risk as the FINAL contract names it (low / medium / high), with the
// handoff's older draft / external read the same way.
export type RiskLevel = "high" | "medium" | "low" | "other";
export function riskLevel(a: Pick<Approval, "risk">): RiskLevel {
  const r = a.risk;
  if (r === "high" || r === "external" || r === "critical") return "high";
  if (r === "medium") return "medium";
  if (r === "low" || r === "draft") return "low";
  return "other";
}

// Anything with money or documents, and every high-risk action, is confirmed
// once more on its own screen; the agent never approves by itself (§5, §11).
const SENSITIVE = /(?:^|[._-])(?:amount|price|sum|fee|pay|payment|refund|payout|money|document|file|contract|attachment|invoice)s?(?:[._-]|$)/i;
// A message to the client whose text did not come with the approval: the
// lawyer is told so instead of approving blind.
export function lacksMessageText(a: Pick<Approval, "actionType" | "payload">): boolean {
  return /client_message/.test(a.actionType) && !hasMessageText(a.payload);
}

export function needsCarefulConfirm(a: Pick<Approval, "risk" | "actionType" | "payload">): boolean {
  if (riskLevel(a) === "high") return true;
  if (SENSITIVE.test(a.actionType)) return true;
  return Object.entries(a.payload).some(([k, v]) => SENSITIVE.test(k) && v !== null && v !== "" && v !== 0 && v !== false);
}
