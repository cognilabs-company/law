import { localizeApiDetail } from "./apiMessage";
import { contactBlockOf } from "./contactWire";
import { roleDeniedOf, type RoleDenied } from "./roleNav";
// Shared HTTP core for the Tezkor Himoya backend (see FRONTEND_API.md / MOBILE_API.md).
// Same-origin proxy path (app/api/backend) avoids browser CORS; the deployment
// sets BACKEND_ORIGIN. Every request carries the bearer token when present.
import { getToken } from "./client";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "/api/backend";

export type ApiErrorExtra = {
  // Parsed JSON error body ({} when absent or not an object).
  data?: Record<string, unknown>;
  // Machine code from `detail.code` (e.g. "ai_subscription_required").
  code?: string;
  // Field → message: FastAPI 422 `detail[]` (last `loc` segment) or the
  // scalar fields of an object detail that has no message
  // (e.g. {service_id, selected_price, min_allowed, max_allowed}).
  fieldErrors?: Record<string, string>;
};
export class ApiError extends Error {
  status: number;
  detail?: string;
  // Seconds until the action may be retried (429 cooldown / OTP lock), when
  // the server said so via Retry-After or a retry field in the body.
  retryAfter?: number;
  data: Record<string, unknown>;
  code?: string;
  fieldErrors: Record<string, string>;
  constructor(status: number, detail?: string, retryAfter?: number, extra?: ApiErrorExtra) {
    super(detail || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.retryAfter = retryAfter;
    this.data = extra?.data ?? {};
    this.code = extra?.code;
    this.fieldErrors = extra?.fieldErrors ?? {};
  }
}

const hasStatus = (e: unknown, status: number) => e instanceof ApiError && e.status === status;
// 403: the role/permission can't do this — hide or disable the action.
export const isForbidden = (e: unknown) => hasStatus(e, 403);
// 402: payment (or a subscription) is required — open checkout.
export const isPaymentRequired = (e: unknown) => hasStatus(e, 402);
// 409: status conflict or duplicate — reload the resource.
export const isConflict = (e: unknown) => hasStatus(e, 409);
// 422: field validation — show `fieldErrors` next to the inputs.
export const isValidation = (e: unknown) => hasStatus(e, 422);
export const isAborted = (e: unknown) => e instanceof ApiError && e.status === 0 && e.detail === "aborted";
export function isRouteMissing(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.status === 405 || e.status === 501) return true;
  return e.status === 404 && (!e.detail || e.detail === "Not Found");
}

export type ContactBlocked = { message: string; filteredPreview: string };
export function contactBlockedOf(e: unknown): ContactBlocked | null {
  if (!(e instanceof ApiError) || e.code !== "platform_contact_blocked") return null;
  const dd = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  return {
    message: typeof dd.message === "string" ? dd.message : "",
    filteredPreview: typeof dd.filtered_preview === "string" ? dd.filtered_preview : "",
  };
}

// Reconnect delay for WebSockets: exponential (1s, 2s, 4s … capped at 30s)
// with "equal jitter" (half fixed, half random) so many clients that dropped
// together don't reconnect in lockstep.
export function backoffMs(attempt: number, baseMs = 1000, capMs = 30000): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, Math.min(attempt, 16)));
  return Math.round(exp / 2 + Math.random() * (exp / 2));
}

// True when the backend refused an AI reply because the guest IP limit is spent
// ("AI limit tugadi. ... login qiling.") — or auth/quota status codes.
export function isLimitError(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.detail && /limit|лимит/i.test(e.detail)) return true;
  return e.status === 401 || e.status === 402 || e.status === 429;
}

// A signed-in user's monthly AI quota is spent: 402 with
// detail {code:"ai_subscription_required", plan, monthly_limit, used}, or, on a
// plan with its own limit, {code:"feature_limit_exhausted", limit, used,
// resets_at}. Any 402 from the AI endpoints is treated the same (numbers are 0
// and resetsAt "" when absent).
export function aiQuotaOf(e: unknown): { plan: string; monthlyLimit: number; used: number; resetsAt: string } | null {
  if (!(e instanceof ApiError) || e.status !== 402) return null;
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return { plan: typeof d.plan === "string" ? d.plan : "", monthlyLimit: n(d.monthly_limit) || n(d.limit), used: n(d.used), resetsAt: typeof d.resets_at === "string" ? d.resets_at : "" };
}

// True when an auth endpoint hit its IP rate limit (HTTP 429). Auth flows show
// a "too many attempts, try again shortly" message.
export function isRateLimited(e: unknown): boolean {
  return e instanceof ApiError && e.status === 429;
}

// A guest's AI question was refused for using up the free quota (2026-09-21
// update): 429 with detail.code "guest_daily_limit_exceeded" (2/24h — usable
// again once daily_window_resets_at passes) or "guest_total_limit_exceeded"
// (5 total, spent until they register). Both carry the same ready-to-show
// Uzbek message and register_offer — the backend is the single source of
// that copy, not a local translation, so it stays correct if it ever changes.
export type GuestLimitExceeded = {
  code: "guest_daily_limit_exceeded" | "guest_total_limit_exceeded";
  message: string;
  registerOffer: boolean;
  remainingToday: number;
  remainingTotal: number;
};
export function guestLimitOf(e: unknown): GuestLimitExceeded | null {
  if (!(e instanceof ApiError) || e.status !== 429) return null;
  const dd = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  const code = dd.code;
  if (code !== "guest_daily_limit_exceeded" && code !== "guest_total_limit_exceeded") return null;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    code,
    message: typeof dd.message === "string" ? dd.message : "",
    registerOffer: dd.register_offer === true,
    remainingToday: n(dd.remaining_today),
    remainingTotal: n(dd.remaining_total),
  };
}

// A machine token rather than words: "rule_title_exists", "seller.not_found",
// "forbidden". Such a string is never shown to a user (UI law); it is looked
// up as a code instead. Words with spaces ("Not Found", Uzbek sentences) are
// human text.
export function isCodeLike(s: string): boolean {
  const t = s.trim();
  if (!t || /\s/.test(t)) return false;
  return /^[A-Za-z][A-Za-z0-9]*([_.:-][A-Za-z0-9]+)+$/.test(t) || /^[a-z0-9]+$/.test(t);
}

// Pydantic puts a validator's ValueError text after this prefix in a 422
// `detail[].msg` ("Value error, experience_dates_invalid").
const PYDANTIC_VALUE_ERROR = /^value error,\s*/i;
function codeOfText(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.replace(PYDANTIC_VALUE_ERROR, "").trim();
  return isCodeLike(t) ? t : "";
}

// The machine code of a backend error in any of its shapes ('' when none):
// `detail: {code}` (backend answers 2026-10-31 §6.3, §7.6), a plain string
// `detail` that is itself a code, or a FastAPI 422 `detail[]` whose item
// carries one (`ctx.code`, `code`, or a validator message that is a code).
export function errorCode(e: unknown): string {
  if (!(e instanceof ApiError)) return "";
  if (e.code) return e.code;
  const detail = e.data.detail;
  if (typeof detail === "string") return codeOfText(detail);
  if (Array.isArray(detail)) {
    for (const item of detail) {
      const it = asDict(item);
      const code = codeOfText(asDict(it.ctx).code) || codeOfText(it.code) || codeOfText(it.msg);
      if (code) return code;
    }
  }
  return "";
}

// A bare HTTP reason ("Not Found") tells the reader nothing.
export const HTTP_REASON = /^(not found|forbidden|unauthorized|bad request|method not allowed|internal server error|bad gateway|service unavailable|gateway timeout)\.?$/i;

// The server's own error text ('' when there is none, when it is only a
// code or a bare HTTP reason, or when the request never reached the server). 429s carry the
// cooldown/lock wording, so callers show `errDetail(e) || tc("rateLimited")`.
// Codes go through errorCode() / lib/errorText's errorText instead.
export function errDetail(e: unknown): string {
  if (!(e instanceof ApiError) || !e.detail || e.detail === "network_error" || e.detail === "aborted") return "";
  if (isCodeLike(e.detail) || HTTP_REASON.test(e.detail.trim())) return "";
  // Uzbek-only server wording → the UI locale (lib/apiMessage).
  return localizeApiDetail(e.detail);
}

// LEXGO_FRONTEND_WORD_EDITOR_DESIGN_GUIDE.md §"Error states" on a 5xx:
// "Frontend error modal emas, qisqa toast ko'rsatsin va console/network log
// saqlasin" — the toast is the caller's job, the durable trace is this. Kept
// here rather than inline `console.error` calls so every surface logs the
// same shape (status + server detail + raw body) for support to chase.
export function logApiError(scope: string, e: unknown): void {
  if (e instanceof ApiError) {
    console.error("[lexgo]", scope, { status: e.status, detail: e.detail, code: e.code, data: e.data });
    return;
  }
  console.error("[lexgo]", scope, e);
}

// Seconds to wait before retrying: the server's Retry-After / retry field,
// else a number of minutes/seconds stated in the message, else `fallback`.
// Capped at 24h (the daily OTP quota is the longest wait).
export function retryAfterSec(e: unknown, fallback: number): number {
  let sec = fallback;
  if (e instanceof ApiError) {
    const d = e.detail || "";
    const min = /(\d+)\s*(daqiqa|minut|мин|min)/i.exec(d);
    const s = /(\d+)\s*(soniya|sekund|сек|sec)/i.exec(d);
    if (e.retryAfter && e.retryAfter > 0) sec = e.retryAfter;
    else if (min && parseInt(min[1], 10) > 0) sec = parseInt(min[1], 10) * 60;
    else if (s && parseInt(s[1], 10) > 0) sec = parseInt(s[1], 10);
  }
  return Math.min(Math.max(0, Math.ceil(sec)), 86400);
}

// True when an OTP was rejected because it expired or a newer code replaced
// it (410, or wording that only says that) rather than because it was wrong.
// A combined "wrong or expired" message counts as a wrong code, so the form
// stays usable and the server decides on the next attempt.
export function isOtpExpired(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.status === 410) return true;
  const d = e.detail || "";
  // "xato" (wrong) but not "xatolik" (a generic "error").
  if (/noto.?g.?ri|xato(?!lik)|wrong|invalid|incorrect|неверн|неправил/i.test(d)) return false;
  return /expir|supersed|muddat|eskir|истек|истёк|устарел/i.test(d);
}

// True when a demo-only endpoint is missing because DEMO_MODE is off in
// production (the route isn't registered → bare 404, or it answers
// "Demo endpoint yopiq"). A 404 with any other detail is a real "not found".
// Callers use it to show a "not available yet" message instead of a raw error.
export function isDemoUnavailable(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 404) return false;
  const d = (e.detail || "").trim();
  return !d || /^not found$/i.test(d) || /demo|yopiq/i.test(d);
}

// True when a payment/identity provider is not configured yet (HTTP 503).
export function isProviderUnavailable(e: unknown): boolean {
  return e instanceof ApiError && e.status === 503;
}

// True when the backend itself is unreachable (dev/preview against a LAN IP).
// Callers use this to fall back to local mock data gracefully.
export function isOffline(e: unknown): boolean {
  if (e instanceof ApiError) return e.status === 502 || e.status === 0;
  return true; // network / fetch throw
}

// Epoch ms from a server time value, NaN when unusable. Numbers below 1e12 are
// epoch seconds. Naive ISO strings (Python UTC, no zone) are read as UTC, and
// microseconds are trimmed so every browser parses them.
export function parseServerTime(v: unknown): number {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return NaN;
    return v < 1e12 ? v * 1000 : v;
  }
  if (typeof v !== "string") return NaN;
  let s = v.trim();
  if (!s) return NaN;
  if (/^\d+(\.\d+)?$/.test(s)) return parseServerTime(parseFloat(s));
  if (/^\d{4}-\d{2}-\d{2}[ T]\d/.test(s)) {
    s = s.replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
    if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(s)) s += "Z";
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
}

const RETRY_SEC_KEYS = ["retry_after", "retry_after_seconds", "cooldown_seconds", "wait_seconds", "seconds_left", "lock_seconds"];
const RETRY_AT_KEYS = ["retry_at", "blocked_until", "locked_until", "available_at"];

function retryHint(header: string | null, sources: Dict[]): number | undefined {
  const now = Date.now();
  const h = (header || "").trim();
  if (/^\d+$/.test(h)) {
    const n = parseInt(h, 10);
    if (n > 0) return n;
  } else if (h) {
    const at = Date.parse(h);
    if (Number.isFinite(at) && at > now) return Math.ceil((at - now) / 1000);
  }
  for (const k of RETRY_SEC_KEYS) {
    for (const src of sources) {
      const v = src[k];
      const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()) ? parseFloat(v) : NaN;
      if (n > 0) return Math.ceil(n);
    }
  }
  for (const k of RETRY_AT_KEYS) {
    for (const src of sources) {
      const at = parseServerTime(src[k]);
      if (at > now) return Math.ceil((at - now) / 1000);
    }
  }
  return undefined;
}

// Field errors from a FastAPI body: 422 `detail[]` items ({loc, msg}) keyed by
// the last loc segment, or — for an object detail without a message — its
// scalar fields as strings.
function fieldErrorsOf(j: Dict): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(j.detail)) {
    for (const item of j.detail) {
      if (!item || typeof item !== "object") continue;
      const it = item as Dict;
      const loc = Array.isArray(it.loc) ? it.loc : [];
      const key = loc.length ? String(loc[loc.length - 1]) : "";
      const msg = typeof it.msg === "string" ? it.msg : "";
      if (key && msg && !out[key]) out[key] = msg;
    }
  } else if (j.detail && typeof j.detail === "object") {
    const dd = j.detail as Dict;
    if (typeof dd.message !== "string") {
      for (const [k, v] of Object.entries(dd)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = String(v);
      }
    }
  }
  return out;
}

type RoleDeniedHandler = (d: RoleDenied) => void;
let roleDeniedHandler: RoleDeniedHandler | null = null;
export function setRoleDeniedHandler(fn: RoleDeniedHandler | null): void {
  roleDeniedHandler = fn;
}
// Any other 403 (an action the account may no longer do): lib/auth.tsx
// registers a handler that re-reads the session's roles/permissions, so every
// screen gated with can() drops the action, and says so once.
type ForbiddenHandler = (code: string) => void;
// "myid_verification_required" (403 or 409): the action waits for this
// person's MyID check. lib/auth.tsx re-reads who the account is; nothing is
// sent again by itself.
export const MYID_REQUIRED = "myid_verification_required";
let myIdRequiredHandler: (() => void) | null = null;
export function setMyIdRequiredHandler(fn: (() => void) | null): void {
  myIdRequiredHandler = fn;
}
let forbiddenHandler: ForbiddenHandler | null = null;
export function setForbiddenHandler(fn: ForbiddenHandler | null): void {
  forbiddenHandler = fn;
}
// An account waiting for deletion (contract 2026-12-01 §5): every route but
// the deletion status answers account_deletion_pending. components/account/
// DeletionPendingHost.tsx registers the handler that opens the status screen.
export const DELETION_PENDING = "account_deletion_pending";
type DeletionPendingHandler = () => void;
let deletionPendingHandler: DeletionPendingHandler | null = null;
export function setDeletionPendingHandler(fn: DeletionPendingHandler | null): void {
  deletionPendingHandler = fn;
}
// A closed account (handoff 2026-12-06 §14.5-14.6): after the deletion
// window the login and every token answer 403 "Account status:
// closed_retained". lib/auth.tsx signs out and says why.
const CLOSED = /account status:\s*closed_retained/i;
export const isAccountClosed = (e: unknown): boolean => e instanceof ApiError && e.status === 403 && CLOSED.test(e.detail ?? "");
type AccountClosedHandler = () => void;
let accountClosedHandler: AccountClosedHandler | null = null;
export function setAccountClosedHandler(fn: AccountClosedHandler | null): void {
  accountClosedHandler = fn;
}
export const isRoleDenied = (e: unknown): boolean => e instanceof ApiError && e.status === 403 && e.code === "role_page_access_denied";

// Build an ApiError from a failed response. detail = a string `detail`, else
// `detail.message`, else a top-level `message`/`error` (FastAPI 422 arrays give
// fieldErrors instead; the proxy's own "backend_unreachable" is not a message).
export async function toApiError(res: Response): Promise<ApiError> {
  let j: Dict = {};
  try {
    const t = await res.text();
    if (t) {
      const parsed: unknown = JSON.parse(t);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) j = parsed as Dict;
    }
  } catch {
    /* non-JSON error body */
  }
  const dd = j.detail && typeof j.detail === "object" && !Array.isArray(j.detail) ? (j.detail as Dict) : {};
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  const err = text(j.error);
  const detail =
    text(j.detail) ?? text(dd.message) ?? text(j.message) ?? (err && err !== "backend_unreachable" ? err : undefined);
  // A plain string detail that is itself a code ("rule_title_exists") is
  // the code too, so `e.code` reads the same for both shapes.
  const code = text(dd.code) ?? (typeof j.detail === "string" ? codeOfText(j.detail) || undefined : undefined);
  // One place for every request: a dedicated API of a page the role lost
  // (LEXGO_ROLE_NAVIGATION_FRONTEND_2026_11_02.md) hands over to the role
  // navigation host, which refetches the policy and leaves the page.
  const denied = roleDeniedOf(res.status, j);
  if (denied && roleDeniedHandler) {
    try {
      roleDeniedHandler(denied);
    } catch {
      /* the caller still gets its ApiError */
    }
  }
  if (code === DELETION_PENDING && deletionPendingHandler) {
    try {
      deletionPendingHandler();
    } catch {
      /* the caller still gets its ApiError */
    }
  }
  if (code === MYID_REQUIRED && myIdRequiredHandler) {
    try {
      myIdRequiredHandler();
    } catch {
      /* the caller still gets its ApiError */
    }
  }
  const closed = res.status === 403 && !!detail && CLOSED.test(detail);
  if (closed && accountClosedHandler) {
    try {
      accountClosedHandler();
    } catch {
      /* the caller still gets its ApiError */
    }
  }
  if (res.status === 403 && !denied && !closed && code !== DELETION_PENDING && code !== MYID_REQUIRED && forbiddenHandler) {
    try {
      forbiddenHandler(code ?? "");
    } catch {
      /* the caller still gets its ApiError */
    }
  }
  return new ApiError(res.status, detail, retryHint(res.headers.get("retry-after"), [dd, j]), {
    data: j,
    code,
    fieldErrors: fieldErrorsOf(j),
  });
}

// Access-token refresh. lib/auth.tsx registers the handler (kept out of this
// module to avoid an import cycle); concurrent 401s of the same account share
// one refresh. `owner` identifies the signed-in account a request was sent for
// (read next to the token), so a refresh never hands back — and http() never
// replays with — another account's token.
type RefreshHandler = (failedToken: string, owner: string) => Promise<string | null>;
let refreshHandler: RefreshHandler | null = null;
const refreshing = new Map<string, Promise<string | null>>();
export function setRefreshHandler(fn: RefreshHandler | null): void {
  refreshHandler = fn;
}
// The account the stored session belongs to: its id, else its phone ('' when
// there is none). Read straight from lib/auth.tsx's "lexgo_session" entry at
// send time, so it is right from the very first request, before
// AuthProvider's effects have run.
const SESSION_KEY = "lexgo_session";
export function currentTokenOwner(): string {
  if (typeof window === "undefined") return "";
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const s: unknown = raw ? JSON.parse(raw) : null;
    if (!s || typeof s !== "object") return "";
    const { id, phone } = s as { id?: unknown; phone?: unknown };
    return (typeof id === "string" && id) || (typeof phone === "string" && phone) || "";
  } catch {
    return "";
  }
}
export function refreshAccessToken(
  failedToken = getToken() ?? "",
  owner = currentTokenOwner(),
): Promise<string | null> {
  if (!refreshHandler) return Promise.resolve(null);
  let p = refreshing.get(owner);
  if (!p) {
    p = refreshHandler(failedToken, owner).finally(() => {
      refreshing.delete(owner);
    });
    refreshing.set(owner, p);
  }
  return p;
}
// 2FA step-up (backend 99dea58, handoff 2026-12-06 §17.2 item 1): an
// action that needs a fresh second factor answers 428
// {detail:{code:"step_up_required", max_age_seconds:900}}. A UI host
// (components/auth/StepUpHost.tsx) registers a handler that asks the person
// for a code and returns the new access token, or null when they gave up;
// http() then replays the original request ONCE with it. Concurrent 428s
// share one prompt. Never applied to the step-up/login endpoints themselves.
type StepUpHandler = (detail: Record<string, unknown>) => Promise<string | null>;
let stepUpHandler: StepUpHandler | null = null;
let stepUpRunning: Promise<string | null> | null = null;
export function setStepUpHandler(fn: StepUpHandler | null): void {
  stepUpHandler = fn;
}
const NO_STEP_UP = /^\/auth\/(step-up|login|refresh|logout|register)/;
export function isStepUpRequired(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 428) return false;
  const d = e.data.detail;
  return !!d && typeof d === "object" && !Array.isArray(d) && (d as Dict).code === "step_up_required";
}
async function stepUpDetail(res: Response): Promise<Record<string, unknown> | null> {
  if (res.status !== 428) return null;
  try {
    const j: unknown = await res.clone().json();
    const d = j && typeof j === "object" ? (j as Dict).detail : null;
    return d && typeof d === "object" && !Array.isArray(d) && (d as Dict).code === "step_up_required" ? (d as Dict) : null;
  } catch {
    return null;
  }
}
function runStepUp(detail: Record<string, unknown>): Promise<string | null> {
  if (!stepUpHandler) return Promise.resolve(null);
  if (!stepUpRunning) {
    stepUpRunning = stepUpHandler(detail).finally(() => {
      stepUpRunning = null;
    });
  }
  return stepUpRunning;
}

// Never replay these on a 401: auth endpoints, and anything that submits a
// code — a wrong-code 401 sent twice would burn two of the three attempts.
// The TH AI Agent intake callback (contract 2026-12-21) dials a real phone:
// after a lost session it is re-read, never replayed.
const NO_REFRESH = /^\/(auth\/(login|refresh|register|password|logout|2fa)|identity\/verify|agent\/assistant\/intake\/[^/]+\/call$)/;
// TH AI Agent decisions and call actions are never replayed after a silent
// token refresh: a 401 surfaces, the user signs in again and the panel reads
// the authoritative state before any new decision (guide 2026-12-21).
const NO_REFRESH_WRITE = /^\/agent\/(assistant\/(cases\/[^/]+\/(interview|intake)|intake\/[^/]+(\/app-call)?)|approvals\/[^/]+\/decision|outreach\/calls\/[^/]+\/decline)$/;
export function noRefreshOn(path: string, method = "GET"): boolean {
  return NO_REFRESH.test(path) || (method.toUpperCase() !== "GET" && NO_REFRESH_WRITE.test(path.split("?")[0]));
}

export async function http<T = unknown>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const block = contactBlockOf(path, init);
  if (block) {
    throw new ApiError(422, block.message, undefined, {
      code: "platform_contact_blocked",
      data: { detail: { code: "platform_contact_blocked", message: block.message, kinds: block.kinds } },
    });
  }
  const res = await authedFetch(path, init, "application/json");
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    if (init?.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw new ApiError(0, "aborted");
    throw new ApiError(0, "network_error");
  }
  return (text ? JSON.parse(text) : null) as T;
}

// A streaming answer (Server-Sent Events): the open Response, with the same
// bearer token, refresh, two-factor step-up and ApiError for a non-2xx status
// as http(). The caller reads res.body (lib/sse.ts).
export async function httpStream(path: string, init?: RequestInit): Promise<Response> {
  const block = contactBlockOf(path, init);
  if (block) {
    throw new ApiError(422, block.message, undefined, {
      code: "platform_contact_blocked",
      data: { detail: { code: "platform_contact_blocked", message: block.message, kinds: block.kinds } },
    });
  }
  return authedFetch(path, init, "text/event-stream");
}

// The same JSON call, plus the response headers (e.g. X-Guest-Token).
export async function httpWithHeaders<T = unknown>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T; headers: Headers }> {
  const res = await authedFetch(path, init, "application/json");
  let text: string;
  try {
    text = await res.text();
  } catch (err) {
    if (init?.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw new ApiError(0, "aborted");
    throw new ApiError(0, "network_error");
  }
  return { data: (text ? JSON.parse(text) : null) as T, headers: res.headers };
}

// Binary download (PDF etc.) with the same bearer token and one-time refresh.
export async function httpBlob(path: string, init?: RequestInit): Promise<Blob> {
  const res = await authedFetch(path, init, "*/*");
  return res.blob();
}

// The same, plus the file name the server gave in Content-Disposition
// (filename*=UTF-8''… first, then filename="…"); '' when it gave none.
export async function httpBlobNamed(path: string, init?: RequestInit): Promise<{ blob: Blob; name: string }> {
  const res = await authedFetch(path, init, "*/*");
  const disp = res.headers.get("content-disposition") || "";
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disp);
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disp);
  let name = "";
  try {
    name = star ? decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")) : plain ? plain[1].trim() : "";
  } catch {
    name = plain ? plain[1].trim() : "";
  }
  return { blob: await res.blob(), name };
}

async function authedFetch(path: string, init: RequestInit | undefined, accept: string): Promise<Response> {
  const send = async (token: string | null): Promise<Response> => {
    try {
      return await fetch(`${API_BASE}${path}`, {
        // The backend proxy never forwards Cache-Control (see
        // app/api/backend/[...path]/route.ts), so the browser's default fetch
        // cache can otherwise serve a stale GET right after a write (e.g. an
        // admin edit re-opened shows the pre-edit value). Every call here is
        // live application data — never cache it.
        cache: "no-store",
        ...init,
        headers: {
          Accept: accept,
          // Multipart / binary bodies set their own Content-Type (with boundary).
          ...(init?.body && !(typeof FormData !== "undefined" && init.body instanceof FormData) && !(typeof Blob !== "undefined" && init.body instanceof Blob)
            ? { "Content-Type": "application/json" }
            : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(init?.headers || {}),
        },
      });
    } catch (err) {
      if (init?.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) throw new ApiError(0, "aborted");
      throw new ApiError(0, "network_error");
    }
  };
  const token = getToken();
  const owner = token ? currentTokenOwner() : "";
  let res = await send(token);
  // Expired access token → refresh once and replay. Tokenless 401s (guest AI
  // limit) never refresh.
  if (res.status === 401 && token && !noRefreshOn(path, init?.method)) {
    const fresh = await refreshAccessToken(token, owner);
    if (fresh && fresh !== token) res = await send(fresh);
  }
  if (res.status === 428 && stepUpHandler && !NO_STEP_UP.test(path)) {
    const detail = await stepUpDetail(res);
    if (detail) {
      const fresh = await runStepUp(detail);
      // One replay only: a second 428 is shown as the error it is, and the
      // person starts again from the button (the handoff's "do not loop").
      if (fresh) res = await send(fresh);
    }
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

// A multipart upload whose progress can be shown (fetch reports none):
// XMLHttpRequest with the same bearer token, the same single refresh on a
// 401 and the same ApiError on failure. `onProgress` gets 0…1.
export async function httpUpload<T = unknown>(path: string, form: FormData, opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<T> {
  type Answer = { status: number; text: string; retryAfter: string | null };
  const send = (token: string | null) =>
    new Promise<Answer>((resolve, reject) => {
      if (opts.signal?.aborted) return reject(new ApiError(0, "aborted"));
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}${path}`);
      xhr.setRequestHeader("Accept", "application/json");
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) opts.onProgress?.(Math.min(1, e.loaded / e.total));
      };
      const stop = () => xhr.abort();
      opts.signal?.addEventListener("abort", stop, { once: true });
      const done = () => opts.signal?.removeEventListener("abort", stop);
      xhr.onload = () => {
        done();
        resolve({ status: xhr.status, text: xhr.responseText, retryAfter: xhr.getResponseHeader("retry-after") });
      };
      xhr.onerror = () => {
        done();
        reject(new ApiError(0, "network_error"));
      };
      xhr.onabort = () => {
        done();
        reject(new ApiError(0, "aborted"));
      };
      xhr.send(form);
    });
  const token = getToken();
  const owner = token ? currentTokenOwner() : "";
  let res = await send(token);
  if (res.status === 401 && token) {
    const fresh = await refreshAccessToken(token, owner);
    if (fresh && fresh !== token) res = await send(fresh);
  }
  if (res.status < 200 || res.status >= 300) {
    const headers: Record<string, string> = res.retryAfter ? { "retry-after": res.retryAfter } : {};
    throw await toApiError(new Response(res.text || null, { status: res.status >= 200 && res.status <= 599 ? res.status : 500, headers }));
  }
  opts.onProgress?.(1);
  return (res.text ? JSON.parse(res.text) : null) as T;
}

export function absUrl(path: string): string {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

// The same-origin proxy (/api/backend) can't upgrade WebSockets, so real-time
// features (secure-chat WS, call join links) must hit the backend directly.
// Resolve the backend origin: an explicit NEXT_PUBLIC_WS_ORIGIN, else an
// absolute API base, else the deployed backend.
export function backendOrigin(scheme: "http" | "ws"): string {
  const explicit = process.env.NEXT_PUBLIC_WS_ORIGIN;
  let origin = explicit
    ? explicit
    : /^https?:\/\//i.test(API_BASE)
      ? API_BASE
      : "https://lexgo.api.cognilabs.org";
  origin = origin.replace(/\/+$/, "");
  return scheme === "ws" ? origin.replace(/^http/i, "ws") : origin.replace(/^ws/i, "http");
}

// Turn a possibly-relative backend URL (e.g. a call join_url) into an absolute
// one pointing at the backend origin.
export function backendUrl(path: string): string {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  return `${backendOrigin("http")}${path.startsWith("/") ? "" : "/"}${path}`;
}

// Small dict helpers shared by normalizers.
export type Dict = Record<string, unknown>;
export const asDict = (v: unknown): Dict =>
  v && typeof v === "object" ? (v as Dict) : {};
export const asStr = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v : v == null ? fallback : String(v);
export const asNum = (v: unknown, fallback = 0): number => {
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : fallback;
};
export const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

// Run a backend fetch, falling back to local mock data when the backend is
// unreachable or errors — keeps the app fully usable before the API is live.
export async function withFallback<T>(
  fetcher: () => Promise<T>,
  fallback: T,
): Promise<T> {
  try {
    const data = await fetcher();
    return data ?? fallback;
  } catch {
    return fallback;
  }
}
