// Lawyer AI (LexGo Lawyer AI web guide, backend c585ce8): three features
// that are switched on per account. Only the pilot account gets them; every
// other lawyer receives 404 {"detail":{"code":"agent_not_in_pilot"}} and a
// feature whose flag is off answers 404 with a code ending in "_disabled".
// In both cases the feature is hidden, never shown as an error.
import { ApiError, errorCode, isRouteMissing, retryAfterSec } from "@/lib/http";

export type LaiFeature = "replies" | "intake" | "recordings";
export type LaiState = "unknown" | "on" | "off";
export const LAI_FEATURES: readonly LaiFeature[] = ["replies", "intake", "recordings"];

// How a failed lawyer-AI request should be treated by the screen.
export type LaiErrorKind =
  | "pilot" // the account is not in the pilot: hide everything
  | "disabled" // this feature's flag is off: hide the feature
  | "rate" // 429 rate_limit_exceeded: wait retry_after_seconds
  | "validation" // 422: the request is incomplete (e.g. no context id)
  | "consent" // consent_required: no transcription without consent
  | "conflict" // 409: someone saved a newer version, reload
  | "notFound" // a real 404 of one item
  | "limit" // a count limit (own templates: 200)
  | "other";

export function laiErrorKind(e: unknown): LaiErrorKind {
  if (!(e instanceof ApiError)) return "other";
  const code = errorCode(e);
  if (code === "agent_not_in_pilot") return "pilot";
  if (e.status === 404 && /_disabled$/.test(code)) return "disabled";
  if (code === "consent_required") return "consent";
  if (e.status === 429 || code === "rate_limit_exceeded") return "rate";
  if (e.status === 409) return "conflict";
  if (/limit/.test(code) && e.status !== 429) return "limit";
  if (e.status === 422 || e.status === 400) return "validation";
  // The route itself is missing (backend without c585ce8): same as off.
  if (isRouteMissing(e)) return "disabled";
  if (e.status === 404) return "notFound";
  return "other";
}

// Seconds the server asked to wait after a 429 (retry_after_seconds), at
// least 1 so a countdown never shows "0".
export const laiRetrySeconds = (e: unknown): number => Math.max(1, retryAfterSec(e, 30));

// The server's request id, for the report to the backend when a contract
// answer looks wrong.
export function laiRequestId(e: unknown): string {
  if (!(e instanceof ApiError)) return "";
  const d = e.data;
  const dd = d.detail && typeof d.detail === "object" && !Array.isArray(d.detail) ? (d.detail as Record<string, unknown>) : {};
  const v = dd.request_id ?? d.request_id;
  return typeof v === "string" ? v : "";
}

// ── Availability store ──────────────────────────────────────────────
const state: Record<LaiFeature, LaiState> = { replies: "unknown", intake: "unknown", recordings: "unknown" };
const listeners = new Set<() => void>();
let owner = "";
let probing: Promise<void> | null = null;
// The last look ended without an answer for some feature (no network, 5xx):
// the page offers a retry instead of waiting forever.
let probeFailed = false;

export function laiProbeFailed(): boolean {
  return probeFailed;
}

function emit() {
  listeners.forEach((fn) => fn());
}

export function laiState(f: LaiFeature): LaiState {
  return state[f];
}
export function laiAnyOn(): boolean {
  return LAI_FEATURES.some((f) => state[f] === "on");
}
export function laiAllKnown(): boolean {
  return LAI_FEATURES.every((f) => state[f] !== "unknown");
}
export function subscribeLai(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function setLaiState(f: LaiFeature, s: LaiState): void {
  if (state[f] === s) return;
  state[f] = s;
  emit();
}

// A request of `feature` failed: turn the feature (or everything) off when
// the server says so. True when the caller should hide instead of showing
// an error.
export function noteLaiError(feature: LaiFeature, e: unknown): boolean {
  const k = laiErrorKind(e);
  if (k === "pilot") {
    let changed = false;
    for (const f of LAI_FEATURES) {
      if (state[f] !== "off") {
        state[f] = "off";
        changed = true;
      }
    }
    if (changed) emit();
    return true;
  }
  if (k === "disabled") {
    setLaiState(feature, "off");
    return true;
  }
  return false;
}

// Forget what was learnt (sign-out, another account, tests).
export function resetLai(): void {
  owner = "";
  probing = null;
  probeFailed = false;
  for (const f of LAI_FEATURES) state[f] = "unknown";
  emit();
}

export type LaiProbes = Record<LaiFeature, () => Promise<unknown>>;

// One look per signed-in account: the replies options first (it is also
// the pilot check), then the other two features in parallel unless the
// account is not in the pilot at all.
export function probeLai(userId: string, probes: LaiProbes): Promise<void> {
  if (owner !== userId) {
    resetLai();
    owner = userId;
  }
  if (probing) return probing;
  if (probeFailed) {
    probeFailed = false;
    emit();
  }
  const uid = owner;
  const one = async (f: LaiFeature) => {
    try {
      await probes[f]();
      setLaiState(f, "on");
    } catch (e) {
      // Anything else (network, 5xx) is not a "no": leave it unknown so the
      // next screen may try again, and keep the feature hidden meanwhile.
      if (!noteLaiError(f, e)) setLaiState(f, "unknown");
    }
  };
  probing = (async () => {
    await one("replies");
    if (LAI_FEATURES.every((f) => state[f] === "off")) return;
    await Promise.all([one("intake"), one("recordings")]);
  })().finally(() => {
    // A failed (unknown) probe may be retried by the next mount.
    if (owner !== uid || laiAllKnown()) return;
    probing = null;
    probeFailed = true;
    emit();
  });
  return probing;
}
