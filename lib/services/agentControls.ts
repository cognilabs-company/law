import { asArr, asDict, asNum, asStr, http, httpBlobNamed, type Dict } from "@/lib/http";
import { waitingOf } from "@/lib/services/agentWorkflows";
import { reminderCancelPath } from "@/lib/agentControls/rules";

// Advocate agent controls (contract "Advocate Agent: Web Backend Completion",
// backend db255a0): owner-issued scoped authority, agent runs started with
// one, document packages with an exact-manifest approval, and the explicit
// pre-meeting briefing reminder. Every reader is defensive: the contract
// names fields, not complete objects.

const enc = encodeURIComponent;
const q = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") s.set(k, String(v));
  return s.toString();
};
const strs = (v: unknown) => asArr(v).map((x) => asStr(x)).filter(Boolean);
const totalOf = (d: Dict, n: number) => asNum(d.total ?? d.count, n);

// ── Scoped authority ──────────────────────────────────────────────────
export type AgentAuthority = {
  id: string;
  title: string;
  status: string;
  orderIds: string[];
  allowedTools: string[];
  expiresAt: string;
  maxToolCalls: number;
  createdAt: string;
  revokedAt: string;
};

export function authorityOf(v: unknown): AgentAuthority {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    title: asStr(d.title),
    status: asStr(d.status),
    orderIds: strs(d.order_ids),
    allowedTools: strs(d.allowed_tools),
    expiresAt: asStr(d.expires_at),
    maxToolCalls: asNum(d.max_tool_calls),
    createdAt: asStr(d.created_at),
    revokedAt: asStr(d.revoked_at),
  };
}

export async function listAgentAuthorities(page: { limit?: number; offset?: number } = {}, signal?: AbortSignal) {
  const d = asDict(await http(`/agent/authorities?${q({ limit: page.limit ?? 20, offset: page.offset ?? 0 })}`, { signal }));
  const items = asArr(d.items).map(authorityOf).filter((a) => a.id);
  return { items, total: totalOf(d, items.length), supportedTools: strs(d.supported_tools) };
}

export async function getAgentAuthority(id: string) {
  return authorityOf(await http(`/agent/authorities/${enc(id)}`));
}

export type AuthorityInput = {
  title: string;
  orderIds: string[];
  allowedTools: string[];
  expiresAt: string; // offset-aware ISO
  maxToolCalls: number;
  key: string;
};

export function authorityBody(input: AuthorityInput) {
  return {
    title: input.title.trim(),
    order_ids: [...new Set(input.orderIds)],
    allowed_tools: [...new Set(input.allowedTools)],
    expires_at: input.expiresAt,
    max_tool_calls: input.maxToolCalls,
    client_request_id: input.key,
  };
}

export async function createAgentAuthority(input: AuthorityInput) {
  return authorityOf(await http("/agent/authorities", { method: "POST", body: JSON.stringify(authorityBody(input)) }));
}

export async function revokeAgentAuthority(id: string) {
  return authorityOf(await http(`/agent/authorities/${enc(id)}/revoke`, { method: "POST" }));
}

export type RunAuthority = { authority: AgentAuthority | null; legacyDefault: boolean };

export async function getRunAuthority(runId: string): Promise<RunAuthority> {
  const d = asDict(await http(`/agent/runs/${enc(runId)}/authority`));
  const raw = d.authority ?? d.grant ?? (d.id ? d : null);
  const authority = raw ? authorityOf(raw) : null;
  return { authority: authority?.id ? authority : null, legacyDefault: d.legacy_default === true };
}

// ── Agent runs ────────────────────────────────────────────────────────
export type AgentRun = {
  id: string;
  orderId: string;
  status: string;
  goal: string;
  errorCode: string;
  waitingKind: string;
  approvalId: string;
  question: string;
  authorityId: string;
  summary: string;
};

export function runOf(v: unknown): AgentRun {
  const d = asDict(v);
  const waiting = waitingOf(d.waiting);
  // The question itself is in the step the run is parked on.
  const seq = asDict(d.waiting).step_seq;
  const parked = asArr(d.steps).map(asDict).find((x) => seq !== undefined && x.seq === seq);
  return {
    id: asStr(d.id ?? d.run_id),
    orderId: asStr(d.order_id),
    status: asStr(d.status),
    goal: asStr(d.goal),
    errorCode: asStr(d.error_code),
    waitingKind: waiting.kind,
    approvalId: waiting.approvalId,
    question: waiting.question || (waiting.kind === "lawyer_reply" ? asStr(asDict(parked?.output).question).trim() : ""),
    authorityId: asStr(d.authority_id),
    summary: asStr(asDict(d.result).summary),
  };
}

export async function getAgentRun(id: string, signal?: AbortSignal) {
  return runOf(await http(`/agent/runs/${enc(id)}`, { signal }));
}

// Explicitly started by the lawyer, bound to one grant; the grant cannot be
// swapped on a retry (same key → same run).
export async function startAgentRun(input: { orderId: string; goal: string; authorityId: string; key: string }) {
  return runOf(await http("/agent/runs", {
    method: "POST",
    body: JSON.stringify({ order_id: input.orderId, goal: input.goal, client_request_id: input.key, authority_id: input.authorityId }),
  }));
}

// Answers a run that waits for the lawyer (or for the client, when the
// lawyer passes the client's answer on). The run resumes on its own.
export async function replyAgentRun(id: string, message: string) {
  return runOf(await http(`/agent/runs/${enc(id)}/reply`, { method: "POST", body: JSON.stringify({ message }) }));
}

export async function cancelAgentRun(id: string) {
  return runOf(await http(`/agent/runs/${enc(id)}/cancel`, { method: "POST" }));
}

export const RUN_ACTIVE = new Set(["queued", "planning", "running", "waiting_lawyer", "waiting_client"]);

// ── Approvals (existing API) ──────────────────────────────────────────
export type AgentApproval = {
  id: string;
  actionType: string;
  risk: string;
  summary: string;
  status: string;
  payloadHash: string;
  expiresAt: string;
  executionState: string;
  decisionNote: string;
  payload: Dict;
  resultError: string;
};

export function approvalOf(v: unknown): AgentApproval {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    actionType: asStr(d.action_type),
    risk: asStr(d.risk),
    summary: asStr(d.summary),
    status: asStr(d.status),
    payloadHash: asStr(d.payload_hash),
    expiresAt: asStr(d.expires_at),
    executionState: asStr(d.execution_state),
    decisionNote: asStr(d.decision_note),
    payload: asDict(d.payload),
    resultError: asStr(asDict(d.result).error),
  };
}

export async function getAgentApproval(id: string) {
  return approvalOf(await http(`/agent/approvals/${enc(id)}`));
}

// In-app only: the package confirmation is never decided by voice.
export async function decideAgentApproval(id: string, decision: "approve" | "reject", payloadHash: string) {
  return approvalOf(await http(`/agent/approvals/${enc(id)}/decision`, {
    method: "POST",
    body: JSON.stringify({ decision, payload_hash: payloadHash, channel: "in_app" }),
  }));
}

// The client message an approval would send: the approval names the draft,
// its text lives in the client updates API.
export async function getClientDraft(id: string) {
  const d = asDict(await http(`/agent/client-updates/drafts/${enc(id)}`));
  return { text: asStr(d.body_text).trim(), contentHash: asStr(d.content_hash) };
}

// ── Document packages ─────────────────────────────────────────────────
export type PackageFile = { fileId: string; name: string; size: number; mime: string; createdAt: string };
export type PackageDoc = { fileId: string; name: string; archiveName: string; size: number; sha256: string };
export type DocumentPackage = {
  id: string;
  orderId: string;
  title: string;
  state: string;
  manifestHash: string;
  approvalId: string;
  submitted: boolean;
  totalSize: number;
  createdAt: string;
  documents: PackageDoc[];
  count: number;
};

const fileOf = (v: unknown): PackageFile => {
  const d = asDict(v);
  return {
    fileId: asStr(d.file_id ?? d.id),
    name: asStr(d.file_name ?? d.name ?? d.original_name),
    size: asNum(d.size ?? d.size_bytes),
    mime: asStr(d.mime_type ?? d.content_type),
    createdAt: asStr(d.created_at),
  };
};

export const packageDocOf = (v: unknown): PackageDoc => {
  const d = asDict(v);
  return {
    fileId: asStr(d.file_id ?? d.id),
    name: asStr(d.file_name ?? d.name ?? d.archive_name),
    archiveName: asStr(d.archive_name),
    size: asNum(d.size ?? d.size_bytes),
    sha256: asStr(d.sha256 ?? d.hash ?? d.content_hash),
  };
};

export function packageOf(v: unknown): DocumentPackage {
  const d = asDict(v);
  const manifest = asDict(d.manifest);
  const docs = asArr(d.documents ?? manifest.documents).map(packageDocOf);
  return {
    id: asStr(d.id ?? d.package_id),
    orderId: asStr(d.order_id),
    title: asStr(d.title),
    state: asStr(d.state ?? d.status),
    manifestHash: asStr(d.manifest_hash ?? manifest.hash),
    approvalId: asStr(d.approval_id ?? asDict(d.approval).id),
    submitted: d.submitted === true,
    totalSize: asNum(d.total_size ?? d.total_bytes, docs.reduce((s, x) => s + x.size, 0)),
    createdAt: asStr(d.created_at),
    documents: docs,
    count: asNum(d.document_count ?? d.documents_count, docs.length),
  };
}

export async function listPackageFiles(orderId: string, page: { limit?: number; offset?: number } = {}) {
  const d = asDict(await http(`/agent/document-packages/files?${q({ order_id: orderId, limit: page.limit ?? 50, offset: page.offset ?? 0 })}`));
  const items = asArr(d.items).map(fileOf).filter((f) => f.fileId);
  return { items, total: totalOf(d, items.length) };
}

export async function createDocumentPackage(input: { orderId: string; fileIds: string[]; title: string; key: string }) {
  return packageOf(await http("/agent/document-packages", {
    method: "POST",
    body: JSON.stringify({ order_id: input.orderId, file_ids: [...new Set(input.fileIds)], title: input.title.trim(), client_request_id: input.key }),
  }));
}

export async function listDocumentPackages(orderId: string, page: { limit?: number; offset?: number } = {}) {
  const d = asDict(await http(`/agent/document-packages?${q({ order_id: orderId, limit: page.limit ?? 20, offset: page.offset ?? 0 })}`));
  const items = asArr(d.items).map(packageOf).filter((p) => p.id);
  return { items, total: totalOf(d, items.length) };
}

export async function getDocumentPackage(id: string) {
  return packageOf(await http(`/agent/document-packages/${enc(id)}`));
}

export async function discardDocumentPackage(id: string) {
  return packageOf(await http(`/agent/document-packages/${enc(id)}/discard`, { method: "POST" }));
}

// Authenticated binary (never a link with a token in it). The caller makes a
// short-lived object URL for the one click and revokes it.
export async function downloadDocumentPackage(id: string) {
  return httpBlobNamed(`/agent/document-packages/${enc(id)}/download`, { cache: "no-store" });
}

// ── Pre-meeting briefing ──────────────────────────────────────────────
export type BriefingSource = { type: string; id: string; title: string; cached: boolean };
export type MeetingBriefing = {
  eventId: string;
  caseId: string;
  orderId: string;
  startsAt: string;
  eventHash: string;
  title: string;
  text: string;
  spoken: string;
  spokenTruncated: boolean;
  reviewRequired: boolean;
  sources: BriefingSource[];
};

export function briefingOf(v: unknown): MeetingBriefing {
  const root = asDict(v);
  const d = root.briefing && typeof root.briefing === "object" ? { ...root, ...asDict(root.briefing) } : root;
  return {
    eventId: asStr(d.event_id),
    caseId: asStr(d.case_id),
    orderId: asStr(d.order_id),
    startsAt: asStr(d.starts_at ?? d.meeting_at ?? d.meeting_time),
    eventHash: asStr(d.event_hash),
    title: asStr(d.title),
    text: asStr(d.text ?? d.full_text ?? d.summary),
    spoken: asStr(d.spoken_summary),
    spokenTruncated: d.spoken_summary_truncated === true,
    reviewRequired: d.lawyer_review_required !== false,
    sources: asArr(d.sources).map((x) => {
      const s = asDict(x);
      return { type: asStr(s.type ?? s.kind), id: asStr(s.id), title: asStr(s.title ?? s.label), cached: s.cached === true || asStr(s.freshness) === "cached" };
    }),
  };
}

export async function getMeetingBriefing(eventId: string, signal?: AbortSignal) {
  return briefingOf(await http(`/agent/outreach/meetings/${enc(eventId)}/briefing`, { signal }));
}

export type BriefingReminder = {
  created: boolean;
  reminderId: string;
  remindAt: string;
  status: string;
  startsAt: string;
  eventHash: string;
  cancelPath: string;
};

export function briefingReminderOf(v: unknown): BriefingReminder {
  const d = asDict(v);
  const r = asDict(d.reminder);
  const id = asStr(r.id);
  return {
    created: d.created === true,
    reminderId: id,
    remindAt: asStr(r.remind_at),
    status: asStr(r.status),
    startsAt: asStr(d.starts_at ?? d.meeting_at ?? d.meeting_time),
    eventHash: asStr(d.event_hash),
    cancelPath: reminderCancelPath(asStr(d.cancel_path), id),
  };
}

export async function scheduleMeetingBriefing(eventId: string, input: { leadMinutes: number; voice: boolean; key: string }) {
  return briefingReminderOf(await http(`/agent/outreach/meetings/${enc(eventId)}/briefing`, {
    method: "POST",
    body: JSON.stringify({ lead_minutes: input.leadMinutes, voice: input.voice, client_request_id: input.key }),
  }));
}

export async function cancelBriefingReminder(r: BriefingReminder) {
  if (!r.cancelPath) throw new Error("no reminder to cancel");
  return asDict(await http(r.cancelPath, { method: "POST" }));
}
