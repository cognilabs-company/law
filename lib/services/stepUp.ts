// 2FA step-up (backend 99dea58; handoff 2026-12-06 §17.2 item 1).
// POST /auth/step-up/start (bearer, no body) issues a challenge: an OTP by
// SMS/Telegram, or "totp" for people who use an authenticator app.
// POST /auth/step-up/verify {verification_id, code} answers a NEW access token
// that is "fresh" for 900 s; the caller stores it and replays the request.
import { ApiError, asDict, asNum, asStr, http } from "@/lib/http";

export type StepUpChallenge = {
  verificationId: string;
  phone: string;
  expiresAt: string;
  // "totp" (authenticator app) or the channel the code went to.
  method: string;
};
export type StepUpResult = { token: string; validForSec: number };

export function normStepUpChallenge(v: unknown): StepUpChallenge {
  const d = asDict(v);
  return {
    verificationId: asStr(d.verification_id),
    phone: asStr(d.phone),
    expiresAt: asStr(d.expires_at),
    method: asStr(d.delivery_method).toLowerCase(),
  };
}

export async function startStepUp(): Promise<StepUpChallenge> {
  return normStepUpChallenge(await http("/auth/step-up/start", { method: "POST" }));
}

export async function verifyStepUp(verificationId: string, code: string): Promise<StepUpResult> {
  const d = asDict(await http("/auth/step-up/verify", { method: "POST", body: JSON.stringify({ verification_id: verificationId, code }) }));
  return { token: asStr(d.access_token), validForSec: asNum(d.step_up_valid_for_seconds, 900) };
}

// What went wrong with a code, for the dialog: a wrong code, an expired or
// lost challenge (ask for a new one), too many tries, or anything else.
export type StepUpFailure = "code" | "expired" | "rate" | "other";
export function stepUpFailureOf(e: unknown): StepUpFailure {
  if (!(e instanceof ApiError)) return "other";
  if (e.status === 429) return "rate";
  const code = asStr(asDict(e.data.detail).code ?? e.code);
  if (code === "step_up_code_invalid") return "code";
  if (code === "step_up_expired" || code === "step_up_not_found") return "expired";
  if (e.status === 400 || e.status === 422) return "code";
  return "other";
}
