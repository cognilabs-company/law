// Account closure from inside the app (TEZKOR_HIMOYA_ACCOUNT_CLOSURE_
// AVAILABILITY_FRONTEND_MOBILE 2026-11-27 §1), for every signed-in role:
//   POST   /users/me/deletion-request            → 201 new / 200 the open one
//   GET    /users/me/deletion-request            → the latest (404 = none)
//   DELETE /users/me/deletion-request            → 204, cancelled
//   POST   /users/me/deletion-request/auto-renew → renewal off, nothing refunded
// A 409 lists the blockers; every one is shown and nothing pretends to have
// been sent. The closing date is always the server's `scheduled_for`.
import { ApiError, asArr, asDict, asNum, asStr, http } from "@/lib/http";

export const CLOSURE_BLOCKER_KINDS = [
  "active_order",
  "active_subscription",
  "active_case",
  "active_document_request",
  "active_call",
  "open_payment",
  "financial_obligation",
] as const;
export type ClosureBlockerKind = (typeof CLOSURE_BLOCKER_KINDS)[number];
export const isClosureBlockerKind = (k: string): k is ClosureBlockerKind => (CLOSURE_BLOCKER_KINDS as readonly string[]).includes(k);

export type ClosureBlocker = {
  kind: string;
  id: string;
  // A description only — never an identifier or a rule.
  title: string;
  endsAt?: string;
  autoRenew?: boolean;
};
export type ClosureStatus = "pending" | "processing" | "cancelled" | "completed" | string;
export type ClosureRequest = {
  id: string;
  status: ClosureStatus;
  requestedAt: string;
  scheduledFor: string;
  blockers: ClosureBlocker[];
};
export type ClosureSubmit =
  | { ok: true; request: ClosureRequest; created: boolean }
  | { ok: false; blockers: ClosureBlocker[]; renewalUrl: string };

export const CLOSURE_REASON_MAX = 500;
export const DELETION_PENDING = "deletion_pending";

export function normBlocker(v: unknown): ClosureBlocker {
  const d = asDict(v);
  return {
    kind: asStr(d.kind),
    id: asStr(d.id),
    title: asStr(d.title),
    endsAt: asStr(d.ends_at) || undefined,
    autoRenew: typeof d.auto_renew === "boolean" ? d.auto_renew : undefined,
  };
}

export function normClosure(v: unknown): ClosureRequest {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    status: asStr(d.status, "pending"),
    requestedAt: asStr(d.requested_at ?? d.created_at),
    scheduledFor: asStr(d.scheduled_for),
    blockers: asArr(d.blockers).map(normBlocker),
  };
}

// The 409 body: {detail: {code: "account_deletion_blocked", blockers, renewal_settings_url}}.
export function blockedOf(e: unknown): { blockers: ClosureBlocker[]; renewalUrl: string } | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const detail = asDict(e.data.detail);
  const code = e.code || asStr(detail.code);
  if (code !== "account_deletion_blocked" && !Array.isArray(detail.blockers)) return null;
  return { blockers: asArr(detail.blockers).map(normBlocker), renewalUrl: asStr(detail.renewal_settings_url) };
}

export async function requestAccountClosure(reason?: string): Promise<ClosureSubmit> {
  const text = (reason ?? "").trim().slice(0, CLOSURE_REASON_MAX);
  try {
    const d = await http("/users/me/deletion-request", { method: "POST", body: JSON.stringify(text ? { reason: text } : {}) });
    const request = normClosure(d);
    // 201 for a new request, 200 for the one already open; the body says
    // `requested: true` both times, so "created" is only a hint for the copy.
    return { ok: true, request, created: asDict(d).requested !== false };
  } catch (e) {
    const b = blockedOf(e);
    if (b) return { ok: false, ...b };
    throw e;
  }
}

export async function getAccountClosure(): Promise<ClosureRequest | null> {
  try {
    return normClosure(await http("/users/me/deletion-request"));
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export async function cancelAccountClosure(): Promise<void> {
  await http("/users/me/deletion-request", { method: "DELETE" });
}

export const cannotCancel = (e: unknown): boolean => e instanceof ApiError && e.status === 409 && e.code === "account_deletion_cannot_cancel";

// Stops future renewals only: the paid period runs to its end and is not refunded.
export async function disableClosureAutoRenew(): Promise<{ autoRenew: boolean; updated: number }> {
  const d = asDict(await http("/users/me/deletion-request/auto-renew", { method: "POST" }));
  return { autoRenew: d.auto_renew === true, updated: asNum(d.updated) };
}
