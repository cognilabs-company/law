// Account closure from inside the app (TEZKOR_HIMOYA_ACCOUNT_CLOSURE_
// AVAILABILITY_FRONTEND_MOBILE 2026-11-27 §1), for every signed-in role:
//   POST   /users/me/deletion-request            → 201 new / 200 the open one
//   GET    /users/me/deletion-request            → the latest (404 = none)
//   DELETE /users/me/deletion-request            → 204, cancelled
//   POST   /users/me/deletion-request/auto-renew → renewal off, nothing refunded
// A 409 lists the blockers; every one is shown and nothing pretends to have
// been sent. The closing date is always the server's `scheduled_for`.
//
// 2026-11-28 (TEZKOR_HIMOYA_ACCOUNT_SETTINGS §5): a request now needs a
// deletion-only OTP and explicit consent, and opens a 72-hour window:
//   POST /users/me/deletion-request/otp → 202 {verification_id,
//        expires_in_seconds, delivery_method, consent_required,
//        cancellation_window_hours}; 409 = blockers. Sends a code through the
//        account's own OTP route; it schedules nothing.
//   POST /users/me/deletion-request {verification_id, code, consent: true,
//        reason?} → 201 (200 = the one already pending, same deadline).
// Cancelling at or after `scheduled_for` answers 409
// account_deletion_cancellation_expired; nothing is restored after it.
import { ApiError, asArr, asDict, asNum, asStr, http } from "@/lib/http";
import { otpDeliveryOf, type OtpDeliveryMethod } from "@/lib/otpDelivery";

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

// ── Step 1: the deletion code ─────────────────────────────────────
export const CLOSURE_OTP_TTL_SEC = 120;
export const CLOSURE_WINDOW_HOURS = 72;
export type ClosureOtp = {
  verificationId: string;
  /** Epoch ms on this device's clock when the code stops working. */
  expiresAt: number;
  deliveryMethod: OtpDeliveryMethod | "";
  consentRequired: boolean;
  cancellationWindowHours: number;
};
export type ClosureOtpResult = { ok: true; otp: ClosureOtp } | { ok: false; blockers: ClosureBlocker[]; renewalUrl: string };

export function normClosureOtp(v: unknown, now = Date.now()): ClosureOtp {
  const d = asDict(v);
  const ttl = asNum(d.expires_in_seconds ?? d.expires_in, CLOSURE_OTP_TTL_SEC);
  const sec = ttl > 0 ? Math.min(ttl, 600) : CLOSURE_OTP_TTL_SEC;
  return {
    verificationId: asStr(d.verification_id ?? d.verificationId),
    expiresAt: now + sec * 1000,
    deliveryMethod: otpDeliveryOf(d.delivery_method ?? d.method),
    consentRequired: d.consent_required !== false,
    cancellationWindowHours: asNum(d.cancellation_window_hours, CLOSURE_WINDOW_HOURS) || CLOSURE_WINDOW_HOURS,
  };
}

export async function requestClosureOtp(): Promise<ClosureOtpResult> {
  try {
    const otp = normClosureOtp(await http("/users/me/deletion-request/otp", { method: "POST" }));
    if (!otp.verificationId) throw new ApiError(502, "account_deletion_otp_missing");
    return { ok: true, otp };
  } catch (e) {
    const b = blockedOf(e);
    if (b) return { ok: false, ...b };
    throw e;
  }
}

// ── Step 2: consent + code → the request ──────────────────────────
// consent is sent only as the literal `true` the user ticked; without it
// the server refuses (422 account_deletion_consent_required) and so does this.
export type ClosureRequestInput = { verificationId: string; code: string; consent: boolean; reason?: string };

export async function requestAccountClosure(input: ClosureRequestInput): Promise<ClosureSubmit> {
  const text = (input.reason ?? "").trim().slice(0, CLOSURE_REASON_MAX);
  if (input.consent !== true) throw new ApiError(422, "account_deletion_consent_required", undefined, { code: "account_deletion_consent_required" });
  const body = { verification_id: input.verificationId, code: input.code.replace(/\D/g, ""), consent: true, ...(text ? { reason: text } : {}) };
  try {
    const d = await http("/users/me/deletion-request", { method: "POST", body: JSON.stringify(body) });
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

const codeOf = (e: ApiError): string => e.code || asStr(asDict(e.data?.detail).code);

export const cannotCancel = (e: unknown): boolean =>
  e instanceof ApiError && e.status === 409 && ["account_deletion_cannot_cancel", "account_deletion_cancellation_expired"].includes(codeOf(e));

/** Cancelling is offered only before the server's deadline (unknown → let the server decide). */
export function canCancelClosure(scheduledFor: string, now = Date.now()): boolean {
  const at = Date.parse(scheduledFor);
  return Number.isNaN(at) || now < at;
}

// What went wrong with a closure step, as a key of accountClosure.errors.*
// — never the raw code.
export type ClosureErrorKind = "verification_invalid" | "otp_expired" | "otp_invalid" | "consent_required" | "cancellation_expired" | "rate_limited" | "network" | "other";
export function closureErrorOf(e: unknown): ClosureErrorKind {
  if (!(e instanceof ApiError)) return "other";
  if (e.status === 0) return "network";
  const code = codeOf(e);
  if (code === "account_deletion_verification_invalid") return "verification_invalid";
  if (code === "otp_expired_or_blocked") return "otp_expired";
  if (code === "otp_invalid") return "otp_invalid";
  if (code === "account_deletion_consent_required") return "consent_required";
  if (code === "account_deletion_cancellation_expired" || code === "account_deletion_cannot_cancel") return "cancellation_expired";
  if (e.status === 429) return "rate_limited";
  return "other";
}

// Stops future renewals only: the paid period runs to its end and is not refunded.
export async function disableClosureAutoRenew(): Promise<{ autoRenew: boolean; updated: number }> {
  const d = asDict(await http("/users/me/deletion-request/auto-renew", { method: "POST" }));
  return { autoRenew: d.auto_renew === true, updated: asNum(d.updated) };
}
