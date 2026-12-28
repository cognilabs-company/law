import { ApiError, errorCode, http, retryAfterSec } from "./http";

export type MyIdConfig = {
  enabled: boolean;
  environment: "dev" | "production";
  // The web check's own environment: `environment` and `enabled` may be
  // about the mobile app.
  web_environment?: "dev" | "production";
  web_enabled: boolean;
  mobile_enabled: boolean;
  consent_version: string;
  redirect_uri: string;
};

export type MyIdSession = {
  id: string;
  state?: string;
  provider_session_id: string;
  provider: "myid";
  platform: "web" | "android" | "ios";
  environment: string;
  status: string;
  expires_at: string;
  auth_url?: string;
  verified?: boolean;
  full_name?: string;
  production_verified?: boolean;
  recover_until?: string | null;
  verified_at?: string | null;
  error_code?: string | null;
};

// Where a session can no longer move: nothing to confirm, nothing to cancel.
export const MYID_TERMINAL = new Set(["verified", "failed", "cancelled", "expired", "review_required"]);
export const isMyIdTerminal = (status: string | undefined) => !!status && MYID_TERMINAL.has(status);

// A result from any environment other than production is a test: it is
// labelled as such and never shown as the production badge.
export const isMyIdTest = (environment: string | undefined) => !!environment && environment !== "production";

// What the user is told when a MyID call fails (§8 of the 2026-12-12 guide).
// Keys live under `myid.errors`; identity values are never echoed back.
export type MyIdErrorKey =
  | "auth"
  | "mismatch"
  | "notFound"
  | "active"
  | "notReady"
  | "identityConflict"
  | "expired"
  | "invalid"
  | "consent"
  | "rateLimited"
  | "provider"
  | "notConfigured"
  | "proxy"
  | "review"
  | "network"
  | "generic";

export function myIdErrorKey(e: unknown): MyIdErrorKey {
  if (!(e instanceof ApiError)) return "network";
  const code = errorCode(e);
  switch (e.status) {
    case 0:
      return "network";
    case 401:
      return "auth";
    case 403:
      return "mismatch";
    case 404:
      return "notFound";
    case 409:
      if (code === "myid_session_already_active") return "active";
      if (code === "myid_result_not_ready") return "notReady";
      if (code === "myid_environment_changed") return "expired";
      if (/identity|linked|subject|account/.test(code)) return "identityConflict";
      return "generic";
    case 410:
      return "expired";
    case 422:
      if (code === "myid_consent_required") return "consent";
      // The return address is a matter of settings, not of what was typed.
      return code === "myid_redirect_uri_not_allowed" ? "notConfigured" : "invalid";
    case 429:
      return "rateLimited";
    case 502:
      return e.data.error === "backend_unreachable" ? "network" : "provider";
    case 503:
      if (code === "myid_not_configured") return "notConfigured";
      if (code === "myid_trusted_client_ip_required") return "proxy";
      if (/review|exchange|uncertain/.test(code)) return "review";
      return "notConfigured";
    default:
      return "generic";
  }
}

export const myIdWebEnvironment = (c: MyIdConfig): string => c.web_environment || c.environment;

// The one address MyID returns to. The check starts on that same site: a
// tab of another one could not read what it kept there. null = not usable.
export function myIdRedirect(uri: string, here: string): { url: URL; elsewhere: boolean } | null {
  try {
    const url = new URL(uri);
    const same = url.origin === here;
    if ((!same && url.protocol !== "https:") || !/^\/(uz|ru|en)\/identity\/myid\/?$/.test(url.pathname) || url.search || url.hash || url.username) return null;
    return { url, elsewhere: !same };
  } catch {
    return null;
  }
}

// Seconds to wait after a 429: the server's Retry-After, else a short
// bounded cooldown.
export const myIdCooldown = (e: unknown) => Math.min(retryAfterSec(e, 30), 3600);

export type MyIdBinding = {
  id: string;
  state: string;
  providerSessionId: string;
  ownerId: string;
  expiresAt: string;
  returnPath: string;
};

export const MYID_BINDING_KEY = "tezkor_myid_web_session";

export function myIdReturnPath(path: string): string {
  // The open tab may come back with the page; nothing else of a query does.
  return /^\/(uz|ru|en)\/portal\/(client|lawyer|advocate)(?:\/[^?#\\]*)?(?:\?tab=[a-z]{1,20})?$/.test(path) ? path : "/uz/portal/client/profile";
}

// The profile section that holds the identity check, for a role's cabinet.
export function myIdProfilePath(locale: string, role?: string): string {
  return `/${locale}/portal/${role === "advocate" || role === "lawyer" ? role : "client"}/profile`;
}

const TTL_MS = 10 * 60_000;
const MAX_TTL_MS = 15 * 60_000;

// How long this tab keeps the check. The server alone decides when it is
// over; `recover_until` (five minutes past the capture window) is its last
// word. A computer whose clock is wrong would read a fresh check as already
// expired or far away, so an impossible time falls back to the capture window.
function bindingExpiry(session: MyIdSession, now = Date.now()): string {
  for (const at of [session.recover_until, session.expires_at]) {
    const ms = Date.parse(at || "");
    if (Number.isFinite(ms) && ms > now && ms <= now + MAX_TTL_MS) return new Date(ms).toISOString();
  }
  return new Date(now + TTL_MS).toISOString();
}

export function forgetMyIdBinding(): void {
  try {
    sessionStorage.removeItem(MYID_BINDING_KEY);
  } catch {}
}

export function readMyIdBinding(ownerId: string, storage: Pick<Storage, "getItem" | "removeItem"> = sessionStorage): MyIdBinding | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(MYID_BINDING_KEY) || "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const d = value as Record<string, unknown>;
    const keys = ["id", "state", "providerSessionId", "ownerId", "expiresAt", "returnPath"] as const;
    if (!keys.every((key) => typeof d[key] === "string" && d[key].length > 0 && d[key].length < 512)) return null;
    const expires = Date.parse(String(d.expiresAt));
    if (d.ownerId !== ownerId || !Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + MAX_TTL_MS) {
      storage.removeItem(MYID_BINDING_KEY);
      return null;
    }
    return { id: String(d.id), state: String(d.state), providerSessionId: String(d.providerSessionId), ownerId, expiresAt: String(d.expiresAt), returnPath: myIdReturnPath(String(d.returnPath)) };
  } catch {
    return null;
  }
}

export function saveMyIdBinding(session: MyIdSession, ownerId: string, returnPath: string): void {
  if (!session.id || !session.state || !session.provider_session_id || !ownerId) throw new Error("myid_session_invalid");
  const binding: MyIdBinding = { id: session.id, state: session.state, providerSessionId: session.provider_session_id, ownerId, expiresAt: bindingExpiry(session), returnPath: myIdReturnPath(returnPath) };
  sessionStorage.setItem(MYID_BINDING_KEY, JSON.stringify(binding));
  if (!readMyIdBinding(ownerId)) throw new Error("myid_session_invalid");
}

export function myIdLaunchUrl(session: MyIdSession): string {
  if (session.environment !== "dev" && session.environment !== "production") throw new Error("myid_environment_invalid");
  const url = new URL(session.auth_url || "");
  const host = session.environment === "production" ? "web.myid.uz" : "web.devmyid.uz";
  if (url.protocol !== "https:" || url.hostname !== host || url.port || url.username || url.password || url.pathname !== "/" || url.searchParams.getAll("session_id").length !== 1 || url.searchParams.get("session_id") !== session.provider_session_id) throw new Error("myid_url_invalid");
  return url.href;
}

export type MyIdCallback = { code: string; providerSessionId: string; rejected: boolean; invalid: boolean };

export function parseMyIdCallback(search: string): MyIdCallback {
  const params = new URLSearchParams(search);
  const single = (key: string) => params.getAll(key).length <= 1;
  const code = params.get("auth_code") || "";
  const providerSessionId = params.get("session_id") || "";
  const invalid = !["auth_code", "session_id", "reason_code"].every(single) || code.length > 4096 || providerSessionId.length > 128;
  return { code: invalid ? "" : code, providerSessionId: invalid ? "" : providerSessionId, rejected: params.has("reason_code"), invalid };
}

// A server that never answers ends as "no connection", not as an endless wait.
const within = (ms: number) => (typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined);
const READ_MS = 20_000;
const WRITE_MS = 60_000;

export const getMyIdConfig = () => http<MyIdConfig>("/identity/config", { cache: "no-store", headers: { "X-Client-Platform": "web" }, signal: within(READ_MS) });

export function startMyIdSession(input: { consentVersion: string; locale: string; pinfl?: string; passData?: string; isResident?: boolean; birthDate: string; redirectUri: string }): Promise<MyIdSession> {
  return http<MyIdSession>("/identity/sessions", {
    method: "POST",
    signal: within(WRITE_MS),
    body: JSON.stringify({ platform: "web", consent: true, consent_version: input.consentVersion, locale: input.locale, pinfl: input.pinfl, pass_data: input.passData, is_resident: input.isResident ?? true, birth_date: input.birthDate, redirect_uri: input.redirectUri }),
  });
}

export const getMyIdSession = (id: string) => http<MyIdSession>(`/identity/sessions/${encodeURIComponent(id)}`, { cache: "no-store", signal: within(READ_MS) });

export const completeMyIdSession = (id: string, state: string, code: string) => http<MyIdSession>(`/identity/sessions/${encodeURIComponent(id)}/complete`, { method: "POST", signal: within(WRITE_MS), body: JSON.stringify({ state, code }) });

export const cancelMyIdSession = (id: string, state: string) => http<MyIdSession>(`/identity/sessions/${encodeURIComponent(id)}/cancel`, { method: "POST", signal: within(READ_MS), body: JSON.stringify({ state }) });
