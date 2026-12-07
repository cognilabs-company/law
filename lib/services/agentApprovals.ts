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
    payload: asDict(d.payload),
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

// Payload fields worth showing (hashes and internal ids are not).
export function approvalFields(a: Approval): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  for (const [k, v] of Object.entries(a.payload)) {
    if (/hash$|^request_id$/.test(k)) continue;
    if (typeof v === "string" ? !v.trim() : typeof v !== "number" && typeof v !== "boolean") continue;
    out.push({ key: k, value: String(v) });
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
export function needsCarefulConfirm(a: Pick<Approval, "risk" | "actionType" | "payload">): boolean {
  if (riskLevel(a) === "high") return true;
  if (SENSITIVE.test(a.actionType)) return true;
  return Object.entries(a.payload).some(([k, v]) => SENSITIVE.test(k) && v !== null && v !== "" && v !== 0 && v !== false);
}
