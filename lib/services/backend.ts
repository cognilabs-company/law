// Typed client for the Tezkor Himoya backend contract (FRONTEND_API.md / MOBILE_API.md).
import { personName } from "@/lib/labels";
import { verifiedAdvocateYears } from "./tenure";
// Every function talks to the same-origin proxy with the bearer token attached.
// UI callers wrap reads in `withFallback(...)` so the app keeps working on local
// mock data until the backend is reachable.
import { http, httpBlob, httpBlobNamed, asDict, asStr, asNum, asArr, API_BASE, ApiError, absUrl, errDetail, errorCode, backendOrigin, backendUrl, isRouteMissing, parseServerTime, toApiError, type Dict } from "@/lib/http";
import { LEGAL_LANG_REFUSED, type LegalLang } from "@/lib/legal";
import { cleanDocTitle, cleanDocText } from "@/lib/docTitle";
import { mimeFromName } from "@/lib/download";
import { sellerTrustOf, type RatingStatus } from "./trust";
import { gatedPhone, phoneGateOf } from "./clientPhone";
import { getToken } from "@/lib/client";
import { track } from "@/lib/productAnalytics";
import type { ProfessionalProfile } from "@/lib/types";
import { DEFAULT_OTP_DELIVERY, otpDeliveryOf, type OtpDeliveryMethod } from "@/lib/otpDelivery";
export { DEFAULT_OTP_DELIVERY, OTP_DELIVERY_METHODS, otpDeliveryOf, type OtpDeliveryMethod } from "@/lib/otpDelivery";
import { uzs, uzsOpt, fmtUzs } from "@/lib/money";
import { attributionDetails } from "@/lib/attribution";
import { applyCategoryOverrides, categoryOverridesFrom, sellablePlans } from "@/lib/catalogOverlay";
import { stripContacts } from "@/lib/contactGuard";
import { clickPaymentOf, type ClickPayment } from "./clickCheckout";
import { deviceIdentity } from "@/lib/device";
import { identityOf, type Identity } from "@/lib/identity";
import { BILLING_PERIODS, type BillingPeriod } from "@/lib/planPrice";
import { planUsageChanged } from "@/lib/planUsage";
import { normDirectionPath, type DirectionStep } from "./urgentDirections";

// ── Auth ──────────────────────────────────────────────────────────
export type BackendRole =
  | "client"
  | "yurist"
  | "advokat"
  | "advokat_tashkiloti"
  | "admin"
  | "manager"
  | "call_center"
  | "sales";
export type AuthUser = {
  id: string;
  lexgoId: string;
  accountStatus: string;
  role: BackendRole;
  name: string;
  middleName: string;
  phone: string;
  roles: string[];
  permissions: string[];
  twoFactorEnabled: boolean;
  twoFactorMethod: string; // "" | "telegram" | "sms" | "totp"
  // Raw primary role as the backend sent it ('' when absent). `role` above
  // falls back to "client" for unknown values; RBAC needs the real one.
  primaryRole: string;
  // Backend flag: 2FA is mandatory for this account (staff/seller roles).
  twoFactorRequired: boolean;
  // Only the primary superadmin may change the Superadvokat status (gaps closed §16).
  canSetSuperadvokat: boolean;
  // /auth/me is_primary_superadmin: gates the mobile test monitoring section.
  isPrimarySuperadmin: boolean;
  telegramLinked?: boolean; // undefined = /auth/me doesn't expose it
  // Legal consents the server reports as accepted ([] today: /auth/me has no
  // such field yet). Seeds lib/consents.ts as already-synced records.
  acceptedConsents?: AcceptedConsentRef[];
  // The MyID flags; null when this answer did not carry them.
  identity: Identity | null;
};
export type AcceptedConsentRef = { id: string; slug: string; version: string };
export type AuthResult = { token: string; refreshToken: string; user: AuthUser };

const ROLE_SET: BackendRole[] = [
  "client", "yurist", "advokat", "advokat_tashkiloti", "admin", "manager", "call_center", "sales",
];
// Telegram link state (T0-15). /auth/me may expose telegram_chat_id or a
// boolean flag; undefined when it exposes neither, so the UI can tell
// "not linked" from "unknown".
function telegramLinkedOf(d: Dict): boolean | undefined {
  for (const k of ["telegram_linked", "is_telegram_linked", "telegram_connected"]) {
    if (typeof d[k] === "boolean") return d[k] as boolean;
  }
  if ("telegram_chat_id" in d) return asStr(d.telegram_chat_id).trim() !== "";
  const tg = asDict(d.telegram);
  if (typeof tg.linked === "boolean") return tg.linked;
  if ("chat_id" in tg) return asStr(tg.chat_id).trim() !== "";
  return undefined;
}
function normUser(v: unknown): AuthUser {
  const d = asDict(v);
  const rawRole = asStr(d.role).toLowerCase();
  const tf = asDict(d.two_factor);
  return {
    id: asStr(d.id ?? d.user_id),
    lexgoId: asStr(d.lexgo_id ?? d.lexgoId),
    accountStatus: asStr(d.account_status ?? d.status, "active"),
    role: ROLE_SET.includes(rawRole as BackendRole) ? (rawRole as BackendRole) : "client",
    name: asStr(d.name),
    middleName: asStr(d.middle_name),
    phone: asStr(d.phone),
    roles: asArr(d.roles).map((r) => asStr(r)),
    permissions: asArr(d.permissions).map((p) => asStr(p)),
    twoFactorEnabled: Boolean(d.two_factor_enabled ?? d.twofa_enabled ?? tf.enabled),
    twoFactorMethod: asStr(d.two_factor_method ?? tf.method).toLowerCase(),
    primaryRole: rawRole,
    twoFactorRequired: Boolean(d.two_factor_required ?? d.two_factor_mandatory ?? tf.required ?? tf.mandatory),
    canSetSuperadvokat: d.can_set_superadvokat === true,
    isPrimarySuperadmin: d.is_primary_superadmin === true,
    telegramLinked: telegramLinkedOf(d),
    acceptedConsents: acceptedConsentsOf(d),
    identity: "identity_verified" in d || "myid_action" in d ? identityOf(d) : null,
  };
}
// Forward-compatible: accepted_consents / user_consents / consents as an array
// of ids or {consent_id|document_id|id, slug, version}. Anything else → [].
function acceptedConsentsOf(d: Dict): AcceptedConsentRef[] {
  return asArr(d.accepted_consents ?? d.user_consents ?? d.consents)
    .map((v) => {
      if (typeof v === "string" || typeof v === "number") return { id: String(v), slug: "", version: "" };
      const c = asDict(v);
      return {
        id: asStr(c.consent_id ?? c.consent_document_id ?? c.document_id ?? c.id),
        slug: asStr(c.slug).trim().toLowerCase(),
        version: asStr(c.version),
      };
    })
    .filter((c) => c.id);
}

function normAuth(v: unknown): AuthResult {
  const d = asDict(v);
  return {
    token: asStr(d.access_token ?? d.token),
    refreshToken: asStr(d.refresh_token ?? d.refreshToken),
    user: normUser(d.user ?? d),
  };
}

// ── Sessions, refresh, logout ─────────────────────────────────────
export async function apiRefresh(refreshToken: string): Promise<{ token: string; refreshToken: string }> {
  const d = asDict(await http("/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }));
  return { token: asStr(d.access_token ?? d.token), refreshToken: asStr(d.refresh_token ?? refreshToken) };
}
// Sending the refresh token revokes that refresh session server-side (the
// sessions list stays accurate), not just the access token. Best-effort: never
// throws and never touches storage. Only the tokens captured at logout are
// sent (raw fetch, so a newer login's stored bearer is never attached). The
// backend rejects an expired bearer with 401 before it reads refresh_token, so
// on 401 refresh once with the captured refresh token and retry once.
export async function apiLogout(refreshToken?: string, accessToken?: string): Promise<void> {
  if (!refreshToken && !accessToken) return;
  const post = (bearer: string | undefined, rt: string | undefined) =>
    fetch(`${API_BASE}/auth/logout`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify(rt ? { refresh_token: rt } : {}),
    });
  try {
    const res = await post(accessToken, refreshToken);
    if (res.status !== 401 || !refreshToken) return;
    const fresh = await apiRefresh(refreshToken).catch(() => null);
    // No fresh bearer (session already inactive, or offline) → the backend
    // also accepts a bearer-less logout keyed by refresh_token.
    await post(fresh?.token || undefined, fresh?.refreshToken || refreshToken);
  } catch {
    /* offline — nothing more to do */
  }
}
// One row per device (contract 2026-12-01 §2): `id` is the representative
// session whose DELETE revokes the whole device. deviceName is what the UI
// shows; the IP is secondary and never the identity. identitySource
// "session_family" = an old session without a device id.
// current: undefined when the row carries no "this device" flag at all.
export type UserSession = {
  id: string;
  deviceName: string;
  deviceLabel: string;
  ip: string;
  status: string;
  lastUsedAt: string;
  expiresAt: string;
  current?: boolean;
  sessionCount: number;
  identitySource: string;
};
export async function listSessions(): Promise<UserSession[]> {
  return listFrom(await http("/auth/sessions"), "items", "data", "sessions").map((x) => {
    const d = asDict(x);
    const cur = d.current ?? d.is_current ?? d.this_device ?? d.is_this_device;
    const label = asStr(d.device_label ?? d.device) || "";
    return {
      id: asStr(d.id),
      deviceName: asStr(d.device_name) || label,
      deviceLabel: label,
      ip: asStr(d.ip ?? d.ip_address),
      status: asStr(d.status, "active"),
      lastUsedAt: asStr(d.last_used_at ?? d.last_active),
      expiresAt: asStr(d.expires_at),
      current: cur == null ? undefined : Boolean(cur),
      sessionCount: Math.max(1, asNum(d.session_count, 1)),
      identitySource: asStr(d.identity_source),
    };
  });
}
export async function revokeSession(id: string): Promise<void> {
  await http(`/auth/sessions/${id}`, { method: "DELETE" });
}

// ── OTP challenges ────────────────────────────────────────────────
// Every OTP issue (register/start, password/forgot, 2fa/start, login 428)
// returns a verification id plus an expiry — never the code itself. SMS codes
// live 2 minutes, and a new issue supersedes the previous code, so callers
// always switch to the newest verification id.
export const OTP_TTL_MS = 2 * 60 * 1000;
const OTP_MAX_MS = 10 * 60 * 1000;

// expiresAt is epoch ms on the client clock; 0 = no expiry known.
// deliveryMethod: the channel the backend says it used ('' when it does not
// say). resendInSec: a resend wait the backend states for this code (0 = none
// stated; the shared 60s cooldown still applies).
export type OtpChallenge = {
  verificationId: string;
  phone: string;
  expiresAt: number;
  message: string;
  deliveryMethod: OtpDeliveryMethod | "";
  resendInSec: number;
};

// Server expiry → client deadline. Only a sane remaining time (0-60 min) is
// trusted, capped at `maxMs` so a skewed clock or naive-UTC timestamp can't
// show a longer timer than the documented TTL; otherwise `fallbackMs` (0 = none).
function otpExpiresAt(d: Dict, fallbackMs: number, maxMs: number): number {
  const now = Date.now();
  let at = parseServerTime(d.expires_at ?? d.expiresAt);
  if (Number.isNaN(at)) {
    const s = asNum(d.expires_in ?? d.expires_in_seconds ?? d.ttl_seconds, 0);
    if (s > 0) at = now + s * 1000;
  }
  const left = at - now;
  if (left > 0 && left <= 60 * 60 * 1000) return now + Math.min(left, maxMs);
  return fallbackMs ? now + fallbackMs : 0;
}

// `sms` = a code that was sent (2-minute timer fallback); false for TOTP.
function normOtp(v: unknown, sms = true): OtpChallenge {
  const src = asDict(v);
  const idOf = (x: Dict) => x.verification_id ?? x.verificationId ?? x.challenge_id;
  const d =
    [src, asDict(src.verification), asDict(src.data), asDict(src.detail)].find((x) => idOf(x) != null) ?? src;
  return {
    verificationId: asStr(idOf(d)),
    phone: asStr(d.phone ?? src.phone),
    expiresAt: otpExpiresAt(d, sms ? OTP_TTL_MS : 0, sms ? OTP_TTL_MS : OTP_MAX_MS),
    message: [d.message, src.message].find((m): m is string => typeof m === "string") ?? "",
    deliveryMethod: otpDeliveryOf(d.delivery_method ?? src.delivery_method ?? d.method),
    resendInSec: resendWaitOf(d),
  };
}

// A resend wait the backend states for an issued code, in seconds (0 = none).
function resendWaitOf(d: Dict): number {
  const sec = asNum(d.resend_after ?? d.resend_in ?? d.resend_after_seconds ?? d.resend_available_in, 0);
  if (sec > 0) return Math.min(sec, 3600);
  const at = parseServerTime(d.resend_available_at ?? d.next_resend_at);
  const left = Number.isNaN(at) ? 0 : Math.ceil((at - Date.now()) / 1000);
  return left > 0 ? Math.min(left, 3600) : 0;
}

// Telegram bot OTP-delivery link; only https:// or tg:// ever reaches an href.
function tgLink(d: Dict): string {
  const s = asStr(d.telegram_bot_link ?? d.telegram_link ?? d.telegram_url ?? d.bot_link).trim();
  return /^(https:|tg:)\/\//i.test(s) ? s : "";
}

// The documents each role accepts at sign-up (registration contract,
// 26 December 2026): GET /auth/register/consents, for the chosen
// role. A list of its own, apart from the public legal catalogue
// (GET /legal/consents), which still serves the other features.
export type RegistrationRole = "client" | "advokat" | "yurist" | "advokat_tashkiloti";
export type RegistrationDoc = {
  id: string;
  slug: string;
  title: string;
  body: string;
  version: string;
  language: string;
  requestedLanguage: string;
  // The asked language isn't published: this is the text in `language`.
  fallback: boolean;
};
export type RegistrationConsentRef = { documentId: string; version: string };
const REGISTRATION_SLUGS: Record<RegistrationRole, readonly string[]> = {
  client: ["registration_client_offer", "registration_privacy"],
  advokat: ["registration_advocate_agreement", "registration_advocate_standards", "registration_privacy"],
  yurist: ["user_offer"],
  advokat_tashkiloti: ["user_offer"],
};
// The server's order is kept. The role's own set must be there in full, each
// with an id, a version, a title and a text; anything less is an error, never
// a shorter list. A further document the server requires of the role is
// listed too: the server refuses a sign-up that leaves one out.
export function normRegistrationDocs(data: unknown, role: RegistrationRole, lang: LegalLang): RegistrationDoc[] {
  const docs = asArr(data).map((x): RegistrationDoc => {
    const d = asDict(x);
    const language = asStr(d.language).trim().toLowerCase() || "uz";
    const requestedLanguage = asStr(d.requested_language).trim().toLowerCase() || lang;
    return {
      id: asStr(d.id),
      slug: asStr(d.slug),
      title: asStr(d.title).trim(),
      body: asStr(d.body),
      version: asStr(d.version),
      language,
      requestedLanguage,
      fallback: d.translation_fallback === true || language !== requestedLanguage,
    };
  });
  const whole = docs.every((d) => d.id && d.slug && d.version && d.title && d.body.trim());
  const full = REGISTRATION_SLUGS[role].every((s) => docs.filter((d) => d.slug === s).length === 1);
  if (!whole || !full || new Set(docs.map((d) => d.id)).size !== docs.length) throw new ApiError(502, "registration_documents_incomplete");
  return docs;
}
export async function listRegistrationDocs(role: RegistrationRole, lang: LegalLang, signal?: AbortSignal): Promise<RegistrationDoc[]> {
  // An advocate's Standards come only when asked for: without the flag the
  // server still answers an older app with two documents.
  const q = new URLSearchParams({ role, ...(role === "advokat" ? { include_standards: "true" } : {}), include_body: "true", lang });
  return normRegistrationDocs(await http(`/auth/register/consents?${q}`, { signal, cache: "no-store" }), role, lang);
}
// The same list without its texts: what a signed-in account has to have
// accepted. The texts are asked for only when something is outstanding.
export async function listRequiredConsents(role: RegistrationRole): Promise<AcceptedConsentRef[]> {
  const q = new URLSearchParams({ role, ...(role === "advokat" ? { include_standards: "true" } : {}), include_body: "false" });
  const docs = asArr(await http(`/auth/register/consents?${q}`, { cache: "no-store" })).map((x) => {
    const d = asDict(x);
    return { id: asStr(d.id), slug: asStr(d.slug), version: asStr(d.version) };
  });
  if (docs.some((d) => !d.id || !d.version) || !REGISTRATION_SLUGS[role].every((s) => docs.some((d) => d.slug === s))) throw new ApiError(502, "registration_documents_incomplete");
  return docs;
}

// Two-step OTP registration. The code arrives by SMS or Telegram and is never
// in the response; we use the explicit /start endpoint.
export type RegisterStartResult = OtpChallenge & { telegramBotLink: string };
export async function registerStart(input: {
  role: BackendRole;
  name: string;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  region?: string;
  referralCode?: string;
  phone: string;
  password: string;
  // The channel the user picked for this and every later code.
  otpDeliveryMethod: OtpDeliveryMethod;
  // Contract 2026-12-21 §3: role-appropriate practice areas, and SOS for
  // advocates only. The caller clears values the role may not hold.
  directions?: string[];
  sos?: boolean;
  // Every document the person ticked, by its id and version. The server
  // sends no code without them.
  consents: readonly RegistrationConsentRef[];
}): Promise<RegisterStartResult> {
  const { firstName, lastName, middleName, region, referralCode, otpDeliveryMethod, directions, sos, consents, ...rest } = input;
  const body = {
    ...rest,
    ...(directions && directions.length ? { directions } : {}),
    ...(typeof sos === "boolean" ? { sos } : {}),
    otp_delivery_method: otpDeliveryMethod,
    ...(region ? { region } : {}),
    ...(referralCode ? { referral_code: referralCode } : {}),
    ...(firstName ? { first_name: firstName } : {}),
    ...(lastName ? { last_name: lastName } : {}),
    ...(middleName ? { middle_name: middleName } : {}),
    ...(input.role === "advokat" ? { include_standards: true } : {}),
    consent_accepted: consents.length > 0,
    accepted_consents: consents.map((c) => ({ document_id: c.documentId, version: c.version })),
  };
  const d = await http("/auth/register/start", { method: "POST", body: JSON.stringify(body) });
  return { ...normOtp(d), telegramBotLink: tgLink(asDict(d)) };
}
// Seller verify now creates the account immediately and returns auth tokens;
// the user comes back with account_status "pending" until an admin approves.
// The pending branch is only used when the backend returns no token at all
// (legacy queue-a-request behavior / offline).
// loginRequired: the account was created but its role needs 2FA at sign-in
// (428, or a two_factor_required flag without tokens) — the user signs in
// through /login, where the 2FA step runs.
export type RegisterVerifyResult =
  | { pending: false; token: string; refreshToken: string; user: AuthUser }
  | { pending: true; requestId: string; status: string; role: string; message: string }
  | { loginRequired: true; message: string };

export async function registerVerify(verificationId: string, code: string): Promise<RegisterVerifyResult> {
  let raw: unknown;
  try {
    raw = await http("/auth/register/verify", {
      method: "POST",
      body: JSON.stringify({ verification_id: verificationId, code, ...deviceIdentity() }),
    });
  } catch (e) {
    if (e instanceof ApiError && e.status === 428) return { loginRequired: true, message: errDetail(e) };
    throw e;
  }
  const d = asDict(raw);
  const token = asStr(d.access_token ?? d.token);
  if (!token && (d.two_factor_required === true || asDict(d.detail).two_factor_required === true)) {
    return { loginRequired: true, message: asStr(d.message) };
  }
  if (!token) {
    return {
      pending: true,
      requestId: asStr(d.request_id),
      status: asStr(d.status, "pending"),
      role: asStr(d.role),
      message: asStr(d.message),
    };
  }
  return {
    pending: false,
    token,
    refreshToken: asStr(d.refresh_token ?? d.refreshToken),
    user: normUser(d.user ?? d),
  };
}

// A 2FA-enabled account — and every staff/seller role, where 2FA is mandatory —
// returns HTTP 428 with the challenge (in `detail` or top level) instead of
// tokens. http() would turn that into an error, so hit the endpoint raw.
// A challenge without verificationId can't be verified; the caller shows its
// message instead of a dead code step.
// method: "totp" = authenticator app; otherwise a code was SENT, and
// `deliveryMethod` (from detail.method) says through which of the user's
// channels — telegram_bot, sms or telegram_gateway. Never assume Telegram.
export type TwoFactorChallenge = OtpChallenge & { twoFactorRequired: true; method: "telegram" | "sms" | "totp" | "" };
export type LoginResult = AuthResult | TwoFactorChallenge;

function normChallenge(v: unknown): TwoFactorChallenge {
  const j = asDict(v);
  const dd = j.detail && typeof j.detail === "object" && !Array.isArray(j.detail) ? asDict(j.detail) : {};
  const raw = asStr(dd.method ?? dd.two_factor_method ?? dd.type ?? j.method ?? j.two_factor_method).toLowerCase();
  const method = /totp|authenticator|app/.test(raw) ? "totp" : /telegram/.test(raw) ? "telegram" : raw ? "sms" : "";
  const o = normOtp(j, method !== "totp");
  // Keep the server's words when there is no usable challenge: non-empty
  // strings only (an object must never render as "[object Object]").
  const text = (x: unknown) => (typeof x === "string" && x.trim() ? x : "");
  return {
    ...o,
    twoFactorRequired: true,
    method,
    message: o.message || text(dd.message) || text(j.detail) || text(j.message) || text(j.error),
  };
}

export async function apiLogin(phone: string, password: string): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      // This browser as one device across logins (contract 2026-12-01 §2).
      body: JSON.stringify({ phone, password, ...deviceIdentity() }),
    });
  } catch {
    throw new ApiError(0, "network_error");
  }
  if (res.status === 428) return normChallenge(await res.json().catch(() => ({})));
  if (!res.ok) throw await toApiError(res);
  const body = asDict(await res.json());
  if (!asStr(body.access_token ?? body.token) && body.two_factor_required === true) return normChallenge(body);
  return normAuth(body);
}

// Second step of a 2FA login: exchange the challenge code for tokens.
export async function loginVerify2fa(verificationId: string, code: string): Promise<AuthResult> {
  return normAuth(
    await http("/auth/login/2fa", { method: "POST", body: JSON.stringify({ verification_id: verificationId, code, ...deviceIdentity() }) }),
  );
}

// Password reset: forgot → verification; reset → set new password. Known and
// unknown phones get the same generic response, so callers must not branch
// on its content (no account enumeration).
export async function forgotPassword(phone: string): Promise<OtpChallenge> {
  return normOtp(await http("/auth/password/forgot", { method: "POST", body: JSON.stringify({ phone }) }));
}
export async function resetPassword(verificationId: string, code: string, password: string): Promise<void> {
  await http("/auth/password/reset", { method: "POST", body: JSON.stringify({ verification_id: verificationId, code, password }) });
}

// ── OTP delivery channel (per user) ───────────────────────────────
// LEXGO_FRONTEND_OTP_DELIVERY_CHANNELS_2026_11_09.md §3-4. The selected
// channel changes only after a code sent THROUGH the new channel is confirmed,
// so the UI never flips the selection locally — it re-reads these settings.
export type OtpDeliveryOption = { method: OtpDeliveryMethod; title: string; available: boolean; requiresVerification: boolean };
export type OtpDeliverySettings = {
  selectedMethod: OtpDeliveryMethod;
  defaultMethod: OtpDeliveryMethod;
  language: string;
  phone: string;
  options: OtpDeliveryOption[];
};
export async function getOtpDelivery(): Promise<OtpDeliverySettings> {
  const d = asDict(await http("/auth/otp-delivery"));
  const options = asArr(d.options)
    .map((x): OtpDeliveryOption | null => {
      const o = asDict(x);
      const method = otpDeliveryOf(o.method);
      if (!method) return null;
      return { method, title: asStr(o.title), available: o.available !== false, requiresVerification: o.requires_verification !== false };
    })
    .filter((o): o is OtpDeliveryOption => !!o);
  // One row per channel, in the backend's order.
  const seen = new Set<string>();
  return {
    selectedMethod: otpDeliveryOf(d.selected_method) || otpDeliveryOf(d.default_method) || DEFAULT_OTP_DELIVERY,
    defaultMethod: otpDeliveryOf(d.default_method) || DEFAULT_OTP_DELIVERY,
    language: asStr(d.language),
    phone: asStr(d.phone),
    options: options.filter((o) => (seen.has(o.method) ? false : (seen.add(o.method), true))),
  };
}
// The UI locale as the backend's message language (uz | uz_latn | uz_cyrl | ru | en).
export function otpLanguageOf(locale: string): "uz_latn" | "ru" | "en" {
  return locale === "ru" ? "ru" : locale === "en" ? "en" : "uz_latn";
}
// Step 1: a code is sent through the NEW channel, proving the user gets it
// there. A user who has not started the Tezkor Himoya bot yet may get its link back
// (as at sign-up), so the dialog can open it.
export async function startOtpDeliveryChange(method: OtpDeliveryMethod, language: string): Promise<OtpChallenge & { telegramBotLink: string }> {
  const d = await http("/auth/otp-delivery/change/start", { method: "POST", body: JSON.stringify({ method, language }) });
  const o = normOtp(d);
  return { ...o, deliveryMethod: o.deliveryMethod || method, telegramBotLink: tgLink(asDict(d)) };
}
// Step 2: the code confirms the channel and makes it the user's selection.
export async function verifyOtpDeliveryChange(verificationId: string, code: string): Promise<void> {
  await http("/auth/otp-delivery/change/verify", { method: "POST", body: JSON.stringify({ verification_id: verificationId, code }) });
}

export async function apiMe(): Promise<AuthUser> {
  return normUser(await http("/auth/me"));
}

// ── Lawyer profiles ───────────────────────────────────────────────
export type BackendLawyer = {
  id: string;
  userId: string;
  name: string;
  phone: string;
  region: string;
  district?: string;
  specializations: string[];
  languages: string[];
  experienceYears: number;
  rating: number;
  reviews: number;
  rated: boolean;
  ratingStatus: RatingStatus;
  ratingLabel: string;
  badgeLabel: string;
  basePrice: number;
  effectivePrice?: number;
  priceCapped?: boolean;
  bio?: string;
  // A seller's license number, education and verification state are the
  // owner's and the verifiers' business only (getMyLawyer, the admin
  // seller list). This is the public shape of a seller, so it does not carry
  // them even when a backend response still includes them — only `verified`
  // and its badge, which are public.
  verified: boolean;
  sellerType: string;
  totalCases: number;
  winsCount: number;
  partialWins: number;
  successRate: number;
  publicId?: string;
  barAssociation?: string;
  organizationName?: string;
  createdAt: string;
  // LEXGO_PROMOTION_CHECKOUT_NAV_AI_UPDATE_2026-09-29.md S2. Only
  // /marketplace/lawyers carries this — measured, /lawyers answers 77 rows
  // with no promotion field at all — so it is optional and absent means
  // "this list does not know", never "not promoted".
  promotion?: PromotionInfo | null;
  promotionBoostScore?: number;
  isSponsored?: boolean;
};
// The seller's own profile, as their cabinet reads it (/seller/me/cabinet):
// the public fields plus what only the owner and the verifiers may see.
export type OwnLawyer = BackendLawyer & { verificationStatus: string; education?: string; licenseNumber?: string };
function normOwnLawyer(v: unknown): OwnLawyer {
  const d = asDict(v);
  return {
    ...normLawyer(v),
    verificationStatus: asStr(d.verification_status),
    education: asStr(d.education) || undefined,
    licenseNumber: asStr(d.license_number) || undefined,
  };
}

// The paid boost on a marketplace listing. Live shape, read 2026-09-29:
// {active, id, package_id, package_title, specialization, days_left,
//  ends_at, boost_score} — two of four sellers promoted, scores 100 and 60.
export type PromotionInfo = {
  active: boolean;
  packageTitle: string;
  specialization: string;
  daysLeft: number;
  endsAt: string;
  boostScore: number;
  serviceId: string;
  serviceTitle: string;
};
function normPromotionInfo(v: unknown): PromotionInfo | null {
  if (v === undefined || v === null) return null;
  const d = asDict(v);
  return {
    active: d.active === true,
    packageTitle: asStr(d.package_title),
    specialization: asStr(d.specialization),
    daysLeft: asNum(d.days_left),
    endsAt: asStr(d.ends_at),
    boostScore: asNum(d.boost_score),
    serviceId: asStr(d.service_id),
    serviceTitle: asStr(d.service_title),
  };
}

export function trustFields(d: Record<string, unknown>) {
  return sellerTrustOf(d, asNum(d.rating), asNum(d.reviews_count ?? d.reviews));
}

function normLawyer(v: unknown): BackendLawyer {
  const d = asDict(v);
  const user = asDict(d.user);
  return {
    id: asStr(d.id ?? d.user_id ?? user.id),
    userId: asStr(d.user_id ?? user.id ?? d.id),
    name: asStr(d.lawyer_name ?? d.name ?? user.name ?? d.full_name),
    phone: asStr(d.phone ?? user.phone),
    region: asStr(d.region),
    district: asStr(d.district) || undefined,
    specializations: asArr(d.specializations).map((s) => asStr(s)),
    languages: asArr(d.languages).map((l) => asStr(l)),
    experienceYears: verifiedAdvocateYears(d) ?? asNum(d.experience_years),
    rating: asNum(d.rating),
    reviews: asNum(d.reviews_count ?? d.reviews),
    ...trustFields(d),
    basePrice: uzs(d, "base_hourly_price"),
    // What the client pays for this provider's service, after the backend's
    // cap (never worked out here), and whether the cap lowered it.
    effectivePrice: uzs(d, "effective_price") || undefined,
    priceCapped: d.price_capped === true,
    bio: asStr(d.bio) || undefined,
    sellerType: asStr(d.seller_type),
    createdAt: asStr(d.created_at),
    totalCases: asNum(d.total_cases),
    winsCount: asNum(d.wins_count),
    partialWins: asNum(d.partial_wins_count),
    successRate: asNum(d.success_rate),
    publicId: asStr(d.public_id) || undefined,
    barAssociation: asStr(d.bar_association) || undefined,
    organizationName: asStr(d.organization_name) || undefined,
    promotion: normPromotionInfo(d.promotion),
    isSponsored: d.is_sponsored === true || asDict(d.promotion).is_sponsored === true,
    promotionBoostScore: d.promotion_boost_score === undefined ? undefined : asNum(d.promotion_boost_score),
  };
}

// The marketplace directory, which is /lawyers PLUS the paid boost and the
// backend's own ranking. Deliberately a second function rather than a
// redirect of listLawyers: that one feeds the public landing page, the admin
// pickers, the secure inbox and the incoming-call watcher, and this endpoint
// embeds each seller's whole services[] array. Only the client's directory
// asks for it.
//
// `sort` is passed straight through and the ORDER IS NOT TOUCHED after: the
// MD is explicit — "Sortingni frontendda qayta buzmaslik kerak, backend
// tartibini saqlang" — and on sort=recommended the boost is what decides it.
export async function listMarketplaceLawyers(opts?: { limit?: number; sort?: string }): Promise<BackendLawyer[]> {
  const qs = new URLSearchParams();
  qs.set("limit", String(Math.min(Math.max(opts?.limit ?? 100, 1), 100)));
  if (opts?.sort) qs.set("sort", opts.sort);
  return listFrom(await http(`/marketplace/lawyers?${qs}`), "items", "data", "lawyers").map(normLawyer);
}

// No single-lawyer GET on the backend yet, so resolve one from the list.
export async function getLawyerById(userId: string): Promise<BackendLawyer | null> {
  if (!userId) return null;
  const all = await listLawyers();
  return all.find((l) => l.userId === userId || l.id === userId) ?? null;
}

export async function listLawyers(filters?: {
  region?: string;
  specialization?: string;
  service_id?: string;
  // true → include unverified sellers regardless of the catalogue setting (admin views).
  includeUnverified?: boolean;
}): Promise<BackendLawyer[]> {
  const qs = new URLSearchParams();
  if (filters?.region) qs.set("region", filters.region);
  if (filters?.specialization) qs.set("specialization", filters.specialization);
  if (filters?.service_id) qs.set("service_id", filters.service_id);
  const q = qs.toString();
  const data = await http(`/lawyers${q ? `?${q}` : ""}`);
  const all = listFrom(data, "lawyers", "items", "data").map(normLawyer);
  if (filters?.includeUnverified) return all;
  // T0-10 §5: the admin can hide unverified sellers from the catalogue entirely.
  return (await getUnverifiedSellersMode()) === "hidden" ? all.filter((l) => l.verified) : all;
}

// My offered services (GET/PUT /lawyers/me/services). Stored as service ids.
export async function getMyServices(): Promise<string[]> {
  const d = asDict(await http("/lawyers/me/services"));
  return asArr(d.services).map((v) => {
    const s = asDict(v);
    return asStr(s.id ?? s.service_id ?? v);
  });
}

export async function putMyServices(
  serviceIds: string[],
  selectedPrices: Record<string, number> = {}, // service id -> whole so'm (legacy UZS), not tiyin
): Promise<void> {
  await http("/lawyers/me/services", {
    method: "PUT",
    body: JSON.stringify({ service_ids: serviceIds, selected_prices: selectedPrices }),
  });
}

// Build the PUT /lawyers/me body from our onboarding profile.
export async function upsertMyLawyer(
  p: ProfessionalProfile,
  sellerType?: "yurist" | "advokat" | "advokat_tashkiloti",
): Promise<unknown> {
  // An advocate's status, certificate and tenure come from the verified
  // certificate (contract 2026-10-29 §4): the general profile never sends
  // the advocate years or the licence number.
  const advocate = sellerType === "advokat" || sellerType === "advokat_tashkiloti";
  return http("/lawyers/me", {
    method: "PUT",
    body: JSON.stringify({
      seller_type: sellerType,
      region: p.region ?? "",
      district: p.district ?? "",
      ...(advocate ? {} : { license_number: p.licenseNumber ?? "" }),
      bar_association: p.barAssociation ?? "",
      advocate_structure: p.advocateStructure ?? "",
      organization_name: p.orgName ?? "",
      ...(advocate ? {} : { experience_years: p.experienceYears ?? p.lawyerYears ?? 0 }),
      // For a yurist there is no separate advocate/lawyer split — mirror their
      // years here too so ranking/matching (which reads lawyer experience) uses it.
      lawyer_experience_years: p.lawyerYears ?? p.experienceYears ?? 0,
      specializations: p.practiceAreas,
      languages: p.languages,
      // Never a phone, username or link: the field strips them as typed,
      // and whatever slipped past is taken out here too.
      bio: stripContacts(p.bio ?? "", true).text,
      education: p.education ?? "",
      total_cases: p.stats?.totalCases ?? 0,
      wins_count: p.stats?.fullyWonCases ?? 0,
      partial_wins_count: p.stats?.partiallyWonCases ?? 0,
      // Echo the price read by getMyLawyer so a profile save no longer wipes it
      // (whole so'm, legacy UZS, not tiyin).
      base_hourly_price: Math.round(p.hourlyPrice ?? 0),
    }),
  });
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Load the signed-in seller's own lawyer profile (GET /lawyers/me) and map it
// back onto our onboarding shape so the profile editor can prefill + merge
// before saving. Practice areas / case stats moved here out of registration.
export async function getMyLawyer(): Promise<ProfessionalProfile> {
  const d = asDict(await http("/lawyers/me"));
  return {
    name: asStr(d.lawyer_name),
    languages: asArr(d.languages).map((v) => asStr(v)),
    services: [],
    practiceAreas: asArr(d.specializations).map((v) => asStr(v)),
    workHistory: [],
    region: asStr(d.region),
    district: asStr(d.district),
    bio: asStr(d.bio),
    education: asStr(d.education),
    licenseNumber: asStr(d.license_number),
    barAssociation: asStr(d.bar_association),
    advocateStructure: asStr(d.advocate_structure),
    orgName: asStr(d.organization_name),
    hourlyPrice: uzs(d, "base_hourly_price"),
    advocateYears: asNum(d.experience_years),
    lawyerYears: asNum(d.lawyer_experience_years),
    experienceYears: asNum(d.experience_years) || asNum(d.lawyer_experience_years),
    advocateStatusStartedAt: asStr(d.advocate_status_started_at).slice(0, 10) || undefined,
    advocateStatusVerification: asStr(d.advocate_status_verification_status) || undefined,
    advocateStatusVerifiedAt: asStr(d.advocate_status_verified_at) || undefined,
    advocateActiveDays: numOrNull(d.advocate_active_experience_days),
    advocateActiveYears: numOrNull(d.advocate_active_experience_years),
    stats: {
      totalCases: asNum(d.total_cases),
      fullyWonCases: asNum(d.wins_count),
      partiallyWonCases: asNum(d.partial_wins_count),
      // Backend computes success_rate; StatsEditor recomputes the same formula
      // on edit, so this is just the initial value.
      successRate: asNum(d.success_rate),
    },
  };
}

// ── Service catalog ───────────────────────────────────────────────
export type BackendService = {
  id: string;
  name: string;
  slug: string;
  categoryId?: string;
  categoryTitle?: string;
  // LEXGO_DOCUMENT_SUBCATEGORIES_FRONTEND.md: real backend grouping within a
  // general category (e.g. "Oila va aliment" inside Fuqarolik) — 21 in
  // production, verified live. Catalog browsing groups by this now instead
  // of guessing from the title.
  subcategory?: string;
  price?: number;
  description?: string;
  isActive: boolean;
  // Tezkor Himoya catalog metadata
  catalogCode?: string;
  executorType?: string;
  // Who may do the service. The runtime sends executor_types (a list) where
  // it has it; older schemas only the singular executor_type, which then
  // stands alone (answers 2026-10-31 §4.2). Prefer this over executorType.
  executorTypes: string[];
  advokatRequired: boolean;
  pricingTier?: string;
  // GM Frontend Document Generation flow: when set, this service is wired to
  // a document template (contract/application) instead of (or alongside) the
  // marketplace order flow.
  documentTemplateId?: string;
};
// GET /service-categories (backend 2026-09-28) answers with the counts and
// the subcategories of each category. Until then the only way to know what a
// category contained was to fetch every service in it — 625 rows for
// Fuqarolik — before a single subcategory tile could be drawn.
export type BackendSubcategory = { title: string; servicesCount: number; sampleServices: { id: string; title: string; slug: string }[] };
export type BackendCategory = {
  id: string;
  name: string;
  slug: string;
  description: string;
  subcategoriesCount: number;
  servicesCount: number;
  subcategories: BackendSubcategory[];
};

// Prefer a localized catalog title for the current UI language.
function serviceTitle(d: Dict, locale: string): string {
  const byLocale =
    locale === "ru"
      ? d.title_ru
      : locale === "en"
        ? d.title_uz_latn // no EN catalog title; latin is the closest neutral
        : d.title_uz_latn;
  // `||`, not `??`: a Studio-made service sends its unfilled localized
  // titles as "" rather than null, and an empty string must fall through
  // to `title` instead of naming the card "".
  const raw = asStr(byLocale) || asStr(d.title) || asStr(d.name);
  // cleanDocTitle() blanks a bare-UUID title (2 live services). The catalogue
  // card has no second name to fall back on — it renders `name` and nothing
  // else — so the raw string stays rather than leaving a nameless card: a
  // visibly wrong name gets reported and fixed, an invisible one does not.
  return cleanDocTitle(raw) || raw;
}

// executor_types when the backend sends the list, else the one executor_type.
export function executorTypesOf(d: Dict): string[] {
  const list = Array.isArray(d.executor_types) ? d.executor_types.map((x) => asStr(x).trim()).filter(Boolean) : [];
  if (list.length) return [...new Set(list)];
  const one = asStr(d.executor_type).trim();
  return one ? [one] : [];
}
export function normService(v: unknown, locale = "uz"): BackendService {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    name: serviceTitle(d, locale),
    slug: asStr(d.slug),
    categoryId: asStr(d.category_id ?? d.categoryId) || undefined,
    categoryTitle: asStr(d.category_title) || undefined,
    subcategory: asStr(d.subcategory) || undefined,
    price: uzsOpt(d, "standard_price", "base_price"),
    description: asStr(d.description) || undefined,
    isActive: d.is_active !== false,
    catalogCode: asStr(d.catalog_code) || undefined,
    executorType: asStr(d.executor_type) || undefined,
    executorTypes: executorTypesOf(d),
    advokatRequired: Boolean(d.advokat_required),
    pricingTier: asStr(d.pricing_tier) || undefined,
    documentTemplateId: asStr(d.document_template_id) || undefined,
  };
}

export type ServiceFilters = {
  category_id?: string;
  q?: string;
  executor_type?: string;
  catalog_only?: boolean;
  // LEXGO_SERVICES_CATALOG_OPTIMIZATION_FRONTEND.md: /services is a paged
  // list endpoint now (backend default limit 200, max 500) — a category can
  // hold more than that (Fuqarolik alone is 625), so callers that need more
  // than one page pass offset themselves (see the services page's "load
  // more").
  limit?: number;
  offset?: number;
};

export async function getServiceCategories(opts?: { includeHidden?: boolean }): Promise<BackendCategory[]> {
  const [data, ov] = await Promise.all([http("/service-categories"), getPlatformPolicies().then((p) => categoryOverridesFrom(p.raw)).catch(() => ({}))]);
  const cats = listFrom(data, "categories", "items", "data").map((v) => {
    const d = asDict(v);
    const subs = asArr(d.subcategories).map((x) => {
      const w = asDict(x);
      return {
        title: cleanDocTitle(asStr(w.title ?? w.name)),
        servicesCount: asNum(w.services_count),
        sampleServices: asArr(w.sample_services).map((y) => {
          const z = asDict(y);
          return { id: asStr(z.id), title: cleanDocTitle(asStr(z.title)), slug: asStr(z.slug) };
        }),
      };
    }).filter((x) => x.title);
    return {
      id: asStr(d.id),
      name: asStr(d.title ?? d.name),
      slug: asStr(d.slug),
      description: asStr(d.description),
      // Counted by the backend now; falls back to what the payload itself
      // shows, so an older deployment still renders something truthful.
      subcategoriesCount: asNum(d.subcategories_count, subs.length),
      servicesCount: asNum(d.services_count),
      subcategories: subs,
    };
  });
  return applyCategoryOverrides(cats, ov, opts?.includeHidden);
}

// ── The three catalogs (FRONTEND_MARKETPLACE_EDITOR_HRM_2026_10_13 §1, §2, §5) ──
// Professional marketplace services, document templates and the on-duty
// advocate flow are separate catalogs: an item of one is never shown in, or
// used as a fallback for, another.

// Only the backend's own catalog paths are followed from a response.
const catalogPath = (url: string, prefix: string): string => {
  const u = (url || "").trim();
  return u.startsWith(prefix) && !u.includes("..") && !u.startsWith("//") ? u : "";
};

// The document templates a client picks from, by category
// (GET /document-template-categories, public). Not marketplace services.
export type DocTemplateCategory = { key: string; title: string; templatesCount: number; languages: string[]; listUrl: string };
export async function getDocumentTemplateCategories(signal?: AbortSignal): Promise<DocTemplateCategory[]> {
  const data = await http("/document-template-categories", { signal });
  return listFrom(data, "categories", "items", "data")
    .map((v) => {
      const d = asDict(v);
      return {
        key: asStr(d.key ?? d.slug),
        title: asStr(d.title ?? d.name),
        templatesCount: asNum(d.templates_count),
        languages: asArr(d.languages).map((x) => asStr(x)).filter(Boolean),
        listUrl: catalogPath(asStr(d.list_url), "/document-templates"),
      };
    })
    .filter((c) => c.key);
}

export async function getServices(filters?: ServiceFilters, locale = "uz"): Promise<BackendService[]> {
  const qs = new URLSearchParams();
  if (filters?.category_id) qs.set("category_id", filters.category_id);
  if (filters?.q) qs.set("q", filters.q);
  if (filters?.executor_type) qs.set("executor_type", filters.executor_type);
  if (filters?.catalog_only != null) qs.set("catalog_only", String(filters.catalog_only));
  if (filters?.limit != null) qs.set("limit", String(filters.limit));
  if (filters?.offset != null) qs.set("offset", String(filters.offset));
  const q = qs.toString();
  const data = await http(`/services${q ? `?${q}` : ""}`);
  return listFrom(data, "services", "items", "data").map((v) => normService(v, locale));
}

// LEXGO_SERVICES_CATALOG_OPTIMIZATION_FRONTEND.md: /services is paged now
// (max limit 500) — a caller that genuinely needs the WHOLE result set for
// `filters` (a price/code lookup table, a "pick any service" selector — not
// a browsing UI, which should filter by category/subcategory instead, see
// the client services page) loops pages here instead of silently getting
// only the first one.
const SERVICES_MAX_PAGE = 500;
export async function getAllServices(filters?: ServiceFilters, locale = "uz"): Promise<BackendService[]> {
  const all: BackendService[] = [];
  let offset = filters?.offset ?? 0;
  for (;;) {
    const page = await getServices({ ...filters, limit: SERVICES_MAX_PAGE, offset }, locale);
    all.push(...page);
    if (page.length < SERVICES_MAX_PAGE) break;
    offset += page.length;
  }
  return all;
}

// Catalog search (GET /services/search): the backend normalizes Latin/Cyrillic
// Uzbek and Russian spellings and matches name, slug, category, subcategory and
// AI category. q must be non-empty; limit is clamped to 1–50 server-side.
//
// q is capped at 120 characters server-side, and the cap is a refusal, not a
// truncation: a longer one comes back 422
// {"type":"string_too_long","loc":["query","q"]} and the whole search fails.
// Document titles routinely run past it — the catalogue holds names of 133
// characters — so the trim happens here rather than at each call site, where
// it was already missing once and took the "open the constructor" button on
// the client's documents page down with it. Cut on a word boundary when there
// is one near the end, so the query the backend scores is still whole words.
export const SERVICE_Q_MAX = 120;
export function clampServiceQuery(q: string): string {
  const t = q.trim();
  if (t.length <= SERVICE_Q_MAX) return t;
  const cut = t.slice(0, SERVICE_Q_MAX);
  const sp = cut.lastIndexOf(" ");
  return (sp > SERVICE_Q_MAX - 24 ? cut.slice(0, sp) : cut).trim();
}
export type ServiceSearchHit = { service: BackendService; score: number };
export async function searchServices(
  q: string,
  opts?: { limit?: number; executorType?: string; signal?: AbortSignal },
  locale = "uz",
): Promise<ServiceSearchHit[]> {
  const qs = new URLSearchParams({ q: clampServiceQuery(q) });
  qs.set("limit", String(Math.max(1, Math.min(opts?.limit ?? 50, 50))));
  if (opts?.executorType) qs.set("executor_type", opts.executorType);
  return asArr(await http(`/services/search?${qs}`, { signal: opts?.signal })).map((v) => {
    const d = asDict(v);
    return { service: normService(d.service, locale), score: asNum(d.score) };
  });
}

// Service passport (GET /services/{id}/passport). Durations are in days.
// seller_income / platform_fee are internal (the commission stays hidden from
// the client, S-27), so they are not mapped.
export type ServicePassport = {
  catalogCode: string;
  family: string;
  group: string;
  subcategory: string;
  executorType: string;
  executorTypes: string[];
  advokatRequired: boolean;
  format: string;
  // Durations in days as the catalog stores them: "10", or a range like "3-5".
  standardDuration: string;
  urgentDuration: string;
  standardDays: number;
  urgentDays: number;
  requiredDocuments: string[];
  pricingTier: string;
  standardPrice?: number;
  refundCode: string;
  slaCode: string;
  aiCategory: string;
  version: string;
};
function normPassport(v: unknown): ServicePassport {
  const d = asDict(v);
  return {
    catalogCode: asStr(d.catalog_code),
    family: asStr(d.family),
    group: asStr(d.group),
    subcategory: asStr(d.subcategory),
    executorType: asStr(d.executor_type),
    executorTypes: executorTypesOf(d),
    advokatRequired: Boolean(d.advokat_required),
    format: asStr(d.format),
    standardDuration: asStr(d.standard_duration).trim(),
    urgentDuration: asStr(d.urgent_duration).trim(),
    standardDays: asNum(d.standard_duration),
    urgentDays: asNum(d.urgent_duration),
    requiredDocuments: asArr(d.required_documents).map((x) => asStr(x)).filter(Boolean),
    pricingTier: asStr(d.pricing_tier),
    standardPrice: uzsOpt(d, "standard_price"),
    refundCode: asStr(d.refund_code),
    slaCode: asStr(d.sla_code),
    aiCategory: asStr(d.ai_category),
    version: asStr(d.version),
  };
}
export async function getServicePassport(
  serviceId: string,
  locale = "uz",
): Promise<{ service: BackendService; passport: ServicePassport }> {
  const d = asDict(await http(`/services/${encodeURIComponent(serviceId)}/passport`));
  return { service: normService(d.service, locale), passport: normPassport(d.passport) };
}

// Package tariffs (GET /service-packages).
export type BackendPackage = {
  id: string;
  code: string;
  title: string;
  tariff: string;
  price: number;
  slug: string;
  categoryTitle: string;
  relatedServiceCodes: string; // "G01-G03"
  duration: string;
  result: string;
  included: string[];
  excluded: string[];
  active: boolean;
  groupCode: string;
  groupTitle: string;
};

const PACKAGE_TIERS = ["BASIC", "STANDARD", "PREMIUM"];
function withoutTier(text: string, tariff: string): string {
  if (!PACKAGE_TIERS.includes(tariff)) return text;
  const cut = text.replace(new RegExp(`[\\s_·–—-]*\\(?${tariff}\\)?\\s*$`, "i"), "").trim();
  return cut || text;
}

export function normPackage(v: unknown): BackendPackage {
  const d = asDict(v);
  const code = asStr(d.package_code ?? d.code);
  const title = asStr(d.title ?? d.name);
  const tariff = asStr(d.tariff).toUpperCase();
  const category = asStr(d.category_title).trim();
  return {
    id: asStr(d.id),
    code,
    title,
    tariff,
    price: uzs(d, "price", "standard_price"),
    slug: asStr(d.slug),
    categoryTitle: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(category) ? "" : category,
    relatedServiceCodes: asStr(d.related_service_codes),
    duration: asStr(d.duration),
    result: asStr(d.result),
    included: asArr(d.included).map((x) => asStr(x)),
    excluded: asArr(d.excluded).map((x) => asStr(x)),
    active: d.is_active !== false,
    groupCode: withoutTier(code, tariff),
    groupTitle: withoutTier(title, tariff),
  };
}
// Who may carry out a package (contract §17): the backend matches the
// provider's tier and verification to the package's tariff and checks every
// mandatory service. This list is the only one a package order picks from —
// it is never merged with the general marketplace list.
// The backend resolves the package's catalogue expression ("G01-G03") into
// real service ids; codes it could not resolve are a configuration error
// that blocks the order (2026-10-14 contract §15).
export type PackageEligibility = { eligible: boolean; enabled: boolean; tariff: string; baseVerified: boolean; extendedVerified: boolean; reasons: string[]; missingServiceIds: string[] };
export type PackageSeller = BackendLawyer & { packagePurchaseUrl: string; completedOrders: number; onlineNow: boolean; eligibility: PackageEligibility };
export type PackageSellers = { items: PackageSeller[]; total: number; hasMore: boolean; tariff: string; packageTitle: string; pkg: BackendPackage | null; matchingPolicy: Record<string, string>; requiredServiceIds: string[]; requiredServiceCodes: string[]; unresolvedServiceCodes: string[] };
export async function getPackageEligibleSellers(packageId: string, opts?: { limit?: number; offset?: number }): Promise<PackageSellers> {
  const d = asDict(await http(`/service-packages/${encodeURIComponent(packageId)}/eligible-sellers?limit=${opts?.limit ?? 30}&offset=${opts?.offset ?? 0}`));
  const pkg = asDict(d.package);
  const items = asArr(d.items).map((v): PackageSeller => {
    const x = asDict(v);
    const el = asDict(x.package_eligibility ?? x.eligibility);
    const strs = (a: unknown) => asArr(a).map((s) => asStr(s)).filter(Boolean);
    // A row may carry the provider nested; either way it reads as one seller.
    return {
      ...normLawyer({ ...asDict(x.seller ?? x.lawyer ?? x.provider ?? x.profile), ...x }),
      packagePurchaseUrl: asStr(x.package_purchase_url),
      completedOrders: asNum(x.completed_orders),
      onlineNow: x.online_now === true,
      eligibility: {
        eligible: el.eligible !== false,
        enabled: el.enabled !== false,
        tariff: asStr(el.tariff).toUpperCase(),
        baseVerified: el.base_verified === true,
        extendedVerified: el.extended_verified === true || x.extended_verified === true,
        reasons: strs(el.reasons),
        missingServiceIds: strs(el.missing_service_ids),
      },
    };
  });
  const policy = asDict(d.matching_policy);
  return {
    items: items.filter((l) => l.userId),
    total: asNum(d.total ?? d.count) || items.length,
    hasMore: d.has_more === true,
    tariff: asStr(d.tariff ?? pkg.tariff).toUpperCase(),
    packageTitle: asStr(pkg.title ?? pkg.name),
    pkg: Object.keys(pkg).length ? normPackage(pkg) : null,
    matchingPolicy: Object.fromEntries(Object.entries(policy).map(([k, v]) => [k.toUpperCase(), asStr(v)]).filter(([, v]) => v)),
    requiredServiceIds: asArr(d.required_service_ids).map((s) => asStr(s)).filter(Boolean),
    requiredServiceCodes: asArr(d.required_service_codes).map((s) => asStr(s)).filter(Boolean),
    unresolvedServiceCodes: asArr(d.unresolved_service_codes).map((s) => asStr(s)).filter(Boolean),
  };
}

export async function getServicePackages(params?: { package_code?: string; tariff?: string }): Promise<BackendPackage[]> {
  const qs = new URLSearchParams();
  if (params?.package_code) qs.set("package_code", params.package_code);
  if (params?.tariff) qs.set("tariff", params.tariff);
  const q = qs.toString();
  const data = await http(`/service-packages${q ? `?${q}` : ""}`);
  return listFrom(data, "packages", "items", "data").map(normPackage);
}

// ── Subscription plans ────────────────────────────────────────────
// Prices follow the TZ model: monthly base, 6-month, yearly (−10%/mo) and
// prepaid-yearly (a further −10%). All amounts are admin-managed on the backend.
export type BackendPlan = {
  id: string;
  name: string;
  slug: string;
  price: number; // monthly (back-compat alias)
  monthlyPrice: number;
  threeMonthPrice: number;
  sixMonthPrice: number;
  yearlyPrice: number;
  prepaidYearlyPrice: number;
  audience: string;
  // Precise role list (2026-09-19 backend update): when present, the
  // authoritative answer to "who sees this plan" — planForRole() checks it
  // before falling back to the audience-string heuristic below.
  targetRoles: string[];
  // Which payment provider handles this plan's recurring/auto-renew charge
  // (e.g. "atmos"); empty when the plan has no auto-charge set up.
  autoChargeProvider: string;
  billingType: string;
  sortOrder: number;
  allowedGiftDurations: number[];
  // Which billing periods this plan may actually be bought for; empty when the
  // backend didn't say, and the caller then falls back to offering all five.
  allowedBillingPeriods: string[];
  description: string;
  features: string[];
  isGiftable: boolean;
  isActive: boolean;
  entitlements: Record<string, unknown>; // ai_requests, doc_analysis, history_days, export, case_law_search…
  // Raw admin-editable fields (the localized `name` / `features` above are
  // what the UI shows; these are what POST/PATCH /admin/subscription-plans take).
  title: string;
  benefits: string[];
  // Each feature's access and limit as the backend enforces it
  // (entitlement_contract); absent on an older backend.
  contract?: PlanEntitlement[];
};
export type PlanEntitlement = { key: string; mode: string; limit: number | null; resetPeriod: string; unit: string };

// Who a tariff is sold to (GM: Paket tariflar are per role). The backend keeps
// a single `audience` string and normalizes it in plan_public_meta /
// sync_canonical_subscription_plans: canonical values are personal / seller /
// business, so an admin-chosen client / yurist / advokat may come back
// rewritten by slug ("shaxsiy" → personal, "lexgo-ai" / "seller" → seller,
// "b2b" / "business" → business). This helper maps whatever the backend sent
// to the roles the tariff applies to.
export type PlanAudience = "client" | "yurist" | "advokat" | "business";
export const PLAN_AUDIENCES: PlanAudience[] = ["client", "yurist", "advokat", "business"];
export function planAudience(plan: Pick<BackendPlan, "audience" | "slug">): PlanAudience[] {
  const a = (plan.audience || "").trim().toLowerCase();
  if (a === "personal" || a === "client") return ["client"];
  if (a === "seller") return ["yurist", "advokat"];
  if (a === "business" || a === "b2b") return ["business"];
  if (a === "yurist" || a === "lawyer") return ["yurist"];
  if (a === "advokat" || a === "advocate") return ["advokat"];
  // Unknown / empty audience: fall back to the same slug rule the backend uses.
  const s = (plan.slug || "").toLowerCase();
  if (s.includes("b2b") || s.includes("business")) return ["business"];
  if (s.includes("shaxsiy")) return ["client"];
  return ["yurist", "advokat"];
}
// True when the tariff is sold to this backend role (a business tariff never
// matches a person; anyone else sees what planAudience() lists). targetRoles
// (client/yurist/advokat only, no "business") wins when the plan carries it —
// it's the precise, admin-set list; the audience string is the older, fuzzier
// signal kept for plans created before targetRoles existed.
// A plan is a gift only where the backend says so (is_giftable, spec
// 2026-12-28: the YuridikAI plans are not). The older billing_type "gift" is a
// gift and nothing else.
export const isGiftOnlyPlan = (p: Pick<BackendPlan, "billingType">): boolean => p.billingType === "gift";
export const canGiftPlan = (p: Pick<BackendPlan, "isActive" | "billingType" | "isGiftable">): boolean => p.isActive !== false && (isGiftOnlyPlan(p) || p.isGiftable);

export function planForRole(plan: Pick<BackendPlan, "audience" | "slug" | "targetRoles">, role: string): boolean {
  const r = role === "lawyer" ? "yurist" : role === "advocate" ? "advokat" : role;
  if (plan.targetRoles?.length) return plan.targetRoles.includes(r);
  return planAudience(plan).includes(r as PlanAudience);
}

// Backend ships localized `name`/`features` as { uz, ru, en } objects; pick the
// current UI locale (fallback uz, then the legacy flat string/array).
function pickLoc(v: unknown, locale: string, fallback: string): string {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const d = v as Dict;
    return asStr(d[locale] ?? d.uz ?? fallback);
  }
  return asStr(v ?? fallback);
}
function pickLocArr(v: unknown, locale: string, fallback: unknown): string[] {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const arr = (v as Dict)[locale] ?? (v as Dict).uz;
    if (Array.isArray(arr)) return arr.map((x) => asStr(x));
  }
  if (Array.isArray(v)) return v.map((x) => asStr(x));
  return asArr(fallback).map((x) => asStr(x));
}

function normPlan(v: unknown, locale: string): BackendPlan {
  const d = asDict(v);
  const monthly = uzs(d, "monthly_price", "price");
  return {
    id: asStr(d.id),
    name: pickLoc(d.name, locale, asStr(d.title)),
    slug: asStr(d.slug),
    entitlements: asDict(d.entitlements ?? d.limits),
    price: monthly,
    monthlyPrice: monthly,
    threeMonthPrice: uzs(d, "three_month_price"),
    sixMonthPrice: uzs(d, "six_month_price"),
    yearlyPrice: uzs(d, "yearly_price"),
    prepaidYearlyPrice: uzs(d, "prepaid_yearly_price"),
    audience: asStr(d.audience),
    targetRoles: asArr(d.target_roles ?? d.audiences).map((x) => asStr(x)),
    autoChargeProvider: asStr(d.auto_charge_provider),
    billingType: asStr(d.billing_type),
    sortOrder: asNum(d.sort_order),
    allowedGiftDurations: asArr(d.allowed_gift_durations).map((x) => asNum(x)),
    allowedBillingPeriods: asArr(d.allowed_billing_periods).map((x) => asStr(x)),
    description: asStr(d.description),
    features: pickLocArr(d.features, locale, d.benefits),
    isGiftable: Boolean(d.is_giftable),
    isActive: d.is_active !== false,
    title: asStr(d.title) || pickLoc(d.name, "uz", ""),
    benefits: Array.isArray(d.benefits) ? d.benefits.map((x) => asStr(x)) : pickLocArr(d.features, "uz", []),
    contract: asArr(d.entitlement_contract)
      .map((x) => {
        const e = asDict(x);
        return { key: asStr(e.feature_key), mode: asStr(e.mode), limit: e.limit == null ? null : asNum(e.limit), resetPeriod: asStr(e.reset_period), unit: asStr(e.unit) };
      })
      .filter((e) => e.key),
  };
}

export async function getSubscriptionPlans(locale = "uz"): Promise<BackendPlan[]> {
  const data = await http("/subscription-plans");
  return sellablePlans(listFrom(data, "plans", "items", "data").map((v) => normPlan(v, locale)));
}

// GET /subscription-plans/{plan_id_or_slug} — both forms work.
export async function getSubscriptionPlan(idOrSlug: string, locale = "uz"): Promise<BackendPlan> {
  return normPlan(await http("/subscription-plans/" + encodeURIComponent(idOrSlug)), locale);
}

// A route the backend has not shipped yet answers 404 (unknown path), 405
// (path known, method not) or 501. Callers feature-detect with this and keep
// the UI usable instead of failing.
export function isMissingRoute(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);
}

// Admin list of tariffs. Backend HEAD f6c94f8 only has POST
// /admin/subscription-plans (no GET), so this probes GET and falls back to the
// public list, which carries active plans only — `activeOnly` tells the UI.
export async function listSubscriptionPlansAdmin(locale = "uz"): Promise<{ plans: BackendPlan[]; activeOnly: boolean }> {
  try {
    const data = await http("/admin/subscription-plans");
    return { plans: listFrom(data, "plans", "items", "data").map((v) => normPlan(v, locale)), activeOnly: false };
  } catch (e) {
    if (!isMissingRoute(e)) throw e;
  }
  const data = await http("/subscription-plans");
  return { plans: listFrom(data, "plans", "items", "data").map((v) => normPlan(v, locale)), activeOnly: true };
}

// ── Orders & cases ────────────────────────────────────────────────
// LEXGO_PUBLIC_WORK_IDS_FRONTEND.md: every record a person can be shown now
// carries a short, prefixed, base36 id of its own — DOC-9M36Z, ADV-TI9N4,
// CALL-83JVE, PAY-K1OWV — and that, never the UUID, is what a screen prints.
// The UUID stays what routing and every API call use. There is deliberately
// no "shorten the UUID instead" fallback: the MD rules it out by name, so a
// record that arrives without one shows nothing and the gap is the backend's
// to close.
export type BackendCase = {
  id: string;
  workId: string;
  caseNumber: string;
  caseType: string;
  stage: string;
  status: string;
  nextAction: string;
  deadlineAt?: string;
  title: string;
  description: string;
  clientUserId?: string;
  lawyerUserId?: string;
  orderId?: string;
};

function normCase(v: unknown): BackendCase {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    // The MD sends these as the same CASE-XXXXX string; the fallback is for
    // an endpoint that only learned about one of the two.
    caseNumber: asStr(d.case_number ?? d.caseNumber ?? d.work_id),
    caseType: asStr(d.title ?? d.case_type ?? d.caseType),
    stage: asStr(d.stage),
    status: asStr(d.status),
    nextAction: asStr(d.next_action ?? d.nextAction),
    deadlineAt: asStr(d.deadline_at ?? d.deadlineAt) || undefined,
    title: asStr(d.title ?? d.case_type),
    description: asStr(d.description),
    clientUserId: asStr(d.client_user_id) || undefined,
    lawyerUserId: asStr(d.lawyer_user_id) || undefined,
    orderId: asStr(d.order_id) || undefined,
  };
}

export type BackendOrder = {
  id: string;
  workId: string;
  title: string;
  serviceName: string;
  status: string;
  paymentStatus: string;
  contactUnlocked: boolean;
  areaKey: string;
  region: string;
  budget: string;
  createdAt: string;
  lawyerName?: string;
  // Seller response window (T1-10 §6): details.confirmation_deadline_at.
  confirmationDeadlineAt?: string;
  source?: string;
  // Where the price region came from when the client sent none: the
  // request, the client's profile or the default (details.region_source).
  regionSource?: string;
};

export function isUnpaidMarketplaceOrder(o: Pick<BackendOrder, "source" | "status">): boolean {
  return (o.source || "").toLowerCase() === "marketplace" && (o.status || "").toLowerCase() === "pending_payment";
}

function normOrder(v: unknown): BackendOrder {
  const d = asDict(v);
  const details = asDict(d.details);
  const service = asDict(d.service);
  const amount = uzsOpt(d, "price", "amount");
  // The client's own sentence, when the order carries one. It is prose, so it
  // keeps its full stop and only loses the filename leftovers; everything
  // behind it in the chain is a catalogue title and gets the title cleaner.
  const question = cleanDocText(asStr(details.question));
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    title: question || cleanDocTitle(asStr(d.title ?? details.title ?? service.name)),
    serviceName: cleanDocTitle(asStr(service.name ?? service.title ?? d.service_name ?? d.service_title ?? details.service_title ?? details.service_name)),
    status: asStr(d.status),
    paymentStatus: asStr(d.payment_status),
    contactUnlocked: Boolean(d.contact_unlocked),
    areaKey: asStr(d.area ?? service.category ?? details.area),
    region: asStr(d.region ?? details.region),
    budget: amount != null ? fmtUzs(amount) : asStr(details.budget),
    createdAt: asStr(d.created_at ?? d.createdAt),
    lawyerName: asStr(d.lawyer_name ?? asDict(d.lawyer).name) || undefined,
    // The backend's answer deadline (acceptance_deadline_at in the
    // marketplace contract); never a locally made-up 30 minutes.
    confirmationDeadlineAt: asStr(d.acceptance_deadline_at ?? details.acceptance_deadline_at ?? d.confirmation_deadline_at ?? details.confirmation_deadline_at) || undefined,
    source: asStr(d.source ?? (details.marketplace === true ? "marketplace" : "")) || undefined,
    regionSource: asStr(details.region_source) || undefined,
  };
}

export async function listOrders(): Promise<BackendOrder[]> {
  return listFrom(await http("/orders"), "orders", "items", "data").map(normOrder);
}

// Orders still open for a seller to take — the marketplace/opportunities feeds.
// Already accepted/declined/closed orders belong in "my cases", not here.
const TAKEN_ORDER_STATUSES = new Set([
  "accepted",
  "declined",
  "rejected",
  "paid",
  "started",
  "in_progress",
  "result_ready",
  "quality_check",
  "delivered",
  "client_confirmation",
  "completed",
  "rated",
  "lost",
  "cancelled",
  "canceled",
  "closed",
  "done",
]);
export async function listOpenOrders(): Promise<BackendOrder[]> {
  return (await listOrders()).filter((o) => !TAKEN_ORDER_STATUSES.has((o.status || "").toLowerCase()) && !isUnpaidMarketplaceOrder(o));
}

export async function createOrder(input: {
  service_id: string;
  package_id?: string;
  lawyer_user_id?: string;
  source?: string;
  details?: Record<string, unknown>;
}): Promise<BackendOrder> {
  return normOrder(
    await http("/orders", {
      method: "POST",
      body: JSON.stringify({ source: "web", ...input }),
    }),
  );
}

// ── Pricing quote (GET /pricing/quote) ────────────────────────────
// Backend applies automatic modifiers (region, seller experience,
// super-advokat, 5% referral discount) and returns the final total. Always
// call this before checkout and pay `totalAmount`.
// code: region | experience | seller_premium (label is usually absent).
export type PriceModifier = { key: string; label: string; percent?: number; amount?: number; multiplier?: number };
export type PriceQuote = {
  baseAmount: number;
  subtotal?: number;
  discountAmount?: number;
  totalAmount: number;
  currency: string;
  modifiers: PriceModifier[];
  referralDiscountPercent?: number;
};
export async function getPricingQuote(params: {
  service_id: string;
  package_id?: string;
  lawyer_user_id?: string;
  region?: string;
}): Promise<PriceQuote> {
  const q = new URLSearchParams();
  q.set("service_id", params.service_id);
  if (params.package_id) q.set("package_id", params.package_id);
  // Backend expects `seller_user_id`; modifiers only apply when it's sent.
  if (params.lawyer_user_id) q.set("seller_user_id", params.lawyer_user_id);
  if (params.region) q.set("region", params.region);
  const d = asDict(await http(`/pricing/quote?${q.toString()}`));
  const rd = asDict(d.referral_discount);
  return {
    baseAmount: uzs(d, "base_amount", "subtotal", "base"),
    subtotal: uzsOpt(d, "subtotal"),
    discountAmount: uzsOpt(d, "discount_amount"),
    totalAmount: uzs(d, "total_amount", "total", "price"),
    currency: asStr(d.currency, "UZS"),
    referralDiscountPercent: (asNum(d.discount_percent) || asNum(rd.discount_percent)) || undefined,
    modifiers: asArr(d.modifiers).map((x) => {
      const m = asDict(x);
      return {
        key: asStr(m.code ?? m.key ?? m.type),
        label: asStr(m.label ?? m.name),
        percent: asNum(m.percent) || undefined,
        amount: uzs(m, "amount") || undefined,
        multiplier: asNum(m.multiplier) || undefined,
      };
    }),
  };
}

export async function listCases(): Promise<BackendCase[]> {
  return listFrom(await http("/cases"), "cases", "items", "data").map(normCase);
}

export async function createCase(input: Record<string, unknown>): Promise<unknown> {
  return http("/cases", { method: "POST", body: JSON.stringify(input) });
}

// ── Demo purchase flows (LEXGO_FRONTEND_UPDATE.md) ────────────────
export type PurchaseResult = {
  workId: string;
  paymentWorkId: string;
  paymentId: string;
  paymentStatus: string;
  paymentUrl?: string;
  orderId?: string;
  chatRoomId?: string;
  subscriptionId?: string;
};
// A provider checkout link the browser may navigate to: absolute https only,
// never another scheme ('' otherwise).
export function safePaymentUrl(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  return /^https:\/\/[^\s]+$/i.test(s) ? s : "";
}
function normPurchase(v: unknown): PurchaseResult {
  const d = asDict(v);
  const payment = asDict(d.payment);
  const invoice = asDict(d.invoice ?? payment.invoice);
  // Backend returns both `chat_room` and `room` for compatibility.
  const room = asDict(d.chat_room ?? d.room);
  const order = asDict(d.order);
  // A real provider (Payme/Click) returns a checkout link; it may sit on the
  // payment, on its invoice, at the top level, or be the `payment` string itself.
  const url =
    typeof d.payment === "string"
      ? d.payment
      : (payment.payment_url ?? payment.checkout_url ?? invoice.payment_url ?? invoice.url ?? d.payment_url ?? d.checkout_url);
  return {
    workId: asStr(d.work_id),
    paymentWorkId: asStr(payment.work_id ?? d.payment_work_id),
    paymentId: asStr(payment.id ?? d.payment_id ?? invoice.payment_id),
    paymentStatus: asStr(payment.status ?? d.payment_status ?? invoice.status),
    paymentUrl: safePaymentUrl(url) || undefined,
    orderId: asStr(order.id) || undefined,
    chatRoomId: asStr(room.id) || undefined,
    subscriptionId: asStr(d.subscription_id) || undefined,
  };
}
export async function demoPurchase(input: {
  service_id: string;
  lawyer_user_id: string;
  package_id?: string;
  provider?: string;
  details?: Record<string, unknown>;
}): Promise<PurchaseResult> {
  return normPurchase(
    await http("/orders/demo-purchase", { method: "POST", body: JSON.stringify({ provider: "demo_payme", ...input }) }),
  );
}
export async function demoPrivateChat(input: {
  lawyer_user_id: string;
  amount?: number; // whole so'm (legacy UZS), not tiyin
  provider?: string;
  title?: string;
}): Promise<PurchaseResult> {
  return normPurchase(
    await http("/payments/demo-private-chat", {
      method: "POST",
      body: JSON.stringify({
        // The amount is the backend's own (no price is set here).
        provider: "demo_payme",
        title: "Private chat",
        // send both keys — backend accepts either
        seller_user_id: input.lawyer_user_id,
        ...input,
      }),
    }),
  );
}
export async function demoPlanPurchase(
  planId: string,
  input: { provider?: string; billing_period?: string; family_members?: unknown[] } = {},
): Promise<PurchaseResult> {
  return normPurchase(
    await http(`/subscription-plans/${planId}/demo-purchase`, {
      method: "POST",
      body: JSON.stringify({ plan_id: planId, provider: "demo_payme", billing_period: "monthly", family_members: [], ...input }),
    }),
  );
}
// Real ATMOS purchase (2026-09-19 backend update): recurring/auto-renew
// billing, distinct from the one-off demo/generic-invoice paths above.
// normPurchase() already reads the nested `payment.{id,status,payment_url}`
// and top-level `subscription_id` this endpoint returns.
export async function purchasePlan(
  planId: string,
  input: {
    billing_period: string;
    provider?: string;
    auto_renew?: boolean;
    payment_method_id?: string;
    provider_customer_id?: string;
    family_members?: unknown[];
    provider_payload?: Record<string, unknown>;
  },
): Promise<PurchaseResult> {
  return normPurchase(
    await http(`/subscription-plans/${encodeURIComponent(planId)}/purchase`, {
      method: "POST",
      body: JSON.stringify({ provider: "atmos", auto_renew: true, family_members: [], provider_payload: {}, ...input }),
    }),
  );
}

// ── Manual document plan gate ──────────────────────────────────────
// LEXGO_MANUAL_DOCUMENT_PLAN_FRONTEND.md: template download and self/AI-fill
// now require a plan whose own `entitlements.manual_document_fill` is true
// (getSubscriptionPlans() already parses `entitlements` on every plan — see
// BackendPlan). This is a separate purchase path from purchasePlan()/
// demoPlanPurchase() above: no payment-provider checkout link at all — the
// request goes to a Telegram approval chat and the plan activates once
// someone there approves it, so the response is just a pending receipt, not
// a payment URL to redirect to.
export type ManualDocEntitlements = {
  templates: boolean;
  templateDownload: boolean;
  manualFill: boolean;
  source: string;
};
export type ActiveSubscription = { id: string; planId: string; startsAt: string; endsAt: string };
export type ClientEntitlements = {
  // The subscriptions running now: what proves a purchase took effect.
  subscriptions: ActiveSubscription[];
  manualDocuments: ManualDocEntitlements;
  pendingManualDocPlanRequests: string[];
};
export async function getClientEntitlements(): Promise<ClientEntitlements> {
  const d = asDict(await http("/clients/me/entitlements"));
  const md = asDict(d.manual_documents);
  return {
    subscriptions: asArr(d.active_subscriptions).map((x) => {
      const s = asDict(x);
      return { id: asStr(s.id), planId: asStr(s.plan_id), startsAt: asStr(s.starts_at), endsAt: asStr(s.ends_at) };
    }),
    manualDocuments: {
      templates: Boolean(md.manual_document_templates),
      templateDownload: Boolean(md.template_download),
      manualFill: Boolean(md.manual_document_fill),
      source: asStr(md.source),
    },
    pendingManualDocPlanRequests: asArr(d.pending_manual_document_plan_requests).map((x) => asStr(asDict(x).id ?? x)).filter(Boolean),
  };
}

export type ManualDocBillingPeriod = BillingPeriod;
export { BILLING_PERIODS };
// The Telegram-approved plan request (POST /subscription-plans/{id}/
// telegram-purchase-request) is gone: since the 2026-11-21 contract every
// plan is bought through Click or ATMOS — lib/services/planCheckout.ts.

// ── Plan quote with promotions (contract 2026-10-26 §2) ───────────────
// GET /subscription-plans/{id}/quote?billing_period= — the backend's price
// for a period, with the MP09 promotion it applies (campaign null when
// none). The frontend shows these amounts and never works a discount out.
export type PlanQuoteCampaign = { id: string; title: string; discountType: string; discountValue: number; endsAt: string };
export type PlanQuote = { months: number; baseAmount: number; discountAmount: number; amount: number; currency: string; campaign: PlanQuoteCampaign | null };

export function planQuoteOf(raw: unknown): PlanQuote {
  const d = asDict(raw);
  const c = asDict(d.campaign);
  return {
    months: asNum(d.months),
    baseAmount: asNum(d.base_amount),
    discountAmount: asNum(d.discount_amount),
    amount: asNum(d.amount),
    currency: asStr(d.currency, "UZS"),
    campaign: asStr(c.id) || asStr(c.title) ? { id: asStr(c.id), title: asStr(c.title), discountType: asStr(c.discount_type), discountValue: asNum(c.discount_value), endsAt: asStr(c.ends_at) } : null,
  };
}

const QUOTE_TTL_MS = 60_000;
const quoteCache = new Map<string, { at: number; p: Promise<PlanQuote> }>();
export function getPlanQuote(planId: string, period: ManualDocBillingPeriod): Promise<PlanQuote> {
  const key = `${planId}|${period}`;
  const hit = quoteCache.get(key);
  if (hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.p;
  const p = http(`/subscription-plans/${encodeURIComponent(planId)}/quote?billing_period=${encodeURIComponent(period)}`).then(planQuoteOf);
  p.catch(() => quoteCache.delete(key));
  quoteCache.set(key, { at: Date.now(), p });
  return p;
}
// A period the plan does not sell answers 422 with the ones it does. Returning
// them lets the caller correct the choice instead of repeating the refusal.
export function refusedBillingPeriods(e: unknown): ManualDocBillingPeriod[] {
  if (!(e instanceof ApiError) || e.status !== 422) return [];
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  const allowed = asArr(d.allowed_billing_periods).map((x) => asStr(x));
  return BILLING_PERIODS.filter((p) => allowed.includes(p));
}

// ── Payments ──────────────────────────────────────────────────────
// Provider sent to the real checkout endpoints (/gifts, /promotions/checkout).
// Production has the demo provider disabled and Payme/Click answer 503 until
// they are configured. A staging build sets NEXT_PUBLIC_PAYMENT_PROVIDER=demo_payme
// in its deployment env to keep the demo checkout; inlined at build time.
// 2026-11-21 contract §1: every payment is Click or ATMOS — Payme and the
// manual (Telegram) providers are refused, so a build still configured with
// one of them checks out through Click.
const CHECKOUT_RAW = (process.env.NEXT_PUBLIC_PAYMENT_PROVIDER || "click").trim().toLowerCase();
const CHECKOUT_PROVIDER = CHECKOUT_RAW === "payme" || CHECKOUT_RAW === "telegram_manual" || CHECKOUT_RAW === "manual" ? "click" : CHECKOUT_RAW;
// "atmos" is the GM-required monthly auto-pay provider. Backend HEAD f6c94f8
// (payment_provider.py) knows payme / click / demo only and answers 400
// "Payment provider qo'llab-quvvatlanmaydi" for anything else, so a build with
// NEXT_PUBLIC_PAYMENT_PROVIDER=atmos works the moment the backend ships it —
// until then isProviderUnsupported() turns that 400 into the "payment
// unavailable" notice instead of a generic error.
export type PaymentProvider = "payme" | "click" | "rahmat" | "atmos";
export const PAYMENT_PROVIDERS: PaymentProvider[] = ["payme", "click", "rahmat", "atmos"];
// True when this build checks out through the staging demo provider, whose
// demo-purchase / demo-pay endpoints settle instantly (404 in production).
export const isDemoCheckout = () => CHECKOUT_PROVIDER.startsWith("demo");
export const isAtmosCheckout = () => CHECKOUT_PROVIDER === "atmos";
export const checkoutProvider = () => CHECKOUT_PROVIDER;
// The backend rejected the configured provider itself (400 from
// get_payment_provider), not the payment — e.g. ATMOS before it ships.
export function isProviderUnsupported(e: unknown): boolean {
  return e instanceof ApiError && e.status === 400 && /provider/i.test(e.detail || "");
}
export type PaymentIntent = { id: string; status: string; amount: number; currency: string; paymentUrl?: string };
export async function createPayment(input: {
  provider: PaymentProvider | string;
  amount: number; // whole so'm (legacy UZS), never tiyin
  currency?: string;
  order_id?: string;
  target_type?: "order" | "subscription_plan" | "private_chat" | "document_request" | "gift" | string;
  target_id?: string;
  provider_payload?: Record<string, unknown>;
}): Promise<PaymentIntent> {
  track("purchase_started", { properties: { target_type: input.target_type ?? "order", provider: String(input.provider), amount: input.amount } });
  const d = asDict(
    await http("/payments", {
      method: "POST",
      body: JSON.stringify({ currency: "UZS", provider_payload: {}, ...input }),
    }),
  );
  return {
    id: asStr(d.id ?? asDict(d.payment).id),
    status: asStr(d.status),
    amount: uzs(d, "amount"),
    currency: asStr(d.currency, "UZS"),
    paymentUrl: safePaymentUrl(d.payment_url ?? asDict(d.invoice).payment_url) || undefined,
  };
}

// ── Document templates ────────────────────────────────────────────
// One question on a document template. `type` drives which widget the builder
// renders (production sends text / textarea / date / phone / email / number on
// every field) and `placeholder` is usually the field's own {{mustache}}
// token — both must survive normalization or the builder falls back to
// guessing the widget from the field's name, which mis-types names like
// `claimant_full_name`. Kept in one shared shape so every endpoint that
// returns fields (template, service fields, document request) reads the same.
export type TemplateQuestion = {
  name: string;
  label: string;
  required?: boolean;
  type?: string;
  step?: number;
  placeholder?: string;
  hint?: string;
  options?: string[];
  // LEXGO_MANUAL_DOCUMENT_PLAN_FRONTEND.md: the backend now numbers every
  // field top-to-bottom (`order`/`sort_order`, either name) — sortFields()
  // below is the single place that ordering is applied, so every one of
  // this function's 4 call sites renders fields in the same real order
  // regardless of whatever order the JSON array itself happened to list
  // them in.
  order?: number;
};

// `name` and `key` are the same on every production field, but each endpoint
// spells at least one of them — take whichever is present.
function normQuestion(q: unknown): TemplateQuestion {
  const x = asDict(q);
  const name = asStr(x.name) || asStr(x.key);
  const opts = asArr(x.options ?? x.choices).map((o) => {
    const od = asDict(o);
    return asStr(od.value ?? od.label) || asStr(o);
  }).filter(Boolean);
  const orderRaw = x.order ?? x.sort_order;
  return {
    name,
    label: asStr(x.label) || name,
    required: Boolean(x.required),
    type: asStr(x.type ?? x.field_type) || undefined,
    step: typeof x.step === "number" ? x.step : undefined,
    placeholder: asStr(x.placeholder ?? x.example) || undefined,
    hint: asStr(x.hint ?? x.tooltip) || undefined,
    options: opts.length ? opts : undefined,
    order: typeof orderRaw === "number" ? orderRaw : undefined,
  };
}
// Stable: a field with no `order` at all keeps its original position
// relative to other order-less fields, just sorted after every field that
// does have one — never reshuffled by a plain numeric-vs-undefined compare.
function sortFields(fields: TemplateQuestion[]): TemplateQuestion[] {
  return fields
    .map((f, i) => ({ f, i }))
    .sort((a, b) => {
      const ao = a.f.order, bo = b.f.order;
      if (ao != null && bo != null) return ao - bo || a.i - b.i;
      if (ao != null) return -1;
      if (bo != null) return 1;
      return a.i - b.i;
    })
    .map(({ f }) => f);
}

// LEXGO_DOCUMENT_FIELD_SECTIONS_FRONTEND.md: document-fields groups a
// template's fields into real, titled sections ("Ариза реквизитлари",
// "Даъвогар", "Жавобгар", …) — the backend's own authoritative structure for
// a Yurxizmat-style bo'limma-bo'lim form, not something the frontend should
// infer from field names/order itself. Only this endpoint's `sections` is
// used to build the fill form (the doc's own instruction: several other
// endpoints echo `sections` too, but the client form always uses
// document-fields regardless).
export type DocSection = {
  id: string;
  title: string;
  order: number;
  fieldCount: number;
  fields: TemplateQuestion[];
};
function normSection(v: unknown): DocSection {
  const x = asDict(v);
  // A section's own fields spell their position `field_order`, not
  // `order`/`sort_order` (LEXGO_DOCUMENT_FIELD_SECTIONS_FRONTEND.md) — scoped
  // to this section alone, so it's overlaid here rather than taught to
  // normQuestion generally, which would wrongly feed it into the unrelated
  // flat top-level `fields[]` ordering (a different, whole-template scale).
  const fields = sortFields(
    asArr(x.fields).map((sf) => {
      const q = normQuestion(sf);
      const fieldOrder = asDict(sf).field_order;
      return typeof fieldOrder === "number" ? { ...q, order: fieldOrder } : q;
    }),
  );
  return {
    id: asStr(x.id),
    title: asStr(x.title),
    order: asNum(x.order),
    fieldCount: asNum(x.field_count, fields.length),
    fields,
  };
}
function sortSections(sections: DocSection[]): DocSection[] {
  return sections.map((s, i) => ({ s, i })).sort((a, b) => a.s.order - b.s.order || a.i - b.i).map(({ s }) => s);
}

export type BackendTemplate = {
  id: string;
  name: string;
  slug: string;
  category: string;
  language: string;
  description: string;
  price: number;
  visibility: string;
  isActive: boolean;
  templateText: string;
  questionnaire: TemplateQuestion[];
};

export function normTemplate(v: unknown): BackendTemplate {
  const d = asDict(v);
  const rawName = asStr(d.title ?? d.name);
  return {
    id: asStr(d.id),
    // Same reason as serviceTitle(): the admin template list renders `name`
    // with no fallback of its own, so a UUID-only title keeps its raw form
    // rather than disappearing from the console that exists to repair it.
    name: cleanDocTitle(rawName) || rawName,
    slug: asStr(d.slug),
    category: asStr(d.category),
    language: asStr(d.language),
    description: cleanDocText(asStr(d.description)),
    price: uzs(d, "price"),
    visibility: asStr(d.visibility, "client"),
    isActive: d.is_active !== false,
    templateText: asStr(d.template_text ?? d.body ?? d.content),
    questionnaire: sortFields(asArr(d.fields ?? d.questionnaire).map(normQuestion)),
  };
}

export async function getDocumentTemplates(): Promise<BackendTemplate[]> {
  return listFrom(await http("/document-templates"), "templates", "items", "data").map(normTemplate);
}

// GET /admin/document-templates (2026-09-19 backend): unlike the public
// /document-templates above, this includes inactive templates too — the
// admin table should use this one, not the public list.
export type AdminTemplateFilter = { q?: string; category?: string; visibility?: string; isActive?: boolean };
export async function getAdminDocumentTemplates(f?: AdminTemplateFilter): Promise<BackendTemplate[]> {
  const qs = new URLSearchParams();
  if (f?.q) qs.set("q", f.q);
  if (f?.category) qs.set("category", f.category);
  if (f?.visibility) qs.set("visibility", f.visibility);
  if (f?.isActive != null) qs.set("is_active", String(f.isActive));
  const q = qs.toString();
  return listFrom(await http(`/admin/document-templates${q ? `?${q}` : ""}`), "templates", "items", "data").map(normTemplate);
}

// Single template incl. body (GET /document-templates/{id}). Used to prefill
// the admin edit form so the template_text can be edited too.
export async function getDocumentTemplate(id: string): Promise<BackendTemplate> {
  return normTemplate(await http(`/document-templates/${id}`));
}

// Catalog-driven document flow: a service can carry a document_template_id
// (FRONTEND_DOCUMENT_GENERATION.md "Asosiy Flow") — the client starts from
// the service card instead of the standalone template list.
export async function getServiceDocumentTemplate(serviceId: string): Promise<BackendTemplate> {
  const d = asDict(await http(`/services/${serviceId}/document-template`));
  const tpl = asDict(d.template ?? d);
  // 2026-09-20 backend: this endpoint now also returns `fields`/`field_count`
  // for a DOCX-uploaded template. The doc doesn't pin down whether they sit
  // on `template` or the envelope, so prefer whichever side actually has them.
  const fields = asArr(tpl.fields).length ? tpl.fields : d.fields;
  return normTemplate({ ...tpl, fields });
}
// GET /services/{id}/document-fields (2026-09-20 backend): a dedicated,
// authoritative fields endpoint for a DOCX-backed template — used to fill in
// any gap left by document-template above (e.g. before it's proxied fields
// through consistently for every service).
//
// 2026-09-21: the response also carries the template's own source DOCX file
// (LEXGO_SERVICE_TEMPLATE_SOURCE_FILE_API.md) — a client filling in a
// service's document can look at (or grab) the blank template itself, not
// just the live filled-in preview. `sourceFileUrl`/`sourceFileInlineUrl` are
// relative paths, fetched the same authenticated way as every other file in
// this app (see getServiceTemplateSourceFile below) — never a plain link.
// 2026-09-22 backend (LEXGO_SERVICE_DOCUMENT_ASSIST_FLOW.md): document-fields
// now also carries the template's CLEAN source file (no {{field}} markers —
// for the AI/lawyer-assisted flows below; the manual flow keeps using
// sourceFileUrl/sourceFileInlineUrl above, which ARE marked up) plus two
// optional flow descriptors. Either flow being absent (older backend, or a
// service it isn't wired for yet) is the compat gate the whole feature hinges
// on — ServiceDocumentRequest.tsx falls back to exactly the pre-existing
// manual-only UI when both are null.
export type DocAiFlow = { questionsUrl: string; generateUrl: string };
export type DocLawyerFlow = { lawyersUrl: string; requestUrl: string };
export type ServiceDocumentFields = {
  serviceId: string;
  templateId: string;
  title: string;
  fields: TemplateQuestion[];
  fieldCount: number;
  requiredCount: number;
  // Empty on an older backend response (no `sections` key) or a template it
  // hasn't been built for yet — callers fall back to their own generic
  // grouping in that case, never to a client-guessed split of `fields`.
  sections: DocSection[];
  hasSourceFile: boolean;
  sourceFileName: string;
  sourceMimeType: string;
  sourceFileUrl: string;
  sourceFileInlineUrl: string;
  cleanSourceFileUrl: string;
  cleanSourceFileInlineUrl: string;
  aiFlow: DocAiFlow | null;
  lawyerFlow: DocLawyerFlow | null;
};
export async function getServiceDocumentFields(serviceId: string): Promise<ServiceDocumentFields> {
  const d = asDict(await http(`/services/${serviceId}/document-fields`));
  const fields = sortFields(asArr(d.fields).map(normQuestion));
  const sections = sortSections(asArr(d.sections).map(normSection));
  const ai = d.ai_flow ? asDict(d.ai_flow) : null;
  const lawyer = d.lawyer_flow ? asDict(d.lawyer_flow) : null;
  return {
    serviceId: asStr(d.service_id, serviceId),
    templateId: asStr(d.template_id),
    title: cleanDocTitle(asStr(d.title)),
    fields,
    fieldCount: asNum(d.field_count, fields.length),
    requiredCount: asNum(d.required_count),
    sections,
    hasSourceFile: Boolean(d.has_source_file),
    sourceFileName: asStr(d.source_file_name),
    sourceMimeType: asStr(d.source_mime_type),
    sourceFileUrl: asStr(d.source_file_url),
    sourceFileInlineUrl: asStr(d.source_file_inline_url),
    cleanSourceFileUrl: asStr(d.clean_source_file_url),
    cleanSourceFileInlineUrl: asStr(d.clean_source_file_inline_url),
    aiFlow: ai && (ai.questions_url || ai.generate_url) ? { questionsUrl: asStr(ai.questions_url), generateUrl: asStr(ai.generate_url) } : null,
    lawyerFlow: lawyer && (lawyer.lawyers_url || lawyer.request_url) ? { lawyersUrl: asStr(lawyer.lawyers_url), requestUrl: asStr(lawyer.request_url) } : null,
  };
}
// The template's source file bytes (any of sourceFileUrl/sourceFileInlineUrl/
// cleanSourceFileUrl/cleanSourceFileInlineUrl above) — fetched through the
// authed proxy like every other file, not navigated to directly (the route
// requires a bearer token; there's no signed-URL fallback for it like
// workspace files have).
export async function getServiceTemplateSourceFile(relativeUrl: string): Promise<Blob> {
  return httpBlob(relativeUrl);
}

// ── Service document assist flows (AI-drafted / lawyer-drafted) ───
// Both POST endpoints below return the same DocumentRequestOut shape the
// manual flow already produces (parsed with the same normDocRequest), so the
// result — whichever flow made it — plugs straight into the existing
// DocumentRequestPanel (answers[none]/pay/pending/done/download/contract-sign
// all just work, including its 402-not-yet-paid fallback to the pay stage).
export async function getServiceDocumentAiQuestions(
  questionsUrl: string,
  need: string,
  language: string,
): Promise<{ questions: TemplateQuestion[]; questionCount: number; generateUrl: string; note: string }> {
  const d = asDict(await http(questionsUrl, { method: "POST", body: JSON.stringify({ need, language }) }));
  const questions = sortFields(asArr(d.questions).map(normQuestion));
  return {
    questions,
    questionCount: asNum(d.question_count, questions.length),
    generateUrl: asStr(d.generate_url),
    note: asStr(d.note),
  };
}
export async function generateServiceDocumentAi(
  generateUrl: string,
  input: { need: string; answers?: Record<string, unknown>; extra_instructions?: string; language?: string },
): Promise<DocumentRequest> {
  const d = asDict(await http(generateUrl, { method: "POST", body: JSON.stringify(input) }));
  return normDocRequest(d.document_request);
}

// GET /services/{id}/document-lawyers (DocLawyerFlow.lawyersUrl) is now
// deprecated server-side — it answers `{items: [], deprecated: true,
// selection_required: false}` and the MD is explicit: "Frontend bu
// endpointdan advokat tanlash UI chiqarmasin." Its candidate fetcher and
// CompactUser type are gone rather than left lying around to be re-wired;
// lawyersUrl survives on DocLawyerFlow only as the backend's own signal
// that the lawyer-assist flow exists for a service.
// LEXGO_FRONTEND_DOCUMENT_CALLCENTER_EDITOR_FLOW.md: "Frontend
// `lawyer_user_id` yubormaydi" — the client never picks an advocate, the
// request lands in the call-center pool (assignment_mode "callcenter_pool")
// and whoever claims it first takes it. The field is gone from this
// signature so it cannot be sent by accident. Response is keyed "request",
// NOT "document_request" like the AI-generate endpoint above — a real
// inconsistency in the backend's own contract, not a typo here.
export async function requestServiceDocumentLawyer(
  requestUrl: string,
  input: { need: string; answers?: Record<string, unknown>; language?: string; pageCount?: number } & DocLawyerExtras,
): Promise<DocumentRequest> {
  return (await requestServiceDocumentLawyerGated(requestUrl, input)).request;
}
// The same call, with the gate. Kept separate so the long-standing callers
// that only want the request are not forced to unpack a result they ignore.
export async function requestServiceDocumentLawyerGated(
  requestUrl: string,
  input: { need: string; answers?: Record<string, unknown>; language?: string; pageCount?: number } & DocLawyerExtras,
): Promise<DocLawyerSubmitResult> {
  const { editorMode, extraInstructions, requestedDocumentType, pageCount, ...rest } = input;
  const body: Record<string, unknown> = { ...rest };
  // How many pages the advocate will have to read. The fee is banded on it,
  // so sending it lets the backend quote before the work starts instead of
  // after.
  if (pageCount && pageCount > 0) body.page_count = pageCount;
  // editor_mode "ai_draft" makes the backend write a first draft the advocate
  // then edits; left out, they open the clean template (the default).
  if (editorMode) body.editor_mode = editorMode;
  if (extraInstructions) body.extra_instructions = extraInstructions;
  // Optional: sent only when the client chose or wrote one.
  if (requestedDocumentType) body.requested_document_type = requestedDocumentType;
  return normDocLawyerSubmit(await http(requestUrl, { method: "POST", body: JSON.stringify(body) }));
}

// ── Attachments on a lawyer request, and the two from-scratch flows ──
// lexgo_frontend_doc_chat_update.md §1 and lexgo_frontend_custom_doc_flows.md.
// All three are the same multipart shape and all three land in the same
// call-center pool; only the URL and which file is mandatory differ.
export type DocRequestAttachments = { files?: File[]; voiceFiles?: Blob[] };

// editor_mode "ai_draft" asks the backend to write a first draft before the
// advocate ever opens the editor; they then edit, delete or rewrite it. Left
// out, the advocate gets the clean template — the unchanged default.
export type DocEditorMode = "ai_draft";
// `requestedDocumentType` is free text: either one of the catalog's own
// options or whatever the client wrote. The backend decides which it was and
// says so back in `requested_document_type_is_custom`.
export type DocLawyerExtras = { editorMode?: DocEditorMode; extraInstructions?: string; requestedDocumentType?: string };

// The list the picker offers, and whether it may be written past. Every
// field of the answer is read rather than assumed: `optional` and
// `custom_allowed` decide whether the form may be submitted empty and
// whether a free-text option is shown at all, and `applies_to` is what says
// which flows get the field — document analysis and the existing-document
// review explicitly do not.
export type RequestedDocTypes = {
  items: string[];
  optional: boolean;
  customAllowed: boolean;
  appliesTo: string[];
  notAppliesTo: string[];
};
// The three flows the MD lists under "Ko'rsatish kerak".
export type DocTypeFlow = "custom_from_scratch" | "template_lawyer_assisted" | "constructor_review";
export async function getRequestedDocumentTypes(): Promise<RequestedDocTypes> {
  const d = asDict(await http("/document-services/request-document-types"));
  return {
    items: asArr(d.items).map((x) => asStr(x)).filter(Boolean),
    // Absent means "no constraint stated": do not invent a required field.
    optional: d.optional !== false,
    customAllowed: d.custom_allowed !== false,
    appliesTo: asArr(d.applies_to).map((x) => asStr(x)).filter(Boolean),
    notAppliesTo: asArr(d.not_applies_to).map((x) => asStr(x)).filter(Boolean),
  };
}
// Whether this flow should offer the field at all. An older deployment sends
// no lists, and then the answer is yes for the three flows the MD names —
// never for the two it excludes, which is the case that matters.
export function docTypeApplies(opts: RequestedDocTypes | null, flow: DocTypeFlow): boolean {
  if (!opts) return false;
  if (opts.notAppliesTo.includes(flow)) return false;
  return opts.appliesTo.length ? opts.appliesTo.includes(flow) : true;
}
function docFlowForm(
  input: { need: string; title?: string; language?: string; answers?: Record<string, unknown> } & DocLawyerExtras & DocRequestAttachments,
): FormData {
  const form = new FormData();
  form.append("need", input.need);
  if (input.title) form.append("title", input.title);
  form.append("language", input.language || "uz");
  if (input.answers) form.append("answers_json", JSON.stringify(input.answers));
  if (input.editorMode) form.append("editor_mode", input.editorMode);
  if (input.extraInstructions) form.append("extra_instructions", input.extraInstructions);
  if (input.requestedDocumentType) form.append("requested_document_type", input.requestedDocumentType);
  for (const f of input.files || []) form.append("files", f, f.name);
  // A recorded note is a Blob with no name of its own; the backend keys the
  // format off the extension, so one has to be supplied.
  for (const [i, v] of (input.voiceFiles || []).entries()) {
    form.append("voice_files", v, v instanceof File ? v.name : `voice-${i + 1}.${voiceExt(v.type)}`);
  }
  return form;
}
// audio/webm;codecs=opus → "webm". Kept to the formats the backend lists.
function voiceExt(mime: string): string {
  const base = (mime || "").split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
  };
  return map[base] || "webm";
}

// Same destination as requestServiceDocumentLawyer, but carrying the files
// and voice notes the client recorded up front. Claiming the work turns each
// of them into a chat message, so nothing has to be re-sent afterwards.
export async function requestServiceDocumentLawyerWithFiles(
  serviceId: string,
  input: { need: string; title?: string; language?: string; answers?: Record<string, unknown>; pageCount?: number } & DocLawyerExtras & DocRequestAttachments,
): Promise<DocumentRequest> {
  return (await requestServiceDocumentLawyerWithFilesGated(serviceId, input)).request;
}
export async function requestServiceDocumentLawyerWithFilesGated(
  serviceId: string,
  input: { need: string; title?: string; language?: string; answers?: Record<string, unknown>; pageCount?: number } & DocLawyerExtras & DocRequestAttachments,
): Promise<DocLawyerSubmitResult> {
  const form = docFlowForm(input);
  if (input.pageCount && input.pageCount > 0) form.append("page_count", String(input.pageCount));
  return normDocLawyerSubmit(await http(`/services/${serviceId}/document-lawyer/request-with-files`, { method: "POST", body: form }));
}
// "0 dan hujjat yasash": no template at all — the advocate opens a blank DOCX
// and writes the document from nothing.
export async function requestCustomDraft(
  input: { need: string; title?: string; language?: string } & DocLawyerExtras & DocRequestAttachments,
): Promise<DocumentRequest> {
  const d = asDict(await http("/document-services/custom-draft/request", { method: "POST", body: docFlowForm(input) }));
  return normDocRequest(d.request ?? d.document_request ?? d);
}
// "Mavjud hujjatni advokatga tekshirtirish": the client's own document is the
// main file. A DOCX opens directly in the editor; anything else (PDF, scan)
// rides along as an attachment beside a blank editor.
export async function requestExistingDocumentReview(
  input: { need: string; mainFile: File; title?: string; language?: string; pageCount?: number } & DocRequestAttachments,
): Promise<DocumentRequest> {
  return (await requestExistingDocumentReviewGated(input)).request;
}
export async function requestExistingDocumentReviewGated(
  input: { need: string; mainFile: File; title?: string; language?: string; pageCount?: number } & DocRequestAttachments,
): Promise<DocLawyerSubmitResult> {
  const form = docFlowForm(input);
  form.append("main_file", input.mainFile, input.mainFile.name);
  if (input.pageCount && input.pageCount > 0) form.append("page_count", String(input.pageCount));
  return normDocLawyerSubmit(await http("/document-services/review-existing/request", { method: "POST", body: form }));
}

// ── Lawyer-side document-assist inbox (advokat/yurist/call-center) ────
// Permission model (verified against the backend): NOT role-gated to
// "lawyer" specifically — any authed user who owns the record, holds
// documents.manage, or is a call-center user can see/act on it, so this is
// mounted identically under both /portal/lawyer and /portal/advocate.
//
// LEXGO_LAWYER_DOCUMENT_FILE_FLOW_FRONTEND.md: the real workflow is DOCX in,
// DOCX out — the lawyer opens the ORIGINAL clean template (never the earlier
// assumption of a plain-text "document content" field to type into), reads
// the client's need + answers, edits the DOCX themselves, and uploads the
// finished file. `template_file.download_url`/`inline_url` already point at
// clean-source-file (no {{field}} markers) — never source_file for what's
// shown to the lawyer by default.
export type LawyerDocTemplateFile = {
  hasFile: boolean;
  fileName: string;
  mimeType: string;
  downloadUrl: string;
  inlineUrl: string;
  // Internal-only fallback (still has {{field}} markers) — never the default
  // for what the lawyer sees; exists only if a future admin/internal screen
  // needs it.
  sourceDownloadUrl: string;
  sourceInlineUrl: string;
};
function normLawyerDocTemplateFile(v: unknown): LawyerDocTemplateFile | null {
  if (!v) return null;
  const d = asDict(v);
  if (!("has_file" in d) && !d.download_url && !d.inline_url) return null;
  return {
    hasFile: Boolean(d.has_file),
    fileName: asStr(d.file_name),
    mimeType: asStr(d.mime_type),
    downloadUrl: asStr(d.download_url),
    inlineUrl: asStr(d.inline_url),
    sourceDownloadUrl: asStr(d.source_download_url),
    sourceInlineUrl: asStr(d.source_inline_url),
  };
}
export type LawyerDocumentRequest = {
  id: string; // the lawyer_request record id — what detail/fulfill URLs key on
  flow?: string;
  need: string;
  status: string;
  title: string;
  // "Ariza", "Shartnoma", … or whatever the client wrote. Empty when none
  // was given — the field is optional on every flow that offers it.
  requestedDocumentType: string;
  requestedDocumentTypeIsCustom: boolean;
  clientName: string;
  clientPhone: string;
  clientPhoneVisible: boolean | null;
  clientPhoneHiddenReason: string;
  serviceName: string;
  answers: Record<string, unknown>;
  createdAt: string;
  templateFile: LawyerDocTemplateFile | null;
  fulfillFileUrl: string;
  // LEXGO_FRONTEND_DOCUMENT_CALLCENTER_EDITOR_FLOW.md: present once claimed
  // (status "claimed") — the editor/meeting workspace URLs for this specific
  // record. Empty for a still-open pool item (nobody has claimed it yet) or
  // an older request this whole flow doesn't apply to.
  editorUrl: string;
  meetingUrl: string;
  // LEXGO_FRONTEND_WORD_EDITOR_DESIGN_GUIDE.md: the backend's own say on
  // whether this account may claim/open the editor for this record right
  // now — read instead of re-deriving the same thing from status, so a rule
  // change on the backend (e.g. a new blocking status) never needs a
  // matching frontend change to stay correct.
  canClaim: boolean;
  canOpenEditor: boolean;
  // The workspace's left panel and Info tab are specified against these
  // (LEXGO_FRONTEND_WORD_EDITOR_DESIGN_GUIDE.md): the template's own name —
  // not its attachment's file name — the service/template ids, who holds the
  // record, and the secure-chat room the claim opens for client↔advocate
  // messaging inside the workspace.
  serviceId: string;
  templateId: string;
  templateName: string;
  assignedLawyerName: string;
  assignedLawyerUserId: string;
  secureChatRoomId: string;
  request: DocumentRequest;
};
function normLawyerDocRequest(v: unknown): LawyerDocumentRequest {
  const d = asDict(v);
  // The list/detail responses aren't pinned down as precisely as the
  // fulfill response — accept either a nested lawyer_request wrapper or a
  // flat item (the documented shape), whichever the endpoint actually sends.
  const lr = d.lawyer_request ? asDict(d.lawyer_request) : d;
  const reqRaw = d.request ?? d.document_request ?? d;
  const client = asDict(lr.client ?? d.client);
  const service = asDict(lr.service ?? d.service);
  const template = asDict(lr.template ?? d.template);
  const lawyer = asDict(lr.assigned_lawyer ?? d.assigned_lawyer);
  const room = asDict(lr.secure_chat_room ?? d.secure_chat_room);
  const status = asStr(lr.status ?? d.status);
  const phoneGate = phoneGateOf([client, lr, d], [lr, d]);
  return {
    id: asStr(lr.id ?? d.id),
    need: asStr(lr.need ?? d.need),
    status,
    title: cleanDocTitle(asStr(lr.title ?? d.title)),
    requestedDocumentType: asStr(lr.requested_document_type ?? d.requested_document_type),
    requestedDocumentTypeIsCustom: Boolean(lr.requested_document_type_is_custom ?? d.requested_document_type_is_custom),
    flow: asStr(d.flow ?? lr.flow) || undefined,
    clientName: asStr(lr.client_name ?? client.name),
    clientPhone: gatedPhone(phoneGate, client.phone, lr.client_phone, d.client_phone),
    clientPhoneVisible: phoneGate.visible,
    clientPhoneHiddenReason: phoneGate.reason,
    serviceName: cleanDocTitle(asStr(service.title ?? service.name)),
    answers: asDict(lr.answers ?? d.answers),
    createdAt: asStr(lr.created_at ?? d.created_at),
    templateFile: normLawyerDocTemplateFile(lr.template_file ?? d.template_file),
    fulfillFileUrl: asStr(lr.fulfill_file_url ?? d.fulfill_file_url) || `/lawyers/me/document-requests/${asStr(lr.id ?? d.id)}/fulfill-file`,
    editorUrl: asStr(lr.editor_url ?? d.editor_url),
    meetingUrl: asStr(lr.meeting_url ?? d.meeting_url),
    canClaim: typeof lr.can_claim === "boolean" ? lr.can_claim : status === "open_pool",
    canOpenEditor: typeof lr.can_open_editor === "boolean" ? lr.can_open_editor : status === "claimed",
    serviceId: asStr(service.id ?? lr.service_id ?? d.service_id),
    templateId: asStr(template.id ?? lr.template_id ?? d.template_id),
    templateName: cleanDocTitle(asStr(template.title ?? template.name)),
    assignedLawyerName: asStr(lawyer.name) || [asStr(lawyer.first_name), asStr(lawyer.last_name)].filter(Boolean).join(" "),
    assignedLawyerUserId: asStr(lr.assigned_lawyer_user_id ?? d.assigned_lawyer_user_id ?? lawyer.id),
    secureChatRoomId: asStr(room.id ?? room.room_id ?? lr.secure_chat_room_id ?? d.secure_chat_room_id),
    request: normDocRequest(reqRaw),
  };
}
export async function listMyLawyerDocumentRequests(status?: "claimed" | "open_pool" | "completed"): Promise<LawyerDocumentRequest[]> {
  const qs = status ? `?status=${status}` : "";
  return listFrom(await http(`/lawyers/me/document-requests${qs}`), "items", "data", "requests").map(normLawyerDocRequest);
}
export async function getMyLawyerDocumentRequest(recordId: string): Promise<LawyerDocumentRequest> {
  return normLawyerDocRequest(await http(`/lawyers/me/document-requests/${recordId}`));
}
export type LawyerDocFulfillResult = {
  status: string;
  contractId: string;
  file: { fileName: string; mimeType: string; downloadUrl: string; inlineUrl: string; format: string } | null;
};
// Real multipart upload (field "file"), same pattern as uploadWorkspaceFile:
// http() forces JSON, so this sends the raw request itself. `fulfillFileUrl`
// is the record's own URL from the list/detail response — falling back to
// the documented path is only for a response that omitted it.
export async function fulfillLawyerDocumentRequestFile(
  fulfillFileUrl: string,
  file: File,
  notes?: string,
): Promise<LawyerDocFulfillResult> {
  const fd = new FormData();
  fd.append("file", file);
  if (notes) fd.append("notes", notes);
  const token = getToken();
  const res = await fetch(`${API_BASE}${fulfillFileUrl}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
  });
  if (!res.ok) throw await toApiError(res);
  const d = asDict(await res.json());
  const reqD = asDict(d.request);
  const fileD = d.file ? asDict(d.file) : null;
  return {
    status: asStr(reqD.status),
    contractId: asStr(reqD.contract_id),
    file: fileD
      ? { fileName: asStr(fileD.file_name), mimeType: asStr(fileD.mime_type), downloadUrl: asStr(fileD.download_url), inlineUrl: asStr(fileD.inline_url), format: asStr(fileD.format) }
      : null,
  };
}

// ── Call-center document-request pool ──────────────────────────────
// LEXGO_FRONTEND_DOCUMENT_CALLCENTER_EDITOR_FLOW.md: a client's "Advokat
// bilan to'ldirish" request no longer names a lawyer — it lands in this
// shared pool (assignment_mode "callcenter_pool") and whichever call-center
// advocate claims it first takes it; a second claim answers 409. Once
// claimed, the SAME record shows up through listMyLawyerDocumentRequests()
// above (status "claimed") with editorUrl/meetingUrl now populated.
export type DocumentRequestPoolItem = {
  id: string;
  status: string;
  title: string;
  // "Ariza", "Shartnoma", … or whatever the client wrote. Empty when none
  // was given — the field is optional on every flow that offers it.
  requestedDocumentType: string;
  requestedDocumentTypeIsCustom: boolean;
  clientName: string;
  clientPhone: string;
  clientPhoneVisible: boolean | null;
  clientPhoneHiddenReason: string;
  serviceName: string;
  need: string;
  createdAt: string;
  claimUrl: string;
  // "can_claim=true bo'lsa Ishni olish button active bo'lsin" — the backend's
  // own say, not re-derived from status.
  canClaim: boolean;
  flow?: string;
};
function normPoolItem(v: unknown): DocumentRequestPoolItem {
  const d = asDict(v);
  const client = asDict(d.client);
  const service = asDict(d.service);
  const template = asDict(d.template);
  const phoneGate = phoneGateOf([client, d], [d]);
  return {
    id: asStr(d.id),
    status: asStr(d.status),
    // The card's own first line is the document name; the service is its own
    // labelled row below it, so this must not fall back to the service.
    title: cleanDocTitle(asStr(d.title) || asStr(template.title) || asStr(template.name)),
    requestedDocumentType: asStr(d.requested_document_type),
    requestedDocumentTypeIsCustom: Boolean(d.requested_document_type_is_custom),
    flow: asStr(d.flow) || undefined,
    clientName: asStr(client.name),
    clientPhone: gatedPhone(phoneGate, client.phone, d.client_phone),
    clientPhoneVisible: phoneGate.visible,
    clientPhoneHiddenReason: phoneGate.reason,
    // Cleaned like the card's own title above it: the pool card prints both,
    // and one clean line over one raw line reads as two different documents.
    serviceName: cleanDocTitle(asStr(service.title) || asStr(service.name)),
    need: asStr(d.need),
    createdAt: asStr(d.created_at),
    claimUrl: asStr(d.claim_url) || `/call-center/document-requests/${asStr(d.id)}/claim`,
    canClaim: typeof d.can_claim === "boolean" ? d.can_claim : asStr(d.status) === "open_pool",
  };
}
// The doc's own alias, /callcenter/... (no hyphen), answers identically —
// this one matches the hyphenated form the doc leads with everywhere else.
export async function getDocumentRequestPool(): Promise<DocumentRequestPoolItem[]> {
  return listFrom(await http("/call-center/document-requests/open"), "items", "data").map(normPoolItem);
}
export type ClaimDocumentRequestResult = {
  recordId: string;
  documentRequestStatus: string;
  lawyerRequestStatus: string;
  editorUrl: string;
  meetingUrl: string;
  assignedLawyerUserId: string;
  // The claim opens a client↔advocate room; the workspace's Chat tab mounts
  // SecureChat on it, so it must not be thrown away here.
  secureChatRoomId: string;
  nextAction: string;
};
// 409 on a request someone else already claimed — ApiError carries that
// status straight through; the caller drops the card from the pool.
export async function claimDocumentRequest(claimUrl: string): Promise<ClaimDocumentRequestResult> {
  const d = asDict(await http(claimUrl, { method: "POST", body: JSON.stringify({}) }));
  const docReq = asDict(d.document_request);
  const lr = asDict(d.lawyer_request);
  const room = asDict(d.secure_chat_room);
  // The pool card knows the record id from its own claim URL; the response
  // does not have to repeat it for the caller to route to the workspace.
  const fromUrl = /document-requests\/([^/]+)\/claim/.exec(claimUrl);
  return {
    recordId: asStr(lr.id ?? d.id) || (fromUrl ? fromUrl[1] : ""),
    documentRequestStatus: asStr(docReq.status),
    lawyerRequestStatus: asStr(lr.status),
    editorUrl: asStr(lr.editor_url),
    meetingUrl: asStr(lr.meeting_url),
    assignedLawyerUserId: asStr(lr.assigned_lawyer_user_id),
    secureChatRoomId: asStr(room.id ?? room.room_id),
    nextAction: asStr(d.next_action),
  };
}

// ── Claimed request: editor / draft / meeting / finalize ───────────
// onlyoffice.configured=false until the backend wires a real document
// server — until then the advocate edits via editorFileDownloadUrl (open
// the draft DOCX in Word/LibreOffice) or the plain-text draft below, not an
// embedded OnlyOffice iframe (kept as an untouched passthrough object for
// when that ships, rather than typed out field by field here).
export type DocumentRequestEditorSession = {
  recordId: string;
  sessionId: string;
  provider: string;
  configured: boolean;
  onlyoffice: Record<string, unknown> | null;
  editorFileDownloadUrl: string;
  draftUrl: string;
  finalizeUrl: string;
};
function normEditorSession(v: unknown, fallbackRecordId = ""): DocumentRequestEditorSession {
  const d = asDict(v);
  const oo = d.onlyoffice ? asDict(d.onlyoffice) : null;
  const file = asDict(d.file);
  const rid = asStr(d.record_id) || fallbackRecordId;
  // The two specs disagree on this response: the older one lists `file`,
  // `draft_url` and `finalize_url`, the newer (winning) one shows only
  // record_id/session_id/provider/onlyoffice. All three URLs are a fixed
  // shape off the record id, so they are derived rather than trusted —
  // without this, Finalize would POST to the API root on the newer backend.
  const base = rid ? `/lawyers/me/document-requests/${rid}/editor` : "";
  return {
    recordId: rid,
    sessionId: asStr(d.session_id),
    provider: asStr(d.provider),
    // An explicit `configured: false` is honoured — pointing the embed at a
    // placeholder document-server URL would load nothing and leave a blank
    // pane instead of the MD's fallback buttons. But a backend that ships
    // the URL and simply omits the flag is configured, so absence of the
    // flag falls back to "is there a server URL to load from".
    configured: typeof oo?.configured === "boolean" ? oo.configured : !!asStr(oo?.document_server_url),
    onlyoffice: oo,
    editorFileDownloadUrl: asStr(file.download_url) || (base ? `${base}/file` : ""),
    draftUrl: asStr(d.draft_url) || (base ? `${base}/draft` : ""),
    finalizeUrl: asStr(d.finalize_url) || (base ? `${base}/finalize` : ""),
  };
}
export async function getDocumentRequestEditor(editorUrl: string): Promise<DocumentRequestEditorSession> {
  const fromUrl = /document-requests\/([^/]+)\/editor/.exec(editorUrl);
  return normEditorSession(await http(editorUrl), fromUrl ? fromUrl[1] : "");
}
// The advocate's plain-text/HTML draft — used only on the no-OnlyOffice
// fallback path; ignored once a real document server autosaves instead.
export async function saveDocumentRequestDraft(
  draftUrl: string,
  input: { content_html?: string; content_text?: string; document_json?: unknown },
): Promise<void> {
  await http(draftUrl, { method: "PUT", body: JSON.stringify(input) });
}
// Same CallSessionOut shape the existing LiveKit calling already returns
// elsewhere (see CcMeetingButton.tsx's startClientMeeting) — this reuses
// the app's one CallRoom component rather than a second meeting UI.
export type DocumentRequestMeeting = {
  id: string;
  roomId: string;
  livekitUrl: string;
  livekitRoom: string;
  livekitToken: string;
  provider: string;
  // LEXGO_CALL_ADAPTIVE_QUALITY_FRONTEND §"Yangi maydonlar" L21: the document
  // meeting payload carries the same two blocks as a call session, and they
  // were being dropped — so the 15-minute document meeting ran on library
  // defaults while the same call opened from a chat ran on the backend ladder.
  hints: CallConnectionHints | null;
  quality: CallQualityPolicy | null;
  // The same limit/extension block CallSession carries — the document
  // meeting is where the 15-minute cap actually applies.
  maxDurationMinutes: number;
  autoEndAt: string;
  remainingSeconds: number;
  paused: boolean;
  pauseExpiresAt: string;
  pausedRemainingSeconds: number;
  freeExtensionUsed: boolean;
  freeExtensionAvailable: boolean;
  freeExtensionMaxMinutes: number;
  paidExtensionPricePerMinute: number;
  pendingExtensionRequest: CallExtensionRequest | null;
  documentRequestId: string;
  documentLawyerRecordId: string;
  clientCallUsage: CallUsage | null;
  // The workspace's Meeting tab shows a participants count, and a room that
  // needs a second person before it starts has to say so.
  participantCount: number;
  minParticipantsRequired: boolean;
};
function normDocRequestMeeting(v: unknown): DocumentRequestMeeting {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    roomId: asStr(d.room_id),
    livekitUrl: asStr(d.livekit_url),
    livekitRoom: asStr(d.livekit_room),
    livekitToken: asStr(d.livekit_token),
    provider: asStr(d.provider),
    participantCount: asNum(d.participant_count),
    minParticipantsRequired: Boolean(d.min_participants_required),
    maxDurationMinutes: asNum(d.max_duration_minutes),
    autoEndAt: asStr(d.auto_end_at),
    remainingSeconds: asNum(d.remaining_seconds),
    hints: normHints(d.connection_hints),
    quality: normQuality(d.quality_policy),
    ...normCallLimits(d),
  };
}
export async function createDocumentRequestMeeting(
  meetingUrl: string,
  input: { call_type?: string; title?: string; max_duration_minutes?: number },
): Promise<DocumentRequestMeeting> {
  return normDocRequestMeeting(await http(meetingUrl, { method: "POST", body: JSON.stringify(input) }));
}
export type FinalizeDocumentRequestResult = {
  documentRequestStatus: string;
  lawyerRequestStatus: string;
  fileDownloadUrl: string;
  fileInlineUrl: string;
  fileFormat: string;
};
export async function finalizeDocumentRequest(finalizeUrl: string, notes?: string): Promise<FinalizeDocumentRequestResult> {
  const d = asDict(await http(finalizeUrl, { method: "POST", body: JSON.stringify({ notes: notes || "" }) }));
  const docReq = asDict(d.request);
  const lr = asDict(d.lawyer_request);
  const file = asDict(d.file);
  return {
    documentRequestStatus: asStr(docReq.status),
    lawyerRequestStatus: asStr(lr.status),
    fileDownloadUrl: asStr(file.download_url),
    fileInlineUrl: asStr(file.inline_url),
    fileFormat: asStr(file.format),
  };
}

// The backend derives the questionnaire from the service's own template, so
// `questionnaire` is normally left out; it is accepted here so a caller that
// already holds the field list can send it and never depend on the echo.
export async function createServiceDocumentRequest(
  serviceId: string,
  input?: { answers?: Record<string, unknown>; title?: string; document_type?: string; questionnaire?: TemplateQuestion[] },
): Promise<DocumentRequest> {
  return normDocRequest(
    await http(`/services/${serviceId}/document-requests`, {
      method: "POST",
      body: JSON.stringify({ answers: {}, ...input }),
    }),
  );
}

// ── Document requests (contract/application flow) ─────────────────
export type ContractFile = {
  id: string;
  fileName: string;
  mimeType: string;
  fileBase64: string;
  inlineUrl: string;
  downloadUrl: string;
};
export type DocumentRequest = {
  id: string;
  // "Ariza", "Shartnoma", … or whatever the client wrote. Empty when none
  // was given — the field is optional on every flow that offers it.
  requestedDocumentType: string;
  requestedDocumentTypeIsCustom: boolean;
  contractId?: string;
  orderId?: string;
  paymentId?: string;
  templateId: string;
  title: string;
  documentType: string;
  status: string; // questionnaire | awaiting_payment | payment_pending | file_ready
  price: number;
  currency: string;
  questionnaire: TemplateQuestion[];
  answers: Record<string, unknown>;
  contractFile?: ContractFile;
  paymentUrl?: string; // provider checkout link returned by the pay call
  // "LGD-20260928-F9D03095" (backend 2026-09-28) — what the client and the
  // advocate quote at each other instead of the UUID.
  workId: string;
  // The 15-minute window that opens when the advocate finalises the document.
  // GET /document-requests/{id} spells it out flat; normRating reads either
  // that or the nested shape the urgent module uses.
  rating: UrgentRating;
  createdAt: string;
  // LEXGO_FRONTEND_DOCUMENT_PAYMENT_SKIP_AND_LAWYER_INBOX_2026-09-22.md: the
  // payment provider isn't really connected yet, so service-document
  // requests (manual/AI/lawyer flows) are auto-confirmed paid server-side —
  // any of these being true means "do not show a payment screen", even for
  // a status string ("awaiting_payment") that used to imply one.
  paid?: boolean;
  paymentStatus?: string;
  requiresPayment?: boolean;
  autoConfirmPayment?: boolean;
  // LEXGO_FRONTEND_DOCUMENT_CALLCENTER_EDITOR_FLOW.md: once a call-center
  // advocate claims the request the client's wait screen can name who is
  // handling it, instead of an anonymous "someone is on it".
  assignedLawyerName?: string;
  // ── The advocate-hold gate ──────────────────────────────────────
  // GET /document-requests/{id} has carried these four for a while and
  // normDocRequest was throwing them away, which is why the wait screen
  // became a dead end: the panel could not know an advocate was holding
  // the row, could not know the constructor was still open to the client,
  // and could not say why a second request was refused. Verified on the
  // live held row 1da1b8d2 — 39 fields, all four present, constructor_action
  // fully populated with prompt_required true and all four URLs.
  //
  // lawyerRequestActive — an advocate has this document.
  // canSendLawyerRequest — may another request be sent for it. False for
  //   the whole life of the hold; the reason below is the sentence to show.
  // constructorAction — whether the client may still fill it themselves,
  //   and whether to ask before opening.
  lawyerRequestActive: boolean;
  canSendLawyerRequest: boolean;
  lawyerRequestBlockReason: string;
  constructorAction: DocConstructorAction | null;
  gate?: DocPaymentGate | null;
  paymentRequired?: boolean;
};

// LEXGO_FRONTEND_DOC_ANALYSIS_PAYMENT_GATE_2026-09-28.md. A lawyer review is
// priced by the document's page count, and past the free allowance the request
// does not reach the advocates until the fee is approved over Telegram. The
// four endpoints that can open a gate all answer in the same shape.
//
// Verified 2026-09-29: GET /platform/policies → items.document_analysis gives
// the live price table (1-10 pages 149 000, 11-20 299 000, 21-30 499 000,
// each further page 15 000, urgent +50%, written opinion 99 000 UZS). The gate
// itself has never fired on the test account, so the response fields below are
// taken from the MD and read defensively — a deployment that sends none of
// them behaves exactly as it does today.
export type DocPaymentGate = {
  id: string;
  status: string;
  paymentId: string;
  amount: number;
  currency: string;
  pageCount: number;
  includedPages: number;
  extraPages: number;
  // 2026-11-21 contract §1.3: the fee is paid through Click or ATMOS — its
  // provider and the checkout page (https only, opened as given; empty when
  // the provider was down and a fresh link is to be asked for).
  provider: string;
  paymentUrl: string;
};
export type DocLawyerSubmitResult = {
  request: DocumentRequest;
  // true ⇒ do NOT tell the client it went to the advocates.
  paymentRequired: boolean;
  gate: DocPaymentGate | null;
  // §4 of the constructor-prompt MD: the repeat was refused, nothing new was
  // created.
  alreadyExists: boolean;
  canSendLawyerRequest: boolean;
  message: string;
  constructorAction: DocConstructorAction | null;
};
function normDocPaymentGate(v: unknown, paymentRaw?: unknown): DocPaymentGate | null {
  if (!v || typeof v !== "object") return null;
  const d = asDict(v);
  if (!d.id && !d.payment_id && !d.amount) return null;
  const pay = asDict(paymentRaw);
  return {
    id: asStr(d.id),
    status: asStr(d.status),
    paymentId: asStr(d.payment_id),
    amount: uzs(d, "amount"),
    currency: asStr(d.currency, "UZS"),
    pageCount: asNum(d.page_count),
    includedPages: asNum(d.included_pages),
    extraPages: asNum(d.extra_pages),
    provider: asStr(d.provider ?? pay.provider).toLowerCase(),
    paymentUrl: safePaymentUrl(d.payment_url) || safePaymentUrl(pay.payment_url),
  };
}
// Every lawyer-review POST goes through this, so one reading of the answer
// serves all four entry points.
export function normDocLawyerSubmit(v: unknown): DocLawyerSubmitResult {
  const d = asDict(v);
  return {
    request: normDocRequest(d.request ?? d.document_request ?? d),
    paymentRequired: Boolean(d.payment_required),
    gate: normDocPaymentGate(d.payment_gate, d.payment),
    alreadyExists: Boolean(d.already_exists),
    canSendLawyerRequest: d.can_send_lawyer_request !== false,
    message: asStr(d.message) || asStr(d.detail),
    constructorAction: normConstructorAction(d.constructor_action),
  };
}
// The statuses the gate puts the two records into while it is open, and the
// one it leaves behind when the fee is refused.
export const DOC_PAYMENT_WAIT = new Set(["payment_required", "pending_payment"]);
export const DOC_PAYMENT_CANCELLED = "payment_cancelled";
export const DOC_PAYMENT_STOPPED = new Set([DOC_PAYMENT_CANCELLED, "payment_rejected"]);

export type DocPayPhase = "" | "wait" | "cancelled";
export function docPayPhase(status: string, lawyerFlow = false, required = false): DocPayPhase {
  const s = (status || "").toLowerCase();
  if (DOC_PAYMENT_STOPPED.has(s)) return "cancelled";
  if (DOC_PAYMENT_WAIT.has(s)) return "wait";
  if (s === "awaiting_payment" && (lawyerFlow || required)) return "wait";
  return "";
}

export type DocRealtimeKind = "required" | "pooled" | "rejected" | "created" | "changed";
export type DocRealtime = { kind: DocRealtimeKind; name: string; ids: string[]; gate: DocPaymentGate | null };
const DOC_REALTIME: Record<string, DocRealtimeKind> = {
  "document_request.payment_required": "required",
  "document_request.pool_created": "pooled",
  "document_request.sent": "pooled",
  "document_request.payment_approved": "pooled",
  "document_request.payment_rejected": "rejected",
  "document_request.payment_cancelled": "rejected",
  "support.assist_document_request_created": "created",
  document_review_payment_required: "required",
  document_review_payment_approved: "pooled",
  document_review_payment_rejected: "rejected",
};
export function docRealtimeOf(ev: Record<string, unknown>): DocRealtime | null {
  let name = asStr(ev.event);
  let src: Dict = ev;
  if (name === "notification.created") {
    const n = asDict(ev.notification);
    src = asDict(n.data ?? n.meta);
    name = asStr(src.event);
  }
  const kind = DOC_REALTIME[name] ?? (name.startsWith("document_request.") ? "changed" : null);
  if (!kind) return null;
  const action = asDict(src.action ?? asDict(src.message).action);
  const ids = new Set<string>();
  const add = (v: unknown) => {
    const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    if (s) ids.add(s);
  };
  for (const x of [src, action, asDict(src.lawyer_request), asDict(action.lawyer_request), asDict(src.payment_gate)]) {
    add(x.document_request_id);
    add(x.request_id);
  }
  for (const x of [asDict(src.document_request), asDict(action.document_request)]) {
    add(x.document_request_id);
    if (!x.document_request_id) add(x.id);
  }
  add(asDict(src.request).id);
  add(asDict(action.request).id);
  const gate = kind === "required" || kind === "created" ? normDocPaymentGate(src.payment_gate ?? action.payment_gate ?? (kind === "required" ? src : null)) : null;
  return { kind, name, ids: [...ids], gate };
}

// Is an advocate holding this document right now?
//
// The record carries no flag for it. Verified against production on
// 2026-09-28: GET /document-requests/{id} has no lawyer_request, no
// assigned_lawyer and no assignment_mode — the list rows are thinner still
// (id, template_id, title, status, price, currency, created_at). So status
// is the only honest signal, and it is a sufficient one: a lawyer-flow row
// only ever sits in these three before its file is delivered, and the
// constructor's own lifecycle (questionnaire → ready_to_generate →
// payment_pending → file_ready) never enters any of them.
//
// "claimed" is here for completeness rather than from observation: live
// document rows stay "lawyer_review" even after an advocate claims the work
// — "claimed" is the lawyer_request's own status — but stageFor() has always
// read it, so the two agree.
const LAWYER_HELD_STATUSES = new Set(["open_pool", "claimed", "lawyer_review"]);
export function isLawyerHeld(r: { status: string } | null | undefined): boolean {
  return !!r && LAWYER_HELD_STATUSES.has(r.status);
}

// See DocumentRequest.paid's comment — true means the payment step is
// already settled (or was never required) regardless of `status`.
export function isDocPaymentSkipped(r: Pick<DocumentRequest, "paid" | "paymentStatus" | "requiresPayment" | "autoConfirmPayment">): boolean {
  return r.paid === true || r.paymentStatus === "paid" || r.requiresPayment === false || r.autoConfirmPayment === true;
}

function normDocRequest(v: unknown): DocumentRequest {
  const d = asDict(v);
  const cf = d.contract_file ? asDict(d.contract_file) : null;
  const pay = asDict(d.payment);
  const lr = asDict(d.lawyer_request);
  const al = asDict(d.assigned_lawyer ?? lr.assigned_lawyer);
  return {
    id: asStr(d.id),
    requestedDocumentType: asStr(d.requested_document_type),
    requestedDocumentTypeIsCustom: Boolean(d.requested_document_type_is_custom),
    workId: asStr(d.work_id ?? lr.work_id),
    rating: normRating(d.rating, d),
    contractId: asStr(d.contract_id) || undefined,
    orderId: asStr(d.order_id) || undefined,
    paymentId: asStr(d.payment_id) || undefined,
    templateId: asStr(d.template_id ?? d.templateId),
    title: cleanDocTitle(asStr(d.title)),
    documentType: asStr(d.document_type ?? d.documentType),
    status: asStr(d.status),
    price: uzs(d, "price"),
    currency: asStr(d.currency, "UZS"),
    // `fields` is what every other document endpoint calls this array.
    questionnaire: sortFields(asArr(asArr(d.questionnaire).length ? d.questionnaire : d.fields).map(normQuestion)),
    answers: (d.answers as Record<string, unknown>) ?? {},
    createdAt: asStr(d.created_at),
    paid: typeof d.paid === "boolean" ? d.paid : undefined,
    paymentStatus: asStr(d.payment_status) || undefined,
    requiresPayment: typeof d.requires_payment === "boolean" ? d.requires_payment : undefined,
    autoConfirmPayment: typeof d.auto_confirm_payment === "boolean" ? d.auto_confirm_payment : undefined,
    assignedLawyerName: asStr(al.name ?? al.full_name ?? d.assigned_lawyer_name) || undefined,
    lawyerRequestActive: Boolean(d.lawyer_request_active),
    // Absent means allowed — the same convention ClientDocFlowItem already
    // uses, so an older deployment that omits the flag does not lock the
    // client out of asking for an advocate at all.
    canSendLawyerRequest: d.can_send_lawyer_request !== false,
    lawyerRequestBlockReason: asStr(d.lawyer_request_block_reason),
    constructorAction: normConstructorAction(d.constructor_action),
    gate: normDocPaymentGate(d.payment_gate, d.payment),
    paymentRequired: d.payment_required === true,
    contractFile: cf
      ? {
          id: asStr(cf.id),
          fileName: asStr(cf.file_name),
          mimeType: asStr(cf.mime_type) || mimeFromName(asStr(cf.file_name)),
          fileBase64: asStr(cf.file_base64),
          inlineUrl: asStr(cf.inline_url),
          downloadUrl: asStr(cf.download_url),
        }
      : undefined,
    paymentUrl:
      safePaymentUrl(
        typeof d.payment === "string" ? d.payment : (d.payment_url ?? pay.payment_url ?? asDict(d.invoice ?? pay.invoice).payment_url),
      ) || undefined,
  };
}

// The signed-in user's document requests (newest first), for mapping status
// back onto template cards so a paid document isn't paid for twice.
export async function listDocumentRequests(): Promise<DocumentRequest[]> {
  return listFrom(await http("/document-requests"), "items", "data", "requests").map(normDocRequest);
}

export async function createDocumentRequest(input: {
  template_id?: string;
  order_id?: string;
  document_type: string;
  title: string;
  questionnaire?: TemplateQuestion[];
  answers?: Record<string, unknown>;
  price?: number; // whole so'm (legacy UZS)
  currency?: string;
}): Promise<DocumentRequest> {
  return normDocRequest(
    await http("/document-requests", { method: "POST", body: JSON.stringify({ currency: "UZS", ...input }) }),
  );
}
export async function updateDocumentAnswers(
  requestId: string,
  answers: Record<string, unknown>,
): Promise<DocumentRequest> {
  return normDocRequest(
    await http(`/document-requests/${requestId}/answers`, { method: "PUT", body: JSON.stringify({ answers }) }),
  );
}
export async function payDocumentRequest(
  requestId: string,
  // Click or ATMOS only (2026-11-21 contract §1).
  provider: "click" | "atmos",
  amount: number, // whole so'm, as read by normDocRequest (legacy UZS, not tiyin)
): Promise<DocumentRequest> {
  return normDocRequest(
    await http(`/document-requests/${requestId}/payments`, {
      method: "POST",
      body: JSON.stringify({ provider, amount: Math.round(amount), currency: "UZS", provider_payload: {} }),
    }),
  );
}
// Click (integration §9): amount 0 — the backend charges the stored price.
// `file_ready` back means this environment confirms by itself and there is
// nothing to open; otherwise the payment is approved in Click.
export async function payDocumentRequestClick(requestId: string): Promise<{ req: DocumentRequest; payment: ClickPayment | null }> {
  const raw = await http(`/document-requests/${encodeURIComponent(requestId)}/payments`, {
    method: "POST",
    body: JSON.stringify({ provider: "click", amount: 0, currency: "UZS", provider_payload: {} }),
  });
  const req = normDocRequest(raw);
  return { req, payment: req.status === "file_ready" ? null : clickPaymentOf(raw) };
}
export async function getDocumentRequest(requestId: string): Promise<DocumentRequest> {
  return normDocRequest(await http(`/document-requests/${requestId}`));
}

// Real-time preview: the backend fills {{placeholder}}s with the given
// (possibly incomplete) answers so the client sees the document taking shape
// before generating it. Called debounced (300-500ms) on every answer change.
export type DocumentPreview = {
  previewText: string;
  missingRequiredFields: { name: string; key: string; label: string }[];
  canGenerate: boolean;
  completionPercent: number;
};
export async function previewDocumentRequest(
  requestId: string,
  answers: Record<string, unknown>,
): Promise<DocumentPreview> {
  const d = asDict(await http(`/document-requests/${requestId}/preview`, { method: "POST", body: JSON.stringify({ answers }) }));
  return {
    previewText: asStr(d.preview_text ?? d.final_text),
    missingRequiredFields: asArr(d.missing_required_fields).map((x) => {
      const y = asDict(x);
      return { name: asStr(y.name), key: asStr(y.key ?? y.name), label: asStr(y.label) };
    }),
    canGenerate: Boolean(d.can_generate),
    completionPercent: typeof d.completion_percent === "number" ? d.completion_percent : 0,
  };
}

// Unlock rules for a document request's file (GET …/unlock-policy). A client
// can generate and download only after the payment is confirmed; staff always
// can. `formats` is whatever the backend can render for this template — a
// template's source file decides that, not the frontend.
export type DocUnlockPolicy = {
  status: string;
  paid: boolean;
  requiresPayment: boolean;
  amount: number;
  currency: string;
  paymentId?: string;
  canGenerate: boolean;
  formats: string[];
};
export async function getDocumentUnlockPolicy(requestId: string): Promise<DocUnlockPolicy> {
  const d = asDict(await http(`/document-requests/${requestId}/unlock-policy`));
  return {
    status: asStr(d.status),
    paid: Boolean(d.paid),
    requiresPayment: d.requires_payment == null ? !d.paid : Boolean(d.requires_payment),
    amount: uzs(d, "amount"),
    currency: asStr(d.currency, "UZS"),
    paymentId: asStr(d.payment_id) || undefined,
    canGenerate: Boolean(d.can_generate),
    formats: asArr(d.formats).map((f) => asStr(f).toLowerCase()).filter(Boolean),
  };
}
// Fill the template with the saved answers and build the file (402 = not paid yet).
export async function generateDocumentRequest(requestId: string): Promise<DocumentRequest> {
  return normDocRequest(await http(`/document-requests/${requestId}/generate`, { method: "POST" }).finally(planUsageChanged));
}
// The generated file itself (an attachment, not a link) — PDF or DOCX depending
// on the template; don't restrict Accept to one format. 402 = not paid, 409 = not generated yet.
export async function getDocumentRequestFile(requestId: string): Promise<Blob> {
  return httpBlob(`/document-requests/${requestId}/file`);
}

// ── The client's side of a document request: chat and audio call ──
// lexgo_frontend_doc_chat_update.md §3 and
// LEXGO_MEETING_EXTENSION_FRONTEND_UPDATE.md §"Client audio call".

// Until a call-center advocate claims the work there is nobody to talk to,
// which the backend reports as available:false rather than a 404.
export type DocumentRequestChat = { available: boolean; roomId: string; messagesUrl: string; uploadUrl: string; wsUrl: string };
export async function getDocumentRequestChat(requestId: string): Promise<DocumentRequestChat> {
  const d = asDict(await http(`/document-requests/${requestId}/chat`));
  const room = asDict(d.room);
  return {
    available: Boolean(d.available),
    roomId: asStr(room.id ?? room.room_id ?? d.room_id),
    messagesUrl: asStr(d.messages_url),
    uploadUrl: asStr(d.upload_url),
    wsUrl: asStr(d.ws_url),
  };
}
// The client may ring their advocate up to three times per document request
// ("limit: 3 marta"); the 4th attempt is a 429, which the caller must show
// rather than retry.
export async function startDocumentRequestAudioCall(requestId: string): Promise<CallSession> {
  return normCall(await http(`/document-requests/${requestId}/calls/audio`, { method: "POST", body: "{}" }));
}
// "Konstruktor hujjatimni tekshirib bering" — a document the client filled in
// themselves, handed to the same call-center pool for a lawyer to check.
export async function requestDocumentLawyerReview(
  requestId: string,
  need: string,
  requestedDocumentType?: string,
  pageCount?: number,
): Promise<DocumentRequest> {
  return (await requestDocumentLawyerReviewGated(requestId, need, requestedDocumentType, pageCount)).request;
}
// This one can also come back refused rather than gated — the same document
// already has a live advocate request — so its result carries alreadyExists
// and the backend's own sentence for it.
export async function requestDocumentLawyerReviewGated(
  requestId: string,
  need: string,
  requestedDocumentType?: string,
  pageCount?: number,
): Promise<DocLawyerSubmitResult> {
  const body: Record<string, unknown> = { need };
  if (requestedDocumentType) body.requested_document_type = requestedDocumentType;
  if (pageCount && pageCount > 0) body.page_count = pageCount;
  return normDocLawyerSubmit(await http(`/document-requests/${requestId}/lawyer-review`, { method: "POST", body: JSON.stringify(body) }));
}

// ── Client's own document requests, across all 3 fill methods ─────
// LEXGO_CLIENT_DOCUMENT_REQUESTS_PAGE_FRONTEND.md: one list — self-filled,
// AI-drafted, lawyer-assisted — with a real status/next-step per item, so the
// client has somewhere to come back to and check "is my document ready yet"
// without re-opening the service it came from. `tabs` in the raw response
// is a fixed, known set (all/self/ai/lawyer) — not re-derived here, the
// frontend renders the same 4 every time and just refetches per `mode`.
export type ClientDocFlowMode = "manual" | "ai" | "lawyer";
// LEXGO_DOCUMENT_TITLE_CONSTRUCTOR_PROMPT_UPDATE_2026-09-29.md §3-§5. The
// backend now answers the question the frontend had been deducing from status:
// is an advocate holding this document, may another request be sent, and may
// the client carry on filling it in themselves.
//
// Measured on 2026-09-29: every one of the 50 rows of
// GET /document-requests/service-flow carries all of it, and
// GET /document-requests/{id} and GET /document-requests carry NONE of it —
// so anything that needs this has to read the service-flow endpoint.
export type DocConstructorAction = {
  available: boolean;
  // true only on a row an advocate is actually holding — 10 of 50 live rows.
  promptRequired: boolean;
  event: string;
  title: string;
  message: string;
  // The backend's own words for the two buttons' meanings.
  yesAction: string;
  noAction: string;
  continueUrl: string;
  answersUrl: string;
  previewUrl: string;
  generateUrl: string;
};
function normConstructorAction(v: unknown): DocConstructorAction | null {
  if (!v || typeof v !== "object") return null;
  const d = asDict(v);
  if (!("available" in d) && !d.continue_url) return null;
  return {
    available: d.available !== false,
    promptRequired: Boolean(d.prompt_required),
    event: asStr(d.event),
    title: asStr(d.title),
    message: asStr(d.message),
    yesAction: asStr(d.yes_action, "open_constructor"),
    noAction: asStr(d.no_action, "wait_for_lawyer"),
    continueUrl: asStr(d.continue_url),
    answersUrl: asStr(d.answers_url),
    previewUrl: asStr(d.preview_url),
    generateUrl: asStr(d.generate_url),
  };
}

export type ClientDocFlowItem = {
  id: string;
  mode: string;
  title: string;
  // "Ariza", "Shartnoma", … or whatever the client wrote. Empty when none
  // was given — the field is optional on every flow that offers it.
  requestedDocumentType: string;
  requestedDocumentTypeIsCustom: boolean;
  status: string;
  statusLabel: string;
  nextAction: string;
  assignedLawyer: { id: string; name: string; phone: string; role: string } | null;
  // LEXGO_FRONTEND_DOCUMENT_CALLCENTER_EDITOR_FLOW.md §"Client: o'z
  // requestlari va tayyor file" lists "meeting status" among what this page
  // shows. The backend sends it either as a nested object or as a plain
  // label, so both shapes are accepted rather than betting on one.
  meeting: { status: string; active: boolean; roomId: string; callId: string } | null;
  // The private room opened when an advocate took the request. Without it the
  // client had no route back to the conversation after closing the order
  // modal — the one place the advocate asks them anything.
  secureChatRoomId: string;
  file: { ready: boolean; downloadUrl: string; inlineUrl: string; format: string };
  // "LGD-20260928-F9D03095". GET /document-requests/{id} carries it, but the
  // service-flow rows this list is built from do NOT yet — so it is read
  // where it appears and the UI falls back to nothing rather than a UUID.
  workId: string;
  rating: UrgentRating;
  // Server truth about the advocate hold, replacing the status guess.
  // `canSendLawyerRequest` defaults to true so an older deployment that does
  // not send it keeps today's behaviour instead of locking every button.
  lawyerRequestActive: boolean;
  canSendLawyerRequest: boolean;
  lawyerRequestBlockReason: string;
  constructorAction: DocConstructorAction | null;
  // actions.constructor_* — where the client's own half of a held document
  // lives. Present and populated on every live row.
  constructorUrls: { continueUrl: string; answersUrl: string; previewUrl: string; generateUrl: string };
  // The catalogue service this request came from, as the row itself names it
  // (39 of 50 live rows carry it, with its id and document_template_id). It is
  // the id the full-page constructor is keyed on, so keeping it is what lets
  // "Konstruktorda davom etish" go straight there instead of trying to find
  // the service again by searching the catalogue for the request's title.
  service: BackendService | null;
  // The template the request is filled from (document_request.template_id).
  // Services can be removed while their templates stay — on 2026-10-22 every
  // live row had lost its service and 36 of 37 still named a live template —
  // so the builder is opened through the template, not the service.
  templateId: string;
  payment: DocFlowPayment;
  createdAt: string;
  updatedAt: string;
};
export type DocFlowPayment = { required: boolean; status: string; amount: number; currency: string };
function normDocFlowPayment(d: Dict): DocFlowPayment {
  const gate = asDict(d.payment_gate);
  const req = asDict(d.document_request);
  const lr = asDict(d.lawyer_request);
  const gateStatus = asStr(gate.status);
  return {
    required:
      d.payment_required === true ||
      req.payment_required === true ||
      gateStatus === "pending" ||
      DOC_PAYMENT_WAIT.has(asStr(d.status)) ||
      DOC_PAYMENT_WAIT.has(asStr(lr.status)),
    status: gateStatus || asStr(d.payment_status) || asStr(req.payment_status),
    amount: Math.max(0, uzsOpt(gate, "amount") ?? uzsOpt(d, "payment_amount", "amount") ?? uzsOpt(req, "price") ?? uzsOpt(d, "price") ?? 0),
    currency: asStr(gate.currency) || asStr(req.currency) || asStr(d.currency) || "UZS",
  };
}
function normClientDocFlowItem(v: unknown): ClientDocFlowItem {
  const d = asDict(v);
  // Same filename leftovers as the catalogue: the request is named after the
  // template it came from.
  const lawyer = d.assigned_lawyer ? asDict(d.assigned_lawyer) : null;
  const file = asDict(d.file);
  const actions = asDict(d.actions);
  const meetRaw = d.meeting ?? d.active_meeting ?? d.meeting_status;
  const meetD = meetRaw && typeof meetRaw === "object" ? asDict(meetRaw) : null;
  const meetLabel = typeof meetRaw === "string" ? meetRaw : asStr(meetD?.status_label) || asStr(meetD?.status);
  return {
    id: asStr(d.id),
    // "self" was the spelling the first version of this endpoint used.
    mode: asStr(d.mode) === "self" ? "manual" : asStr(d.mode),
    title: cleanDocTitle(asStr(d.title)),
    requestedDocumentType: asStr(d.requested_document_type),
    requestedDocumentTypeIsCustom: Boolean(d.requested_document_type_is_custom),
    status: asStr(d.status),
    statusLabel: asStr(d.status_label),
    nextAction: asStr(d.next_action),
    assignedLawyer: lawyer && (lawyer.name || lawyer.id) ? { id: asStr(lawyer.id), name: asStr(lawyer.name), phone: asStr(lawyer.phone), role: asStr(lawyer.role) } : null,
    meeting:
      meetD || meetLabel
        ? {
            status: meetLabel,
            active: meetD ? Boolean(meetD.active ?? meetD.is_active ?? asStr(meetD.status) === "active") : /active|live|ongoing|davom/i.test(meetLabel),
            roomId: asStr(meetD?.room_id),
            callId: asStr(meetD?.id) || asStr(meetD?.call_id),
          }
        : null,
    // The field has lived under several names across the document endpoints;
    // the meeting room is the same secure-chat room, so it is the last resort.
    secureChatRoomId:
      asStr(d.secure_chat_room_id) ||
      asStr(asDict(d.secure_chat_room).id) ||
      asStr(asDict(d.lawyer_request).secure_chat_room_id) ||
      asStr(d.chat_room_id) ||
      asStr(d.room_id) ||
      asStr(meetD?.room_id),
    workId: asStr(d.work_id ?? asDict(d.document_request).work_id),
    rating: normRating(d.rating, d),
    file: {
      ready: Boolean(file.ready),
      downloadUrl: asStr(file.download_url) || asStr(actions.file_download_url),
      inlineUrl: asStr(file.inline_url),
      format: asStr(file.format),
    },
    lawyerRequestActive: Boolean(d.lawyer_request_active),
    // Absent means "no rule stated": an older deployment must not silently
    // lock every send button.
    canSendLawyerRequest: d.can_send_lawyer_request !== false,
    lawyerRequestBlockReason: asStr(d.lawyer_request_block_reason),
    constructorAction: normConstructorAction(d.constructor_action),
    constructorUrls: {
      continueUrl: asStr(actions.constructor_continue_url),
      answersUrl: asStr(actions.constructor_answers_url),
      previewUrl: asStr(actions.constructor_preview_url),
      generateUrl: asStr(actions.constructor_generate_url),
    },
    // null rather than a service with an empty id: the callers' question is
    // "do I know which service this is", and an object that answers it with ""
    // is the shape that sends them looking it up by title instead.
    service: asDict(d.service).id ? normService(d.service) : null,
    templateId: asStr(asDict(d.document_request).template_id ?? d.template_id ?? asDict(d.service).document_template_id),
    payment: normDocFlowPayment(d),
    createdAt: asStr(d.created_at),
    updatedAt: asStr(d.updated_at),
  };
}
// Work the client still has to come back to: anything not delivered and not
// cancelled. Used by the cases page, which is where they look for "what is
// still open" rather than in the documents list.
const DOC_FLOW_DONE = new Set(["completed", "done", "closed", "cancelled", "canceled", "rejected", "refunded", "delivered", "payment_cancelled", "payment_rejected"]);
export function isDocFlowOpen(it: ClientDocFlowItem): boolean {
  if (it.file.ready) return false;
  return !DOC_FLOW_DONE.has((it.status || "").toLowerCase());
}
// LEXGO_REALTIME_AND_LIGHT_API_FRONTEND.md: paged (items/count/total/limit/
// offset/tabs) and every row is a summary now — the unpaged call was ~2MB.
export const DOC_FLOW_PAGE = 20;
export type ClientDocFlowPage = { items: ClientDocFlowItem[]; total: number; offset: number; limit: number; hasMore: boolean };
export async function listClientDocumentFlowPage(
  filters?: { mode?: ClientDocFlowMode; status?: string; limit?: number; offset?: number },
): Promise<ClientDocFlowPage> {
  const qs = new URLSearchParams();
  if (filters?.mode) qs.set("mode", filters.mode);
  if (filters?.status) qs.set("status", filters.status);
  const limit = Math.max(1, Math.min(filters?.limit ?? DOC_FLOW_PAGE, 100));
  const offset = Math.max(0, filters?.offset ?? 0);
  qs.set("limit", String(limit));
  qs.set("offset", String(offset));
  const raw = await http(`/document-requests/service-flow?${qs}`);
  const d = asDict(raw);
  const items = listFrom(raw, "items", "data").map(normClientDocFlowItem);
  // `total` is only on the paged shape; an older backend answering with a bare
  // array is treated as "this is everything".
  const total = d.total === undefined ? offset + items.length : asNum(d.total);
  return { items, total, offset, limit, hasMore: offset + items.length < total && items.length >= limit };
}
export async function listClientDocumentFlow(filters?: { mode?: ClientDocFlowMode; status?: string }): Promise<ClientDocFlowItem[]> {
  return (await listClientDocumentFlowPage({ ...filters, limit: DOC_FLOW_PAGE, offset: 0 })).items;
}

// ── Organizations (advocate orgs) ─────────────────────────────────
export type Organization = {
  id: string;
  name: string;
  organizationType: string;
  phone: string;
  inn: string;
  region: string;
  address: string;
  verificationStatus: string;
  ownerUserId: string;
};
function normOrg(v: unknown): Organization {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    name: asStr(d.name),
    organizationType: asStr(d.organization_type),
    phone: asStr(d.phone),
    inn: asStr(d.inn),
    region: asStr(d.region),
    address: asStr(d.address),
    verificationStatus: asStr(d.verification_status),
    ownerUserId: asStr(d.owner_user_id),
  };
}
export type OrgMember = { id: string; userId: string; title: string; status: string; organizationId: string; organizationName: string; createdAt: string };
function normMember(v: unknown): OrgMember {
  const d = asDict(v);
  const org = asDict(d.organization);
  return {
    id: asStr(d.id),
    userId: asStr(d.user_id),
    title: asStr(d.title),
    status: asStr(d.status),
    organizationId: asStr(d.organization_id ?? org.id),
    // OrganizationMemberOut carries no name today; read it if it ever does.
    organizationName: asStr(d.organization_name ?? org.name),
    createdAt: asStr(d.created_at),
  };
}
export async function listOrganizations(): Promise<Organization[]> {
  return listFrom(await http("/organizations"), "organizations", "items", "data").map(normOrg);
}
export async function createOrganization(input: {
  name: string;
  organization_type?: string;
  phone?: string;
  inn?: string;
  region?: string;
  address?: string;
}): Promise<Organization> {
  return normOrg(await http("/organizations", { method: "POST", body: JSON.stringify(input) }));
}
export async function listOrgMembers(orgId: string): Promise<OrgMember[]> {
  return listFrom(await http(`/organizations/${orgId}/members`), "members", "items", "data").map(normMember);
}
// Organization invitations (backend dc210de, handoff 2026-12-06 §17.2 item
// 4): adding someone else now creates a member with status "invited" that
// turns "active" only when that person accepts. There is no push for the
// invitee, so the app reads its own invitations when it opens.
export async function listMyOrgInvitations(signal?: AbortSignal): Promise<OrgMember[]> {
  return listFrom(await http("/organizations/invitations/mine", { signal }), "items", "data", "invitations")
    .map(normMember)
    .filter((m) => m.organizationId && (!m.status || m.status === "invited"));
}
const memberPath = (orgId: string, userId: string, act: "accept" | "decline") =>
  `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}/${act}`;
export async function acceptOrgInvitation(orgId: string, userId: string): Promise<OrgMember> {
  return normMember(await http(memberPath(orgId, userId, "accept"), { method: "POST" }));
}
export async function declineOrgInvitation(orgId: string, userId: string): Promise<OrgMember> {
  return normMember(await http(memberPath(orgId, userId, "decline"), { method: "POST" }));
}
export async function addOrgMember(
  orgId: string,
  input: { user_id: string; title?: string; role_id?: string },
): Promise<OrgMember> {
  return normMember(await http(`/organizations/${orgId}/members`, { method: "POST", body: JSON.stringify(input) }));
}

// ── Secure chat ───────────────────────────────────────────────────
// lexgo_frontend_doc_chat_update.md: a message is text, a file, or a voice
// note. The file lives behind an authed endpoint, so meta.download_url is
// fetched with the bearer token like every other file in this app — never
// linked directly.
export type SecureFilePreview = {
  supported: boolean;
  kind: string;
  viewer: string;
  openMode: string;
  inlineUrl: string;
  downloadUrl: string;
};
export type SecureMessageFile = {
  fileName: string;
  mimeType: string;
  size: number;
  downloadUrl: string;
  inlineUrl: string;
  preview: SecureFilePreview | null;
};
const PREVIEW_BY_MIME: Array<[RegExp, string]> = [
  [/^image\//, "image"],
  [/^application\/pdf$/, "pdf"],
  [/^audio\//, "audio"],
  [/^video\//, "video"],
  [/^text\//, "text"],
  [/^application\/(json|xml|csv|x-ndjson)/, "text"],
  [/wordprocessingml|msword/, "office_document"],
  [/spreadsheetml|ms-excel/, "office_spreadsheet"],
  [/presentationml|ms-powerpoint/, "office_presentation"],
];
const PREVIEW_BY_EXT: Array<[RegExp, string]> = [
  [/\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i, "image"],
  [/\.pdf$/i, "pdf"],
  [/\.(mp3|wav|ogg|oga|m4a|aac|opus|weba)$/i, "audio"],
  [/\.(mp4|webm|mov|m4v|ogv)$/i, "video"],
  [/\.(txt|csv|json|xml|log|md)$/i, "text"],
  [/\.docx?$/i, "office_document"],
  [/\.xlsx?$/i, "office_spreadsheet"],
  [/\.pptx?$/i, "office_presentation"],
];
function previewKindFrom(mimeType: string, fileName: string): string {
  const m = mimeType.toLowerCase();
  for (const [re, kind] of PREVIEW_BY_MIME) if (re.test(m)) return kind;
  for (const [re, kind] of PREVIEW_BY_EXT) if (re.test(fileName)) return kind;
  return "download_only";
}
function inlineDisposition(url: string): string {
  if (!url) return "";
  if (/[?&]disposition=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}disposition=inline`;
}
function normSecureFilePreview(meta: Dict, fileName: string, mimeType: string, downloadUrl: string): SecureFilePreview {
  const p = asDict(meta.preview);
  const kind = asStr(p.kind) || asStr(meta.preview_kind) || previewKindFrom(mimeType, fileName);
  const dl = asStr(p.download_url) || downloadUrl;
  const inline =
    asStr(p.inline_url) || asStr(p.url) || asStr(meta.inline_url) || asStr(meta.preview_url) || inlineDisposition(dl);
  const said =
    "supported" in p ? p.supported !== false : "preview_supported" in meta ? meta.preview_supported !== false : true;
  return {
    supported: said && kind !== "download_only" && !!inline,
    kind,
    viewer: asStr(p.viewer) || asStr(meta.viewer) || (kind === "download_only" ? "download" : "browser_inline"),
    openMode: asStr(p.open_mode) || asStr(meta.open_mode) || "modal_preview",
    inlineUrl: inline,
    downloadUrl: dl,
  };
}
// Who wrote a message. `role` is the backend's own word — "client",
// "advokat", "yurist", "call_center_lawyer" — and is what tells an operator
// apart from an advocate in a three-party room.
export type SecureSender = { id: string; lexgoId: string; role: string; name: string };
// One level only: the quoted message never carries its own quote.
export type SecureReply = { id: string; sender: SecureSender | null; messageType: string; content: string; isBlocked: boolean };
export type SecureMessage = {
  id: string;
  senderId: string;
  filteredContent: string;
  isBlocked: boolean;
  blockReason?: string;
  createdAt: string;
  messageType: string; // "text" | "file" | "voice" | "system" | "meeting" | "result" | "call"
  file: SecureMessageFile | null;
  // A panel chat holds the client, the operator and several advocates, so a
  // bubble has to name who is speaking. Verified present on every live
  // message; null only if an older deployment omits it.
  sender: SecureSender | null;
  // Always emitted by the backend, null when the message is not a reply.
  replyToId: string;
  replyTo: SecureReply | null;
};
// Reactions. There is no secure-chat reaction endpoint yet (backend answers
// 2026-10-31 §5.1), so the chat offers none and never sends one as a normal
// message. Older clients did store a reaction as a message of its own
// (message_type "reaction", content the emoji); such a record is not a
// message, so it is never drawn as a bubble, never moves a room up and never
// reads as a room's last line.
export const LEGACY_REACTION_TYPE = "reaction";
export const isLegacyReaction = (messageType: string | undefined | null): boolean => messageType === LEGACY_REACTION_TYPE;
function normSecureMsg(v: unknown): SecureMessage {
  const d = asDict(v);
  return { ...normSecureMsgCore(d), ...normSecureMsgFile(d) };
}
// Split out so the chat's WebSocket frames — which arrive as a raw payload,
// not through http() — can be normalized by the very same code instead of a
// hand-rolled copy that silently drops the attachment.
export function normSecureSender(v: unknown): SecureSender | null {
  if (!v || typeof v !== "object") return null;
  const d = asDict(v);
  const id = asStr(d.id);
  const name = asStr(d.name);
  if (!id && !name) return null;
  return { id, lexgoId: asStr(d.lexgo_id), role: asStr(d.role), name };
}
export function normSecureMsgCore(d: Dict): Omit<SecureMessage, "messageType" | "file"> {
  const meta = asDict(d.meta);
  const r = d.reply_to && typeof d.reply_to === "object" ? asDict(d.reply_to) : null;
  return {
    id: asStr(d.id),
    senderId: asStr(d.sender_user_id ?? d.sender_id ?? d.senderId),
    filteredContent: asStr(d.filtered_content ?? d.content),
    isBlocked: Boolean(d.is_blocked),
    blockReason: asStr(d.block_reason) || undefined,
    createdAt: asStr(d.created_at ?? d.createdAt),
    sender: normSecureSender(d.sender),
    // The id is duplicated into meta by the backend; either spelling works.
    replyToId: asStr(d.reply_to_message_id ?? meta.reply_to_message_id),
    replyTo: r
      ? {
          id: asStr(r.id),
          sender: normSecureSender(r.sender),
          messageType: asStr(r.message_type) || "text",
          content: asStr(r.filtered_content ?? r.content),
          isBlocked: Boolean(r.is_blocked),
        }
      : null,
  };
}
export function normSecureMsgFile(d: Dict): Pick<SecureMessage, "messageType" | "file"> {
  const meta = asDict(d.meta);
  const name = asStr(meta.file_name);
  const url = asStr(meta.download_url);
  const messageType = asStr(d.message_type) || "text";
  if (!name && !url) return { messageType, file: null };
  const mimeType = asStr(meta.mime_type);
  const preview = normSecureFilePreview(meta, name, mimeType, url);
  return {
    messageType,
    file: {
      fileName: name,
      mimeType,
      size: asNum(meta.size),
      downloadUrl: preview.downloadUrl,
      inlineUrl: preview.inlineUrl,
      preview,
    },
  };
}
export type SecureRoomLastMessage = {
  id: string;
  senderId: string;
  senderName: string;
  messageType: string;
  content: string;
  isBlocked: boolean;
  createdAt: string;
  isMine: boolean;
};
function normSecureRoomLastMessage(v: unknown): SecureRoomLastMessage | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const d = asDict(v);
  return {
    id: asStr(d.id),
    senderId: asStr(d.sender_user_id ?? d.sender_id ?? d.senderId),
    senderName: asStr(d.sender_name ?? d.senderName),
    messageType: asStr(d.message_type ?? d.messageType, "text"),
    content: asStr(d.filtered_content ?? d.content),
    isBlocked: d.is_blocked === true || d.isBlocked === true,
    createdAt: asStr(d.created_at ?? d.createdAt),
    isMine: d.is_mine === true || d.isMine === true,
  };
}
// Who is in a room. /secure-chats answers this on every row (verified live):
// user_id, the backend role word ("client", "seller", "advokat", …), the
// display name, and whether the phone may be shown — the phone itself is not
// rendered anywhere in the chat, so it is not kept here.
export type SecureParticipant = { userId: string; role: string; name: string; accountStatus: string };
function normSecureParticipants(v: unknown): SecureParticipant[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => {
      const d = asDict(x);
      return { userId: asStr(d.user_id ?? d.userId ?? d.id), role: asStr(d.role), name: asStr(d.name ?? d.full_name), accountStatus: asStr(d.account_status) };
    })
    .filter((p) => p.userId || p.name);
}
export type SecureRoom = {
  id: string;
  status: string;
  participants: SecureParticipant[];
  participantCount: number;
  orderId?: string;
  caseId?: string;
  clientUserId?: string;
  sellerUserId?: string;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
  lastMessage: SecureRoomLastMessage | null;
  unreadCount: number;
  hasUnread: boolean;
  lastReadAt: string;
  // A closed room keeps its history but takes nothing new (contract
  // 2026-10-26 §15); `kind` tells a cancellation discussion from the
  // service chat.
  readOnly?: boolean;
  kind?: string;
  title?: string;
};
export function normSecureRoom(v: unknown): SecureRoom {
  const d = asDict(v);
  const lastMessage = normSecureRoomLastMessage(d.last_message ?? d.lastMessage);
  const createdAt = asStr(d.created_at ?? d.createdAt);
  const lastMessageAt = asStr(d.last_message_at ?? d.lastMessageAt) || lastMessage?.createdAt || "";
  const unreadCount = Math.max(0, asNum(d.unread_count ?? d.unreadCount));
  const participants = normSecureParticipants(d.participants);
  return {
    id: asStr(d.id),
    status: asStr(d.status),
    participants,
    participantCount: Math.max(participants.length, asNum(d.participant_count ?? d.participantCount)),
    orderId: asStr(d.order_id) || undefined,
    caseId: asStr(d.case_id) || undefined,
    clientUserId: asStr(d.client_user_id) || undefined,
    sellerUserId: asStr(d.seller_user_id) || undefined,
    createdAt,
    updatedAt: asStr(d.updated_at ?? d.updatedAt) || lastMessageAt || createdAt,
    lastMessageAt,
    lastMessage,
    unreadCount,
    hasUnread: d.has_unread === true || d.hasUnread === true || unreadCount > 0,
    lastReadAt: asStr(d.last_read_at ?? d.lastReadAt),
    readOnly: d.read_only === true || d.is_read_only === true || undefined,
    kind: asStr(d.room_type ?? d.kind ?? d.purpose ?? d.chat_type).toLowerCase() || undefined,
    title: asStr(d.title).trim() || undefined,
  };
}
function hasRoomField(d: Dict, ...keys: string[]): boolean {
  return keys.some((key) => Object.prototype.hasOwnProperty.call(d, key));
}
export function mergeSecureRoom(room: SecureRoom, v: unknown): SecureRoom {
  const d = asDict(v);
  const patch = normSecureRoom(v);
  const hasLastMessage = hasRoomField(d, "last_message", "lastMessage");
  const hasUnreadCount = hasRoomField(d, "unread_count", "unreadCount");
  const hasHasUnread = hasRoomField(d, "has_unread", "hasUnread");
  const hasLastReadAt = hasRoomField(d, "last_read_at", "lastReadAt");
  const lastMessage = hasLastMessage ? patch.lastMessage : room.lastMessage;
  const unreadCount = hasUnreadCount ? patch.unreadCount : room.unreadCount;
  return {
    ...room,
    id: patch.id || room.id,
    status: patch.status || room.status,
    participants: patch.participants.length ? patch.participants : room.participants,
    participantCount: patch.participantCount || room.participantCount,
    orderId: patch.orderId ?? room.orderId,
    caseId: patch.caseId ?? room.caseId,
    clientUserId: patch.clientUserId ?? room.clientUserId,
    sellerUserId: patch.sellerUserId ?? room.sellerUserId,
    createdAt: patch.createdAt || room.createdAt,
    updatedAt: hasRoomField(d, "updated_at", "updatedAt") ? patch.updatedAt || room.updatedAt : room.updatedAt,
    lastMessageAt: hasRoomField(d, "last_message_at", "lastMessageAt")
      ? patch.lastMessageAt || room.lastMessageAt
      : hasLastMessage && lastMessage?.createdAt
        ? lastMessage.createdAt
        : room.lastMessageAt,
    lastMessage,
    unreadCount,
    hasUnread: hasHasUnread ? patch.hasUnread : hasUnreadCount ? unreadCount > 0 : room.hasUnread,
    lastReadAt: hasLastReadAt ? patch.lastReadAt : room.lastReadAt,
    readOnly: patch.readOnly || room.readOnly,
    kind: patch.kind ?? room.kind,
    title: patch.title ?? room.title,
  };
}
export async function listSecureChats(): Promise<SecureRoom[]> {
  return listFrom(await http("/secure-chats"), "rooms", "items", "data").map(normSecureRoom);
}
export async function createSecureChat(input: Record<string, unknown>): Promise<SecureRoom> {
  return normSecureRoom(await http("/secure-chats", { method: "POST", body: JSON.stringify(input) }));
}
// Set how long messages live before auto-deletion. 0 = never (off).
// The backend keeps a 30-day archive after deletion.
export async function setChatAutoDelete(roomId: string, autoDeleteHours: number): Promise<void> {
  await http(`/secure-chats/${roomId}/settings`, {
    method: "PATCH",
    body: JSON.stringify({ auto_delete_hours: autoDeleteHours }),
  });
}
// Delete (archive) a chat. Backend keeps it recoverable for ~1 month.
export async function deleteSecureChat(roomId: string): Promise<void> {
  await http(`/secure-chats/${roomId}`, { method: "DELETE" });
}
// Create a Zoom meeting for this chat (call-center advocates). Returns the
// join URL for participants and the host start URL.
export type ZoomMeeting = { joinUrl: string; startUrl: string; meetingId: string };
export async function createZoomMeeting(roomId: string): Promise<ZoomMeeting> {
  const d = asDict(await http(`/secure-chats/${roomId}/zoom`, { method: "POST", body: JSON.stringify({}) }));
  return {
    joinUrl: asStr(d.join_url ?? d.joinUrl),
    startUrl: asStr(d.start_url ?? d.startUrl ?? d.join_url),
    meetingId: asStr(d.meeting_id ?? d.id),
  };
}
export async function getSecureMessages(roomId: string): Promise<SecureMessage[]> {
  return listFrom(await http(`/secure-chats/${roomId}/messages`), "messages", "items", "data").map(normSecureMsg);
}
export async function sendSecureMessage(roomId: string, content: string, replyToId = ""): Promise<SecureMessage> {
  // The quoted message travels in `meta`, which is where the backend reads
  // it from and where it echoes it back.
  const meta: Record<string, unknown> = {};
  if (replyToId) meta.reply_to_message_id = replyToId;
  return normSecureMsg(
    await http(`/secure-chats/${roomId}/messages`, {
      method: "POST",
      body: JSON.stringify({ message_type: "text", content, meta }),
    }),
  );
}
// Attach a file or a voice note. Multipart goes straight through http() —
// authedFetch leaves the Content-Type to FormData so the boundary survives —
// which keeps the 401-refresh-and-replay the raw-fetch uploaders lose.
export async function uploadSecureMessage(
  roomId: string,
  input: { file: File | Blob; messageType: "file" | "voice"; content?: string; fileName?: string; replyToId?: string },
): Promise<SecureMessage> {
  const form = new FormData();
  const name = input.fileName || (input.file instanceof File ? input.file.name : input.messageType === "voice" ? "voice.webm" : "file");
  form.append("file", input.file, name);
  form.append("message_type", input.messageType);
  if (input.content) form.append("content", input.content);
  if (input.replyToId) form.append("reply_to_message_id", input.replyToId);
  return normSecureMsg(await http(`/secure-chats/${roomId}/messages/upload`, { method: "POST", body: form }));
}
// "Shu endpointni faqat room ishtirokchilari ishlata oladi" — so the file is
// fetched with the session's bearer token, never opened as a bare link.
export async function getSecureMessageFile(roomId: string, messageId: string): Promise<Blob> {
  return httpBlob(`/secure-chats/${roomId}/messages/${messageId}/file`);
}
export async function getSecureMessageFileAt(relativeUrl: string): Promise<Blob> {
  return httpBlob(relativeUrl);
}
export function secureSocketUrl(roomId: string, token?: string | null): string {
  const q = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${backendOrigin("ws")}/ws/secure-chats/${roomId}${q}`;
}
// WebRTC signaling socket for a specific call session.
export function callSocketUrl(roomId: string, callId: string, token?: string | null): string {
  const q = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${backendOrigin("ws")}/ws/secure-chats/${roomId}/calls/${callId}${q}`;
}

// ── Approvals (four-eyes) ─────────────────────────────────────────
export type Approval = {
  id: string;
  workId: string;
  type: string;
  status: string;
  adminApproved: boolean;
  managerApproved: boolean;
  createdAt: string;
};
function normApproval(v: unknown): Approval {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    type: asStr(d.request_type ?? d.type ?? d.kind),
    status: asStr(d.status),
    adminApproved: !!(d.admin_approved_by_user_id ?? d.admin_approved),
    managerApproved: !!(d.manager_approved_by_user_id ?? d.manager_approved),
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
export async function listApprovals(): Promise<Approval[]> {
  return listFrom(await http("/approvals"), "approvals", "items", "data").map(normApproval);
}
export async function createApproval(input: Record<string, unknown>): Promise<unknown> {
  return http("/approvals", { method: "POST", body: JSON.stringify(input) });
}
export async function adminApprove(id: string): Promise<Approval> {
  return normApproval(await http(`/approvals/${id}/admin-approve`, { method: "POST" }));
}
export async function managerApprove(id: string): Promise<Approval> {
  return normApproval(await http(`/approvals/${id}/manager-approve`, { method: "POST" }));
}

// ── Leads ─────────────────────────────────────────────────────────
export type Lead = {
  id: string;
  workId: string;
  name: string;
  phone: string;
  source: string;
  category: string;
  region: string;
  urgency: string;
  note: string;
  status: string;
  score: number;
  createdAt: string;
  details: Record<string, unknown>; // raw details (PATCH replaces them, so callers merge)
};
function normLead(v: unknown): Lead {
  const d = asDict(v);
  const det = asDict(d.details);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    name: asStr(det.name ?? d.name),
    phone: asStr(det.phone ?? d.phone),
    source: asStr(d.source),
    category: asStr(d.category),
    region: asStr(d.region),
    urgency: asStr(d.urgency),
    note: asStr(det.note ?? det.message ?? d.note),
    status: asStr(d.status),
    score: asNum(d.score),
    createdAt: asStr(d.created_at ?? d.createdAt),
    details: det as Record<string, unknown>,
  };
}
// Contact info is carried in `details` (the schema has no top-level name/phone).
export async function createLead(input: {
  name: string;
  phone: string;
  note?: string;
  category?: string;
  region?: string;
  urgency?: string;
}): Promise<unknown> {
  return http("/leads", {
    method: "POST",
    body: JSON.stringify({
      source: "web",
      category: input.category,
      region: input.region,
      urgency: input.urgency,
      details: { name: input.name, phone: input.phone, note: input.note ?? "", ...attributionDetails() },
    }),
  });
}
// `?region=&source=&assigned_operator_user_id=&date_from=&date_to=` (2026-09-19
// backend server-side filters on GET /admin/leads).
export type LeadListFilter = { region?: string; source?: string; assignedOperatorUserId?: string; from?: string; to?: string };
function leadListQuery(f?: LeadListFilter): string {
  if (!f) return "";
  const qs = new URLSearchParams();
  if (f.region) qs.set("region", f.region);
  if (f.source) qs.set("source", f.source);
  if (f.assignedOperatorUserId) qs.set("assigned_operator_user_id", f.assignedOperatorUserId);
  if (f.from) qs.set("date_from", f.from);
  if (f.to) qs.set("date_to", f.to);
  const q = qs.toString();
  return q ? `?${q}` : "";
}
export async function listLeads(f?: LeadListFilter): Promise<Lead[]> {
  return listFrom(await http(`/admin/leads${leadListQuery(f)}`), "leads", "items", "data").map(normLead);
}
// Admin manual lead management. `assignedOperatorUserId` omitted → the
// backend auto-assigns to its least-loaded active call_center/sales operator
// (2026-09-19 update); passed → that operator, picked by the admin instead.
export async function adminCreateLead(input: {
  name?: string;
  phone?: string;
  note?: string;
  source?: string;
  category?: string;
  region?: string;
  urgency?: string;
  assignedOperatorUserId?: string;
}): Promise<Lead> {
  return normLead(
    await http("/admin/leads", {
      method: "POST",
      body: JSON.stringify({
        source: input.source || "manual",
        category: input.category || "",
        region: input.region || "",
        urgency: input.urgency || "",
        details: { name: input.name || "", phone: input.phone || "", note: input.note || "" },
        ...(input.assignedOperatorUserId ? { assigned_operator_user_id: input.assignedOperatorUserId } : {}),
      }),
    }),
  );
}
export async function adminUpdateLead(leadId: string, patch: Record<string, unknown>): Promise<Lead> {
  return normLead(await http(`/admin/leads/${leadId}`, { method: "PATCH", body: JSON.stringify(patch) }));
}
// Backend-driven lead kanban (GET /admin/leads/kanban, PATCH .../move).
export type KanbanCard = { lead: Lead; position: number };
export type KanbanColumn = { key: string; title: string; color: string; order: number; isFinal: boolean; count: number; cards: KanbanCard[] };
export async function getLeadKanban(): Promise<KanbanColumn[]> {
  return normKanban(await http("/admin/leads/kanban"));
}
function normKanban(data: unknown): KanbanColumn[] {
  const cols = listFrom(data, "columns", "items", "data");
  return cols
    .map((c) => {
      const d = asDict(c);
      return {
        key: asStr(d.key),
        title: asStr(d.title),
        color: asStr(d.color),
        order: asNum(d.order),
        isFinal: Boolean(d.is_final),
        count: asNum(d.count),
        cards: asArr(d.leads).map((x) => {
          const l = asDict(x);
          return { lead: normLead(l.lead ?? l), position: asNum(l.position) };
        }),
      };
    })
    .sort((a, b) => a.order - b.order);
}
export async function moveLeadKanban(leadId: string, columnKey: string, position: number): Promise<void> {
  await http(`/admin/leads/${leadId}/move`, { method: "PATCH", body: JSON.stringify({ column_key: columnKey, position }) });
}
export async function adminDeleteLead(leadId: string): Promise<void> {
  await http(`/admin/leads/${leadId}`, { method: "DELETE" });
}

// Upsert kanban columns (PUT /admin/leads/kanban/columns takes a bare list and
// merges by key — columns not in the list are left untouched, so a single
// changed/added column can be sent on its own). No delete endpoint exists yet.
export type KanbanColumnInput = { key: string; title: string; color?: string; order?: number; isFinal?: boolean };
export async function saveLeadKanbanColumns(columns: KanbanColumnInput[]): Promise<void> {
  await http("/admin/leads/kanban/columns", {
    method: "PUT",
    body: JSON.stringify(
      columns.map((c) => ({
        key: c.key,
        title: c.title,
        color: c.color || "#6b7280",
        order: c.order ?? 0,
        is_final: Boolean(c.isFinal),
      })),
    ),
  });
}

// Delete a custom kanban column. If it holds leads, pass reassignTo to move
// them first (backend 409s without it). Final/system columns can't be deleted.
export async function deleteLeadKanbanColumn(key: string, reassignTo?: string): Promise<void> {
  const qs = reassignTo ? `?reassign_to=${encodeURIComponent(reassignTo)}` : "";
  await http(`/admin/leads/kanban/columns/${encodeURIComponent(key)}${qs}`, { method: "DELETE" });
}

// ── Admin dashboard ───────────────────────────────────────────────
export type DashboardStat = { label: string; value: number };
export type DashboardChart = { key: string; points: { label: string; value: number }[] };
export type AdminDashboard = {
  totals: DashboardStat[];
  charts: DashboardChart[];
};
function toStats(obj: unknown): DashboardStat[] {
  const d = asDict(obj);
  return Object.entries(d)
    // Canonical tiyin twins (T0-16) are not display stats; the legacy so'm key is.
    .filter(([label, v]) => !label.endsWith("_tiyin") && (typeof v === "number" || typeof v === "string"))
    .map(([label, v]) => ({ label, value: asNum(v) }));
}
export async function getAdminDashboard(): Promise<AdminDashboard> {
  const d = asDict(await http("/admin/dashboard"));
  const totals = [
    ...toStats(d.totals),
    ...toStats(d.payments),
    ...toStats(d.orders),
    ...toStats(d.leads),
    ...toStats(d.sellers),
  ];
  const chartsObj = asDict(d.charts);
  const charts: DashboardChart[] = Object.entries(chartsObj).map(([key, val]) => {
    const arr = asArr(val).map((p) => {
      const x = asDict(p);
      return {
        label: asStr(x.label ?? x.date ?? x.day ?? x.name ?? x.key),
        value: asNum(x.value ?? x.count ?? x.total ?? x.amount),
      };
    });
    return { key, points: arr };
  });
  return { totals, charts };
}

// ── Seller verification / admin actions ───────────────────────────
export async function requestVerification(
  input: Record<string, unknown> = {},
): Promise<unknown> {
  // check_type is required by the backend (SellerVerificationCreate); default to
  // a manual review request when the caller doesn't specify one.
  return http("/lawyers/me/verifications", {
    method: "POST",
    body: JSON.stringify({ check_type: "manual", ...input }),
  });
}
export async function adminVerifyLawyer(lawyerUserId: string): Promise<unknown> {
  return http(`/admin/lawyers/${lawyerUserId}/verify`, { method: "POST" });
}
export async function adminMarkPaid(paymentId: string): Promise<unknown> {
  return http(`/admin/payments/${paymentId}/mark-paid`, { method: "POST" });
}

// ── Order milestones (T1A-01) ─────────────────────────────────────
// GET /orders/{id}/milestones — client, the order's seller, or orders/payments staff.
export type OrderMilestone = {
  id: string;
  orderId: string;
  index: number;
  title: string;
  percent: number;
  amount: number; // whole so'm
  currency: string;
  status: string; // pending | payment_pending | paid | held | released | …
  paymentId?: string;
  releasedAt?: string;
};
function normMilestone(v: unknown): OrderMilestone {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    orderId: asStr(d.order_id),
    index: asNum(d.index),
    title: asStr(d.title),
    percent: asNum(d.percent),
    amount: uzs(d, "amount"),
    currency: asStr(d.currency, "UZS"),
    status: asStr(d.status, "pending"),
    paymentId: asStr(d.payment_id) || undefined,
    releasedAt: asStr(d.released_at) || undefined,
  };
}
export async function listOrderMilestones(orderId: string): Promise<OrderMilestone[]> {
  return listFrom(await http(`/orders/${orderId}/milestones`), "items", "data", "milestones")
    .map(normMilestone)
    .sort((a, b) => a.index - b.index);
}
// Pay one milestone: returns the checkout link (provider as a query param).
export async function payOrderMilestone(
  orderId: string,
  milestoneId: string,
  provider: string = CHECKOUT_PROVIDER,
): Promise<{ milestone: OrderMilestone; paymentId?: string; paymentUrl?: string; status: string }> {
  const d = asDict(
    await http(`/orders/${orderId}/milestones/${milestoneId}/pay?provider=${encodeURIComponent(provider)}`, { method: "POST" }),
  );
  const pay = asDict(d.payment);
  return {
    milestone: normMilestone(d.milestone),
    paymentId: asStr(pay.id) || undefined,
    paymentUrl: safePaymentUrl(pay.payment_url) || undefined,
    status: asStr(pay.status),
  };
}
// Release a paid/held milestone to the seller (the client confirms the work). 409 = not paid yet.
export async function releaseOrderMilestone(orderId: string, milestoneId: string): Promise<OrderMilestone> {
  const d = asDict(await http(`/orders/${orderId}/milestones/${milestoneId}/release`, { method: "POST" }));
  return normMilestone(d.milestone ?? d);
}

// ── Contracts: file and OTP signature (T1-13) ─────────────────────
export type ContractInfo = { id: string; type: string; status: string; fileName: string; signed: boolean; signedAt?: string; verifyUrl?: string };
export async function getContract(contractId: string): Promise<ContractInfo> {
  const d = asDict(await http(`/contracts/${contractId}`));
  const data = asDict(d.data);
  const sig = asDict(data.signature);
  const signedAt = asStr(data.signed_at ?? sig.signed_at);
  return {
    id: asStr(d.id),
    type: asStr(d.contract_type),
    status: asStr(d.status),
    fileName: asStr(d.file_name),
    signed: asStr(d.status) === "signed" || Boolean(signedAt),
    signedAt: signedAt || undefined,
    verifyUrl: asStr(data.verify_url ?? sig.verify_url) || undefined,
  };
}
export type ContractRow = { id: string; type: string; status: string; fileName: string; hasFile: boolean; createdAt: string };
export async function listContracts(): Promise<ContractRow[]> {
  return listFrom(await http("/contracts"), "items", "data", "contracts").map((x) => {
    const d = asDict(x);
    return {
      id: asStr(d.id),
      type: asStr(d.contract_type),
      status: asStr(d.status),
      fileName: asStr(d.file_name),
      hasFile: Boolean(d.inline_url || d.download_url),
      createdAt: asStr(d.created_at),
    };
  });
}
// The contract file itself (GET /contracts/{id}/file, PDF or DOCX), fetched
// with the bearer token.
export async function getContractFile(contractId: string): Promise<Blob> {
  return httpBlob(`/contracts/${contractId}/file`);
}
export async function startContractSignature(contractId: string): Promise<OtpChallenge> {
  return normOtp(await http(`/contracts/${contractId}/signature/start`, { method: "POST" }));
}
export type ContractSignature = { status: string; signatureHash: string; verifyUrl: string; signedAt: string };
export async function verifyContractSignature(contractId: string, verificationId: string, code: string): Promise<ContractSignature> {
  const d = asDict(
    await http(`/contracts/${contractId}/signature/verify`, { method: "POST", body: JSON.stringify({ verification_id: verificationId, code }) }),
  );
  return {
    status: asStr(d.status),
    signatureHash: asStr(d.signature_hash),
    // Backend-relative public check (GET /contracts/{id}/verify?hash=…), served through the proxy.
    verifyUrl: asStr(d.verify_url) ? absUrl(asStr(d.verify_url)) : "",
    signedAt: asStr(d.signed_at),
  };
}

// ── Matching candidates (T1-09) ───────────────────────────────────
// Verified sellers ranked by score for a service (GET /matching/candidates).
export type MatchCandidate = {
  lawyerUserId: string;
  publicId: string;
  name: string;
  sellerType: string;
  region: string;
  rating: number;
  reviewsCount: number;
  experienceYears: number;
  totalCases: number;
  successRate: number;
  workload: number;
  score: number;
  reasons: string[];
};
export async function getMatchingCandidates(params: { serviceId?: string; region?: string; urgency?: "normal" | "urgent" }): Promise<MatchCandidate[]> {
  const q = new URLSearchParams();
  if (params.serviceId) q.set("service_id", params.serviceId);
  if (params.region) q.set("region", params.region);
  q.set("urgency", params.urgency ?? "normal");
  return listFrom(await http(`/matching/candidates?${q}`), "items", "data", "candidates").map((x) => {
    const d = asDict(x);
    return {
      lawyerUserId: asStr(d.lawyer_user_id),
      publicId: asStr(d.public_id),
      name: asStr(d.name),
      sellerType: asStr(d.seller_type),
      region: asStr(d.region),
      rating: asNum(d.rating),
      reviewsCount: asNum(d.reviews_count),
      experienceYears: asNum(d.total_experience_years ?? d.experience_years),
      totalCases: asNum(d.total_cases),
      successRate: asNum(d.success_rate),
      workload: asNum(d.workload),
      score: asNum(d.score),
      reasons: asArr(d.reasons).map((r) => asStr(r)).filter(Boolean),
    };
  });
}

// ── Call-center queue and lead board (T1-12, T1A-05) ──────────────
// GET /call-center/queue (callcenter.access): leads and unassigned orders,
// SLA-breached first, then hot, then oldest.
export type QueueItem = {
  id: string;
  type: "lead" | "order" | "urgent_advokat" | string;
  title: string;
  status: string;
  score: string;
  urgency: string;
  region: string;
  clientUserId?: string;
  slaMinutes: number;
  ageMinutes: number;
  slaBreached: boolean;
  recommendedSellerUserId?: string;
  recommendedSellerLoad?: number;
  createdAt: string;
  // Only on type "urgent_advokat" (LEXGO_URGENT_ADVOKAT_FRONTEND_UPDATE.md).
  // Its SLA is 15 minutes rather than the 60 a lead gets, so these rows breach
  // first and sort to the top on their own.
  source?: string;
  serviceKind?: string;
  channel?: string;
  directions?: string[];
  requestedLawyerCount?: number;
  operatorUserId?: string;
  claimedByUserId?: string;
  // Who to call. The row has no fixed top-level client fields: a lead keeps
  // its contact in `details` (like every legacy lead), an order in its
  // nested client/details, an urgent request in `client`. queuePerson()
  // reads all of them so a card never says "no client" while the row knows.
  clientName?: string;
  clientPhone?: string;
};

const QUEUE_NEST = ["client", "customer", "user", "contact", "details", "payload", "lead", "order"] as const;
const PERSON_KEYS = new Set<string>(["client", "customer", "user", "contact"]);
const firstStr = (...vals: unknown[]): string => {
  for (const v of vals) {
    const s = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    if (s) return s;
  }
  return "";
};
const fullNameOf = (d: Dict): string =>
  firstStr(d.full_name, d.client_name, d.customer_name, d.contact_name, d.name, [asStr(d.first_name).trim(), asStr(d.last_name).trim()].filter(Boolean).join(" "));

// Client of a /call-center/queue row: id, name and phone from the row itself
// or any nested dict it carries (two levels: details.client, order.client …).
// The row's own `name`/`title`/`id` describe the job, so at the top level
// only explicit client_* keys count; nested person dicts may use plain ones.
export function queuePerson(row: unknown): { userId: string; name: string; phone: string } {
  const d = asDict(row);
  // details/payload hold a lead's own contact (name, phone); a nested lead or
  // order dict names a job, so only its client_* keys are read.
  // Only a client/user dict's own `id` is a Tezkor Himoya user id (a CRM customer's
  // id is not).
  const layers: { dict: Dict; person: boolean; contact: boolean; ownId: boolean }[] = [];
  const add = (k: string, v: unknown) => {
    const dict = asDict(v);
    if (!Object.keys(dict).length) return false;
    layers.push({ dict, person: PERSON_KEYS.has(k), contact: PERSON_KEYS.has(k) || k === "details" || k === "payload", ownId: k === "client" || k === "user" });
    return true;
  };
  for (const k of QUEUE_NEST) {
    if (!add(k, d[k])) continue;
    const inner = asDict(d[k]);
    for (const k2 of QUEUE_NEST) add(k2, inner[k2]);
  }
  const gate = phoneGateOf(layers.filter((l) => l.person).map((l) => l.dict), [d, ...layers.map((l) => l.dict)]);
  let userId = firstStr(d.client_user_id, d.customer_user_id);
  let name = firstStr(d.client_name, d.customer_name, d.contact_name, d.client_full_name);
  let phone = firstStr(d.client_phone, d.customer_phone, d.contact_phone);
  for (const { dict: l, contact, ownId } of layers) {
    userId ||= firstStr(l.client_user_id, l.customer_user_id, contact ? l.user_id : "", ownId ? l.id : "");
    name ||= contact ? fullNameOf(l) : firstStr(l.client_name, l.customer_name, l.contact_name);
    phone ||= firstStr(l.client_phone, l.customer_phone, l.contact_phone, contact ? l.phone : "", contact ? l.phone_number : "");
  }
  return { userId, name: personName(name), phone: gatedPhone(gate, phone) };
}
export async function getCallCenterQueue(status?: string): Promise<QueueItem[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return listFrom(await http(`/call-center/queue${qs}`), "items", "data", "queue").map(normQueueItem);
}
export function normQueueItem(x: unknown): QueueItem {
    const d = asDict(x);
    const who = queuePerson(d);
    return {
      id: asStr(d.id),
      type: asStr(d.type),
      title: asStr(d.title),
      status: asStr(d.status),
      score: asStr(d.score),
      urgency: asStr(d.urgency),
      region: asStr(d.region),
      clientUserId: who.userId || undefined,
      clientName: who.name || undefined,
      clientPhone: who.phone || undefined,
      slaMinutes: asNum(d.sla_minutes, 60),
      ageMinutes: asNum(d.age_minutes),
      slaBreached: Boolean(d.sla_breached),
      recommendedSellerUserId: asStr(d.recommended_seller_user_id) || undefined,
      recommendedSellerLoad: d.recommended_seller_load == null ? undefined : asNum(d.recommended_seller_load),
      createdAt: asStr(d.created_at),
      source: asStr(d.source) || undefined,
      serviceKind: asStr(d.service_kind) || undefined,
      channel: asStr(d.channel) || undefined,
      directions: Array.isArray(d.directions) ? asArr(d.directions).map((x) => asStr(x)).filter(Boolean) : undefined,
      requestedLawyerCount: d.requested_lawyer_count == null ? undefined : asNum(d.requested_lawyer_count),
      operatorUserId: asStr(d.operator_user_id) || undefined,
      claimedByUserId: asStr(d.claimed_by_user_id) || undefined,
    };
}
// Hand an unassigned order to the next ranked seller (orders.manage).
export async function assignNextSeller(orderId: string): Promise<void> {
  await http(`/matching/orders/${orderId}/assign-next`, { method: "POST" });
}
// Call-center variant of the lead kanban (same shape as the admin board).
export async function getCallCenterKanban(): Promise<KanbanColumn[]> {
  return normKanban(await http("/call-center/leads/kanban"));
}
export async function moveCallCenterLead(leadId: string, columnKey: string, position = 0): Promise<void> {
  await http(`/call-center/leads/${leadId}/move`, { method: "PATCH", body: JSON.stringify({ column_key: columnKey, position }) });
}

// ── Lawyer replacement history (T1A-04) ───────────────────────────
// Clients can't list replacement requests (replacements.manage), but the owner
// can read one request's history.
export type ReplacementEvent = { id: string; status: string; title: string; note: string; createdAt: string };
export async function listMyReplacementRequests(): Promise<ModuleRecord[]> {
  return listModule("/replacement-requests/me");
}
export async function getReplacementHistory(replacementId: string): Promise<ReplacementEvent[]> {
  return listFrom(await http(`/replacement-requests/${replacementId}/history`), "items", "data").map((x) => {
    const d = asDict(x);
    const pl = asDict(d.payload);
    return {
      id: asStr(d.id),
      status: asStr(d.status ?? pl.status),
      title: asStr(d.title),
      note: asStr(pl.note ?? pl.reason ?? pl.comment),
      createdAt: asStr(d.created_at),
    };
  });
}

// ── Generic module records (academy, b2b, ads, case-documents, legal-aid,
//    seller-onboarding, refund/replacement) — all share one shape ──────
export type ModuleRecord = {
  id: string;
  module: string;
  recordType: string;
  title: string;
  status: string;
  price: number;
  currency: string;
  payload: Record<string, unknown>;
  createdAt: string;
  ownerUserId: string;
};
function normModule(v: unknown): ModuleRecord {
  const d = asDict(v);
  return {
    ownerUserId: asStr(d.owner_user_id),
    id: asStr(d.id),
    module: asStr(d.module),
    recordType: asStr(d.record_type),
    title: asStr(d.title),
    status: asStr(d.status),
    price: uzs(d, "price"),
    currency: asStr(d.currency, "UZS"),
    payload: (d.payload as Record<string, unknown>) ?? {},
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
export type ModuleInput = {
  title: string;
  record_type?: string;
  status?: string;
  price?: number; // whole so'm (legacy UZS)
  currency?: string;
  payload?: Record<string, unknown>;
};
// T3-10: anomaly alerts (module security_event) — needs users.manage.
export function listAdminSecurityEvents(status?: string): Promise<ModuleRecord[]> {
  return listModule(`/admin/security-events${status ? `?status=${encodeURIComponent(status)}` : ""}`);
}
function listModule(path: string): Promise<ModuleRecord[]> {
  return http(path).then((d) => listFrom(d, "items", "data").map(normModule));
}
function createModule(path: string, input: ModuleInput): Promise<ModuleRecord> {
  return http(path, {
    method: "POST",
    body: JSON.stringify({
      record_type: input.record_type ?? "",
      title: input.title,
      status: input.status ?? "active",
      price: input.price ?? 0,
      currency: input.currency ?? "UZS",
      payload: input.payload ?? {},
    }),
  }).then(normModule);
}

export const listCourses = () => listModule("/academy/courses");
export const listB2bProducts = () => listModule("/b2b/products");
export const listAds = () => listModule("/ads/products");
export const createAd = (i: ModuleInput) => createModule("/ads/products", i);
// PATCH/DELETE /ads/products/{id} (2026-09-19 backend). Delete is a soft
// delete (status → "deleted"); edit is a plain partial patch.
export type AdUpdateInput = Partial<{ record_type: string; title: string; status: string; price: number; currency: string; payload: Record<string, unknown> }>;
export async function updateAd(id: string, input: AdUpdateInput): Promise<ModuleRecord> {
  return normModule(await http(`/ads/products/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }));
}
export async function deleteAd(id: string): Promise<void> {
  await http(`/ads/products/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export const listCaseDocuments = () => listModule("/case-documents");
export const createCaseDocument = (i: ModuleInput) => createModule("/case-documents", i);
export const listLegalAid = () => listModule("/legal-aid/requests");
// GET /legal-aid/requests/{id} (2026-09-19 backend): the admin list above has
// no working detail view today — this is what "open" should call.
export type LegalAidDetail = {
  request: ModuleRecord;
  source: string;
  event: string;
  createdByUserId: string;
  createdByName: string;
  explanation: string;
};
export async function getLegalAidRequestDetail(id: string): Promise<LegalAidDetail> {
  const d = asDict(await http(`/legal-aid/requests/${encodeURIComponent(id)}`));
  const createdBy = asDict(d.created_by);
  return {
    request: normModule(d.request ?? d),
    source: asStr(d.source),
    event: asStr(d.event),
    createdByUserId: asStr(d.created_by_user_id ?? createdBy.id),
    createdByName: asStr(createdBy.name),
    explanation: asStr(d.explanation),
  };
}
export const createLegalAidRequest = (i: ModuleInput) => createModule("/legal-aid/requests", i);
export const createSellerOnboarding = (i: ModuleInput) => createModule("/seller-onboarding", i);
export const createRefundRequest = (i: ModuleInput) => createModule("/refund-requests", i);
export const createReplacementRequest = (i: ModuleInput) => createModule("/replacement-requests", i);

// A seller's public service offering + an existing private-chat room, if any.
export async function getLawyerServices(lawyerUserId: string): Promise<{ id: string; name: string }[]> {
  const d = asDict(await http(`/lawyers/${lawyerUserId}/services`));
  return asArr(d.services).map((x) => {
    const s = asDict(x);
    // Rendered as a bare chip in the seller profile, with no fallback behind
    // it — so, as in serviceTitle(), a UUID-only title keeps its raw form
    // instead of leaving an empty chip.
    const raw = asStr(s.title ?? s.name);
    return { id: asStr(s.id ?? s.service_id ?? x), name: cleanDocTitle(raw) || raw };
  });
}
export async function getLawyerPrivateChat(lawyerUserId: string): Promise<SecureRoom | null> {
  try {
    const r = normSecureRoom(await http(`/lawyers/${lawyerUserId}/private-chat`));
    return r.id ? r : null;
  } catch {
    return null;
  }
}

// ── Order actions (accept / decline) ──────────────────────────────
export async function acceptOrder(orderId: string): Promise<BackendOrder> {
  return normOrder(await http(`/orders/${orderId}/accept`, { method: "POST" }));
}
export const DECLINE_REASONS = ["capacity_or_conflict", "conflict_of_interest", "not_my_specialization", "busy", "region_far", "price_mismatch", "documents_insufficient", "prior_dispute", "sick_or_vacation", "other"] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];
// T2-10: the reason list (S-20) goes in the body; "other" carries a note.
// The marketplace contract names the code `reason_code` and the free text
// `reason`; the older `reason` (code) + `note` pair is sent alongside.
export async function declineOrder(orderId: string, reason?: DeclineReason, note?: string): Promise<{ id: string; status: string }> {
  // Contract 2026-10-27 §4: `reason_code` + optional `reason_text`.
  const body = reason ? { reason_code: reason, reason_text: note || undefined, reason: note || reason, note: note || undefined } : {};
  const d = asDict(await http(`/orders/${orderId}/decline`, { method: "POST", body: JSON.stringify(body) }));
  return { id: asStr(d.id), status: asStr(d.status) };
}

// ── Document template download (authed blob → browser save) ────────
export async function downloadTemplateFile(templateId: string, filename: string): Promise<void> {
  const token = getToken();
  const res = await fetch(`${API_BASE}/document-templates/${templateId}/file`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new ApiError(res.status);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || `template-${templateId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ── Seller stats & clients ────────────────────────────────────────
export type SellerStats = { workload: Dict; finance: Dict; performance: Dict };
function normStats(v: unknown): SellerStats {
  const d = asDict(v);
  return { workload: asDict(d.workload), finance: asDict(d.finance), performance: asDict(d.performance) };
}
export async function getLawyerStats(): Promise<SellerStats> {
  return normStats(await http("/lawyers/me/stats"));
}

// ── Seller cabinet bootstrap (GET /lawyers/me/cabinet) ────────────
// One first-load request for the lawyer/advocate portal. Pending sellers get
// 200 with limited_access=true (profile + verification only) instead of 403.
export type SellerActions = { acceptOrders: boolean; secureChat: boolean; calls: boolean };
export type SellerCabinet = {
  accountStatus: string;
  role: string;
  sellerType: string;
  limitedAccess: boolean;
  actions: SellerActions;
  profile: OwnLawyer;
  verification: { status: string; verified: boolean };
  stats: SellerStats;
  newOrders: BackendOrder[];
};
export async function getSellerCabinet(): Promise<SellerCabinet> {
  const d = asDict(await http("/lawyers/me/cabinet"));
  const limitedAccess = Boolean(d.limited_access);
  const a = asDict(d.available_actions);
  // An action the backend doesn't list follows the overall access level.
  const allowed = (k: string) => (a[k] == null ? !limitedAccess : Boolean(a[k]));
  const profile = asDict(d.profile);
  const v = asDict(d.verification);
  return {
    accountStatus: asStr(d.account_status),
    role: asStr(d.role),
    sellerType: asStr(d.seller_type ?? profile.seller_type),
    limitedAccess,
    actions: { acceptOrders: allowed("accept_orders"), secureChat: allowed("secure_chat"), calls: allowed("calls") },
    profile: normOwnLawyer(profile),
    verification: {
      status: typeof d.verification === "string" ? d.verification : asStr(v.status ?? v.verification_status ?? profile.verification_status),
      verified: Boolean(v.is_verified ?? v.verified ?? profile.is_verified),
    },
    stats: normStats(d.stats),
    newOrders: listFrom(d.new_orders, "orders", "items", "data").map(normOrder),
  };
}

// Seller onboarding checklist (GET /seller-onboarding/progress), the same shape
// for advocates and lawyers: profile, identity, documents, services, pricing.
export type OnboardingStep = { key: string; title: string; required: boolean; completed: boolean };
export type OnboardingProgress = { status: string; completedCount: number; totalCount: number; steps: OnboardingStep[] };
// PDF/JPG/PNG up to 15 MB (POST /seller-onboarding/documents, multipart).
// T1B-09 template constructor: DOCX → fields; ZIP → many templates (draft, inactive); preview.
export type TemplateField = { key: string; label: string; type: string; required: boolean };
export async function importTemplateDocx(input: { file: File; slug: string; title: string; category: string; language: string; visibility: string; price: number }): Promise<BackendTemplate> {
  const form = new FormData();
  form.append("file", input.file);
  form.append("slug", input.slug);
  form.append("title", input.title);
  form.append("category", input.category);
  form.append("language", input.language);
  form.append("visibility", input.visibility);
  form.append("price", String(input.price || 0));
  return normTemplate(await http("/admin/document-templates/import-docx", { method: "POST", body: form }));
}
export async function importTemplatesZip(input: { file: File; category: string; language: string; visibility: string }): Promise<{ created: number; titles: string[] }> {
  const form = new FormData();
  form.append("file", input.file);
  form.append("category", input.category);
  form.append("language", input.language);
  form.append("visibility", input.visibility);
  const d = asDict(await http("/admin/document-templates/import-zip", { method: "POST", body: form }));
  const created = asArr(d.created ?? d.items ?? d.templates);
  return { created: asNum(d.count) || created.length, titles: created.map((x) => asStr(asDict(x).title ?? asDict(x).slug ?? x)) };
}
export async function previewTemplate(input: { templateId?: string; templateText?: string; answers?: Record<string, string> }): Promise<{ fields: TemplateField[]; previewText: string }> {
  const d = asDict(await http("/admin/document-templates/preview", { method: "POST", body: JSON.stringify({ template_id: input.templateId, template_text: input.templateText, answers: input.answers }) }));
  return {
    fields: asArr(d.fields).map((f) => { const r = asDict(f); return { key: asStr(r.key ?? r.name), label: asStr(r.label ?? r.key), type: asStr(r.type, "text"), required: r.required !== false }; }),
    previewText: asStr(d.preview_text ?? d.preview),
  };
}
export async function uploadOnboardingDocument(file: File, documentType = "qualification"): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  form.append("document_type", documentType);
  await http("/seller-onboarding/documents", { method: "POST", body: form });
}
// Sends a complete onboarding to moderation (422 while steps are missing; repeat calls return the open submission).
export async function submitOnboarding(): Promise<{ status: string }> {
  const d = asDict(await http("/seller-onboarding/submit", { method: "POST" }));
  return { status: asStr(d.status, "submitted") };
}
export async function getSellerOnboardingProgress(): Promise<OnboardingProgress> {
  const d = asDict(await http("/seller-onboarding/progress"));
  const steps = asArr(d.steps).map((x) => {
    const r = asDict(x);
    return { key: asStr(r.key), title: asStr(r.title), required: r.required !== false, completed: Boolean(r.completed) };
  });
  return {
    status: asStr(d.status),
    completedCount: d.completed_count == null ? steps.filter((x) => x.completed).length : asNum(d.completed_count),
    totalCount: d.total_count == null ? steps.length : asNum(d.total_count),
    steps,
  };
}

export type LawyerClient = {
  id: string;
  name: string;
  phone: string;
  casesCount: number;
  ordersCount: number;
  activeCaseIds: string[];
  hasConflict: boolean;
  lastActiveAt?: string;
  phoneVisible?: boolean | null;
  phoneHiddenReason?: string;
};
// T1B-05: a client outside Tezkor Himoya, kept in the seller's own base (used by the
// conflict check together with real orders/cases).
export type LawyerClientInput = { name: string; phone?: string; pinfl?: string; company?: string; opponents?: string[]; representatives?: string[]; notes?: string };
export async function createLawyerClient(input: LawyerClientInput): Promise<void> {
  await http("/lawyers/me/clients", { method: "POST", body: JSON.stringify(input) });
}
export type ConflictMatch = { caseId?: string; caseNumber?: string; clientRecordId?: string; title: string; reason: string };
export type ConflictResult = { status: "clear" | "potential_conflict"; matches: ConflictMatch[] };
export async function checkConflict(input: { phone?: string; pinfl?: string; opponent?: string; representatives?: string[]; clientUserId?: string }): Promise<ConflictResult> {
  const d = asDict(await http("/conflicts/check", { method: "POST", body: JSON.stringify({ phone: input.phone || undefined, pinfl: input.pinfl || undefined, opponent: input.opponent || undefined, representatives: input.representatives ?? [], client_user_id: input.clientUserId || undefined }) }));
  return {
    status: asStr(d.status) === "potential_conflict" ? "potential_conflict" : "clear",
    matches: asArr(d.matches).map((m) => { const r = asDict(m); return { caseId: asStr(r.case_id) || undefined, caseNumber: asStr(r.case_number) || undefined, clientRecordId: asStr(r.client_record_id) || undefined, title: asStr(r.title), reason: asStr(r.reason) }; }),
  };
}
// T1B-06: AI tools over one case's own materials (PII masked on the backend).
export type CaseAiTool = "summary" | "chronology" | "missing_docs" | "questions" | "compare_versions";
export async function runCaseAiTool(caseId: string, tool: CaseAiTool, fileVersionIds: string[] = []): Promise<{ id: string; result: string }> {
  const d = asDict(await http(`/ai/cases/${encodeURIComponent(caseId)}/tools`, { method: "POST", body: JSON.stringify({ tool, file_version_ids: fileVersionIds }) }));
  return { id: asStr(d.id), result: asStr(d.result) };
}
// GET /lawyers/me/clients/{id} — everything this seller shares with one
// client (own orders/cases/chats + their payments/documents); 404 when the
// client never worked with this seller.
export type LawyerClientDetail = {
  type: "user" | "manual";
  client: { id: string; name: string; phone: string; region: string; company: string; notes: string; createdAt: string; phoneVisible?: boolean | null; phoneHiddenReason?: string };
  cases: BackendCase[];
  orders: BackendOrder[];
  chats: { id: string; status: string; orderId?: string; caseId?: string; createdAt: string }[];
  payments: PaymentHistory[];
  documents: DocumentRequest[];
  timeline: { type: string; id: string; title: string; status: string; createdAt: string; updatedAt: string }[];
};
export async function getLawyerClientDetail(id: string): Promise<LawyerClientDetail> {
  const d = asDict(await http(`/lawyers/me/clients/${encodeURIComponent(id)}`));
  const c = asDict(d.client);
  const phoneGate = phoneGateOf([c, d], [d]);
  return {
    type: asStr(d.type) === "manual" ? "manual" : "user",
    client: { id: asStr(c.id), name: asStr(c.name), phone: gatedPhone(phoneGate, c.phone), region: asStr(c.region), company: asStr(c.company), notes: asStr(c.notes), createdAt: asStr(c.created_at), phoneVisible: phoneGate.visible, phoneHiddenReason: phoneGate.reason },
    cases: asArr(d.cases).map(normCase),
    orders: asArr(d.orders).map(normOrder),
    chats: asArr(d.chats).map((x) => { const r = asDict(x); return { id: asStr(r.id), status: asStr(r.status), orderId: asStr(r.order_id) || undefined, caseId: asStr(r.case_id) || undefined, createdAt: asStr(r.created_at) }; }),
    payments: asArr(d.payments).map(normPaymentHistory),
    documents: asArr(d.documents).map(normDocRequest),
    timeline: asArr(d.timeline).map((x) => { const r = asDict(x); return { type: asStr(r.type), id: asStr(r.id), title: asStr(r.title), status: asStr(r.status), createdAt: asStr(r.created_at), updatedAt: asStr(r.updated_at) }; }),
  };
}
export async function getLawyerClients(): Promise<LawyerClient[]> {
  return listFrom(await http("/lawyers/me/clients"), "items", "data").map((v) => {
    const d = asDict(v);
    const phoneGate = phoneGateOf([d, d.client], [d]);
    return {
      id: asStr(d.id),
      name: asStr(d.name),
      phone: gatedPhone(phoneGate, d.phone),
      casesCount: asNum(d.cases_count),
      ordersCount: asNum(d.orders_count),
      activeCaseIds: asArr(d.active_case_ids).map((x) => asStr(x)),
      hasConflict: Boolean(d.has_conflict),
      lastActiveAt: asStr(d.last_active_at) || undefined,
      phoneVisible: phoneGate.visible,
      phoneHiddenReason: phoneGate.reason,
    };
  });
}

// ── Calendar events ───────────────────────────────────────────────
export type CalendarEvent = {
  id: string;
  type: string;
  title: string;
  caseId?: string;
  startsAt: string;
  endsAt?: string;
  location: string;
  status: string;
  reminderMinutesBefore?: number;
  reminderScheduled: boolean;
};
// T1B-04: procedural deadline from a base date (appeal = 1 month, document =
// 10 days, complaint = 30 days, general = 7 days on the backend); optionally
// creates the calendar event with a 1-day reminder.
export type DeadlineKind = "appeal" | "document" | "complaint" | "general";
export type DeadlineResult = { kind: string; baseDate: string; deadline: string; event: CalendarEvent | null };
export async function calculateDeadline(input: { kind: DeadlineKind; baseDate: string; createEvent?: boolean; title?: string; caseId?: string }): Promise<DeadlineResult> {
  const d = asDict(await http("/calendar/deadline-calculator", { method: "POST", body: JSON.stringify({ kind: input.kind, base_date: input.baseDate, create_event: !!input.createEvent, title: input.title || undefined, case_id: input.caseId || undefined }) }));
  return { kind: asStr(d.kind), baseDate: asStr(d.base_date), deadline: asStr(d.deadline), event: d.event ? normEvent(d.event) : null };
}
// GET /calendar-events/{id}/ical → .ics file for the user's own calendar app.
export async function downloadEventIcal(eventId: string): Promise<Blob> {
  return httpBlob(`/calendar-events/${encodeURIComponent(eventId)}/ical`);
}
function normEvent(v: unknown): CalendarEvent {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    type: asStr(d.type),
    title: asStr(d.title),
    caseId: asStr(d.case_id) || undefined,
    startsAt: asStr(d.starts_at),
    endsAt: asStr(d.ends_at) || undefined,
    location: asStr(d.location),
    status: asStr(d.status),
    reminderMinutesBefore: d.reminder_minutes_before != null ? asNum(d.reminder_minutes_before) : undefined,
    reminderScheduled: Boolean(d.reminder_scheduled),
  };
}
export async function listCalendarEvents(range?: { from?: string; to?: string }): Promise<CalendarEvent[]> {
  const q = new URLSearchParams();
  if (range?.from) q.set("from", range.from);
  if (range?.to) q.set("to", range.to);
  const qs = q.toString();
  return listFrom(await http(`/calendar-events${qs ? `?${qs}` : ""}`), "items", "data").map(normEvent);
}
export type CalendarEventInput = {
  type: string;
  title: string;
  case_id?: string;
  starts_at: string;
  ends_at?: string;
  location?: string;
  reminder_minutes_before?: number; // non-negative; omit for no reminder
};
export async function createCalendarEvent(input: CalendarEventInput): Promise<CalendarEvent> {
  return normEvent(await http("/calendar-events", { method: "POST", body: JSON.stringify(input) }));
}
export async function deleteCalendarEvent(id: string): Promise<void> {
  await http(`/calendar-events/${id}`, { method: "DELETE" });
}

// ── Business hours (Asia/Tashkent) ────────────────────────────────
// GET /calendar/business-hours (auth): Monday-Saturday 09:00-19:00 plus the
// server's current working-day / working-time flags. Holidays are not stored
// by the backend yet — nothing here is holiday-aware.
export type BusinessHours = {
  timezone: string;
  days: number[]; // ISO weekdays, 1=Mon..7=Sun
  start: string; // HH:MM
  end: string; // HH:MM
  isWorkingDay: boolean | null;
  isWorkingTime: boolean | null;
  serverNow: number | null; // epoch ms, only from an offset-aware timestamp
  fetchedAt: number; // client epoch ms
  holidays: string[]; // YYYY-MM-DD public holidays (T0-20)
};
// T0-20 admin: holidays (POST/DELETE /admin/calendar/holidays, cases.manage) and
// a time simulation — GET /calendar/business-hours?at=<iso> answers for that
// moment, so the tester can check evening / Sunday / holiday deadlines without
// touching the server clock.
export type BusinessSim = { at: string; isWorkingDay: boolean; isWorkingTime: boolean; nextWorkStart: string; deadline30: string; holidays: string[] };
export async function simulateBusinessHours(atIso: string): Promise<BusinessSim> {
  const d = asDict(await http(`/calendar/business-hours?at=${encodeURIComponent(atIso)}`));
  const cur = asDict(d.current);
  return {
    at: atIso,
    isWorkingDay: cur.is_working_day === true,
    isWorkingTime: cur.is_business_hours === true || (cur.is_working_day === true && cur.is_working_time === true),
    nextWorkStart: asStr(cur.next_work_start),
    deadline30: asStr(d.confirmation_deadline_30m),
    holidays: asArr(d.holidays).map((x) => asStr(x)),
  };
}
export async function addBusinessHoliday(day: string, title: string): Promise<void> {
  await http("/admin/calendar/holidays", { method: "POST", body: JSON.stringify({ day, title }) });
}
export async function removeBusinessHoliday(day: string): Promise<void> {
  await http(`/admin/calendar/holidays/${encodeURIComponent(day)}`, { method: "DELETE" });
}
export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  timezone: "Asia/Tashkent",
  days: [1, 2, 3, 4, 5, 6],
  start: "09:00",
  end: "19:00",
  isWorkingDay: null,
  isWorkingTime: null,
  serverNow: null,
  fetchedAt: 0,
  holidays: [],
};
function asBoolOrNull(v: unknown): boolean | null {
  if (v === true || v === 1 || v === "true" || v === "1") return true;
  if (v === false || v === 0 || v === "false" || v === "0") return false;
  return null;
}
function asHm(v: unknown, fb: string): string {
  const m = typeof v === "string" ? /^(\d{1,2}):(\d{2})/.exec(v.trim()) : null;
  if (!m) return fb;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  return (h < 24 && min < 60) || (h === 24 && min === 0) ? `${String(h).padStart(2, "0")}:${m[2]}` : fb;
}
// Day names only ("monday", "Mon", {day: "tue"}): numeric arrays are ignored
// on purpose — 0- vs 1-based and Sunday- vs Monday-first are ambiguous.
function asIsoDays(v: unknown): number[] | null {
  const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const out: number[] = [];
  for (const x of asArr(v)) {
    const r = asDict(x);
    if (r.closed === true || r.is_working_day === false || r.working === false || r.open === false) continue;
    const name = r.day ?? x;
    const idx = typeof name === "string" ? DAYS.indexOf(name.trim().toLowerCase().slice(0, 3)) : -1;
    if (idx < 0) return null;
    out.push(idx + 1);
  }
  return out.length ? [...new Set(out)].sort((a, b) => a - b) : null;
}
export async function getBusinessHours(): Promise<BusinessHours> {
  const fetchedAt = Date.now();
  const d = asDict(await http("/calendar/business-hours"));
  const cur = asDict(d.current ?? d.now_status ?? (typeof d.status === "object" ? d.status : undefined));
  const hours = asDict(d.hours ?? d.working_hours ?? d.business_hours);
  const first = asDict(asArr(d.schedule)[0]);
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const b = asBoolOrNull(d[key] ?? cur[key]);
      if (b !== null) return b;
    }
    return null;
  };
  const nowRaw = d.now ?? d.current_time ?? d.server_time ?? cur.now ?? cur.local_time;
  // A naive timestamp (no Z / ±hh:mm) is ambiguous between UTC and Tashkent
  // time, so it is ignored; epoch numbers are unambiguous.
  const ms =
    typeof nowRaw === "number"
      ? parseServerTime(nowRaw)
      : typeof nowRaw === "string" && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(nowRaw.trim())
        ? Date.parse(nowRaw.trim())
        : NaN;
  const statusStr = typeof d.status === "string" ? d.status.toLowerCase() : "";
  const tz = d.timezone ?? d.time_zone ?? d.tz;
  return {
    timezone: typeof tz === "string" && tz.trim() ? tz.trim() : "Asia/Tashkent",
    days: asIsoDays(d.working_days ?? d.business_days ?? d.days ?? hours.days ?? d.schedule) ?? DEFAULT_BUSINESS_HOURS.days,
    start: asHm(d.start ?? d.start_time ?? d.work_start ?? d.opens_at ?? hours.start ?? hours.from ?? first.start, "09:00"),
    end: asHm(d.end ?? d.end_time ?? d.work_end ?? d.closes_at ?? hours.end ?? hours.to ?? first.end, "19:00"),
    isWorkingDay: pick("is_working_day", "is_business_day", "working_day", "is_workday"),
    isWorkingTime:
      pick("is_business_hours", "is_working_hours", "is_open", "open_now", "within_business_hours", "is_working_time", "working_time") ??
      (statusStr === "open" ? true : statusStr === "closed" ? false : null),
    serverNow: Number.isFinite(ms) ? ms : null,
    fetchedAt,
    holidays: asArr(d.holidays).map((h) => { const x = asDict(h); return asStr(typeof h === "string" ? h : x.date ?? x.day); }).filter((x) => /^\d{4}-\d{2}-\d{2}/.test(x)).map((x) => x.slice(0, 10)),
  };
}

// ── Promotions ────────────────────────────────────────────────────
export type PromotionPlacementKey = "banner" | "profile_boost" | "service_boost";
export type PromotionPlacementState = { active: number; pending: number; daysLeft: number; endsAt?: string };
export type PromotionStatus = {
  active: boolean;
  packageId?: string;
  daysLeft: number;
  endsAt?: string;
  count: number;
  byPlacement: Record<PromotionPlacementKey, PromotionPlacementState>;
};
const PROMO_PLACEMENT_KEYS: PromotionPlacementKey[] = ["banner", "profile_boost", "service_boost"];
export async function getPromotionStatus(): Promise<PromotionStatus> {
  const d = asDict(await http("/promotions/me"));
  const by = asDict(d.by_placement);
  const all = asArr(d.items).map(asDict);
  const byPlacement = Object.fromEntries(
    PROMO_PLACEMENT_KEYS.map((key) => {
      const rows = (Array.isArray(by[key]) ? asArr(by[key]).map(asDict) : all.filter((x) => asStr(x.placement) === key)).filter((x) => Object.keys(x).length);
      const isPending = (x: Dict) => /pending/.test(asStr(x.status ?? x.promotion_status).toLowerCase());
      const live = rows.filter((x) => !isPending(x));
      const longest = live.reduce<Dict | null>((m, x) => (!m || asNum(x.days_left) > asNum(m.days_left) ? x : m), null);
      return [key, { active: live.length, pending: rows.length - live.length, daysLeft: longest ? asNum(longest.days_left) : 0, endsAt: longest ? asStr(longest.ends_at) || undefined : undefined }];
    }),
  ) as Record<PromotionPlacementKey, PromotionPlacementState>;
  const profile = byPlacement.profile_boost;
  const anyLive = PROMO_PLACEMENT_KEYS.some((k) => byPlacement[k].active > 0);
  return {
    active: Boolean(d.active) || anyLive,
    packageId: asStr(d.package_id) || undefined,
    daysLeft: asNum(d.days_left) || profile.daysLeft,
    endsAt: asStr(d.ends_at) || profile.endsAt,
    count: asNum(d.count, all.length),
    byPlacement,
  };
}
export type PromotionAnalyticsFilter = { placement?: PromotionPlacementKey | ""; serviceId?: string; dateFrom?: string; dateTo?: string };
export type PromotionAnalytics = {
  impressions: number;
  searchAppearances: number;
  profileClicks: number;
  contactRequests: number;
  series: { date: string; impressions: number }[];
};
export async function getPromotionAnalytics(filter: PromotionAnalyticsFilter = {}): Promise<PromotionAnalytics> {
  const qs = new URLSearchParams();
  if (filter.placement) qs.set("placement", filter.placement);
  if (filter.serviceId) qs.set("service_id", filter.serviceId);
  if (filter.dateFrom) qs.set("date_from", filter.dateFrom);
  if (filter.dateTo) qs.set("date_to", filter.dateTo);
  const d = asDict(await http(`/promotions/analytics${qs.toString() ? `?${qs}` : ""}`));
  return {
    impressions: asNum(d.impressions),
    searchAppearances: asNum(d.search_appearances),
    profileClicks: asNum(d.profile_clicks),
    contactRequests: asNum(d.contact_requests),
    series: asArr(d.series).map((x) => {
      const s = asDict(x);
      return { date: asStr(s.date), impressions: asNum(s.impressions) };
    }),
  };
}
// ── Gifts ─────────────────────────────────────────────────────────
export type Gift = {
  id: string;
  workId: string;
  direction: string;
  recipientPhone: string;
  kind: "plan" | "service";
  planName: string;
  serviceName: string;
  title: string;
  termMonths: number;
  status: string;
  createdAt: string;
  giftCode: string;
  shareUrl: string;
  qrUrl: string;
  // The payment behind a gift still waiting for it (Click §7), when given.
  paymentId: string;
};
function normGift(v: unknown): Gift {
  const d = asDict(v);
  const code = asStr(d.gift_code ?? d.code);
  const planName = asStr(d.plan_name);
  const serviceName = asStr(d.service_name);
  const kind = planName || !serviceName ? "plan" : "service";
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    direction: asStr(d.direction, "sent"),
    recipientPhone: asStr(d.recipient_phone),
    kind,
    planName,
    serviceName,
    title: planName || serviceName,
    termMonths: kind === "plan" ? asNum(d.term_months ?? d.duration_months) : 0,
    status: asStr(d.status),
    createdAt: asStr(d.created_at),
    giftCode: code,
    shareUrl: asStr(d.share_url),
    qrUrl: d.qr_url ? absUrl(asStr(d.qr_url)) : code ? absUrl(`/gifts/${code}/qr`) : "",
    paymentId: asStr(d.payment_id ?? asDict(d.payment).id),
  };
}
// Click §7: a gift is not ready, and its code is not shown, before payment.
export const GIFT_UNPAID: readonly string[] = ["pending_payment", "unpaid", "payment_pending"];
export async function listGifts(): Promise<Gift[]> {
  return listFrom(await http("/gifts"), "items", "data").map(normGift);
}
// A gift is either a subscription plan (module 6, by slug + duration) or a
// single service. Returns the shareable link + QR the buyer sends on.
export type GiftInput = {
  plan_slug?: string;
  plan_id?: string;
  service_id?: string;
  recipient_hint?: string;
  recipient_phone?: string;
  duration_months?: number;
  term_months?: number;
  message?: string;
  provider?: string;
};
export type GiftResult = {
  paymentUrl?: string;
  giftId: string;
  giftCode: string;
  shareUrl: string;
  qrUrl: string;
  status: string;
  // Click (§7): the invoice to approve before the gift becomes real.
  payment: ClickPayment | null;
};
export async function createGift(input: GiftInput): Promise<GiftResult> {
  const top = asDict(
    await http("/gifts", {
      method: "POST",
      body: JSON.stringify({ provider: CHECKOUT_PROVIDER, ...input }),
    }),
  );
  const raw = top.gift && typeof top.gift === "object" ? { ...asDict(top.gift), payment: top.payment ?? asDict(top.gift).payment } : top;
  // `payment` may be a bare URL string or an object with payment_url.
  const payUrl = safePaymentUrl(
    typeof raw.payment === "string"
      ? raw.payment
      : (asDict(raw.payment).payment_url ?? asDict(raw.payment).checkout_url ?? raw.payment_url ?? asDict(raw.invoice).payment_url),
  );
  const code = asStr(raw.gift_code ?? raw.code);
  return {
    paymentUrl: payUrl || undefined,
    giftId: asStr(raw.id ?? raw.gift_id),
    payment: clickPaymentOf(raw),
    giftCode: code,
    shareUrl: asStr(raw.share_url),
    qrUrl: raw.qr_url ? absUrl(asStr(raw.qr_url)) : code ? absUrl(`/gifts/${code}/qr`) : "",
    status: asStr(raw.status),
  };
}

// Recipient claims a gift by its code — starts their subscription term.
export async function claimGift(code: string): Promise<Gift> {
  return normGift(await http(`/gifts/${encodeURIComponent(code)}/claim`, { method: "POST" }));
}
// Best-effort public gift lookup for the claim landing page (may 404).
export async function getGift(code: string): Promise<Gift> {
  return normGift(await http(`/gifts/${encodeURIComponent(code)}`));
}

// ── Client profile, payment methods, family ───────────────────────
export type ClientProfile = {
  name: string;
  phone: string;
  email: string;
  avatarUrl: string;
  // The official parts of the name (MyID); `name` is shown as it came and is
  // never split into them.
  firstName: string;
  lastName: string;
  middleName: string;
  subscription?: MySubscription;
};
function normClientProfile(v: unknown): ClientProfile {
  const d = asDict(v);
  return {
    name: asStr(d.name),
    phone: asStr(d.phone),
    email: asStr(d.email),
    avatarUrl: asStr(d.avatar_url),
    firstName: asStr(d.first_name),
    lastName: asStr(d.last_name),
    middleName: asStr(d.middle_name),
    subscription: normMySubscription(d.subscription) ?? undefined,
  };
}
export async function getClientProfile(): Promise<ClientProfile> {
  return normClientProfile(await http("/clients/me"));
}

// ── My subscription / auto-renew ──────────────────────────────────
// The active subscription is embedded in /clients/me — there is no separate
// GET for it. Its own `id` (not the plan's id) is what
// PATCH /subscriptions/{subscription_id}/auto-renew (2026-09-19 backend
// update) takes; the earlier speculative PATCH /clients/me/subscription this
// replaced never shipped (confirmed 404 in production).
export type MySubscription = {
  id: string;
  planName: string;
  planId: string;
  status: string;
  renewsAt?: string;
  // The paid period's end, as the backend counts it (never now + months).
  endsAt?: string;
  // undefined = /clients/me reported no auto-renew flag for this subscription.
  autoRenew?: boolean;
  provider: string; // "" when the backend does not say
  // 2026-11-21 contract §9: in-app SOS call time, 30 minutes per 30 days
  // from the plan start (chat does not count). null when not sent.
  sosUsage: SosUsage | null;
};
export type SosUsage = { active: boolean; limitSeconds: number; usedSeconds: number; remainingSeconds: number; resetAt: string };
export function sosUsageOf(v: unknown): SosUsage | null {
  if (!v || typeof v !== "object") return null;
  const d = asDict(v);
  const limitSeconds = asNum(d.limit_seconds);
  const usedSeconds = asNum(d.used_seconds);
  return {
    active: d.active === true,
    limitSeconds,
    usedSeconds,
    remainingSeconds: d.remaining_seconds != null ? Math.max(0, asNum(d.remaining_seconds)) : Math.max(0, limitSeconds - usedSeconds),
    resetAt: asStr(d.reset_at),
  };
}
function normMySubscription(v: unknown): MySubscription | null {
  const d = asDict(v);
  const planName = asStr(d.plan_name ?? d.plan_title ?? asDict(d.plan).title ?? asDict(d.plan).name);
  const planId = asStr(d.plan_id ?? asDict(d.plan).id);
  const id = asStr(d.id ?? d.subscription_id);
  if (!planName && !planId && !id) return null;
  const ar = d.auto_renew ?? d.autopay ?? d.auto_pay;
  return {
    id,
    planName,
    planId,
    status: asStr(d.status, "active"),
    renewsAt: asStr(d.renews_at ?? d.ends_at ?? d.next_charge_at) || undefined,
    endsAt: asStr(d.ends_at) || undefined,
    autoRenew: typeof ar === "boolean" ? ar : undefined,
    provider: asStr(d.provider ?? d.payment_provider),
    sosUsage: sosUsageOf(d.sos_usage),
  };
}
export async function getMySubscription(): Promise<MySubscription | null> {
  return (await getClientProfile()).subscription ?? null;
}
export async function updateSubscriptionAutoRenew(
  subscriptionId: string,
  patch: { auto_renew: boolean; payment_method_id?: string | null; provider_customer_id?: string | null },
): Promise<{ id: string; autoRenew: boolean }> {
  const d = asDict(
    await http(`/subscriptions/${encodeURIComponent(subscriptionId)}/auto-renew`, { method: "PATCH", body: JSON.stringify(patch) }),
  );
  return { id: asStr(d.id), autoRenew: Boolean(d.auto_renew) };
}
export async function updateClientProfile(patch: {
  name?: string;
  email?: string;
  avatar_url?: string;
}): Promise<ClientProfile> {
  return normClientProfile(await http("/clients/me", { method: "PUT", body: JSON.stringify(patch) }));
}

export type PaymentMethod = { id: string; brand: string; last4: string; expires: string; isDefault: boolean };
function normMethod(v: unknown): PaymentMethod {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    brand: asStr(d.brand),
    last4: asStr(d.last4),
    expires: asStr(d.expires),
    isDefault: Boolean(d.is_default),
  };
}
export async function listPaymentMethods(): Promise<PaymentMethod[]> {
  return listFrom(await http("/clients/me/payment-methods"), "items", "data").map(normMethod);
}
export async function addPaymentMethod(input: {
  brand?: string;
  last4: string;
  expires?: string;
  is_default?: boolean;
}): Promise<PaymentMethod> {
  return normMethod(await http("/clients/me/payment-methods", { method: "POST", body: JSON.stringify(input) }));
}
export async function deletePaymentMethod(id: string): Promise<void> {
  await http(`/clients/me/payment-methods/${id}`, { method: "DELETE" });
}

export type FamilyMember = {
  id: string;
  name: string;
  phone: string;
  relation: string;
  // When true, this member may use the account owner's active plan benefits.
  sharedAccess: boolean;
};
function normFamily(v: unknown): FamilyMember {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    name: asStr(d.name),
    phone: asStr(d.phone),
    relation: asStr(d.relation),
    sharedAccess: Boolean(d.shared_access ?? d.can_use_plan),
  };
}
export async function listFamilyMembers(): Promise<FamilyMember[]> {
  return listFrom(await http("/clients/me/family-members"), "items", "data").map(normFamily);
}
export async function addFamilyMember(input: { name: string; phone: string; relation?: string }): Promise<FamilyMember> {
  return normFamily(await http("/clients/me/family-members", { method: "POST", body: JSON.stringify(input) }));
}
export async function deleteFamilyMember(id: string): Promise<void> {
  await http(`/clients/me/family-members/${id}`, { method: "DELETE" });
}
// Toggle whether a family member can use the owner's active plan.
export async function setFamilyMemberAccess(id: string, sharedAccess: boolean): Promise<void> {
  await http(`/clients/me/family-members/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ shared_access: sharedAccess }),
  });
}

// ── Identity verification (OneID / MyID provider interface) ──────
export type IdentityProvider = "oneid" | "myid";
export type IdentityStatus = {
  verified: boolean;
  environment?: string;
  productionVerified?: boolean;
  provider: string;
  status: string; // lowercased server status ("pending", "verified", …; '' when absent)
  verifiedAt?: string;
  fullName?: string;
  pinfl?: string;
};
const IDENTITY_PENDING = /^(creating|pending|started|in_progress|processing)$/;
function normIdentity(v: unknown): IdentityStatus {
  const d = asDict(v);
  const status = asStr(d.status).trim().toLowerCase();
  return {
    verified: Boolean(d.verified ?? d.identity_verified) || /^(verified|approved|success)$/.test(status),
    environment: asStr(d.environment) || undefined,
    productionVerified: typeof d.production_verified === "boolean" ? d.production_verified : undefined,
    provider: asStr(d.provider ?? d.identity_provider),
    status,
    verifiedAt: asStr(d.verified_at ?? d.identity_verified_at) || undefined,
    fullName: asStr(d.full_name ?? d.name) || undefined,
    pinfl: asStr(d.pinfl ?? d.pnfl) || undefined,
  };
}
export function isIdentityPending(s: IdentityStatus | null | undefined): boolean {
  return Boolean(s && !s.verified && IDENTITY_PENDING.test(s.status));
}

export function isProductionIdentityVerified(s: IdentityStatus | null | undefined): boolean {
  return !!s?.verified && s.productionVerified !== false && (!s.environment || s.environment === "production");
}
// start either hands back a provider page to follow ("redirect") or, on a
// staging demo provider, a state for code entry ("code"). A code that comes
// back in the response is NEVER copied here — testers read it from server logs.
export type IdentityStart = { mode: "redirect" | "code"; authUrl: string; state: string; expiresAt: string; message: string };
export async function identityStart(provider: IdentityProvider, purpose = "profile_verification"): Promise<IdentityStart> {
  // redirect_uri brings the user back to the page that started the check.
  const redirect_uri = typeof window === "undefined" ? "" : window.location.href.split("#")[0];
  const d = asDict(await http("/identity/start", { method: "POST", body: JSON.stringify({ provider, redirect_uri, purpose }) }));
  const rawUrl = asStr(d.auth_url ?? d.authUrl ?? d.redirect_url ?? d.authorization_url ?? d.url).trim();
  const authUrl = /^https:\/\/[^\s]+$/i.test(rawUrl) ? rawUrl : ""; // never another scheme in location
  const demoMarker = d.demo_code != null || d.demoCode != null || /demo/i.test(asStr(d.mode ?? d.provider_mode));
  return {
    mode: authUrl && !demoMarker ? "redirect" : "code",
    authUrl,
    state: asStr(d.state ?? d.verification_id ?? d.id),
    expiresAt: asStr(d.expires_at),
    message: asStr(d.message),
  };
}
export async function identityVerifyDemo(provider: IdentityProvider, state: string, code: string): Promise<IdentityStatus> {
  // Backend expects `code` (typed by the user), not `demo_code`, and looks the
  // session up by provider (it defaults to oneid, so MyID must be sent).
  return normIdentity(await http("/identity/verify-demo", { method: "POST", body: JSON.stringify({ provider, state, code }) }));
}
export async function getIdentity(): Promise<IdentityStatus> {
  // /identity/me returns a list (up to 20 MyID sessions of the current
  // environment, plus legacy provider rows): a production verification
  // first, else a verified DEV test, else one in progress, else the latest.
  const raw = await http("/identity/me");
  const wrap = asDict(raw);
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray(wrap.items)
      ? wrap.items
      : Array.isArray(wrap.data)
        ? wrap.data
        : null;
  if (!arr) return normIdentity(raw ?? {});
  const all = arr.map(normIdentity);
  return all.find(isProductionIdentityVerified) ?? all.find((x) => x.verified) ?? all.find(isIdentityPending) ?? all[0] ?? normIdentity({});
}

// ── User activity log ─────────────────────────────────────────────
export type ActivityEntry = {
  id: string;
  action: string;
  detail: string;
  // Human wording from the backend (LEXGO_FRONTEND_BUGFIX_UPDATE_2026_09_17 §7).
  titleUz?: string;
  descriptionUz?: string;
  ip?: string;
  createdAt: string;
  // Append-only audit chain (GET /admin/audit-trail): this record's hash and
  // the hash of the record before it. Absent on other activity feeds and on
  // records written before the chain existed.
  previousHash?: string;
  eventHash?: string;
  userId?: string;
  targetType?: string;
  targetId?: string;
  outcome?: string;
  meta?: Record<string, unknown>;
  // Personal journal (contract 2026-12-01 §4): readable title, the section
  // the user was in, and field-level Before/After changes.
  title?: string;
  section?: string;
  location?: string;
  method?: string;
  changes?: ActivityChange[];
};
// A value is any JSON (string, number, boolean, array, null, object); the UI
// renders it as plain text (activityValueText), never as HTML or raw JSON.
export type ActivityChange = { field: string; label: string; before: unknown; after: unknown };
function normChanges(v: unknown): ActivityChange[] | undefined {
  const list = asArr(v)
    .map((x) => {
      const c = asDict(x);
      const field = asStr(c.field ?? c.key);
      return { field, label: asStr(c.label) || field, before: c.before ?? c.old ?? null, after: c.after ?? c.new ?? null };
    })
    .filter((c) => c.field || c.label);
  return list.length ? list : undefined;
}
function normActivity(v: unknown): ActivityEntry {
  const d = asDict(v);
  const chain = asDict(d.chain ?? d.integrity);
  const hashOf = (...vals: unknown[]) => {
    for (const x of vals) if (typeof x === "string" && x.trim()) return x.trim();
    return undefined;
  };
  return {
    id: asStr(d.id),
    action: asStr(d.action ?? d.type ?? d.event),
    detail: asStr(d.detail ?? d.description ?? d.message ?? (typeof d.details === "string" ? d.details : undefined)),
    titleUz: asStr(d.title_uz) || undefined,
    descriptionUz: asStr(d.description_uz) || undefined,
    ip: asStr(d.ip ?? d.ip_address) || undefined,
    createdAt: asStr(d.created_at ?? d.createdAt ?? d.timestamp),
    previousHash: hashOf(d.previous_hash, d.prev_hash, d.previousHash, chain.previous_hash),
    eventHash: hashOf(d.event_hash, d.hash, d.eventHash, chain.event_hash),
    userId: asStr(d.user_id) || undefined,
    targetType: asStr(d.target_type) || undefined,
    targetId: asStr(d.target_id) || undefined,
    outcome: asStr(d.outcome) || undefined,
    meta: d.meta && typeof d.meta === "object" && !Array.isArray(d.meta) ? (d.meta as Record<string, unknown>) : undefined,
    title: asStr(d.title) || undefined,
    section: asStr(d.section) || undefined,
    location: asStr(d.location) || undefined,
    method: asStr(d.method) || undefined,
    changes: normChanges(d.changes),
  };
}
// GET /users/me/activity?limit&offset (limit 1..200): only the signed-in
// user's own events, newest first; hasMore says whether to offer "more".
export type ActivityPage = { items: ActivityEntry[]; hasMore: boolean };
export async function listMyActivityPage(offset = 0, limit = 50): Promise<ActivityPage> {
  const lim = Math.min(200, Math.max(1, Math.floor(limit)));
  const raw = await http(`/users/me/activity?limit=${lim}&offset=${Math.max(0, Math.floor(offset))}`);
  const items = listFrom(raw, "items", "data", "logs").map(normActivity);
  return { items, hasMore: asDict(raw).has_more === true };
}
export async function listMyActivity(): Promise<ActivityEntry[]> {
  return (await listMyActivityPage()).items;
}

// ── SOS / emergency legal help ────────────────────────────────────
export type SosRequest = {
  id: string;
  status: string;
  category: string;
  dutyName?: string;
  roomId?: string;
  createdAt: string;
};
function normSos(v: unknown): SosRequest {
  const d = asDict(v);
  const duty = asDict(d.duty_lawyer ?? d.assigned_to);
  return {
    id: asStr(d.id),
    status: asStr(d.status, "pending"),
    category: asStr(d.category),
    dutyName: (asStr(duty.name) || asStr(d.duty_name)) || undefined,
    roomId: asStr(d.chat_room_id ?? d.room_id) || undefined,
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
export async function createSosRequest(input: {
  category: string;
  description: string;
  phone?: string;
}): Promise<SosRequest> {
  return normSos(await http("/sos", { method: "POST", body: JSON.stringify(input) }));
}

// ── Referral program ──────────────────────────────────────────────
export type ReferralInvite = { name: string; phone: string; status: string; reward: number; joinedAt: string };
export type Referral = {
  code: string;
  link: string;
  registerUrl: string; // …/register?ref=CODE
  landingUrl: string; // /?ref=CODE
  invited: number;
  joined: number;
  rewardBalance: number;
  // Referral discount (backend applies it automatically once unlocked).
  discountUnlocked: boolean;
  discountPercent: number;
  eligibleAfter: number; // joined referrals needed to unlock
  remainingToUnlock: number;
  appliesTo: string; // e.g. "subscription" / "commission"
  items: ReferralInvite[];
};
export async function getMyReferral(): Promise<Referral & { qrUrl: string }> {
  const d = asDict(await http("/referrals/me"));
  return {
    code: asStr(d.code),
    link: asStr(d.link ?? d.register_url ?? d.share_url),
    registerUrl: asStr(d.register_url ?? d.link),
    landingUrl: asStr(d.landing_url),
    qrUrl: asStr(d.qr_url),
    invited: asNum(d.invited_count ?? d.invited),
    joined: asNum(d.joined_count ?? d.joined),
    rewardBalance: uzs(d, "reward_balance", "balance"),
    discountUnlocked: Boolean(d.discount_unlocked),
    discountPercent: asNum(d.discount_percent),
    eligibleAfter: asNum(d.eligible_after, 5),
    remainingToUnlock: asNum(d.remaining_to_unlock),
    appliesTo: asStr(d.applies_to),
    items: asArr(d.items ?? d.referrals).map((x) => {
      const r = asDict(x);
      const pl = asDict(r.payload);
      return {
        name: asStr(r.name ?? pl.name ?? pl.invitee_name ?? pl.referred_name ?? r.title),
        phone: asStr(r.phone ?? pl.phone ?? pl.invitee_phone),
        status: asStr(r.status, "invited"),
        reward: uzs(r, "reward") || uzs(pl, "reward", "reward_amount") || uzs(r, "price"),
        joinedAt: asStr(r.joined_at ?? pl.joined_at ?? r.created_at),
      };
    }),
  };
}

// ── Ratings & reviews ─────────────────────────────────────────────
export type ReviewTarget = { id: string; caseId?: string; lawyerUserId?: string; lawyerName: string; service: string; completedAt: string };
export type MyReview = { id: string; lawyerName: string; rating: number; comment: string; createdAt: string };
export async function listReviewable(): Promise<ReviewTarget[]> {
  return listFrom(await http("/reviews/pending"), "items", "data").map((x) => {
    const d = asDict(x);
    const p = asDict(d.payload);
    return {
      id: asStr(d.id ?? d.case_id),
      caseId: asStr(d.case_id ?? p.case_id) || undefined,
      lawyerUserId: asStr(d.lawyer_user_id ?? p.lawyer_user_id) || undefined,
      lawyerName: asStr(d.lawyer_name ?? d.lawyer ?? d.name ?? d.title),
      service: asStr(d.service ?? d.title ?? d.category ?? d.record_type ?? p.service),
      completedAt: asStr(d.completed_at ?? d.created_at),
    };
  });
}
export async function listMyReviews(): Promise<MyReview[]> {
  return listFrom(await http("/reviews/me"), "items", "data").map((x) => {
    const d = asDict(x);
    const p = asDict(d.payload);
    return {
      id: asStr(d.id),
      lawyerName: asStr(d.lawyer_name ?? d.lawyer ?? d.name ?? d.title),
      rating: asNum(d.rating ?? p.rating),
      comment: asStr(d.comment ?? d.text ?? p.comment),
      createdAt: asStr(d.created_at ?? d.createdAt),
    };
  });
}
export async function submitReview(input: {
  case_id?: string;
  lawyer_user_id?: string;
  rating: number;
  comment?: string;
}): Promise<void> {
  await http("/reviews", { method: "POST", body: JSON.stringify(input) });
}

// ── Complaints ────────────────────────────────────────────────────
export type Complaint = { id: string; category: string; subject: string; description: string; status: string; createdAt: string };
function normComplaint(v: unknown): Complaint {
  const d = asDict(v);
  const p = asDict(d.payload);
  return {
    id: asStr(d.id),
    category: asStr(d.category ?? d.record_type),
    subject: asStr(d.subject ?? d.title),
    description: asStr(d.description ?? d.text ?? p.description),
    status: asStr(d.status, "new"),
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
export async function listComplaints(): Promise<Complaint[]> {
  return listFrom(await http("/complaints"), "items", "data").map(normComplaint);
}
export async function createComplaint(input: { category: string; subject: string; description: string; case_id?: string }): Promise<Complaint> {
  return normComplaint(await http("/complaints", { method: "POST", body: JSON.stringify(input) }));
}

// ── Warranty / lawyer replacement ─────────────────────────────────
export type WarrantyClaim = { id: string; caseTitle: string; reason: string; status: string; createdAt: string };
function normClaim(v: unknown): WarrantyClaim {
  const d = asDict(v);
  const p = asDict(d.payload);
  return {
    id: asStr(d.id),
    caseTitle: asStr(d.case_title ?? d.case ?? p.case_title ?? d.title),
    reason: asStr(d.reason ?? p.reason),
    status: asStr(d.status, "new"),
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
export async function listWarrantyClaims(): Promise<WarrantyClaim[]> {
  return listFrom(await http("/warranty/claims"), "items", "data").map(normClaim);
}
export async function createWarrantyClaim(input: { case_id?: string; reason: string; kind?: string }): Promise<WarrantyClaim> {
  return normClaim(await http("/warranty/claims", { method: "POST", body: JSON.stringify({ kind: "replacement", ...input }) }));
}

// ── Academy (legal courses) ───────────────────────────────────────
export type AcademyCourse = { id: string; title: string; category: string; lessons: number; durationMin: number; level: string; progress: number; cover?: string };
function normAcademyCourse(v: unknown): AcademyCourse {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    title: asStr(d.title ?? d.name),
    category: asStr(d.category),
    lessons: asNum(d.lessons_count ?? d.lessons),
    durationMin: asNum(d.duration_min ?? d.duration),
    level: asStr(d.level, "beginner"),
    progress: asNum(d.progress),
    cover: asStr(d.cover_url ?? d.cover) || undefined,
  };
}
export async function listAcademyCourses(): Promise<AcademyCourse[]> {
  return listFrom(await http("/academy/courses/catalog"), "items", "data", "courses").map(normAcademyCourse);
}

// ── Personal task board (lawyer / advocate) ───────────────────────
// Backend statuses: todo · doing · review · blocked · done (deleted = hidden).
export type TaskCheckItem = { text: string; done: boolean };
export type WorkTask = { id: string; title: string; status: string; priority: string; dueDate?: string; caseId?: string; caseTitle?: string; description?: string; checklist?: TaskCheckItem[]; createdAt?: string; updatedAt?: string };
function normTask(v: unknown): WorkTask {
  const d = asDict(v);
  const p = asDict(d.payload);
  const checklist = (Array.isArray(d.checklist) ? d.checklist : Array.isArray(p.checklist) ? p.checklist : [])
    .map((c: unknown) => {
      if (typeof c === "string") return { text: c, done: false };
      const x = asDict(c);
      return { text: asStr(x.text ?? x.title ?? x.label), done: !!(x.done ?? x.checked ?? x.completed) };
    })
    .filter((c: TaskCheckItem) => c.text);
  return {
    id: asStr(d.id),
    title: asStr(d.title ?? d.name),
    status: asStr(d.status, "todo"),
    priority: asStr(d.priority ?? p.priority, "medium"),
    dueDate: asStr(d.due_date ?? d.deadline ?? p.due_date) || undefined,
    caseId: asStr(d.case_id ?? p.case_id) || undefined,
    caseTitle: asStr(d.case_title ?? d.case ?? p.case_title) || undefined,
    description: asStr(d.description ?? p.description) || undefined,
    checklist,
    createdAt: asStr(d.created_at) || undefined,
    updatedAt: asStr(d.updated_at) || undefined,
  };
}
export type TaskInput = { title?: string; status?: string; priority?: string; due_date?: string; case_id?: string; case_title?: string; checklist?: TaskCheckItem[]; description?: string };
// PATCH /tasks/{id} — partial update (title, status, priority, due_date, case, checklist, description).
export async function updateTask(id: string, input: TaskInput): Promise<WorkTask> {
  return normTask(await http(`/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }));
}
export async function listMyTasks(): Promise<WorkTask[]> {
  return listFrom(await http("/tasks/me"), "items", "data", "tasks").map(normTask);
}
export async function updateTaskStatus(id: string, status: string): Promise<WorkTask> {
  return normTask(await http(`/tasks/${encodeURIComponent(id)}/status`, { method: "PATCH", body: JSON.stringify({ status }) }));
}

// ── Call-center analytics ─────────────────────────────────────────
export type CallAnalytics = {
  total: number;
  answered: number;
  missed: number;
  avgDurationSec: number;
  byDay: { label: string; value: number }[];
  topAgents: { name: string; calls: number }[];
};
// ── Automatic lawyer matching (client) ────────────────────────────
export type LawyerMatch = { id: string; lawyerUserId?: string; name: string; area: string; region: string; rating: number; matchPct: number; reason: string; kind: "advocate" | "lawyer" };
export async function getMyMatches(): Promise<LawyerMatch[]> {
  return listFrom(await http("/matching/me"), "items", "data", "matches").map((x) => {
    const d = asDict(x);
    const st = asStr(d.seller_type).toLowerCase();
    return {
      id: asStr(d.id ?? d.lawyer_user_id),
      lawyerUserId: asStr(d.lawyer_user_id) || undefined,
      name: asStr(d.name ?? d.lawyer_name),
      area: asStr(d.area ?? d.specialization),
      region: asStr(d.region),
      rating: asNum(d.rating, 5),
      matchPct: asNum(d.match_pct ?? d.score),
      reason: asStr(d.reason),
      kind: st.includes("advokat") ? "advocate" : "lawyer",
    };
  });
}

export async function getCallAnalytics(): Promise<CallAnalytics> {
  const d = asDict(await http("/calls/analytics"));
  return {
    total: asNum(d.total ?? d.total_calls),
    answered: asNum(d.answered ?? d.answered_calls),
    missed: asNum(d.missed ?? d.missed_calls),
    avgDurationSec: asNum(d.avg_duration_sec ?? d.avg_duration),
    byDay: asArr(d.by_day ?? d.daily).map((x) => {
      const r = asDict(x);
      return { label: asStr(r.label ?? r.date), value: asNum(r.value ?? r.count) };
    }),
    topAgents: asArr(d.top_agents ?? d.agents).map((x) => {
      const r = asDict(x);
      return { name: asStr(r.name), calls: asNum(r.calls ?? r.count) };
    }),
  };
}

// ── CEO dashboard / analytics / marketing attribution ─────────────
export type GiftKpis = {
  giftPurchases: number; giftActivationRate: number; recipientConversion: number;
  giftToPaidConversion: number; averageGiftValue: number; referralRate: number;
  giftCac: number; giftLtv: number;
};
export type CeoDashboard = {
  revenue: number; revenueDeltaPct: number; mrr: number;
  users: number; activeUsers: number; conversionPct: number;
  funnel: { label: string; value: number }[];
  channels: { name: string; leads: number; pct: number; payments: number; revenue: number }[];
  cacClient: number; cacAdvocate: number; paidPayments: number;
  revenueTrend: { label: string; value: number }[];
  // Chapter V KPI system
  mau: number; dau: number; gmv: number; arr: number; arpu: number; takeRate: number;
  cac: number; ltv: number; ltvCac: number; paybackMonths: number;
  npsClient: number; npsAdvocate: number;
  newClients: number; newAdvocates: number; newLawyers: number;
  giftKpis: GiftKpis;
  // Period KPIs (24 Oct 2026): revenue above is the period's; MRR is real
  // recurring subscription revenue, counted by the backend.
  period?: { from: string; to: string; timezone: string } | null;
  allTimeRevenue?: number;
  activeSubscriptions?: number; newSubscriptions?: number; cancelledSubscriptions?: number;
  ordersCreated?: number; ordersPaid?: number; activeUsersPeriod?: number;
  // TSK-328538: renewal, churn and refunds over the period, as sent.
  renewedSubscriptions?: number; renewalRatePct?: number | null; churnRatePct?: number | null; refundedAmount?: number; refundRatePct?: number | null;
};
function normGiftKpis(v: unknown): GiftKpis {
  const g = asDict(v);
  return {
    giftPurchases: asNum(g.gift_purchases),
    giftActivationRate: asNum(g.gift_activation_rate),
    recipientConversion: asNum(g.recipient_conversion),
    giftToPaidConversion: asNum(g.gift_to_paid_conversion),
    averageGiftValue: uzs(g, "average_gift_value"),
    referralRate: asNum(g.referral_rate),
    giftCac: uzs(g, "gift_cac"),
    giftLtv: uzs(g, "gift_ltv"),
  };
}
export async function getCeoDashboard(): Promise<CeoDashboard> {
  const d = asDict(await http("/analytics/ceo"));
  const pair = (x: unknown) => { const r = asDict(x); return { label: asStr(r.stage ?? r.label ?? r.name ?? r.date), value: asNum(r.value ?? r.count) }; };
  // cac may be a number or an object { total, client, advocate }.
  const cacRaw = d.cac;
  const cac = typeof cacRaw === "object" && cacRaw ? uzs(asDict(cacRaw), "total") : uzs(d, "cac");
  // Revenue trend values are so'm amounts, unlike the funnel counts read by pair.
  const moneyPair = (x: unknown) => { const r = asDict(x); return { label: asStr(r.date ?? r.label ?? r.name), value: uzs(r, "revenue", "value", "count") }; };
  const cacObj = typeof cacRaw === "object" && cacRaw ? asDict(cacRaw) : {};
  return {
    revenue: uzs(d, "revenue"), revenueDeltaPct: asNum(d.revenue_delta_pct), mrr: uzs(d, "mrr"),
    users: asNum(d.users ?? d.total_users), activeUsers: asNum(d.active_users), conversionPct: asNum(d.conversion_pct),
    funnel: asArr(d.funnel).map(pair),
    channels: asArr(d.channels ?? d.attribution).map((x) => {
      const r = asDict(x);
      return { name: asStr(r.source ?? r.name ?? r.channel), leads: asNum(r.leads ?? r.count), pct: asNum(r.conversion_pct ?? r.pct ?? r.share), payments: asNum(r.payments), revenue: uzs(r, "revenue") };
    }),
    cacClient: uzs(cacObj, "client"), cacAdvocate: uzs(cacObj, "advocate"), paidPayments: asNum(d.paid_payments),
    revenueTrend: asArr(d.revenue_trend ?? d.trend).map(moneyPair),
    mau: asNum(d.mau), dau: asNum(d.dau), gmv: uzs(d, "gmv"), arr: uzs(d, "arr"), arpu: uzs(d, "arpu"), takeRate: asNum(d.take_rate),
    cac, ltv: uzs(d, "ltv"), ltvCac: asNum(d.ltv_cac), paybackMonths: asNum(d.payback_months),
    npsClient: asNum(d.nps_client), npsAdvocate: asNum(d.nps_advocate),
    newClients: asNum(d.new_clients), newAdvocates: asNum(d.new_advocates), newLawyers: asNum(d.new_lawyers),
    giftKpis: normGiftKpis(d.gift_kpis),
  };
}
export async function getGiftKpis(): Promise<GiftKpis> {
  return normGiftKpis(await http("/analytics/gifts"));
}

// ── Quality control ───────────────────────────────────────────────
export type QualityOverview = {
  avgRating: number; responseSlaPct: number; complaintRate: number; resolvedPct: number;
  flagged: { title: string; detail: string; severity: string }[];
};
export async function getQualityOverview(): Promise<QualityOverview> {
  const d = asDict(await http("/quality/overview"));
  return {
    avgRating: asNum(d.avg_rating, 0), responseSlaPct: asNum(d.response_sla_pct), complaintRate: asNum(d.complaint_rate), resolvedPct: asNum(d.resolved_pct),
    flagged: asArr(d.flagged).map((x) => { const r = asDict(x); return { title: asStr(r.title), detail: asStr(r.detail ?? r.description), severity: asStr(r.severity, "low") }; }),
  };
}
export async function adminListComplaints(): Promise<Complaint[]> {
  return listFrom(await http("/admin/complaints"), "items", "data").map(normComplaint);
}

// ── B2B CRM ───────────────────────────────────────────────────────
export type B2bClient = { id: string; name: string; industry: string; contact: string; stage: string; value: number };
export async function listB2bClients(): Promise<B2bClient[]> {
  return listFrom(await http("/b2b/clients"), "items", "data", "clients").map((x) => {
    const d = asDict(x);
    const p = asDict(d.payload);
    return {
      id: asStr(d.id),
      name: asStr(d.name ?? d.company ?? d.title),
      industry: asStr(d.industry ?? p.industry),
      contact: asStr(d.contact ?? d.phone ?? p.contact ?? p.phone),
      stage: asStr(d.stage ?? d.status ?? d.record_type, "new"),
      value: uzsOpt(d, "value", "deal_value", "price") ?? uzs(p, "value"),
    };
  });
}

// ── Retention & upsell ────────────────────────────────────────────
export type RetentionOverview = {
  atRisk: number; churnedThisMonth: number; retainedPct: number;
  atRiskClients: { name: string; phone: string; reason: string; lastActive: string }[];
  upsell: { name: string; suggestion: string }[];
};
// ── AI: problem classification (intake → lead) ────────────────────
// Official legal sources the AI answers from (GET /ai/legal-corpus; /ai/classify inlines them too).
export type LegalSource = { key: string; title: string; url: string; trustLevel: string };
function normLegalSource(v: unknown): LegalSource {
  const d = asDict(v);
  return { key: asStr(d.key), title: asStr(d.title ?? d.name), url: asStr(d.url), trustLevel: asStr(d.trust_level) };
}
export async function getLegalCorpus(): Promise<LegalSource[]> {
  return listFrom(await http("/ai/legal-corpus"), "items", "data", "sources").map(normLegalSource).filter((x) => x.title);
}

// One of up to three matched services (basic / standard / premium) with its passport.
export type AiOffer = { level: string; serviceId: string; title: string; basePrice?: number; passport: ServicePassport };
export type AiClassification = {
  category: string; // criminal | administrative | family | contract | court | general
  executorType: string;
  urgency: string; // normal | urgent
  summary: string;
  recommendedService: string;
  confidence: number;
  leadId?: string;
  routedTo?: string;
  offers: AiOffer[];
  sources: LegalSource[];
  disclaimer: string;
  // "reliable_source_required" when no source carries an article and a date:
  // the answer must not be presented as confident.
  answerStatus: string;
};
export async function classifyProblem(text: string): Promise<AiClassification> {
  const d = asDict(await http("/ai/classify", { method: "POST", body: JSON.stringify({ text }) }));
  return {
    category: asStr(d.category),
    executorType: asStr(d.executor_type),
    urgency: asStr(d.urgency, "normal"),
    // Older builds echoed the user's text here; newer ones send an object
    // ({family, urgency, executor_type}) that is already shown field by field.
    summary: typeof d.summary === "string" ? d.summary : "",
    recommendedService: asStr(d.recommended_service ?? d.service),
    confidence: asNum(d.confidence),
    leadId: asStr(d.lead_id) || undefined,
    routedTo: asStr(d.routed_to ?? d.assigned_to) || undefined,
    offers: asArr(d.offer_levels)
      .map((x) => {
        const o = asDict(x);
        return {
          level: asStr(o.level),
          serviceId: asStr(o.service_id),
          title: asStr(o.title),
          basePrice: uzsOpt(o, "base_price"),
          passport: normPassport(o.passport),
        };
      })
      .filter((o) => o.serviceId),
    sources: asArr(d.sources).map(normLegalSource).filter((x) => x.title),
    disclaimer: asStr(d.disclaimer),
    answerStatus: asStr(d.answer_status),
  };
}

// ── AI: document analysis ─────────────────────────────────────────
// Price of an analysis (POST /ai/document-analysis/quote); the analysis result embeds one too.
export type DocAnalysisQuote = {
  pageCount: number;
  currency: string;
  baseAmount: number;
  ocrAmount: number;
  lawyerReviewAmount: number;
  urgencyAmount: number;
  totalAmount: number;
  paymentRequired: boolean;
  writtenOpinionAmount: number;
  aiIncluded: boolean; // the AI analysis itself is part of the subscription
  pricingRule: string;
  // LEXGO_URGENT_ADVOCATE_FRONTEND_UPDATE.md: the first ten pages are part of
  // the base price and every page past them is billed on top, so the quote now
  // says which is which instead of only a total.
  includedPages: number;
  extraPages: number;
};
function normDocQuote(v: unknown): DocAnalysisQuote {
  const d = asDict(v);
  return {
    pageCount: asNum(d.page_count),
    currency: asStr(d.currency, "UZS"),
    baseAmount: uzs(d, "base_amount"),
    ocrAmount: uzs(d, "ocr_amount"),
    lawyerReviewAmount: uzs(d, "lawyer_review_amount"),
    urgencyAmount: uzs(d, "urgency_amount"),
    totalAmount: uzs(d, "total_amount"),
    paymentRequired: Boolean(d.payment_required),
    writtenOpinionAmount: uzs(d, "written_opinion_amount"),
    aiIncluded: Boolean(d.ai_included_in_subscription),
    pricingRule: asStr(d.pricing_rule),
    includedPages: asNum(d.included_pages),
    extraPages: asNum(d.extra_pages),
  };
}
export type DocQuoteInput = { pageCount: number; ocr: boolean; lawyerReview: boolean; urgent: boolean; writtenOpinion?: boolean };
export async function quoteDocumentAnalysis(input: DocQuoteInput): Promise<DocAnalysisQuote> {
  const body = {
    page_count: Math.round(input.pageCount),
    ocr: input.ocr,
    lawyer_review: input.lawyerReview,
    urgency: input.urgent ? "urgent" : "normal",
    written_opinion: Boolean(input.writtenOpinion),
  };
  return normDocQuote(await http("/ai/document-analysis/quote", { method: "POST", body: JSON.stringify(body) }));
}

export type DocAnalysis = {
  summary: string;
  risks: { level: string; text: string }[];
  recommendations: string[];
  pointsCount: number;
  analysisText: string; // optional AI write-up, plain text with markdown marks
  pageCount: number;
  pricing?: DocAnalysisQuote;
  upsell?: { title: string; reason: string };
  fileName?: string;
};
function normDocAnalysis(v: unknown): DocAnalysis {
  const d = asDict(v);
  const risks = asArr(d.risks).map((x) => { const r = asDict(x); return { level: asStr(r.level, "low"), text: asStr(r.text ?? r.risk) }; });
  const up = asDict(d.upsell_offer);
  return {
    summary: asStr(d.summary),
    risks,
    recommendations: asArr(d.recommendations).map((x) => asStr(x)),
    pointsCount: asNum(d.points_count) || risks.length + asArr(d.recommendations).length,
    analysisText: asStr(d.analysis_text),
    pageCount: asNum(d.page_count),
    pricing: d.pricing && typeof d.pricing === "object" ? normDocQuote(d.pricing) : undefined,
    upsell: !Object.keys(up).length || up.available === false ? undefined : { title: asStr(up.title), reason: asStr(up.reason) },
    fileName: asStr(d.file_name) || undefined,
  };
}
export async function analyzeDocument(text: string): Promise<DocAnalysis> {
  return normDocAnalysis(await http("/ai/document-analysis", { method: "POST", body: JSON.stringify({ text }) }).finally(planUsageChanged));
}
// PDF, DOCX or TXT up to 20 MB (POST /ai/document-analysis/file, multipart).
export async function analyzeDocumentFile(file: File): Promise<DocAnalysis> {
  const form = new FormData();
  form.append("file", file);
  return normDocAnalysis(await http("/ai/document-analysis/file", { method: "POST", body: form }).finally(planUsageChanged));
}
// "Useful / not useful" on an AI answer; not useful goes to the lawyer-moderator queue (T1-04).
export async function sendAiFeedback(useful: boolean, comment = "", requestId = ""): Promise<void> {
  await http("/ai/feedback", { method: "POST", body: JSON.stringify({ useful, comment, request_id: requestId }) });
}

// ── AI: operator / case assistant ─────────────────────────────────
export async function askAiAssistant(prompt: string, context?: string): Promise<string> {
  // Backend expects `context` as an object (422 on a bare string).
  const body = JSON.stringify(context ? { prompt, context: { text: context } } : { prompt });
  const d = asDict(await http("/ai/assistant", { method: "POST", body }));
  return asStr(d.answer ?? d.text ?? d.reply);
}

export async function getRetentionOverview(): Promise<RetentionOverview> {
  const d = asDict(await http("/retention/overview"));
  return {
    atRisk: asNum(d.at_risk), churnedThisMonth: asNum(d.churned_this_month), retainedPct: asNum(d.retained_pct),
    atRiskClients: asArr(d.at_risk_clients).map((x) => { const r = asDict(x); return { name: asStr(r.name), phone: asStr(r.phone), reason: asStr(r.reason), lastActive: asStr(r.last_active) }; }),
    upsell: asArr(d.upsell).map((x) => { const r = asDict(x); return { name: asStr(r.name), suggestion: asStr(r.suggestion) }; }),
  };
}

// ── Notification preferences ──────────────────────────────────────
export type NotifPrefs = { push: boolean; sms: boolean; telegram: boolean; email: boolean; orders: boolean; payments: boolean; messages: boolean; marketing: boolean };
export const NOTIF_KEYS: (keyof NotifPrefs)[] = ["push", "sms", "telegram", "email", "orders", "payments", "messages", "marketing"];
export async function getNotificationPreferences(): Promise<NotifPrefs> {
  const d = asDict(await http("/notifications/preferences"));
  // Flat keys first; the cascade may nest them under channels / events.
  // In-app delivery is always on, so there is no in_app toggle.
  const ch = asDict(d.channels);
  const ev = asDict(d.events ?? d.categories);
  const out = {} as NotifPrefs;
  for (const k of NOTIF_KEYS) out[k] = prefOn(d[k]) ?? prefOn(ch[k]) ?? prefOn(ev[k]) ?? false;
  return out;
}
// A preference value may be a flag, a "true"/"on" string or an object carrying
// one ({ enabled: true }); anything else (e.g. a per-event matrix) is no answer.
function prefOn(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (/^(true|1|on|yes|enabled)$/.test(s)) return true;
    if (/^(false|0|off|no|disabled)$/.test(s)) return false;
    return undefined;
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Dict;
    return prefOn(o.enabled ?? o.on ?? o.value ?? o.active);
  }
  return undefined;
}
export async function updateNotificationPreferences(p: Partial<NotifPrefs>): Promise<void> {
  await http("/notifications/preferences", { method: "PUT", body: JSON.stringify(p) });
}

// ── Telegram account link ─────────────────────────────────────────
// POST /telegram/link/start → one-time t.me deep link, valid 10 minutes; the
// bot webhook stores telegram_chat_id when the user presses Start. The shape
// isn't published (prod /openapi.json is 404), so accept the likely spellings
// and rebuild the link from bot username + token when needed. There is no
// status or unlink endpoint; the linked state comes from /auth/me.
export const TELEGRAM_LINK_TTL_MS = 10 * 60 * 1000;
// expiresAt is epoch ms on the client clock (never later than the 10-minute TTL).
export type TelegramLinkStart = { url: string; expiresAt: number; linked: boolean };
export async function startTelegramLink(): Promise<TelegramLinkStart> {
  const raw = await http("/telegram/link/start", { method: "POST", body: "{}" });
  const top = asDict(raw);
  const d = top.data && typeof top.data === "object" ? asDict(top.data) : top;
  const strs = (...v: unknown[]) =>
    v.map((x) => (typeof x === "string" || typeof x === "number" ? String(x).trim() : "")).filter(Boolean);
  const token = strs(d.token, d.link_token, d.start_token, d.start_param, d.code)[0] ?? "";
  const bot = (strs(d.bot_username, d.bot, d.username)[0] ?? "").replace(/^(@|https:\/\/t\.me\/)/i, "");
  // Only ever open a Telegram-capable scheme, never javascript: etc.
  let url =
    strs(
      typeof raw === "string" ? raw : "",
      typeof top.data === "string" ? top.data : "",
      d.share_url, d.deep_link, d.deeplink, d.url, d.link, d.link_url, d.telegram_url, d.telegram_link, d.telegram_bot_link, d.bot_link,
    ).find((s) => /^(https:|tg:)\/\//i.test(s)) ?? "";
  if (!url && /^\w+$/.test(bot) && token) url = `https://t.me/${bot}?start=${encodeURIComponent(token)}`;
  return {
    url,
    // A naive-UTC or skewed expires_at can't show a longer (or hours-long) timer.
    expiresAt: otpExpiresAt({ ...top, ...d }, TELEGRAM_LINK_TTL_MS, TELEGRAM_LINK_TTL_MS),
    linked: d.linked === true || d.already_linked === true,
  };
}

// ── Payouts / payment split (sellers) ─────────────────────────────
export type Payout = { id: string; amount: number; currency: string; status: string; period: string; createdAt: string };
export async function listMyPayouts(): Promise<Payout[]> {
  return listFrom(await http("/payouts/me"), "items", "data").map((x) => {
    const d = asDict(x);
    return { id: asStr(d.id), amount: uzs(d, "amount", "seller_share"), currency: asStr(d.currency, "UZS"), status: asStr(d.status, "pending"), period: asStr(d.period ?? d.month), createdAt: asStr(d.created_at) };
  });
}
export type PaymentSplit = { total: number; platformFee: number; providerFee: number; sellerShare: number; currency: string };
export async function getPaymentSplit(paymentId: string): Promise<PaymentSplit> {
  const d = asDict(await http(`/payments/${paymentId}/split`));
  return { total: uzs(d, "total", "amount"), platformFee: uzs(d, "platform_fee"), providerFee: uzs(d, "provider_fee"), sellerShare: uzs(d, "seller_share"), currency: asStr(d.currency, "UZS") };
}

// ── Orders (status + history) ─────────────────────────────────────
export type OrderStatusEntry = { status: string; note: string; at: string };
export async function updateOrderStatus(orderId: string, status: string, note?: string): Promise<void> {
  await http(`/orders/${orderId}/status`, { method: "PATCH", body: JSON.stringify({ status, note }) });
}
export async function getOrderStatusHistory(orderId: string): Promise<OrderStatusEntry[]> {
  return listFrom(await http(`/orders/${orderId}/status-history`), "items", "data", "history").map((x) => {
    const d = asDict(x);
    return { status: asStr(d.status ?? d.stage), note: asStr(d.note), at: asStr(d.created_at ?? d.at) };
  });
}

// ── Admin audit trail ─────────────────────────────────────────────
// Filters: date range (inclusive, YYYY-MM-DD), user id, action, target type/id.
export type AuditFilters = { dateFrom?: string; dateTo?: string; userId?: string; action?: string; targetType?: string; targetId?: string };
function auditQuery(f?: AuditFilters): URLSearchParams {
  const q = new URLSearchParams();
  if (f?.dateFrom) q.set("date_from", f.dateFrom);
  if (f?.dateTo) q.set("date_to", f.dateTo);
  if (f?.userId?.trim()) q.set("user_id", f.userId.trim());
  if (f?.action?.trim()) q.set("action", f.action.trim());
  if (f?.targetType?.trim()) q.set("target_type", f.targetType.trim());
  if (f?.targetId?.trim()) q.set("target_id", f.targetId.trim());
  return q;
}
// CSV of the same filtered rows (GET /admin/audit-trail?export=csv, users.manage);
// the backend logs every export.
export async function exportAuditTrailCsv(filters?: AuditFilters): Promise<Blob> {
  const q = auditQuery(filters);
  q.set("export", "csv");
  return httpBlob(`/admin/audit-trail?${q}`, { headers: { Accept: "text/csv" } });
}
export async function listAuditTrail(range?: AuditFilters): Promise<ActivityEntry[]> {
  const qs = auditQuery(range).toString();
  // The export response shape isn't published, so accept the likely list keys.
  return listFrom(
    await http(`/admin/audit-trail${qs ? `?${qs}` : ""}`),
    "items", "data", "logs", "records", "activities", "entries", "events",
  ).map(normActivity);
}

// ── Dedicated lead re-engage ──────────────────────────────────────
export async function reengageLead(leadId: string, note?: string): Promise<void> {
  await http(`/admin/leads/${leadId}/re-engage`, { method: "POST", body: JSON.stringify({ reason: note ?? "" }) });
}

// ── Create task / B2B client ──────────────────────────────────────
export async function createTask(input: TaskInput & { title: string }): Promise<WorkTask> {
  return normTask(await http("/tasks", { method: "POST", body: JSON.stringify(input) }));
}
// T1B-07: company record fields (inn/director/monthly_payment/sla live in the payload; director etc. via PATCH).
export async function updateB2bClient(id: string, patch: Record<string, unknown>): Promise<void> {
  await http(`/b2b/clients/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) });
}
export type B2bDocument = { id: string; fileUrl: string; total: number; vatAmount: number; vatPercent: number; taskCount?: number; period?: string };
function normB2bDoc(v: unknown): B2bDocument {
  const d = asDict(v);
  const p = asDict(d.payload);
  return { id: asStr(d.id), fileUrl: asStr(d.file_url), total: asNum(p.total ?? d.price ?? p.invoice_total), vatAmount: asNum(p.vat_amount), vatPercent: asNum(p.vat_percent), taskCount: p.task_count != null ? asNum(p.task_count) : undefined, period: asStr(p.period) || undefined };
}
// Invoice PDF with VAT shown separately (amount_without_vat + vat_percent).
export async function createB2bInvoice(id: string, input: { amountWithoutVat: number; vatPercent?: number; description?: string }): Promise<B2bDocument> {
  return normB2bDoc(await http(`/b2b/clients/${encodeURIComponent(id)}/invoice`, { method: "POST", body: JSON.stringify({ amount_without_vat: input.amountWithoutVat, vat_percent: input.vatPercent ?? 12, description: input.description }) }));
}
export async function createB2bContract(id: string, input: { monthlyPayment?: number; sla?: string }): Promise<B2bDocument> {
  return normB2bDoc(await http(`/b2b/clients/${encodeURIComponent(id)}/contract`, { method: "POST", body: JSON.stringify({ monthly_payment: input.monthlyPayment, sla: input.sla }) }));
}
export async function getB2bMonthlyReport(id: string, month?: string): Promise<B2bDocument> {
  return normB2bDoc(await http(`/b2b/clients/${encodeURIComponent(id)}/monthly-report${month ? `?month=${encodeURIComponent(month)}` : ""}`));
}
export async function createB2bClient(input: { name: string; industry?: string; contact?: string; inn?: string }): Promise<B2bClient> {
  const d = asDict(await http("/b2b/clients", { method: "POST", body: JSON.stringify(input) }));
  const p = asDict(d.payload);
  return { id: asStr(d.id), name: asStr(d.name ?? d.title), industry: asStr(d.industry ?? p.industry), contact: asStr(d.contact ?? p.contact), stage: asStr(d.stage ?? d.status ?? d.record_type, "new"), value: uzsOpt(d, "value", "price") ?? uzs(p, "value") };
}
export async function deleteTask(id: string): Promise<void> {
  await http(`/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
}
export async function getLeadTimeline(leadId: string): Promise<ActivityEntry[]> {
  return listFrom(await http(`/admin/leads/${leadId}/timeline`), "items", "data", "timeline").map(normActivity);
}

// ── Admin: review moderation ──────────────────────────────────────
export type AdminReview = { id: string; status: string; lawyerName: string; lawyerUserId: string; sellerType: string; rating: number; comment: string; note: string; createdAt: string };
function normAdminReview(v: unknown): AdminReview {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    status: asStr(d.status, "pending"),
    lawyerName: asStr(d.lawyer_name ?? d.lawyer ?? d.name),
    lawyerUserId: asStr(d.lawyer_user_id ?? d.seller_user_id),
    sellerType: asStr(d.seller_type),
    rating: asNum(d.rating),
    comment: asStr(d.comment ?? d.text),
    note: asStr(d.moderation_note ?? d.note),
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
// `?status=&lawyer_user_id=&seller_type=&rating=&date_from=&date_to=`
// (2026-09-19 backend) — lets the page split moderation by advokat/yurist.
export type AdminReviewFilter = { status?: string; lawyerUserId?: string; sellerType?: string; rating?: number; from?: string; to?: string };
export async function listAdminReviews(f?: AdminReviewFilter): Promise<AdminReview[]> {
  const qs = new URLSearchParams();
  if (f?.status) qs.set("status", f.status);
  if (f?.lawyerUserId) qs.set("lawyer_user_id", f.lawyerUserId);
  if (f?.sellerType) qs.set("seller_type", f.sellerType);
  if (f?.rating) qs.set("rating", String(f.rating));
  if (f?.from) qs.set("date_from", f.from);
  if (f?.to) qs.set("date_to", f.to);
  const q = qs.toString();
  return listFrom(await http(`/admin/reviews${q ? `?${q}` : ""}`), "items", "data", "reviews").map(normAdminReview);
}
export async function moderateReview(id: string, status: string, note?: string): Promise<void> {
  await http(`/admin/reviews/${id}/moderate`, { method: "PATCH", body: JSON.stringify({ status, note: note ?? "" }) });
}

// The rating formula as the backend applies it (TSK-332221): every
// *_weight is a factor's share in percent; the other numbers are the rules
// around it. Read, never computed here.
export type RatingPolicy = {
  version: number | null;
  source: string;
  weights: { key: string; percent: number }[];
  rules: Record<string, number>;
  studioUrl: string;
};
export async function getRatingPolicy(signal?: AbortSignal): Promise<RatingPolicy> {
  const d = asDict(await http("/admin/marketplace/ratings/policy", { signal }));
  const p = asDict(d.policy ?? d);
  const weights: { key: string; percent: number }[] = [];
  const rules: Record<string, number> = {};
  for (const [k, v] of Object.entries(p)) {
    const n = typeof v === "number" ? v : Number.NaN;
    if (!Number.isFinite(n)) continue;
    if (k.endsWith("_weight")) weights.push({ key: k.slice(0, -"_weight".length), percent: n });
    else if (k !== "policy_version") rules[k] = n;
  }
  const url = asStr(d.studio_url);
  return { version: Number.isFinite(Number(p.policy_version)) ? Number(p.policy_version) : null, source: asStr(p.source), weights: weights.sort((a, b) => b.percent - a.percent), rules, studioUrl: url.startsWith("/") && !url.includes("..") ? url : "" };
}
export type RatingRecalcStatus = { profiles: number; current: number; stale: number; missing: number; pending: number; ready: boolean; reconcileHours: number | null };
export async function getRatingStatus(signal?: AbortSignal): Promise<RatingRecalcStatus> {
  const d = asDict(await http("/admin/marketplace/ratings/status", { signal }));
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return { profiles: n(d.profiles), current: n(d.current), stale: n(d.stale), missing: n(d.missing), pending: n(d.revision_pending), ready: d.ready === true, reconcileHours: Number.isFinite(Number(d.reconciliation_hours)) ? Number(d.reconciliation_hours) : null };
}

// Recompute every seller's marketplace rating from the backend's policy
// (enterprise contract §15). Returns how many sellers it touched, when said.
export async function recalculateMarketplaceRatings(): Promise<number | null> {
  const d = asDict(await http("/admin/marketplace/ratings/recalculate", { method: "POST", body: "{}" }));
  const n = Number(d.updated ?? d.count ?? d.sellers ?? d.recalculated);
  return Number.isFinite(n) ? n : null;
}

// GET /admin/reviews/{id} (2026-09-19 backend): the full picture behind one
// review — who wrote it, about which seller/case/order.
export type AdminReviewDetail = {
  review: AdminReview;
  seller: { id: string; name: string; phone: string } | null;
  sellerProfile: BackendLawyer | null;
  client: { id: string; name: string; phone: string } | null;
  caseTitle: string;
  orderId: string;
};
export async function getAdminReviewDetail(id: string): Promise<AdminReviewDetail> {
  const d = asDict(await http(`/admin/reviews/${encodeURIComponent(id)}`));
  const seller = asDict(d.seller);
  const client = asDict(d.client);
  const caseD = asDict(d.case);
  const order = asDict(d.order);
  return {
    review: normAdminReview(d.review ?? d),
    seller: d.seller ? { id: asStr(seller.id), name: asStr(seller.name), phone: asStr(seller.phone) } : null,
    sellerProfile: d.seller_profile ? normLawyer(d.seller_profile) : null,
    client: d.client ? { id: asStr(client.id), name: asStr(client.name), phone: asStr(client.phone) } : null,
    caseTitle: asStr(caseD.title ?? caseD.case_number),
    orderId: asStr(order.id ?? d.order_id),
  };
}

// ── Admin: payouts + reconciliation ───────────────────────────────
export type AdminPayout = { id: string; paymentId: string; gross: number; platformFee: number; providerFee: number; sellerShare: number; sellerUserId: string; status: string; currency: string; createdAt: string };
function normAdminPayout(v: unknown): AdminPayout {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    paymentId: asStr(d.payment_id),
    gross: uzs(d, "gross_amount", "gross"),
    platformFee: uzs(d, "platform_fee"),
    providerFee: uzs(d, "provider_fee"),
    sellerShare: uzs(d, "seller_share"),
    sellerUserId: asStr(d.seller_user_id),
    status: asStr(d.status, "queued"),
    currency: asStr(d.currency, "UZS"),
    createdAt: asStr(d.created_at ?? d.createdAt),
  };
}
export async function listAdminPayouts(): Promise<AdminPayout[]> {
  return listFrom(await http("/admin/payouts"), "items", "data", "payouts").map(normAdminPayout);
}
export async function updatePayout(id: string, status: string, note?: string): Promise<void> {
  await http(`/admin/payouts/${id}`, { method: "PATCH", body: JSON.stringify({ status, note: note ?? "" }) });
}
export type Reconciliation = {
  paymentsCount: number; paidCount: number; gross: number; platformFee: number; providerFee: number; sellerShare: number;
  payoutStatuses: Record<string, number>;
  byProvider: { provider: string; count: number; amount: number }[];
};
export async function getReconciliation(): Promise<Reconciliation> {
  const d = asDict(await http("/payments/reconciliation"));
  return {
    paymentsCount: asNum(d.payments_count), paidCount: asNum(d.paid_count),
    gross: uzs(d, "gross_amount"), platformFee: uzs(d, "platform_fee"), providerFee: uzs(d, "provider_fee"), sellerShare: uzs(d, "seller_share"),
    payoutStatuses: asDict(d.payout_statuses) as Record<string, number>,
    byProvider: asArr(d.by_provider).map((x) => { const r = asDict(x); return { provider: asStr(r.provider), count: asNum(r.count), amount: uzs(r, "amount") }; }),
  };
}

// ── Entitlements (client plan/family access) ──────────────────────
export type Entitlements = { hasActiveSubscription: boolean; activeSubscriptions: string[]; sharedFamily: number; aiLimit: string };
export async function getEntitlements(): Promise<Entitlements> {
  const d = asDict(await http("/clients/me/entitlements"));
  return {
    hasActiveSubscription: Boolean(d.has_active_subscription),
    activeSubscriptions: asArr(d.active_subscriptions).map((x) => { const r = asDict(x); return asStr(r.plan_name ?? r.name ?? x); }),
    sharedFamily: asArr(d.shared_family_members).length,
    aiLimit: asStr(d.ai_limit),
  };
}

// ── Integrations status ───────────────────────────────────────────
// Status metadata only — the backend never returns secrets (secret_exposed=false).
export type Integration = {
  key: string;
  label: string;
  category: string;
  status: string;
  healthy: boolean;
  configured: boolean;
  canTest: boolean;
  requiresSuperadmin: boolean;
};
function normIntegration(x: unknown): Integration {
  const d = asDict(x);
  return {
    key: asStr(d.key ?? d.name),
    label: asStr(d.label),
    category: asStr(d.category),
    status: asStr(d.status),
    healthy: Boolean(d.healthy),
    configured: Boolean(d.configured),
    canTest: Boolean(d.can_test),
    requiresSuperadmin: Boolean(d.requires_superadmin),
  };
}
// Uzbekistan data residency (T0-19), reported next to the integrations. The
// infrastructure evidence is still outstanding, so the UI must never claim
// "confirmed" unless the backend explicitly says so.
export type DataResidency = {
  state: "confirmed" | "pending" | "unknown";
  status: string;
  region: string;
  provider: string;
  checkedAt: string;
};
export type IntegrationsOverview = { items: Integration[]; dataResidency: DataResidency | null };
function normResidency(v: unknown): DataResidency | null {
  if (v == null || v === "") return null;
  const d: Dict = typeof v === "object" ? asDict(v) : { status: v };
  const scalar = (x: unknown) =>
    typeof x === "string" || typeof x === "number" || typeof x === "boolean" ? String(x).trim() : "";
  const status = scalar(d.status ?? d.state).toLowerCase();
  const flag = d.confirmed ?? d.is_confirmed ?? d.verified ?? d.evidence_confirmed;
  const needsEvidence =
    d.evidence_required === true ||
    d.requires_evidence === true ||
    /pending|evidence|required|planned|unverified|not_confirmed/.test(status);
  // Only an explicit confirmation counts; configured/connected/healthy only
  // mean the report exists.
  const confirmed =
    !needsEvidence &&
    flag !== false &&
    flag !== "false" &&
    (flag === true || flag === "true" || ["confirmed", "verified", "compliant"].includes(status));
  const present = Boolean(status) || flag != null || Object.keys(d).length > 0;
  return {
    state: confirmed ? "confirmed" : present ? "pending" : "unknown",
    status,
    region: scalar(d.region ?? d.country ?? d.location ?? d.data_center_country),
    provider: scalar(d.provider ?? d.hosting_provider ?? d.data_center),
    checkedAt: scalar(d.checked_at ?? d.verified_at ?? d.updated_at),
  };
}
export async function getIntegrationsOverview(): Promise<IntegrationsOverview> {
  const data = await http("/integrations/status");
  const d = asDict(data);
  const rows = listFrom(data, "items", "data", "integrations", "providers");
  // data_residency may also arrive as a row; keep it out of the tiles.
  const resIdx = rows.findIndex((x) => {
    const r = asDict(x);
    return asStr(r.key ?? r.name) === "data_residency" || asStr(r.category) === "data_residency";
  });
  const items = rows.filter((_, i) => i !== resIdx).map(normIntegration);
  const raw =
    d.data_residency ??
    d.dataResidency ??
    asDict(d.meta).data_residency ??
    asDict(d.infrastructure).data_residency ??
    (resIdx >= 0 ? rows[resIdx] : undefined);
  return { items, dataResidency: normResidency(raw) };
}
// Kept for existing callers that only need the tiles.
export async function getIntegrationsStatus(): Promise<Integration[]> {
  return (await getIntegrationsOverview()).items;
}

// ── Roles & permissions matrix (admin) ────────────────────────────
export type PermMatrixRole = { id: string; name: string; title: string; permissions: string[] };
export type PermSellerRule = { sellerType: string; blockedPrefixes: string[]; rule: string };
export type PermissionMatrix = { roles: PermMatrixRole[]; permissions: string[]; sellerRules: PermSellerRule[] };
export async function getPermissionMatrix(): Promise<PermissionMatrix> {
  const d = asDict(await http("/admin/permission-matrix"));
  const roles = asArr(d.roles).map((x) => {
    const r = asDict(x);
    return { id: asStr(r.id), name: asStr(r.name), title: asStr(r.title ?? r.name), permissions: asArr(r.permissions).map((p) => asStr(p)) };
  });
  const sr = asDict(d.seller_rules);
  const sellerRules = Object.keys(sr).map((k) => {
    const v = asDict(sr[k]);
    return { sellerType: asStr(v.seller_type ?? k), blockedPrefixes: asArr(v.blocked_service_prefixes).map((p) => asStr(p)), rule: asStr(v.rule) };
  });
  // Permissions arrive as {code, title} objects (older builds sent plain codes).
  const permissions = asArr(d.permissions)
    .map((p) => (typeof p === "string" ? p : asStr(asDict(p).code)))
    .filter(Boolean);
  return { roles, permissions, sellerRules };
}

// ── Test OTPs (staging only; DEMO_MODE=true & APP_ENV!=production) ──
// OTP codes are no longer returned in auth responses; admins read staging
// codes here. 404 in production (route not registered).
export type TestOtp = { id: string; phone: string; purpose: string; code: string; createdAt: string };
export async function getTestOtps(): Promise<TestOtp[]> {
  return listFrom(await http("/admin/test-otps"), "items", "data").map((x) => {
    const d = asDict(x);
    const p = asDict(d.payload);
    return {
      id: asStr(d.id),
      phone: asStr(p.phone ?? d.title),
      purpose: asStr(p.purpose ?? d.record_type),
      code: asStr(p.code),
      createdAt: asStr(d.created_at),
    };
  });
}

// ── Call-center CRM console ───────────────────────────────────────
export type CcClient = { id: string; lexgoId: string; name: string; phone: string; status: string };
const CC_CLOSED_ACCOUNTS = new Set(["deleted", "suspended", "blocked", "disabled", "deactivated", "banned", "rejected", "archived"]);
export async function ccSearchClients(q: string): Promise<CcClient[]> {
  return listFrom(await http(`/call-center/clients/search?q=${encodeURIComponent(q)}`), "items", "data")
    .map((x) => asDict(x))
    .filter((d) => d.is_active !== false && !asStr(d.deleted_at).trim() && !CC_CLOSED_ACCOUNTS.has(asStr(d.account_status).trim().toLowerCase()) && !asStr(d.account_status).trim().toLowerCase().endsWith("deleted"))
    .map((d) => ({ id: asStr(d.id), lexgoId: asStr(d.lexgo_id), name: asStr(d.name), phone: asStr(d.phone), status: asStr(d.account_status, "active") }));
}
// A logged call (MarketplaceRecord module "call_center_call"): the direction is
// the record type, the phone the title, the rest lives in the payload.
export type CcCall = {
  id: string;
  direction: string;
  phone: string;
  status: string;
  createdAt: string;
  clientUserId: string;
  operatorUserId: string;
  topic: string;
  result: string;
  nextAction: string;
  durationSec: number;
};
export async function listCcCalls(clientUserId?: string): Promise<CcCall[]> {
  const qs = clientUserId ? `?client_user_id=${encodeURIComponent(clientUserId)}` : "";
  return listFrom(await http(`/call-center/calls${qs}`), "items", "data", "calls").map((x) => {
    const d = asDict(x); const p = asDict(d.payload);
    return {
      id: asStr(d.id ?? d.call_id ?? d.record_id ?? p.call_id),
      direction: asStr(d.record_type ?? p.direction, "incoming"),
      phone: asStr(p.phone) || asStr(d.title),
      status: asStr(d.status, "completed"),
      createdAt: asStr(d.created_at),
      clientUserId: asStr(p.client_user_id),
      operatorUserId: asStr(d.owner_user_id),
      topic: asStr(p.topic),
      result: asStr(p.result),
      nextAction: asStr(p.next_action),
      durationSec: asNum(p.duration_sec),
    };
  });
}
export type CcCallInput = {
  phone: string;
  direction?: string; // incoming | outgoing
  status?: string; // completed | missed | no_answer | busy
  client_user_id?: string;
  topic?: string;
  result?: string;
  next_action?: string;
  duration_sec?: number;
  note?: string;
};
export async function logCcCall(input: CcCallInput): Promise<void> {
  await http("/call-center/calls", { method: "POST", body: JSON.stringify({ direction: "outgoing", ...input }) });
}

// Client card / 360 (GET /call-center/clients/{id}): profile, totals and the
// client's orders, payments, leads and activity. Call-center staff and
// users.manage; the backend currently answers 403 for call-center staff
// without users.manage (reported).
export type CcClientCard = {
  client: CcClient & { referralCode: string; createdAt: string };
  summary: { orders: number; cases: number; payments: number; totalSpent: number; leads: number; rooms: number; complaints: number; reviews: number };
  orders: BackendOrder[];
  payments: PaymentHistory[];
  leads: Lead[];
  activities: { id: string; action: string; detail: string; createdAt: string }[];
  complaints: { id: string; title: string; status: string; createdAt: string }[];
  subscriptions: { id: string; planId: string; status: string; startsAt: string; endsAt: string }[];
  familyMembers: { id: string; name: string; phone: string; relation: string }[];
};
export async function getCcClientCard(clientUserId: string): Promise<CcClientCard> {
  const d = asDict(await http(`/call-center/clients/${encodeURIComponent(clientUserId)}`));
  const c = asDict(d.client);
  const s = asDict(d.summary);
  return {
    client: { id: asStr(c.id), lexgoId: asStr(c.lexgo_id), name: asStr(c.name), phone: asStr(c.phone), status: asStr(c.account_status, "active"), referralCode: asStr(c.referral_code), createdAt: asStr(c.created_at) },
    summary: { orders: asNum(s.orders_count), cases: asNum(s.cases_count), payments: asNum(s.payments_count), totalSpent: uzs(s, "total_spent"), leads: asNum(s.leads_count), rooms: asNum(s.rooms_count), complaints: asNum(s.complaints_count), reviews: asNum(s.reviews_count) },
    orders: asArr(d.orders).map(normOrder),
    payments: asArr(d.payments).map(normPaymentHistory),
    leads: asArr(d.leads).map(normLead),
    activities: asArr(d.activities).map((x) => { const a = asDict(x); return { id: asStr(a.id), action: asStr(a.action), detail: asStr(a.detail), createdAt: asStr(a.created_at) }; }),
    complaints: asArr(d.complaints).map((x) => { const a = asDict(x); return { id: asStr(a.id), title: asStr(a.title), status: asStr(a.status), createdAt: asStr(a.created_at) }; }),
    subscriptions: asArr(d.subscriptions).map((x) => { const a = asDict(x); return { id: asStr(a.id), planId: asStr(a.plan_id), status: asStr(a.status), startsAt: asStr(a.starts_at), endsAt: asStr(a.ends_at) }; }),
    familyMembers: asArr(d.family_members).map((x) => { const a = asDict(x); const p = asDict(a.payload); return { id: asStr(a.id), name: asStr(a.title), phone: asStr(p.phone), relation: asStr(p.relation) }; }),
  };
}

// ── Retention queue + upsell offers ───────────────────────────────
export type RetentionItem = { id: string; title: string; status: string; offer: string; note: string };
export async function listRetentionQueue(): Promise<RetentionItem[]> {
  return listFrom(await http("/retention/queue"), "items", "data").map((x) => {
    const d = asDict(x); const p = asDict(d.payload);
    return { id: asStr(d.id), title: asStr(d.title), status: asStr(d.status, "new"), offer: asStr(p.offer), note: asStr(p.note) };
  });
}
export type UpsellOffer = { id: string; title: string; status: string; targetPlan: string };
export async function addRetentionQueue(input: { client_user_id?: string; phone?: string; offer?: string; note?: string }): Promise<void> {
  await http("/retention/queue", { method: "POST", body: JSON.stringify(input) });
}
export async function listUpsellOffers(): Promise<UpsellOffer[]> {
  return listFrom(await http("/upsell/offers"), "items", "data", "offers").map((x) => {
    const d = asDict(x); const p = asDict(d.payload);
    return { id: asStr(d.id), title: asStr(d.title), status: asStr(d.status, "new"), targetPlan: asStr(p.target_plan ?? p.plan) };
  });
}

// ── B2B pipeline (kanban) + tasks ─────────────────────────────────
export type B2bStage = { stage: string; count: number; value: number; items: { id: string; name: string; value: number }[] };
export async function getB2bPipeline(): Promise<B2bStage[]> {
  const d = asDict(await http("/b2b/pipeline"));
  return asArr(d.stages).map((x) => {
    const r = asDict(x);
    return {
      stage: asStr(r.stage), count: asNum(r.count), value: uzs(r, "value"),
      items: asArr(r.items).map((y) => { const i = asDict(y); return { id: asStr(i.id), name: asStr(i.name ?? i.title), value: uzs(i, "value") }; }),
    };
  });
}
export async function listB2bTasks(): Promise<WorkTask[]> {
  return listFrom(await http("/b2b/tasks"), "items", "data", "tasks").map(normTask);
}

// ── Security events / 2FA ─────────────────────────────────────────
export async function listSecurityEvents(): Promise<ActivityEntry[]> {
  return listFrom(await http("/auth/security-events"), "items", "data", "events").map(normActivity);
}

// Login history (contract 2026-12-01 §3): readable sign-ins of the current
// user — successful (type "login") and failed password attempts
// ("login_failed", status "failed"). Token refreshes are not events, and an
// IP change alone is never flagged. /auth/security-events is the older
// alias with the same rows.
export type LoginEvent = {
  id: string;
  type: string;
  title: string;
  status: string;
  failed: boolean;
  deviceName: string;
  ip: string;
  method: string;
  createdAt: string;
};
function normLoginEvent(v: unknown): LoginEvent {
  const d = asDict(v);
  const type = asStr(d.type ?? d.action ?? d.event);
  const status = asStr(d.status ?? d.outcome);
  return {
    id: asStr(d.id),
    type,
    title: asStr(d.title ?? d.title_uz),
    status,
    failed: /fail|denied|blocked|error/i.test(`${type} ${status}`),
    deviceName: asStr(d.device_name ?? d.device_label ?? d.device),
    ip: asStr(d.ip ?? d.ip_address),
    method: asStr(d.authentication_method ?? d.auth_method),
    createdAt: asStr(d.created_at ?? d.timestamp),
  };
}
export async function listLoginHistory(): Promise<LoginEvent[]> {
  let raw: unknown;
  try {
    raw = await http("/auth/login-history");
  } catch (e) {
    if (!isRouteMissing(e)) throw e;
    raw = await http("/auth/security-events");
  }
  return listFrom(raw, "items", "data", "events").map(normLoginEvent);
}

// ── Account deletion (contract 2026-12-01 §5) ─────────────────────
// 1) POST …/otp sends a deletion-only code (202) — or 409
//    account_deletion_blocked with the blockers; sending schedules nothing.
// 2) POST …/deletion-request with the code AND explicit consent → pending,
//    deleted at `scheduled_for` (72 h) unless cancelled. Submitting revokes
//    every session, so the client signs out right after.
// GET = current request (404 = none); DELETE = cancel before the deadline.
export type DeletionOtp = OtpChallenge & { consentRequired: boolean; cancellationWindowHours: number };
export type DeletionRequest = {
  id: string;
  status: string;
  scheduledFor: string;
  cancellationWindowHours: number;
  notice: string;
  createdAt: string;
};
export type DeletionBlocker = { code: string; text: string };
export const DELETION_WINDOW_HOURS = 72;

function normDeletion(v: unknown): DeletionRequest {
  const d = asDict(asDict(v).request ?? v);
  return {
    id: asStr(d.id),
    status: asStr(d.status, "pending"),
    scheduledFor: asStr(d.scheduled_for),
    cancellationWindowHours: asNum(d.cancellation_window_hours, DELETION_WINDOW_HOURS),
    notice: asStr(d.notice ?? d.message),
    createdAt: asStr(d.created_at ?? d.requested_at),
  };
}
export async function requestDeletionOtp(): Promise<DeletionOtp> {
  const raw = await http("/users/me/deletion-request/otp", { method: "POST" });
  const d = asDict(raw);
  return {
    ...normOtp(raw),
    consentRequired: d.consent_required !== false,
    cancellationWindowHours: asNum(d.cancellation_window_hours, DELETION_WINDOW_HOURS),
  };
}
export async function submitDeletionRequest(input: { verificationId: string; code: string; consent: boolean; reason?: string }): Promise<DeletionRequest> {
  const reason = input.reason?.trim();
  return normDeletion(
    await http("/users/me/deletion-request", {
      method: "POST",
      body: JSON.stringify({ verification_id: input.verificationId, code: input.code, consent: input.consent, ...(reason ? { reason } : {}) }),
    }),
  );
}
export async function getDeletionRequest(): Promise<DeletionRequest | null> {
  try {
    return normDeletion(await http("/users/me/deletion-request"));
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
export async function cancelDeletionRequest(): Promise<void> {
  await http("/users/me/deletion-request", { method: "DELETE" });
}
// The blockers of a 409 account_deletion_blocked (null for any other error):
// strings or {code, message|title|label} items, from detail.blockers or the
// top level.
export function deletionBlockersOf(e: unknown): DeletionBlocker[] | null {
  if (!(e instanceof ApiError) || errorCode(e) !== "account_deletion_blocked") return null;
  const dd = asDict(e.data.detail);
  return asArr(dd.blockers ?? e.data.blockers)
    .map((x) => {
      if (typeof x === "string") return { code: x, text: "" };
      const b = asDict(x);
      return { code: asStr(b.code ?? b.type), text: asStr(b.message ?? b.title ?? b.label ?? b.detail) };
    })
    .filter((b) => b.code || b.text);
}
// SMS/OTP-based 2FA. start → OTP to phone; verify → enable. DELETE → disable.
export type TwoFactorStart = OtpChallenge;
export async function start2fa(): Promise<TwoFactorStart> {
  return normOtp(await http("/auth/2fa/start", { method: "POST", body: "{}" }));
}
export async function verify2fa(verificationId: string, code: string): Promise<void> {
  await http("/auth/2fa/verify", { method: "POST", body: JSON.stringify({ verification_id: verificationId, code }) });
}
export async function disable2fa(): Promise<void> {
  await http("/auth/2fa", { method: "DELETE" });
}
// Authenticator-app (TOTP) 2FA: setup returns a QR to scan, then enable
// confirms with the app's current 6-digit code.
export type TotpSetup = { setupId: string; secret: string; otpauthUrl: string; qrCode: string; expiresAt: string };
export async function setupTotp(): Promise<TotpSetup> {
  const d = asDict(await http("/auth/2fa/totp/setup", { method: "POST", body: "{}" }));
  const uri = asStr(d.otpauth_url ?? d.otpauth_uri ?? d.provisioning_uri ?? d.authenticator_uri ?? d.uri).trim();
  const otpauthUrl = /^otpauth:\/\//i.test(uri) ? uri : ""; // never another scheme in an href
  let secret = asStr(d.secret).trim();
  if (!secret && otpauthUrl) {
    const m = /[?&]secret=([^&#]+)/i.exec(otpauthUrl);
    try {
      secret = m ? decodeURIComponent(m[1]) : "";
    } catch {
      secret = m ? m[1] : "";
    }
  }
  return {
    setupId: asStr(d.setup_id ?? d.id ?? d.verification_id),
    secret,
    otpauthUrl,
    qrCode: qrSrc(d.qr_code ?? d.qr_code_url ?? d.qr ?? d.qr_image ?? d.qr_code_base64),
    expiresAt: asStr(d.expires_at),
  };
}
// QR value → something an <img src> can show: data:image URIs and https URLs
// pass through, SVG markup and bare base64 PNG become data URIs, a
// backend-relative path is resolved. Anything else → "" (no image).
function qrSrc(v: unknown): string {
  const s = asStr(v).trim();
  if (!s) return "";
  if (/^data:image\//i.test(s) || /^https:\/\//i.test(s)) return s;
  if (/^(<svg|<\?xml)/i.test(s)) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;
  if (s.length > 64 && /^[A-Za-z0-9+/=\s]+$/.test(s)) return `data:image/png;base64,${s.replace(/\s+/g, "")}`;
  if (s.startsWith("/")) return absUrl(s);
  return "";
}
export async function enableTotp(setupId: string, code: string): Promise<void> {
  await http("/auth/2fa/totp/enable", { method: "POST", body: JSON.stringify({ setup_id: setupId, code }) });
}

// ── Payments history ──────────────────────────────────────────────
export type PaymentHistory = {
  id: string;
  workId: string;
  amount: number;
  currency: string;
  status: string;
  method: string;
  kind: string;
  description: string;
  orderId?: string;
  createdAt: string;
  receiptUrl?: string;
};
function normPaymentHistory(v: unknown): PaymentHistory {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    amount: uzs(d, "amount"),
    currency: asStr(d.currency, "UZS"),
    status: asStr(d.status),
    method: asStr(d.method),
    kind: asStr(d.kind),
    description: asStr(d.description),
    orderId: asStr(d.order_id) || undefined,
    createdAt: asStr(d.created_at),
    receiptUrl: asStr(d.receipt_url) || undefined,
  };
}
export async function listPayments(): Promise<PaymentHistory[]> {
  return listFrom(await http("/payments"), "items", "data").map(normPaymentHistory);
}
export async function getPaymentReceipt(paymentId: string): Promise<Blob> {
  return httpBlob(`/payments/${paymentId}/receipt`, { headers: { Accept: "application/pdf" } });
}
export function paymentReceiptUrl(paymentId: string): string {
  return absUrl(`/payments/${paymentId}/receipt`);
}

// ── Notifications ─────────────────────────────────────────────────
// The cascade delivers one event in-app, by push, Telegram and email (SMS only
// as a fallback for critical events). An unconfigured provider leaves its
// record "queued" = waiting for provider delivery, never an error.
export type DeliveryTone = "delivered" | "pending" | "failed" | "unknown";
export type NotificationDelivery = { channel: string; status: string; tone: DeliveryTone };
export function normChannel(v: unknown): string {
  const c = asStr(v).trim().toLowerCase();
  if (/^(in_app|inapp|in-app|app|web|site)$/.test(c)) return "in_app";
  if (/^(push|fcm|apns|firebase)$/.test(c)) return "push";
  if (/^(telegram|tg|telegram_bot)$/.test(c)) return "telegram";
  if (/^(email|mail|e-mail)$/.test(c)) return "email";
  return c; // "sms" and unknown channels pass through
}
export function deliveryTone(status: string): DeliveryTone {
  const s = status.trim().toLowerCase();
  if (/^(sent|delivered|success|succeeded|ok|done|completed|read|opened)$/.test(s)) return "delivered";
  if (/^(queued|pending|scheduled|processing|sending|retry|retrying|waiting|created|new|deferred|standby|not_configured|unconfigured|provider_not_configured)$/.test(s))
    return "pending";
  if (/^(failed|error|bounced|rejected|undelivered|undeliverable|expired)$/.test(s)) return "failed";
  return "unknown";
}
function parseJsonDict(v: unknown): Dict {
  if (typeof v !== "string") return asDict(v);
  try {
    return asDict(JSON.parse(v));
  } catch {
    return {};
  }
}
// First non-blank string among the values (objects, flags and numbers skipped).
function firstText(...v: unknown[]): string {
  for (const x of v) if (typeof x === "string" && x.trim()) return x.trim();
  return "";
}
// Delivery records from any of the shapes the cascade may use: a list of
// per-channel records, a deliveries/channels list, a channel→status map or a
// single record (also inside metadata, possibly JSON-encoded), else the row's
// own channel + status. Sources that are empty or carry no status (a plain
// channel list, an enabled-channels flag map) are skipped; only entries with a
// status are returned.
export function normDeliveries(v: unknown, fallbackChannel = ""): NotificationDelivery[] {
  const found: { channel: string; status: string }[] = [];
  if (Array.isArray(v)) {
    for (const x of v) for (const y of normDeliveries(x, fallbackChannel)) found.push(y);
  } else {
    const d = asDict(v);
    const meta = parseJsonDict(d.metadata ?? d.meta);
    const payload = parseJsonDict(d.payload);
    const isRecord = (r: Dict) => ["channel", "channel_type", "status", "state", "delivery_status"].some((k) => k in r);
    const fromSource = (src: unknown) => {
      const out: { channel: string; status: string }[] = [];
      const add = (channel: unknown, status: unknown) => {
        const c = normChannel(firstText(channel));
        const s = firstText(status).toLowerCase();
        if (c && s) out.push({ channel: c, status: s });
      };
      const fromRecord = (x: unknown) => {
        const r = asDict(x);
        add(firstText(r.channel, r.channel_type, r.name, r.type, r.provider), firstText(r.status, r.state, r.delivery_status));
      };
      if (Array.isArray(src)) src.forEach(fromRecord);
      else if (src && typeof src === "object") {
        const r = src as Dict;
        if (isRecord(r)) fromRecord(r);
        else
          for (const [channel, st] of Object.entries(r)) {
            // Booleans/numbers are enabled flags, not statuses: add() drops them.
            add(channel, st && typeof st === "object" ? firstText(asDict(st).status, asDict(st).state) : st);
          }
      }
      return out;
    };
    const sources = [d.deliveries, d.delivery, d.channels, d.cascade, meta.deliveries, meta.channels, meta.cascade, payload.deliveries, payload.channels];
    for (const src of sources) {
      const got = fromSource(src);
      if (got.length) {
        found.push(...got);
        break;
      }
    }
    // The row's own record (a per-channel row) only when no source had any: next
    // to a real delivery list, the row's `status` may be a record/read status.
    if (!found.length) {
      const own = normChannel(firstText(d.channel, d.channel_type, meta.channel, fallbackChannel));
      const ownStatus = firstText(d.status, d.delivery_status, meta.status).toLowerCase();
      if (own && ownStatus) found.push({ channel: own, status: ownStatus });
    }
  }
  const byChannel = new Map<string, NotificationDelivery>();
  for (const x of found) {
    byChannel.delete(x.channel); // the last record for a channel wins
    byChannel.set(x.channel, { ...x, tone: deliveryTone(x.status) });
  }
  return [...byChannel.values()];
}
export type Notification = {
  id: string;
  ids: string[]; // every backend row folded into this item (per-channel rows)
  groupId: string; // explicit event/correlation id when the row carries one
  title: string;
  body: string;
  kind: string;
  read: boolean;
  createdAt: string;
  channel: string;
  status: string;
  deliveries: NotificationDelivery[];
};
export async function listNotifications(): Promise<Notification[]> {
  return listFrom(await http("/notifications"), "items", "data", "notifications").map((v) => {
    const d = asDict(v);
    const meta = parseJsonDict(d.metadata ?? d.meta);
    const id = asStr(d.id);
    return {
      id,
      ids: id ? [id] : [],
      groupId: asStr(
        d.event_id ?? d.correlation_id ?? d.group_id ?? d.event_key ?? d.dedupe_key ??
          meta.event_id ?? meta.correlation_id ?? meta.group_id ?? meta.event_key ?? meta.dedupe_key,
      ).trim(),
      title: asStr(d.title),
      body: asStr(d.body ?? d.message),
      kind: asStr(d.kind ?? d.event ?? d.type),
      read: Boolean(d.read ?? d.is_read),
      createdAt: asStr(d.created_at ?? d.createdAt),
      // Same sources as normDeliveries' own record, so metadata-only rows fold too.
      channel: normChannel(firstText(d.channel, d.channel_type, meta.channel)),
      status: firstText(d.status, d.delivery_status, meta.status).toLowerCase(),
      deliveries: normDeliveries(d),
    };
  });
}
export async function markNotificationRead(id: string): Promise<void> {
  await http(`/notifications/${id}/read`, { method: "POST" });
}
export async function markAllNotificationsRead(): Promise<void> {
  await http("/notifications/read-all", { method: "POST" });
}
export async function getUnreadCount(): Promise<number> {
  const d = asDict(await http("/notifications/unread-count"));
  return asNum(d.count ?? d.unread ?? d.unread_count);
}

// ── Cases: detail, update, status, seller's cases (CIMS) ──────────
export async function getCase(caseId: string): Promise<BackendCase> {
  return normCase(await http(`/cases/${caseId}`));
}
export type CaseUpdate = {
  lawyer_user_id?: string;
  case_type?: string;
  stage?: string;
  status?: string;
  title?: string;
  description?: string;
  next_action?: string;
  deadline_at?: string;
};
export async function updateCase(caseId: string, patch: CaseUpdate): Promise<BackendCase> {
  return normCase(await http(`/cases/${caseId}`, { method: "PATCH", body: JSON.stringify(patch) }));
}
export async function setCaseStatus(caseId: string, status: string, nextAction?: string): Promise<BackendCase> {
  const body: Record<string, unknown> = { status };
  if (nextAction !== undefined) body.next_action = nextAction;
  return normCase(await http(`/cases/${caseId}/status`, { method: "POST", body: JSON.stringify(body) }));
}
export async function getMyCases(): Promise<BackendCase[]> {
  return listFrom(await http("/lawyers/me/cases"), "cases", "items", "data").map(normCase);
}

// ── Secure-chat call sessions (audio/video) ───────────────────────
// What the backend tells the client about the transport, once per call.
export type CallConnectionHints = {
  livekitServer: string;
  livekitPath: string;
  livekitV1PathSupported: boolean;
  minimumPeopleToStart: number;
  publishOncePerJoin: boolean;
  // "the client switches quality silently" — the whole point: no prompt.
  autoQuality: boolean;
  clientSwitchesQualitySilently: boolean;
};
export type CallVideoProfile = { width: number; height: number; fps: number; maxBitrate: number };
export type CallQualityAction = { profile: string; cameraAllowed: boolean };
// The ladder and the rules for climbing it. `profiles` always ships the full
// video set even on an audio call; `videoEnabled` and each action's
// `cameraAllowed` are what gate it.
export type CallQualityPolicy = {
  mode: string;
  // false on every call in production: the client must never ask the user to
  // pick a quality, it just switches.
  userVisibleQualityPrompt: boolean;
  audioPriority: boolean;
  autoDowngrade: boolean;
  autoUpgrade: boolean;
  audioOnlyFallback: boolean;
  // "low" on a video call, "audio_only" on an audio call.
  startProfile: string;
  videoEnabled: boolean;
  room: { adaptiveStream: boolean; dynacast: boolean; stopLocalTrackOnUnpublish: boolean };
  audioCapture: { echoCancellation: boolean; noiseSuppression: boolean; autoGainControl: boolean };
  publish: { simulcast: boolean; videoCodec: string; backupCodec: boolean; dtx: boolean; red: boolean };
  profiles: Record<string, CallVideoProfile>;
  audioOnlyBitrate: number;
  screenShare: { fps: number; maxBitrate: number } | null;
  actions: Record<string, CallQualityAction>;
  thresholds: { poorRttMs: number; poorLossPct: number; audioOnlyRttMs: number; audioOnlyLossPct: number };
  reconnect: { maxAttempts: number; retryBaseMs: number; retryMaxMs: number };
};
export type CallSession = {
  id: string;
  workId: string;
  roomId: string;
  callerUserId: string;
  callType: string;
  title: string;
  status: string;
  joinUrl: string;
  startedAt: string;
  endedAt?: string;
  // LiveKit (in-app SFU) connection details, when the backend provides them.
  provider: string;
  livekitUrl: string;
  livekitRoom: string;
  livekitToken: string;
  turnDomain: string;
  // Present on every call the backend returns, including join-token.
  hints: CallConnectionHints | null;
  quality: CallQualityPolicy | null;
  // Multi-participant meeting fields (Tezkor Himoya Meet).
  participants: CallParticipant[];
  maxDurationMinutes: number;
  autoEndAt: string;
  remainingSeconds: number;
  permissions: CallPermissions;
  // LEXGO_MEETING_EXTENSION_FRONTEND_UPDATE.md: a document meeting runs 15
  // minutes by default. The host may extend it once for free (3 min), after
  // which extra minutes are billed — and while that payment is being
  // approved over Telegram the call is PAUSED rather than ended.
  paused: boolean;
  pauseExpiresAt: string;
  pausedRemainingSeconds: number;
  freeExtensionUsed: boolean;
  freeExtensionAvailable: boolean;
  freeExtensionMaxMinutes: number;
  paidExtensionPricePerMinute: number;
  pendingExtensionRequest: CallExtensionRequest | null;
  // Set when the call belongs to a document request, so the room can show
  // the document context and the client's remaining call allowance.
  documentRequestId: string;
  documentLawyerRecordId: string;
  clientCallUsage: CallUsage | null;
  recording: CallRecording;
};
// Server-tracked recording state. `ready`: the recording made on the server
// (the mobile app starts those) can be downloaded.
export type CallRecording = { status: string; ready: boolean };
// A paid extension waiting on the client's Telegram approve/reject.
// paymentUrl / provider: the client pays it through Click or ATMOS
// (2026-11-21 contract §1.3, §7.3); https only, opened as given.
export type CallExtensionRequest = { id: string; minutes: number; amount: number; status: string; expiresAt: string; paymentId: string; provider: string; paymentUrl: string };
// "Client hujjat ishi yakunlanmaguncha advokatga 3 martagacha ... call
// boshlashi mumkin" — the 4th attempt is a 429.
export type CallUsage = { used: number; limit: number; remaining: number };
export type CallPermissions = { canInvite: boolean; canMute: boolean; canKick: boolean; canEnd: boolean };
export type CallParticipant = {
  userId: string;
  name: string;
  role: string;
  status: string;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenEnabled: boolean;
};
function normParticipant(v: unknown): CallParticipant {
  const d = asDict(v);
  const user = asDict(d.user);
  return {
    userId: asStr(d.user_id ?? user.id ?? d.id),
    name: asStr(d.name ?? user.name ?? d.full_name),
    role: asStr(d.role),
    status: asStr(d.status),
    micEnabled: d.mic_enabled !== false,
    cameraEnabled: Boolean(d.camera_enabled),
    screenEnabled: Boolean(d.screen_enabled),
  };
}
// LiveKit signalling URL. The backend normally returns it; when it doesn't, use
// the documented production endpoint (override with NEXT_PUBLIC_LIVEKIT_URL).
// An http(s) URL is turned into its ws(s) form, since the SDK connects over
// WebSocket.
const LIVEKIT_URL = process.env.NEXT_PUBLIC_LIVEKIT_URL || "wss://lexgo.api.cognilabs.org/livekit";
function livekitUrl(v: unknown): string {
  const u = asStr(v).trim() || LIVEKIT_URL;
  return u.replace(/^http(s?):\/\//i, "ws$1://");
}

function normVideoProfile(v: unknown): CallVideoProfile {
  const d = asDict(v);
  return { width: asNum(d.width), height: asNum(d.height), fps: asNum(d.fps), maxBitrate: asNum(d.max_bitrate) };
}
function normHints(v: unknown): CallConnectionHints | null {
  if (!v || typeof v !== "object") return null;
  const d = asDict(v);
  return {
    livekitServer: asStr(d.livekit_server),
    livekitPath: asStr(d.livekit_path) || "/livekit/rtc",
    livekitV1PathSupported: d.livekit_v1_path_supported === true,
    minimumPeopleToStart: asNum(d.minimum_people_to_start, 1),
    publishOncePerJoin: d.publish_once_per_join !== false,
    autoQuality: d.auto_quality !== false,
    clientSwitchesQualitySilently: d.client_switches_quality_silently !== false,
  };
}
function normQuality(v: unknown): CallQualityPolicy | null {
  if (!v || typeof v !== "object") return null;
  const d = asDict(v);
  const pr = asDict(d.profiles);
  const profiles: Record<string, CallVideoProfile> = {};
  for (const k of ["low", "medium", "high"]) if (pr[k]) profiles[k] = normVideoProfile(pr[k]);
  const ao = asDict(pr.audio_only);
  const ss = pr.screen_share ? asDict(pr.screen_share) : null;
  const acts = asDict(d.connection_quality_actions);
  const actions: Record<string, CallQualityAction> = {};
  for (const [k, raw] of Object.entries(acts)) {
    const a = asDict(raw);
    actions[k] = { profile: asStr(a.profile), cameraAllowed: a.camera_allowed === true };
  }
  const th = asDict(d.network_thresholds);
  const rc = asDict(d.reconnect);
  const room = asDict(d.recommended_room_options);
  const cap = asDict(d.audio_capture_defaults);
  const pub = asDict(d.publish_defaults);
  return {
    mode: asStr(d.mode) || "adaptive",
    // Defaults chosen so a backend that stops sending the policy still gets
    // the documented behaviour rather than a prompt nobody asked for.
    userVisibleQualityPrompt: d.user_visible_quality_prompt === true,
    audioPriority: d.audio_priority !== false,
    autoDowngrade: d.auto_downgrade !== false,
    autoUpgrade: d.auto_upgrade !== false,
    audioOnlyFallback: d.audio_only_fallback !== false,
    startProfile: asStr(d.start_profile) || "low",
    videoEnabled: d.video_enabled !== false,
    room: {
      adaptiveStream: room.adaptiveStream !== false,
      dynacast: room.dynacast !== false,
      stopLocalTrackOnUnpublish: room.stopLocalTrackOnUnpublish !== false,
    },
    audioCapture: {
      echoCancellation: cap.echoCancellation !== false,
      noiseSuppression: cap.noiseSuppression !== false,
      autoGainControl: cap.autoGainControl !== false,
    },
    publish: {
      simulcast: pub.simulcast !== false,
      videoCodec: asStr(pub.videoCodec) || "vp8",
      backupCodec: pub.backupCodec !== false,
      dtx: pub.dtx !== false,
      red: pub.red !== false,
    },
    profiles,
    audioOnlyBitrate: asNum(ao.audio_bitrate, 24000),
    screenShare: ss ? { fps: asNum(ss.fps, 5), maxBitrate: asNum(ss.max_bitrate, 500000) } : null,
    actions,
    thresholds: {
      poorRttMs: asNum(th.poor_rtt_ms, 450),
      poorLossPct: asNum(th.poor_packet_loss_percent, 7),
      audioOnlyRttMs: asNum(th.audio_only_rtt_ms, 900),
      audioOnlyLossPct: asNum(th.audio_only_packet_loss_percent, 15),
    },
    reconnect: {
      maxAttempts: asNum(rc.max_attempts, 20),
      retryBaseMs: asNum(rc.retry_base_ms, 500),
      retryMaxMs: asNum(rc.retry_max_ms, 8000),
    },
  };
}
export function normCall(v: unknown): CallSession {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    roomId: asStr(d.room_id),
    callerUserId: asStr(d.caller_user_id),
    callType: asStr(d.call_type),
    title: asStr(d.title),
    status: asStr(d.status),
    joinUrl: backendUrl(asStr(d.join_url)),
    startedAt: asStr(d.started_at),
    endedAt: asStr(d.ended_at) || undefined,
    provider: asStr(d.provider),
    livekitUrl: livekitUrl(d.livekit_url),
    livekitRoom: asStr(d.livekit_room),
    livekitToken: asStr(d.livekit_token),
    turnDomain: asStr(d.turn_domain),
    hints: normHints(d.connection_hints),
    quality: normQuality(d.quality_policy),
    participants: asArr(d.participants).map(normParticipant),
    maxDurationMinutes: asNum(d.max_duration_minutes),
    autoEndAt: asStr(d.auto_end_at),
    remainingSeconds: asNum(d.remaining_seconds),
    permissions: (() => {
      const p = asDict(d.permissions);
      return { canInvite: Boolean(p.can_invite), canMute: Boolean(p.can_mute), canKick: Boolean(p.can_kick), canEnd: Boolean(p.can_end) };
    })(),
    ...normCallLimits(d),
    recording: { status: asStr(d.recording_status), ready: Boolean(asStr(d.recording_download_url)) },
  };
}
// The meeting-limit half of CallSessionOut, shared by normCall and the
// document meeting below so both surfaces get a working timer.
function normCallLimits(d: Dict): Pick<
  CallSession,
  "paused" | "pauseExpiresAt" | "pausedRemainingSeconds" | "freeExtensionUsed" | "freeExtensionAvailable" | "freeExtensionMaxMinutes" | "paidExtensionPricePerMinute" | "pendingExtensionRequest" | "documentRequestId" | "documentLawyerRecordId" | "clientCallUsage"
> {
  const pend = d.pending_extension_request ? asDict(d.pending_extension_request) : null;
  const usage = d.client_call_usage ? asDict(d.client_call_usage) : null;
  return {
    paused: Boolean(d.paused),
    pauseExpiresAt: asStr(d.pause_expires_at),
    pausedRemainingSeconds: asNum(d.paused_remaining_seconds),
    freeExtensionUsed: Boolean(d.free_extension_used),
    // Absent means "not offered", not "offered" — an optimistic default
    // would put a free-extend button on every staff call that has none.
    freeExtensionAvailable: Boolean(d.free_extension_available),
    freeExtensionMaxMinutes: asNum(d.free_extension_max_minutes),
    paidExtensionPricePerMinute: asNum(d.paid_extension_price_per_minute),
    pendingExtensionRequest: pend
      ? {
          id: asStr(pend.id),
          minutes: asNum(pend.minutes),
          amount: asNum(pend.amount),
          status: asStr(pend.status),
          expiresAt: asStr(pend.expires_at),
          paymentId: asStr(pend.payment_id ?? asDict(pend.payment).id),
          provider: asStr(pend.provider ?? asDict(pend.payment).provider).toLowerCase(),
          paymentUrl: safePaymentUrl(pend.payment_url ?? asDict(pend.payment).payment_url),
        }
      : null,
    documentRequestId: asStr(d.document_request_id),
    documentLawyerRecordId: asStr(d.document_lawyer_record_id),
    clientCallUsage: usage ? { used: asNum(usage.used), limit: asNum(usage.limit), remaining: asNum(usage.remaining) } : null,
  };
}
// 2026-11-21 contract §7.5: a web client joining a call says so; it is not
// asked for recording consent (app clients are).
const WEB_CLIENT = { "X-Client-Platform": "web" } as const;
// Client/seller fetch their own LiveKit token to join an existing call.
export type LiveKitJoin = { url: string; room: string; token: string; hints: CallConnectionHints | null; quality: CallQualityPolicy | null };
export async function getCallJoinToken(roomId: string, callId: string): Promise<LiveKitJoin> {
  const d = asDict(await http(`/secure-chats/${roomId}/calls/${callId}/join-token`, { headers: WEB_CLIENT }));
  return {
    url: livekitUrl(d.livekit_url ?? d.url),
    room: asStr(d.livekit_room ?? d.room),
    token: asStr(d.livekit_token ?? d.token),
    hints: normHints(d.connection_hints),
    quality: normQuality(d.quality_policy),
  };
}
export async function startCall(
  roomId: string,
  callType: "audio" | "video",
  title: string,
  opts?: { participantUserIds?: string[]; maxDurationMinutes?: number },
): Promise<CallSession> {
  return normCall(
    await http(`/secure-chats/${roomId}/calls`, {
      method: "POST",
      body: JSON.stringify({
        call_type: callType,
        title,
        ...(opts?.participantUserIds?.length ? { participant_user_ids: opts.participantUserIds } : {}),
        ...(opts?.maxDurationMinutes ? { max_duration_minutes: opts.maxDurationMinutes } : {}),
      }),
    }),
  );
}
export async function listCalls(roomId: string): Promise<CallSession[]> {
  return listFrom(await http(`/secure-chats/${roomId}/calls`), "calls", "items", "data").map(normCall);
}
// Meeting details incl. participants + remaining time.
export async function getCall(roomId: string, callId: string): Promise<CallSession> {
  return normCall(await http(`/secure-chats/${roomId}/calls/${callId}`));
}
// Host/staff invites another user into the meeting.
export async function inviteCallParticipant(roomId: string, callId: string, userId: string, role = "participant"): Promise<void> {
  await http(`/secure-chats/${roomId}/calls/${callId}/participants`, {
    method: "POST",
    body: JSON.stringify({ user_id: userId, role }),
  });
}
// Join an existing meeting (POST) — returns LiveKit creds like /join-token.
export async function joinCall(roomId: string, callId: string): Promise<LiveKitJoin> {
  const d = asDict(await http(`/secure-chats/${roomId}/calls/${callId}/join`, { method: "POST", body: "{}", headers: WEB_CLIENT }));
  return {
    url: livekitUrl(d.livekit_url ?? d.url),
    room: asStr(d.livekit_room ?? d.room),
    token: asStr(d.livekit_token ?? d.token),
    hints: normHints(d.connection_hints),
    quality: normQuality(d.quality_policy),
  };
}
// LEXGO_AUDIO_CALL_CAMERA_UPGRADE_FRONTEND.md: switching the camera on inside
// an AUDIO call turns that call into a video call server-side, and the PATCH
// answers with the call's new shape — `call_type: "video"` and a quality
// policy whose `video_enabled` has flipped to true. This used to return void,
// so the one answer that says the upgrade happened was read off the wire and
// thrown away; the room then kept the audio policy it was born with and the
// MD's "UI holatini backend response bo'yicha yangilasin" could not be
// honoured. The fields are optional because every OTHER patch this function
// sends (mic, screen, status, role) answers with a participant row that
// carries neither.
// The policy carried by a `call.upgraded_to_video` socket payload, which no
// normalised call object passes through — the room reads it straight off the
// event. Returns null for anything that is not a policy, so an event that
// omits it falls back to the flag the room already holds.
export function parseCallQualityPolicy(v: unknown): CallQualityPolicy | null {
  return normQuality(v);
}
export type CallParticipantPatchResult = {
  callType: string;
  quality: CallQualityPolicy | null;
};
export async function updateCallParticipant(
  roomId: string,
  callId: string,
  userId: string,
  patch: Partial<{ status: string; role: string; mic_enabled: boolean; camera_enabled: boolean; screen_enabled: boolean }>,
): Promise<CallParticipantPatchResult> {
  const d = asDict(
    await http(`/secure-chats/${roomId}/calls/${callId}/participants/${userId}`, { method: "PATCH", body: JSON.stringify(patch) }),
  );
  // The call may be nested (a participant row with its call) or flat.
  const call = asDict(d.call);
  return {
    callType: asStr(d.call_type ?? call.call_type),
    quality: normQuality(d.quality_policy ?? call.quality_policy),
  };
}
export async function leaveCall(roomId: string, callId: string): Promise<void> {
  await http(`/secure-chats/${roomId}/calls/${callId}/leave`, { method: "POST", body: "{}" });
}
export async function endCall(callId: string): Promise<CallSession> {
  return normCall(await http(`/calls/${callId}`, { method: "PATCH", body: JSON.stringify({ status: "ended" }) }));
}
// Room-scoped end (host ends the whole meeting) — preferred for multi-party.
export async function endMeeting(roomId: string, callId: string): Promise<void> {
  await http(`/secure-chats/${roomId}/calls/${callId}/end`, { method: "POST", body: "{}" });
}

// ── Admin: meeting/call history (2026-09-19 backend) ────────────────
// GET /admin/calls — every LiveKit meeting platform-wide (unlike GET
// /calls/invited, which is scoped to the current user), for a "Zoom-style"
// history page: who created it, how long it ran, how many joined.
export type AdminCallRow = {
  id: string;
  workId: string;
  status: string;
  title: string;
  callType: string;
  roomId: string;
  creatorUserId: string;
  creatorName: string;
  participantCount: number;
  durationSeconds: number;
  startedAt: string;
  endedAt: string;
  createdAt: string;
  updatedAt: string;
};
function normAdminCallRow(v: unknown): AdminCallRow {
  const d = asDict(v);
  return {
    id: asStr(d.id ?? d.call_id),
    workId: asStr(d.work_id),
    status: asStr(d.status),
    title: asStr(d.title),
    callType: asStr(d.call_type),
    roomId: asStr(d.room_id),
    creatorUserId: asStr(d.creator_user_id ?? d.caller_user_id),
    creatorName: asStr(d.creator_name ?? d.caller_name),
    participantCount: asNum(d.participant_count),
    durationSeconds: asNum(d.duration_seconds),
    startedAt: asStr(d.started_at),
    endedAt: asStr(d.ended_at),
    createdAt: asStr(d.created_at),
    updatedAt: asStr(d.updated_at),
  };
}
export type AdminCallFilter = { status?: string; userId?: string; roomId?: string; from?: string; to?: string };
export async function listAdminCalls(f?: AdminCallFilter): Promise<AdminCallRow[]> {
  const qs = new URLSearchParams();
  if (f?.status) qs.set("status", f.status);
  if (f?.userId) qs.set("user_id", f.userId);
  if (f?.roomId) qs.set("room_id", f.roomId);
  if (f?.from) qs.set("date_from", f.from);
  if (f?.to) qs.set("date_to", f.to);
  const q = qs.toString();
  return listFrom(await http(`/admin/calls${q ? `?${q}` : ""}`), "items", "calls", "data").map(normAdminCallRow);
}
export type AdminCallDetail = {
  call: AdminCallRow;
  room: { id: string; title: string } | null;
  creator: { id: string; name: string; phone: string } | null;
  durationSeconds: number;
  durationMinutes: number;
  participants: CallParticipant[];
};
export async function getAdminCallDetail(id: string): Promise<AdminCallDetail> {
  const d = asDict(await http(`/admin/calls/${encodeURIComponent(id)}`));
  const room = asDict(d.room);
  const creator = asDict(d.creator);
  return {
    call: normAdminCallRow(d.call ?? d),
    room: d.room ? { id: asStr(room.id), title: asStr(room.title) } : null,
    creator: d.creator ? { id: asStr(creator.id), name: asStr(creator.name), phone: asStr(creator.phone) } : null,
    durationSeconds: asNum(d.duration_seconds),
    durationMinutes: asNum(d.duration_minutes),
    participants: asArr(d.participants).map(normParticipant),
  };
}

// ── Recording consent (2026-09-19 backend) ──────────────────────────
// Server-tracked recording state, broadcast to every room participant over
// the same call WebSocket as the roster (call.recording_requested/
// _permission_updated/_started) — not the LiveKit data channel, and not
// polled. Actual capture stays local (lib/meetingRecorder.ts, never
// uploaded); these calls exist so the room agrees on who asked, who
// allowed it, and who is recording.
export type CallRecordingState = {
  status: string; // recording_status
  requestedByUserId: string;
  allowedByUserId: string;
  startedByUserId: string;
};
function normRecordingState(v: unknown): CallRecordingState {
  const d = asDict(v);
  return {
    status: asStr(d.recording_status ?? d.status),
    requestedByUserId: asStr(d.recording_requested_by_user_id),
    allowedByUserId: asStr(d.recording_allowed_by_user_id),
    startedByUserId: asStr(d.recording_started_by_user_id),
  };
}
// The mode is "server" or "local_audio" (anything else is a 422): the web
// records on the device, so it always asks for local_audio.
export async function requestCallRecording(roomId: string, callId: string): Promise<void> {
  await http(`/secure-chats/${roomId}/calls/${callId}/recording-request`, {
    method: "POST",
    body: JSON.stringify({ mode: "local_audio" }),
  });
}
export async function setCallRecordingPermission(roomId: string, callId: string, allowed: boolean, reason = ""): Promise<CallRecordingState> {
  return normRecordingState(
    await http(`/secure-chats/${roomId}/calls/${callId}/recording-permission`, {
      method: "PATCH",
      body: JSON.stringify({ allowed, reason }),
    }),
  );
}
export async function startCallRecordingServer(roomId: string, callId: string): Promise<CallRecordingState> {
  return normRecordingState(await http(`/secure-chats/${roomId}/calls/${callId}/recording/start`, { method: "POST", body: "{}" }));
}
export async function stopCallRecordingServer(roomId: string, callId: string): Promise<void> {
  await http(`/secure-chats/${roomId}/calls/${callId}/recording/stop`, { method: "POST", body: "{}" });
}
// The recording made on the server; 404 recording_file_not_ready until the
// file is written.
export async function getCallRecordingFile(roomId: string, callId: string): Promise<{ blob: Blob; name: string }> {
  return httpBlobNamed(`/secure-chats/${roomId}/calls/${callId}/recording/file`);
}

// ── Meeting time limits and extensions ────────────────────────────
// LEXGO_MEETING_EXTENSION_FRONTEND_UPDATE.md. A document meeting starts at
// 15 minutes; the host advocate may extend it once for free, then only by
// having the client pay per minute over Telegram.

// "Faqat 1 marta ishlaydi. Ikkinchi marta 409 qaytadi."
// Hold the clock (backend 2026-09-28 — urgent meetings too, not just the
// document ones). While paused the timer must not tick down; the server sends
// back a fresh auto_end_at on resume and both sides get call.paused /
// call.resumed on /ws/users/me.
export async function pauseCall(roomId: string, callId: string, input?: { minutes?: number; reason?: string }): Promise<CallSession> {
  return normCall(
    await http(`/secure-chats/${roomId}/calls/${callId}/pause`, {
      method: "POST",
      body: JSON.stringify({ minutes: input?.minutes ?? 5, reason: input?.reason || "" }),
    }),
  );
}
export async function resumeCall(roomId: string, callId: string): Promise<CallSession> {
  return normCall(await http(`/secure-chats/${roomId}/calls/${callId}/resume`, { method: "POST", body: "{}" }));
}
export async function freeExtendCall(roomId: string, callId: string, minutes = 3): Promise<CallSession> {
  return normCall(await http(`/secure-chats/${roomId}/calls/${callId}/free-extend`, { method: "POST", body: JSON.stringify({ minutes }) }));
}
// Puts the call into `paused` until the client answers; the pause itself
// expires after 5 minutes and the call then runs out its remaining time as if
// nothing had been asked. The payment is Click or ATMOS (2026-11-21 §1.3):
// with no provider named the backend picks.
// The answer wraps the call (2026-11-21 contract §1.3): {id: request id,
// status, payment_id, amount, minutes, pause_expires_at, provider,
// payment_url, call}. The call inside is what the room shows (paused, the
// pending request); read the outer object only from an older backend.
export async function requestCallExtensionPayment(roomId: string, callId: string, minutes: number, provider = ""): Promise<CallSession> {
  const d = asDict(await http(`/secure-chats/${roomId}/calls/${callId}/extension-payment-request`, { method: "POST", body: JSON.stringify(provider ? { minutes, provider } : { minutes }) }));
  return normCall(d.call && typeof d.call === "object" ? d.call : d);
}
// The client's answer (2026-11-21 contract §7.3): approved → the answer
// carries pending_extension_request.payment_url to open; the call is
// extended once the provider confirms (call.payment_extension_approved, then
// call.extended). Rejected → call.payment_extension_rejected.
export async function answerCallExtensionPayment(roomId: string, callId: string, approved: boolean): Promise<CallSession> {
  return normCall(
    await http(`/secure-chats/${roomId}/calls/${callId}/extension-payment-request`, { method: "PATCH", body: JSON.stringify({ approved }) }),
  );
}

// Meetings the current user was invited to — lets the invitee discover a call
// without being a room member (GET /calls/invited).
export type InvitedCall = {
  roomId: string;
  callId: string;
  callType: "audio" | "video";
  title: string;
  callerName: string;
  status: string; // participant status: invited | joined | …
  callStatus: string; // call state: active | ended | …
  autoEndAt: string;
};
export async function listInvitedCalls(): Promise<InvitedCall[]> {
  return listFrom(await http("/calls/invited"), "items", "data", "calls").map((v) => {
    const d = asDict(v);
    return {
      roomId: asStr(d.room_id),
      callId: asStr(d.call_id ?? d.id),
      callType: asStr(d.call_type) === "audio" ? "audio" : "video",
      title: asStr(d.title),
      callerName: asStr(d.caller_name),
      status: asStr(d.status),
      callStatus: asStr(d.call_status ?? d.status),
      autoEndAt: asStr(d.auto_end_at),
    };
  });
}

// Search any platform user (staff/callcenter) to invite to a meeting, or for
// any admin "pick a user" field instead of typing an id by hand.
export type UserSearchResult = { id: string; name: string; phone: string; role: string; lexgoId: string; accountStatus: string; avatarUrl: string };
export async function searchUsers(q: string, opts?: { role?: string; limit?: number }): Promise<UserSearchResult[]> {
  const query = q.trim();
  if (!query) return [];
  const qs = new URLSearchParams({ q: query });
  if (opts?.role) qs.set("role", opts.role);
  qs.set("limit", String(opts?.limit ?? 20));
  return listFrom(await http(`/users/search?${qs.toString()}`), "items", "data", "users").map((v) => {
    const d = asDict(v);
    const u = asDict(d.user);
    return {
      id: asStr(d.id ?? d.user_id ?? u.id),
      name: asStr(d.name ?? d.full_name ?? u.name) || [asStr(d.first_name ?? u.first_name), asStr(d.last_name ?? u.last_name)].filter(Boolean).join(" "),
      phone: asStr(d.phone ?? u.phone),
      role: asStr(d.role ?? d.seller_type),
      lexgoId: asStr(d.lexgo_id ?? d.lexgoId),
      accountStatus: asStr(d.account_status ?? u.account_status),
      avatarUrl: absUrl(asStr(d.avatar_url ?? d.photo_url ?? u.avatar_url ?? u.photo_url)),
    };
  });
}

// ── Seller workspace (folders + file metadata) ────────────────────
// 2026-09-20 backend: gated to approved advokat/yurist/advokat_tashkiloti
// only (403 for pending sellers and clients), 1GB quota per seller.
export type WorkspaceFolder = {
  id: string;
  workId: string;
  name: string;
  parentId?: string;
  caseId?: string;
  // The client a folder belongs to, when the server says (the agent opens
  // "that client's folder" by client id).
  clientId?: string;
  status: string;
  starred: boolean;
  size: number;
  fileCount: number;
  folderCount: number;
  createdAt: string;
};
function normFolder(v: unknown): WorkspaceFolder {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    name: asStr(d.name),
    parentId: asStr(d.parent_id) || undefined,
    caseId: asStr(d.case_id) || undefined,
    clientId: asStr(d.client_id ?? d.client_user_id) || undefined,
    status: asStr(d.status),
    starred: Boolean(d.starred),
    size: asNum(d.size),
    fileCount: asNum(d.file_count),
    folderCount: asNum(d.folder_count),
    createdAt: asStr(d.created_at),
  };
}
export type WorkspaceFolderFilter = { parentId?: string; starred?: boolean; caseId?: string };
function workspaceQuery(f?: Record<string, string | boolean | undefined>): string {
  if (!f) return "";
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v != null && v !== "") qs.set(k, String(v));
  const q = qs.toString();
  return q ? `?${q}` : "";
}
export async function listFolders(f?: WorkspaceFolderFilter): Promise<WorkspaceFolder[]> {
  const q = workspaceQuery({ parent_id: f?.parentId, starred: f?.starred, case_id: f?.caseId });
  return listFrom(await http(`/workspace/folders${q}`), "folders", "items", "data").map(normFolder);
}
export async function createFolder(input: { name: string; parent_id?: string; case_id?: string; starred?: boolean }): Promise<WorkspaceFolder> {
  return normFolder(await http("/workspace/folders", { method: "POST", body: JSON.stringify(input) }));
}
export type WorkspaceFolderPatch = Partial<{ name: string; parent_id: string | null; case_id: string | null; starred: boolean; status: "active" | "archived" }>;
export async function updateFolder(id: string, patch: WorkspaceFolderPatch): Promise<WorkspaceFolder> {
  return normFolder(await http(`/workspace/folders/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }));
}
export type FolderDeleteResult = { deleted: boolean; id: string; deletedFolders: number; deletedFiles: number };
export async function deleteFolder(id: string): Promise<FolderDeleteResult> {
  const d = asDict(await http(`/workspace/folders/${id}`, { method: "DELETE" }));
  return { deleted: d.deleted !== false, id: asStr(d.id, id), deletedFolders: asNum(d.deleted_folders), deletedFiles: asNum(d.deleted_files) };
}

export type WorkspaceFile = {
  id: string;
  workId: string;
  folderId?: string;
  caseId?: string;
  fileName: string;
  fileUrl: string;
  downloadUrl: string; // absolute backend URL (needs auth or a signed token)
  mimeType: string;
  size: number;
  extension: string;
  starred: boolean;
  status: string;
  createdAt: string;
  // Antivirus scan (LEXGO_BACKEND_PRODUCTION_POLICY_UPDATE): required / status / engine / issues.
  scan?: { required: boolean; status: string; engine: string; issues: string[]; scannedAt: string };
};
function normFile(v: unknown): WorkspaceFile {
  const d = asDict(v);
  const sc = asDict(d.scan);
  return {
    scan: Object.keys(sc).length ? { required: sc.scan_required !== false && sc.required !== false, status: asStr(sc.scan_status ?? sc.status).toLowerCase(), engine: asStr(sc.scan_engine ?? sc.engine), issues: asArr(sc.issues).map((x) => asStr(x)), scannedAt: asStr(sc.scanned_at) } : undefined,
    id: asStr(d.id),
    workId: asStr(d.work_id),
    folderId: asStr(d.folder_id) || undefined,
    caseId: asStr(d.case_id) || undefined,
    fileName: asStr(d.file_name),
    fileUrl: asStr(d.file_url),
    downloadUrl: asStr(d.download_url),
    mimeType: asStr(d.mime_type),
    size: asNum(d.size),
    extension: asStr(d.extension),
    starred: Boolean(d.starred),
    status: asStr(d.status, "active"),
    createdAt: asStr(d.created_at),
  };
}
// POST /workspace/files/{id}/signed-url — 15-minute absolute link that works
// without the Authorization header (open in a new tab / share to a device).
export type SignedFileUrl = { url: string; relativeUrl: string; expiresAt: string; expiresInSeconds: number };
export async function getWorkspaceFileSignedUrl(fileId: string): Promise<SignedFileUrl> {
  const d = asDict(await http(`/workspace/files/${encodeURIComponent(fileId)}/signed-url`, { method: "POST" }));
  return { url: asStr(d.url ?? d.download_url), relativeUrl: asStr(d.relative_url), expiresAt: asStr(d.expires_at), expiresInSeconds: asNum(d.expires_in_seconds) || 900 };
}
// The file's actual bytes, fetched the same authenticated way as every other
// call (not a plain navigation to the signed URL) — the storage route always
// answers with Content-Disposition: attachment, so navigating to it forces a
// browser download regardless of intent. Going through the bearer-authed
// proxy instead ignores that header entirely; it's just a JS fetch, so the
// caller (open in a tab vs. force-save) decides what happens to the bytes.
export async function getWorkspaceFileBlob(fileId: string): Promise<Blob> {
  const signed = await getWorkspaceFileSignedUrl(fileId);
  return httpBlob(signed.relativeUrl);
}
export type WorkspaceFileFilter = { folderId?: string; caseId?: string; starred?: boolean; q?: string };
export async function listFiles(f?: WorkspaceFileFilter): Promise<WorkspaceFile[]> {
  const q = workspaceQuery({ folder_id: f?.folderId, case_id: f?.caseId, starred: f?.starred, q: f?.q });
  return listFrom(await http(`/workspace/files${q}`), "files", "items", "data").map(normFile);
}
export async function createFile(input: {
  file_name: string;
  file_url?: string;
  folder_id?: string;
  case_id?: string;
  mime_type?: string;
  size?: number;
}): Promise<WorkspaceFile> {
  return normFile(await http("/workspace/files", { method: "POST", body: JSON.stringify(input) }));
}
export type WorkspaceFilePatch = Partial<{ file_name: string; folder_id: string | null; case_id: string | null; starred: boolean; status: "active" | "archived" }>;
export async function updateFile(id: string, patch: WorkspaceFilePatch): Promise<WorkspaceFile> {
  return normFile(await http(`/workspace/files/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }));
}
export async function deleteFile(id: string): Promise<void> {
  await http(`/workspace/files/${id}`, { method: "DELETE" });
}

// Real multipart upload (field "file"). http() forces JSON, so send raw here.
// POST /workspace/files/upload (2026-09-20 backend) — not /workspace/files.
export async function uploadWorkspaceFile(file: File, opts?: { folderId?: string; caseId?: string }): Promise<WorkspaceFile> {
  const fd = new FormData();
  fd.append("file", file);
  if (opts?.folderId) fd.append("folder_id", opts.folderId);
  if (opts?.caseId) fd.append("case_id", opts.caseId);
  const token = getToken();
  const res = await fetch(`${API_BASE}/workspace/files/upload`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
  });
  if (!res.ok) throw new ApiError(res.status, `upload_${res.status}`);
  return normFile(await res.json());
}

// GET /workspace/quota — 1GB per approved seller.
export type WorkspaceQuota = { quotaBytes: number; usedBytes: number; remainingBytes: number; limitGb: number };
function normQuota(v: unknown): WorkspaceQuota {
  const d = asDict(v);
  return { quotaBytes: asNum(d.quota_bytes), usedBytes: asNum(d.used_bytes), remainingBytes: asNum(d.remaining_bytes), limitGb: asNum(d.limit_gb, 1) };
}
export async function getWorkspaceQuota(): Promise<WorkspaceQuota> {
  return normQuota(await http("/workspace/quota"));
}
// GET /workspace/tree — every folder + file (flat, parent_id-linked) plus
// quota in one call; the File Manager page navigates/filters this client-side
// rather than re-fetching per folder.
export type WorkspaceTree = { folders: WorkspaceFolder[]; files: WorkspaceFile[]; quota: WorkspaceQuota };
export async function getWorkspaceTree(caseId?: string): Promise<WorkspaceTree> {
  const d = asDict(await http(`/workspace/tree${workspaceQuery({ case_id: caseId })}`));
  return {
    folders: asArr(d.folders).map(normFolder),
    files: asArr(d.files).map(normFile),
    quota: normQuota(d.quota),
  };
}

// ── Platform policies (GET /platform/policies, public) ────────────
// Order/payment/document/workspace/notification rules come from the backend;
// nothing here is hard-coded in the UI any more.
export type PlatformPolicies = {
  order: { advancePercent: number; finalPercent: number; confirmationWindowMinutes: number; sellerResponseMinutes: number; statusTransitions: Record<string, string[]> };
  payment: { commissionPercent: number; providerFeePercent: number; mode: string; currency: string; refundReviewDays: number };
  documentAnalysis: { ranges: { minPages: number; maxPages: number; amount: number }[]; extraPageAmount: number; urgentPercent: number; writtenOpinionAmount: number };
  workspace: { fileMaxMb: number; videoMaxMb: number; caseQuotaMb: number; signedUrlMinutes: number; scanRequired: boolean; allowedExtensions: string[]; blockedExtensions: string[] };
  notifications: { cascade: string[]; providerMissingStatus: string };
  raw: Record<string, Record<string, unknown>>;
};
function normPolicies(v: unknown): PlatformPolicies {
  const d = asDict(v);
  const items = asDict(d.items ?? d.sections ?? d);
  const o = asDict(items.order), p = asDict(items.payment), da = asDict(items.document_analysis), w = asDict(items.workspace), n = asDict(items.notifications);
  const tr: Record<string, string[]> = {};
  for (const [k, val] of Object.entries(asDict(o.status_transitions))) tr[k] = asArr(val).map((x) => asStr(x));
  return {
    order: { advancePercent: asNum(o.advance_percent), finalPercent: asNum(o.final_percent), confirmationWindowMinutes: asNum(o.confirmation_window_minutes), sellerResponseMinutes: asNum(o.seller_response_business_minutes) || 30, statusTransitions: tr },
    payment: { commissionPercent: asNum(p.platform_commission_percent), providerFeePercent: asNum(p.provider_fee_percent), mode: asStr(p.mode), currency: asStr(p.currency, "UZS"), refundReviewDays: asNum(p.refund_review_business_days) },
    documentAnalysis: { ranges: asArr(da.review_fee_ranges).map((r) => { const x = asDict(r); return { minPages: asNum(x.min_pages), maxPages: asNum(x.max_pages), amount: asNum(x.amount) }; }), extraPageAmount: asNum(da.extra_page_amount), urgentPercent: asNum(da.urgent_percent), writtenOpinionAmount: asNum(da.written_opinion_amount) },
    workspace: { fileMaxMb: asNum(w.file_max_mb) || 50, videoMaxMb: asNum(w.video_max_mb) || 200, caseQuotaMb: asNum(w.case_quota_mb), signedUrlMinutes: asNum(w.signed_url_minutes), scanRequired: w.scan_required !== false, allowedExtensions: asArr(w.allowed_extensions).map((x) => asStr(x)), blockedExtensions: asArr(w.blocked_extensions).map((x) => asStr(x)) },
    notifications: { cascade: asArr(n.cascade).map((x) => asStr(x)), providerMissingStatus: asStr(n.provider_missing_status) },
    raw: Object.fromEntries(Object.entries(items).map(([k, val]) => [k, asDict(val)])),
  };
}
let policiesCache: { at: number; p: PlatformPolicies } | null = null;
export async function getPlatformPolicies(): Promise<PlatformPolicies> {
  if (policiesCache && Date.now() - policiesCache.at < 5 * 60_000) return policiesCache.p;
  const p = normPolicies(await http("/platform/policies"));
  policiesCache = { at: Date.now(), p };
  return p;
}
// What an advocate's review of a document of this length will cost, from the
// backend's own table rather than a number typed into the UI. Live on
// 2026-09-29: 1-10 pages 149 000, 11-20 299 000, 21-30 499 000, every page
// past the last band 15 000, urgent +50%.
//
// The client sees this BEFORE they send, so the fee is never a surprise that
// arrives with a Telegram message. Returns 0 when the policy has no table, in
// which case the caller must say nothing rather than quote zero.
export type DocReviewQuote = { amount: number; band: { minPages: number; maxPages: number; amount: number } | null; extraPages: number; extraAmount: number; currency: string };
export function quoteDocReviewFee(p: PlatformPolicies, pageCount: number, urgent = false): DocReviewQuote {
  const da = p.documentAnalysis;
  const pages = Math.max(0, Math.round(pageCount || 0));
  const empty: DocReviewQuote = { amount: 0, band: null, extraPages: 0, extraAmount: 0, currency: p.payment.currency || "UZS" };
  if (!pages || !da.ranges.length) return empty;
  const bands = [...da.ranges].sort((a, b) => a.minPages - b.minPages);
  const band = bands.find((r) => pages >= r.minPages && pages <= r.maxPages) ?? null;
  const top = bands[bands.length - 1];
  // Past the last band the table stops and the per-page rate takes over.
  const extraPages = band ? 0 : Math.max(0, pages - top.maxPages);
  const extraAmount = extraPages * da.extraPageAmount;
  const base = (band ? band.amount : top.amount) + extraAmount;
  const amount = urgent && da.urgentPercent ? Math.round(base * (1 + da.urgentPercent / 100)) : base;
  return { amount, band: band ?? top, extraPages, extraAmount, currency: empty.currency };
}

// T0-10 §5: how unverified advocates/lawyers appear in the catalogue —
// "badge" (listed with an "unverified" mark) or "hidden" (not listed). The
// backend has no dedicated section yet, so the value lives under the public
// `order` policy (`order.catalog.unverified_sellers`) — readable by guests.
export type UnverifiedSellersMode = "badge" | "hidden";
export async function getUnverifiedSellersMode(): Promise<UnverifiedSellersMode> {
  try {
    const p = await getPlatformPolicies();
    const cat = asDict(asDict(p.raw.order).catalog);
    return asStr(cat.unverified_sellers) === "hidden" ? "hidden" : "badge";
  } catch {
    return "badge";
  }
}
export async function setUnverifiedSellersMode(mode: UnverifiedSellersMode): Promise<void> {
  const items = await getAdminPolicies();
  const order = items.order ?? {};
  await putAdminPolicy("order", { ...order, catalog: { ...asDict(order.catalog), unverified_sellers: mode } });
}
// Admin: every section (raw dicts) + PUT one section + its history.
export const POLICY_SECTIONS = ["order", "payment", "document_analysis", "workspace", "security", "notifications"] as const;
export type PolicySection = (typeof POLICY_SECTIONS)[number];
export async function getAdminPolicies(): Promise<Record<string, Record<string, unknown>>> {
  const d = asDict(await http("/admin/platform/policies"));
  const items = asDict(d.items ?? d.sections ?? d);
  return Object.fromEntries(Object.entries(items).filter(([k]) => (POLICY_SECTIONS as readonly string[]).includes(k)).map(([k, v]) => [k, asDict(v)]));
}
export const PRICING_POLICY_SECTION = "marketplace_pricing";
export type AdminPolicySection = PolicySection | typeof PRICING_POLICY_SECTION;
export async function putAdminPolicy(section: AdminPolicySection, data: Record<string, unknown>): Promise<void> {
  policiesCache = null;
  await http(`/admin/platform/policies/${section}`, { method: "PUT", body: JSON.stringify(data) });
}
export type PolicyHistoryEntry = { version: string; changedBy: string; at: string; data: Record<string, unknown> };
export async function getPolicyHistory(section: AdminPolicySection): Promise<PolicyHistoryEntry[]> {
  return listFrom(await http(`/admin/platform/policies/${section}/history`), "items", "history", "data", "versions").map((x) => {
    const d = asDict(x);
    const p = asDict(d.payload);
    return {
      version: asStr(d.version ?? p.version),
      changedBy: asStr(d.changed_by ?? d.updated_by ?? d.user_id ?? d.actor ?? d.owner_user_id),
      at: asStr(d.created_at ?? d.updated_at ?? d.at),
      data: asDict(d.data ?? d.payload ?? d.value ?? d.policy),
    };
  });
}
// Admin: production readiness checklist (GET /admin/compliance/readiness).
export type ReadinessItem = { key: string; title: string; status: string; note: string };
export type Readiness = { status: string; items: ReadinessItem[]; raw: Record<string, unknown> };
export async function getComplianceReadiness(): Promise<Readiness> {
  const d = asDict(await http("/admin/compliance/readiness"));
  const list = listFrom(d, "items", "checks", "checklist", "results");
  const items: ReadinessItem[] = list.length
    ? list.map((x) => { const r = asDict(x); return { key: asStr(r.key ?? r.id ?? r.code ?? r.name), title: asStr(r.title ?? r.label ?? r.name ?? r.key), status: asStr(r.status ?? (r.ok === true ? "ok" : r.ok === false ? "missing" : "")).toLowerCase(), note: asStr(r.note ?? r.detail ?? r.message ?? r.hint) }; })
    : Object.entries(asDict(d.checks ?? d.items)).map(([k, v]) => { const r = asDict(v); return { key: k, title: asStr(r.title ?? r.label, k), status: asStr(r.status ?? (typeof v === "boolean" ? (v ? "ok" : "missing") : v)).toLowerCase(), note: asStr(r.note ?? r.detail ?? r.message) }; });
  return { status: asStr(d.status ?? d.overall_status), items, raw: d };
}
// Secure chat content reveal (dispute): staff see "[metadata_only]" until a
// reveal is requested and approved by a second person.
export type RevealStatus = { status: string; active: boolean; requestedBy: string; approvedBy: string; reason: string; expiresAt: string; raw: Record<string, unknown> };
function normReveal(v: unknown): RevealStatus {
  const d = asDict(v);
  const r = asDict(d.reveal ?? d.request ?? d);
  const status = asStr(r.status ?? d.status).toLowerCase();
  return { status, active: r.active === true || d.active === true || status === "approved" || status === "active", requestedBy: asStr(r.requested_by ?? r.requested_by_user_id), approvedBy: asStr(r.approved_by ?? r.approved_by_user_id), reason: asStr(r.reason), expiresAt: asStr(r.expires_at), raw: d };
}
export async function getContentRevealStatus(roomId: string): Promise<RevealStatus> {
  return normReveal(await http(`/secure-chats/${encodeURIComponent(roomId)}/content-reveal/status`));
}
export async function requestContentReveal(roomId: string, reason: string): Promise<RevealStatus> {
  return normReveal(await http(`/secure-chats/${encodeURIComponent(roomId)}/content-reveal/request`, { method: "POST", body: JSON.stringify({ reason }) }));
}
export async function approveContentReveal(roomId: string): Promise<RevealStatus> {
  return normReveal(await http(`/secure-chats/${encodeURIComponent(roomId)}/content-reveal/approve`, { method: "POST", body: JSON.stringify({}) }));
}

// ── Workspace: file versions + comments + document requests ────────
export type FileVersion = {
  id: string; version: number; fileName: string; fileUrl: string; downloadUrl: string; note: string; createdAt: string;
};
function normVersion(v: unknown): FileVersion {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    version: asNum(d.version),
    fileName: asStr(d.file_name),
    fileUrl: asStr(d.file_url),
    downloadUrl: asStr(d.download_url),
    note: asStr(d.note),
    createdAt: asStr(d.created_at),
  };
}
export async function listFileVersions(fileId: string): Promise<FileVersion[]> {
  return listFrom(await http(`/workspace/files/${fileId}/versions`), "items", "data", "versions").map(normVersion);
}
export async function addFileVersion(fileId: string, input: { file_url?: string; note?: string }): Promise<FileVersion> {
  return normVersion(await http(`/workspace/files/${fileId}/versions`, { method: "POST", body: JSON.stringify(input) }));
}

export type FileComment = { id: string; text: string; authorName: string; createdAt: string };
function normComment(v: unknown): FileComment {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    text: asStr(d.text),
    authorName: asStr(d.author_name),
    createdAt: asStr(d.created_at),
  };
}
export async function listFileComments(fileId: string): Promise<FileComment[]> {
  return listFrom(await http(`/workspace/files/${fileId}/comments`), "items", "data", "comments").map(normComment);
}
export async function addFileComment(fileId: string, text: string): Promise<FileComment> {
  return normComment(await http(`/workspace/files/${fileId}/comments`, { method: "POST", body: JSON.stringify({ text }) }));
}

// Advocate/lawyer requests a document from a client (push-notifies them).
export async function requestClientDocument(input: { client_user_id: string; title: string; message?: string }): Promise<void> {
  await http("/workspace/document-requests", { method: "POST", body: JSON.stringify(input) });
}

export type WorkspaceDocRequest = {
  id: string;
  title: string;
  status: string; // requested | fulfilled
  message: string;
  requestedByName: string;
  createdAt: string;
  file?: { fileUrl: string; fileName: string; mimeType: string; size: number } | null;
};
function normDocReq(v: unknown): WorkspaceDocRequest {
  const d = asDict(v);
  const f = d.file ? asDict(d.file) : null;
  return {
    id: asStr(d.id),
    title: asStr(d.title),
    status: asStr(d.status, "requested"),
    message: asStr(d.message),
    requestedByName: asStr(d.requested_by_name),
    createdAt: asStr(d.created_at),
    file: f && (f.file_url || f.file_name)
      ? { fileUrl: asStr(f.file_url), fileName: asStr(f.file_name), mimeType: asStr(f.mime_type), size: asNum(f.size) }
      : null,
  };
}
// Incoming (client) or outgoing (role="requester") document requests.
export async function listWorkspaceDocRequests(opts?: { role?: "requester"; status?: string }): Promise<WorkspaceDocRequest[]> {
  const q: string[] = [];
  if (opts?.role) q.push(`role=${opts.role}`);
  if (opts?.status) q.push(`status=${opts.status}`);
  const qs = q.length ? `?${q.join("&")}` : "";
  return listFrom(await http(`/workspace/document-requests${qs}`), "items", "data", "requests").map(normDocReq);
}
// Client fulfils a request by uploading the file (multipart).
export async function fulfillDocRequest(id: string, file: File): Promise<WorkspaceDocRequest> {
  const fd = new FormData();
  fd.append("file", file);
  const token = getToken();
  const res = await fetch(`${API_BASE}/workspace/document-requests/${id}/fulfill`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: fd,
  });
  if (!res.ok) throw new ApiError(res.status, `fulfill_${res.status}`);
  return normDocReq(await res.json());
}

// ── Admin: seller registration requests (approval flow) ──────────
export type RegisterRequest = {
  id: string;
  verificationId: string;
  status: string;
  role: string;
  name: string;
  phone: string;
  createdAt: string;
};
function normRegReq(v: unknown): RegisterRequest {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    verificationId: asStr(d.verification_id),
    status: asStr(d.status),
    role: asStr(d.role),
    name: asStr(d.name),
    phone: asStr(d.phone),
    createdAt: asStr(d.created_at),
  };
}
export async function listRegisterRequests(status = "pending"): Promise<RegisterRequest[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  return listFrom(await http(`/admin/register-requests${q}`), "requests", "items", "data").map(normRegReq);
}

// GET /admin/seller-requests (2026-09-19 backend): the unified register +
// advocate/lawyer approval feed the doc says should replace a separate
// approval page — one list (role/date-filterable) plus role/status counts.
export type SellerRequestFilter = { status?: string; role?: string; from?: string; to?: string };
export type SellerRequestStats = { total: number; advokat: number; yurist: number; advokatTashkiloti: number; pending: number; approved: number; rejected: number };
export type SellerRequestsPage = { items: RegisterRequest[]; stats: SellerRequestStats };
export async function getSellerRequests(f?: SellerRequestFilter): Promise<SellerRequestsPage> {
  const qs = new URLSearchParams();
  if (f?.status) qs.set("status", f.status);
  if (f?.role) qs.set("role", f.role);
  if (f?.from) qs.set("date_from", f.from);
  if (f?.to) qs.set("date_to", f.to);
  const q = qs.toString();
  const raw = asDict(await http(`/admin/seller-requests${q ? `?${q}` : ""}`));
  const items = listFrom(raw, "items", "requests", "data").map(normRegReq);
  const s = asDict(raw.stats);
  const stats: SellerRequestStats = {
    total: asNum(s.total),
    advokat: asNum(s.advokat),
    yurist: asNum(s.yurist),
    advokatTashkiloti: asNum(s.advokat_tashkiloti),
    pending: asNum(s.pending),
    approved: asNum(s.approved),
    rejected: asNum(s.rejected),
  };
  return { items, stats };
}
// GET /admin/register-requests/{id} — the sign-up form data (pending), the
// linked user / lawyer profile (after approval) and recent activity.
// A file the applicant uploaded as proof (license, diploma…). `file_url` is
// direct storage access (may need its own auth/expiry); the admin UI should
// prefer the proxied inline endpoint below so the same bearer session works.
export type ProofDocument = { id: string; kind: string; fileUrl: string; inlineUrl: string; downloadUrl: string; createdAt: string };
function normProofDocument(v: unknown): ProofDocument {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    kind: asStr(d.kind ?? d.document_type ?? d.type),
    fileUrl: asStr(d.file_url),
    inlineUrl: asStr(d.inline_url),
    downloadUrl: asStr(d.download_url),
    createdAt: asStr(d.created_at),
  };
}
export type VerificationItem = { key: string; label: string; status: string; note: string };
function normVerificationItem(v: unknown): VerificationItem {
  const d = asDict(v);
  return { key: asStr(d.key ?? d.code), label: asStr(d.label ?? d.title ?? d.key), status: asStr(d.status), note: asStr(d.note ?? d.detail) };
}
export type RegisterRequestDetail = {
  request: RegisterRequest;
  pending: { id: string; role: string; name: string; firstName: string; lastName: string; middleName: string; region: string; phone: string; status: string; attempts: number; blockedUntil?: string; expiresAt?: string; createdAt: string } | null;
  user: { id: string; name: string; phone: string; role: string; accountStatus: string; lexgoId: string; createdAt: string } | null;
  lawyerProfile: BackendLawyer | null;
  proofDocuments: ProofDocument[];
  verificationItems: VerificationItem[];
  activity: ActivityEntry[];
};

export type RegisterFourStep = "phone" | "identity" | "practice" | "rules";

const FOUR_STEP_ALIASES: Record<RegisterFourStep, string[]> = {
  phone: ["phone", "sms", "otp", "telefon", "телефон", "nomer", "номер"],
  identity: ["identity", "kyc", "passport", "id", "document", "shaxs", "личност", "паспорт", "hujjat", "документ"],
  practice: ["practice", "professional", "profile", "qualification", "license", "licence", "kasbiy", "профил", "квалиф", "лиценз", "malaka"],
  rules: ["rules", "rule", "policy", "terms", "agreement", "consent", "qoida", "qoid", "правил", "соглас"],
};

function verificationItemDone(status: string): boolean {
  const normalized = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized || /reject|fail|declin|pending|wait|not_verified|unverified|in_progress|requested/.test(normalized)) return false;
  return /approv|verified|complete|passed|confirmed|accepted|success/.test(normalized);
}

function verificationItemMatches(entry: VerificationItem, aliases: string[]): boolean {
  // Backends may expose the machine name as key/code, while some versions
  // only expose a human label. Use both, but keep the short `id` alias token
  // based so it cannot match unrelated words such as `middle_name`.
  const text = `${entry.key} ${entry.label}`.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const tokens = new Set(text.split(" ").filter(Boolean));
  return aliases.some((alias) => alias.length <= 2 ? tokens.has(alias) : text.includes(alias));
}

export function registerRequestFourStepState(detail: RegisterRequestDetail, step: RegisterFourStep): "done" | "pending" | "rejected" {
  const item = detail.verificationItems.find((entry) => verificationItemMatches(entry, FOUR_STEP_ALIASES[step]));
  const status = item?.status.toLowerCase() || "";
  if (/reject|fail|declin/.test(status)) return "rejected";
  if (verificationItemDone(status)) return "done";
  return "pending";
}

export function registerRequestFourStepsComplete(detail: RegisterRequestDetail): boolean {
  return (Object.keys(FOUR_STEP_ALIASES) as RegisterFourStep[]).every((step) => registerRequestFourStepState(detail, step) === "done");
}

export async function getRegisterRequestDetail(id: string): Promise<RegisterRequestDetail> {
  const d = asDict(await http(`/admin/register-requests/${encodeURIComponent(id)}`));
  const p = asDict(d.pending);
  const u = asDict(d.user);
  return {
    request: normRegReq(d.request ?? {}),
    pending: d.pending ? { id: asStr(p.id), role: asStr(p.role), name: asStr(p.name), firstName: asStr(p.first_name), lastName: asStr(p.last_name), middleName: asStr(p.middle_name), region: asStr(p.region), phone: asStr(p.phone), status: asStr(p.status), attempts: asNum(p.attempts), blockedUntil: asStr(p.blocked_until) || undefined, expiresAt: asStr(p.expires_at) || undefined, createdAt: asStr(p.created_at) } : null,
    user: d.user ? { id: asStr(u.id), name: asStr(u.name), phone: asStr(u.phone), role: asStr(u.role), accountStatus: asStr(u.account_status), lexgoId: asStr(u.lexgo_id), createdAt: asStr(u.created_at) } : null,
    lawyerProfile: d.lawyer_profile ? normLawyer(d.lawyer_profile) : null,
    proofDocuments: asArr(d.proof_documents).map(normProofDocument),
    verificationItems: asArr(d.verification_items).map(normVerificationItem),
    activity: asArr(d.activity).map(normActivity),
  };
}
export async function acceptRegisterRequest(id: string): Promise<unknown> {
  return http(`/admin/register-requests/${id}/accept`, { method: "POST" });
}
export async function rejectRegisterRequest(id: string): Promise<unknown> {
  return http(`/admin/register-requests/${id}/reject`, { method: "POST" });
}

// GET /admin/lawyer-proof-documents/{id}/file?disposition=inline (2026-09-19
// backend): the file needs the admin's bearer token, so it's fetched as a
// blob (httpBlob) and shown via an object URL — never a plain <a target=
// "_blank"> to the API host, which would 401 without the header.
export async function getProofDocumentBlob(documentId: string): Promise<Blob> {
  return httpBlob(`/admin/lawyer-proof-documents/${encodeURIComponent(documentId)}/file?disposition=inline`);
}

// ── Legal consents (versioned terms / privacy / disclaimer) ───────
// GET /legal/consents is public and returns the active documents. Since
// 2026-11-01 (backend e0e60ee) each document is written in uz, ru and en:
// ?lang= picks the one in the plain `title` / `body`, and `title_i18n` /
// `body_i18n` hold all three. POST /legal/consents/{id}/accept needs a token.
export type ConsentDoc = {
  id: string;
  slug: string; // the canonical slug: user_offer | privacy | platform_rules | …
  // Other slugs the backend accepts for it ("terms" → user_offer).
  aliases: string[];
  version: string;
  title: string;
  body: string;
  // The language title and body are really in ("uz" | "ru" | "en"). The
  // page marks the text with it, never with the UI locale.
  language: string;
  // The language that was asked for.
  requestedLanguage: string;
  // The asked language isn't published, so this is the Uzbek text.
  fallback: boolean;
  // Languages with both a real title and a real body.
  availableLanguages: string[];
  // Only the translations that really exist, by language.
  titleI18n: Record<string, string>;
  bodyI18n: Record<string, string>;
  active: boolean;
  createdAt: string;
};
const legalCode = (k: string): string => {
  const l = k.toLowerCase();
  return l.startsWith("ru") ? "ru" : l.startsWith("en") ? "en" : l.startsWith("uz") ? "uz" : "";
};
// { uz, ru, en } from the *_i18n maps; the old *_json maps (uz_latn, uz_cyrl
// keys) only fill a language the new map lacks. A missing key means the
// translation isn't published — never an error.
function legalTexts(primary: unknown, legacy: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const src of [asDict(primary), asDict(legacy)]) {
    for (const [k, v] of Object.entries(src)) {
      const lang = legalCode(k);
      const text = asStr(v).trim();
      if (lang && text && !out[lang]) out[lang] = text;
    }
  }
  return out;
}
// LEXGO_LEGAL_DOCUMENT_LANGUAGES_FRONTEND_FINAL_2026_11_01 (backend eecebb9):
// the plain title and body exactly as returned, in `language`; with
// translation_fallback they are the real Uzbek text. Only an older or
// partial response falls back to the maps (asked language, then Uzbek) and
// then to the legacy fields. Never translated here.
export function normConsentDoc(v: unknown, lang: LegalLang = "uz"): ConsentDoc {
  const d = asDict(v);
  const titleI18n = legalTexts(d.title_i18n, d.title_json);
  const bodyI18n = legalTexts(d.body_i18n, d.body_json);
  const plainTitle = asStr(d.title).trim();
  const plainBody = asStr(d.body);
  const sent = legalCode(asStr(d.language));
  // Before the language field existed the plain text was always Uzbek.
  let language = sent || "uz";
  let title = plainTitle;
  let body = plainBody;
  if (!title) {
    const from = titleI18n[lang] ? lang : titleI18n.uz ? "uz" : "";
    title = from ? titleI18n[from] : asStr(d.name);
    if (from) language = from;
  }
  if (!body.trim()) body = bodyI18n[language] || bodyI18n.uz || asStr(d.content ?? d.text);
  const requestedLanguage = legalCode(asStr(d.requested_language)) || lang;
  const available = asArr(d.available_languages).map((x) => legalCode(asStr(x))).filter(Boolean);
  return {
    id: asStr(d.id ?? d.consent_id ?? d.document_id),
    slug: asStr(d.slug ?? d.type ?? d.code).trim().toLowerCase(),
    aliases: asArr(d.aliases).map((x) => asStr(x).trim().toLowerCase()).filter(Boolean),
    version: asStr(d.version ?? d.version_label),
    title,
    body,
    language,
    requestedLanguage,
    fallback: d.translation_fallback === true || language !== requestedLanguage,
    availableLanguages: available.length ? [...new Set(available)] : (["uz", "ru", "en"] as const).filter((l) => titleI18n[l] && bodyI18n[l]),
    titleI18n,
    bodyI18n,
    active: !(d.is_active === false || d.is_active === "false" || d.is_active === 0 || d.active === false),
    createdAt: asStr(d.created_at ?? d.published_at ?? d.updated_at),
  };
}
// The document a public path names: its canonical slug or one of its aliases.
export function findLegalDoc(docs: readonly ConsentDoc[], slug: string): ConsentDoc | undefined {
  const s = slug.trim().toLowerCase();
  return docs.find((d) => d.slug === s) ?? docs.find((d) => d.aliases.includes(s));
}
// GET a public legal endpoint in `lang`. A 422 legal_language_not_supported
// means our mapping is wrong: ask once more, quietly, for Uzbek.
async function legalGet(path: string, lang: LegalLang, query: Record<string, string> = {}): Promise<unknown> {
  const url = (l: string) => `${path}?${new URLSearchParams({ ...query, lang: l })}`;
  try {
    return await http(url(lang));
  } catch (e) {
    if (lang !== "uz" && e instanceof ApiError && e.status === 422 && errorCode(e) === LEGAL_LANG_REFUSED) return http(url("uz"));
    throw e;
  }
}
export function normConsentDocs(data: unknown, lang: LegalLang = "uz"): ConsentDoc[] {
  return listFrom(data, "items", "data", "consents", "documents", "results")
    .map((x) => normConsentDoc(x, lang))
    .filter((d) => d.id && d.slug);
}
// "1.10" > "1.9": compare the numeric segments.
export function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}
// Reading order: the offer (once "terms"), privacy, the platform rules (once
// "legal_disclaimer"), then any other slug alphabetically.
const CONSENT_ORDER = ["user_offer", "terms", "privacy", "platform_rules", "legal_disclaimer"];
// The documents a user must accept now: active only, the newest version per
// slug (tie → later created_at), in reading order (terms, privacy, disclaimer,
// then any other slug alphabetically).
export function currentConsents(docs: ConsentDoc[]): ConsentDoc[] {
  const best = new Map<string, ConsentDoc>();
  for (const d of docs) {
    if (!d.active) continue;
    const cur = best.get(d.slug);
    const c = cur ? cmpVersion(d.version, cur.version) : 1;
    if (!cur || c > 0 || (c === 0 && d.createdAt > cur.createdAt)) best.set(d.slug, d);
  }
  const rank = (s: string) => {
    const i = CONSENT_ORDER.indexOf(s);
    return i < 0 ? CONSENT_ORDER.length : i;
  };
  return [...best.values()].sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug));
}
// LEXGO_REALTIME_AND_LIGHT_API_FRONTEND.md: /legal/consents/me no longer
// carries the legal body (it was ~1.45MB); each row is a summary whose fields
// sit under `consent`, plus accepted / requires_reaccept / accepted_at /
// detail_url. Both shapes are read so an older backend still works.
export type MyConsentRow = {
  id: string;
  slug: string;
  version: string;
  title: string;
  accepted: boolean;
  requiresReaccept: boolean;
  acceptedAt: string;
  // Where the full text lives — the list must not be expected to hold it.
  detailUrl: string;
};
export async function listMyConsentRows(lang: LegalLang): Promise<MyConsentRow[]> {
  return asArr(await legalGet("/legal/consents/me", lang))
    .map((x) => {
      const d = asDict(x);
      const c = asDict(d.consent);
      const pick = (k: string) => (d[k] === undefined ? c[k] : d[k]);
      const id = asStr(pick("consent_id") ?? pick("id"));
      // Title in `lang`, read like any document's.
      const doc = normConsentDoc({ ...c, ...d, id }, lang);
      return {
        id,
        slug: asStr(pick("slug")),
        version: asStr(pick("version")),
        title: doc.title,
        accepted: pick("accepted") !== false,
        requiresReaccept: Boolean(pick("requires_reaccept")),
        acceptedAt: asStr(pick("accepted_at")),
        detailUrl: asStr(pick("detail_url")) || (id ? `/legal/consents/${id}` : ""),
      };
    })
    .filter((r) => !!r.id);
}
export async function listMyConsents(lang: LegalLang): Promise<AcceptedConsentRef[]> {
  // Accepted and not awaiting a re-accept: a new version of a document the
  // user signed once still has to be signed again.
  return (await listMyConsentRows(lang))
    .filter((r) => r.accepted && !r.requiresReaccept)
    .map(({ id, slug, version }) => ({ id, slug, version }));
}
export async function listLegalConsents(lang: LegalLang): Promise<ConsentDoc[]> {
  return normConsentDocs(await legalGet("/legal/consents", lang), lang);
}
// 2026-09-22 backend: the list above dropped body/body_json/content (lighter
// list/card payload) — this is the "open one document" endpoint that still
// has them, for LegalDocsFallback's client-side render of a single /legal/[slug].
export async function getLegalConsent(id: string, lang: LegalLang): Promise<ConsentDoc> {
  return normConsentDoc(await legalGet(`/legal/consents/${encodeURIComponent(id)}`, lang), lang);
}
// A document by canonical slug or footer alias (terms → user_offer,
// disclaimer / legal_disclaimer → platform_rules); the response names the
// canonical slug.
export async function getLegalConsentBySlug(slug: string, lang: LegalLang): Promise<ConsentDoc> {
  return normConsentDoc(await legalGet(`/legal/consents/by-slug/${encodeURIComponent(slug)}`, lang), lang);
}
// T0-18 admin: every document version (active or not) — needs users.manage.
export async function listAdminConsentDocs(lang: LegalLang = "uz"): Promise<ConsentDoc[]> {
  return normConsentDocs(await http(`/admin/legal/consents?lang=${lang}`), lang);
}
// Consents journal: who accepted which document/version, when, from which IP.
export type UserConsentRow = { id: string; userId: string; consentId: string; slug: string; version: string; acceptedAt: string; ip: string };
export async function listUserConsents(userId?: string): Promise<UserConsentRow[]> {
  const q = userId?.trim() ? `?user_id=${encodeURIComponent(userId.trim())}` : "";
  return listFrom(await http(`/admin/legal/user-consents${q}`), "items", "data").map((x) => {
    const d = asDict(x);
    return { id: asStr(d.id), userId: asStr(d.user_id), consentId: asStr(d.consent_id), slug: asStr(d.slug), version: asStr(d.version), acceptedAt: asStr(d.accepted_at), ip: asStr(d.ip_address ?? d.ip) };
  });
}
// Publish from the admin editor: every complete translation goes in one
// request as title_i18n / body_i18n (never title_json / body_json). A new
// document is POSTed; a new version of one is a PATCH with version_bump,
// which creates an immutable version and archives the one before it.
// `major` asks users to accept again.
export type ConsentI18n = { title_i18n: Record<string, string>; body_i18n: Record<string, string> };
export type ConsentDocInput = ConsentI18n & { slug: string; version: string; active: boolean; major: boolean };
export async function createConsentDoc(input: ConsentDocInput): Promise<ConsentDoc> {
  const body = JSON.stringify({
    slug: input.slug,
    version: input.version,
    title_i18n: input.title_i18n,
    body_i18n: input.body_i18n,
    acceptance_required: true,
    requires_reaccept: input.major,
    is_active: input.active,
  });
  return normConsentDoc(await http("/admin/legal/consents", { method: "POST", body }));
}
export type ConsentVersionInput = ConsentI18n & { major: boolean; active: boolean };
export async function createConsentVersion(id: string, input: ConsentVersionInput): Promise<ConsentDoc> {
  const body = JSON.stringify({
    version_bump: input.major ? "major" : "minor",
    title_i18n: input.title_i18n,
    body_i18n: input.body_i18n,
    requires_reaccept: input.major,
    is_active: input.active,
  });
  return normConsentDoc(await http(`/admin/legal/consents/${encodeURIComponent(id)}`, { method: "PATCH", body }));
}
// synced = the server has it (2xx, 409 or "already accepted"); retry = try
// again later (offline, token, rate limit, 5xx); failed = refused for good
// (other 4xx). `status` is the HTTP status (200 on success). Never throws.
export type ConsentAcceptOutcome = { outcome: "synced" | "retry" | "failed"; status: number };
export async function acceptLegalConsent(id: string, version: string): Promise<ConsentAcceptOutcome> {
  try {
    // {version} is harmless if the endpoint takes no body.
    await http(`/legal/consents/${encodeURIComponent(id)}/accept`, {
      method: "POST",
      body: JSON.stringify(version ? { version } : {}),
    });
    return { outcome: "synced", status: 200 };
  } catch (e) {
    // http() only throws a non-ApiError after a 2xx with a non-JSON body.
    if (!(e instanceof ApiError)) return { outcome: "synced", status: 200 };
    const s = e.status;
    if (s === 409 || /already|allaqachon|уже/i.test(e.detail || "")) return { outcome: "synced", status: s };
    if (s === 0 || s === 401 || s === 408 || s === 425 || s === 429 || s >= 500) return { outcome: "retry", status: s };
    return { outcome: "failed", status: s };
  }
}

// ── Tezkor Advokat (urgent advocate) ──────────────────────────────
// LEXGO_URGENT_ADVOKAT_FRONTEND_UPDATE.md (2026-09-26), the professional
// flow. One module holding four services: a video consultation, a chat
// consultation and the two "second opinion" flows (one advocate, or a
// scheduled panel of several). All four land in the same call-center pool; an
// operator claims a request, picks the advocates for a panel, opens the
// 30-minute LiveKit meeting and writes the result.
//
// The shapes below were read off production rather than transcribed from the
// MD, because every endpoint in the module answers with ONE record shape —
// create, the client's own list, the call-center list, detail, claim,
// assign-group, status, complete and cancel alike. The people come back as
// nested user objects (`client`, `assigned_lawyer`, `claimed_by`, `operator`,
// `group_lawyers`); everything else lives under `payload`, whose keys grow as
// the record moves through its lifecycle.
export type UrgentServiceVariant = { channel: "video" | "chat" | string; price: number; pricePerLawyer: number; meetingMinutes: number };
export type UrgentService = {
  key: string;
  title: string;
  delivery: string;
  price: number;
  meetingMinutes: number;
  supportsChat: boolean;
  supportsFiles: boolean;
  supportsVoice: boolean;
  variants: UrgentServiceVariant[];
  requiresPriorPurchase: boolean;
  lawyerCountMin: number;
  lawyerCountMax: number;
  // "ordinary" | "express" | "traffic_accident" — the catalog's own word for
  // which kind of consultation this is, and whether it rings an advocate
  // straight away instead of queueing in the call-center pool.
  variant: string;
  immediateCall: boolean;
};
// The catalog groups services the client should see as one choice: the two
// "second opinion" kinds are one box with a single-or-panel switch inside,
// not two cards side by side (backend 2026-09-28).
export type UrgentGroup = { key: string; title: string; items: string[] };
export type UrgentCatalog = {
  title: string;
  meetingDefaultMinutes: number;
  freeExtensionOnceMinutes: number;
  paidExtensionPricePerMinute: number;
  services: UrgentService[];
  groups: UrgentGroup[];
};
function normUrgentService(v: unknown): UrgentService {
  const d = asDict(v);
  const variants = asArr(d.variants).map((x) => {
    const w = asDict(x);
    return {
      channel: asStr(w.channel),
      price: uzs(w, "price"),
      pricePerLawyer: uzs(w, "price_per_lawyer"),
      meetingMinutes: asNum(w.meeting_minutes),
    };
  });
  return {
    key: asStr(d.key),
    title: asStr(d.title),
    delivery: asStr(d.delivery),
    price: uzs(d, "price"),
    meetingMinutes: asNum(d.meeting_minutes),
    // A service with no explicit flag still carries the module-wide ones: the
    // catalog only spells them out on the two consultation services.
    supportsChat: d.supports_chat !== false,
    supportsFiles: d.supports_files !== false,
    supportsVoice: d.supports_voice !== false,
    variants,
    requiresPriorPurchase: Boolean(d.requires_prior_lexgo_purchase),
    lawyerCountMin: asNum(d.lawyer_count_min, 2),
    lawyerCountMax: asNum(d.lawyer_count_max, 7),
    variant: asStr(d.variant),
    immediateCall: Boolean(d.immediate_call),
  };
}
export async function getUrgentCatalog(): Promise<UrgentCatalog> {
  const d = asDict(await http("/urgent-advokat/catalog"));
  return {
    title: asStr(d.title),
    meetingDefaultMinutes: asNum(d.meeting_default_minutes, 30),
    freeExtensionOnceMinutes: asNum(d.free_extension_once_minutes, 3),
    paidExtensionPricePerMinute: uzs(d, "paid_extension_price_per_minute"),
    services: listFrom(d, "services", "items", "data").map(normUrgentService),
    groups: asArr(d.groups).map((x) => {
      const g = asDict(x);
      return {
        key: asStr(g.key),
        title: asStr(g.title),
        items: asArr(g.items).map((y) => asStr(y)).filter(Boolean),
      };
    }).filter((g) => g.key && g.items.length),
  };
}
// Price of one configuration: a service either has a flat price or per-channel
// variants, and the group one is priced per advocate.
export function urgentPrice(s: UrgentService | undefined, channel: string, lawyerCount = 1): number {
  if (!s) return 0;
  const v = s.variants.find((x) => x.channel === channel) ?? s.variants[0];
  if (!v) return s.price;
  return v.pricePerLawyer ? v.pricePerLawyer * Math.max(1, lawyerCount) : v.price;
}
export function urgentMinutes(s: UrgentService | undefined, channel: string): number {
  if (!s) return 0;
  const v = s.variants.find((x) => x.channel === channel);
  return v ? v.meetingMinutes : s.meetingMinutes;
}
// Which channels a service can be ordered on: the variants when it has them,
// otherwise the single channel its own shape implies.
export function urgentChannels(s: UrgentService | undefined): string[] {
  if (!s) return [];
  if (s.variants.length) return s.variants.map((v) => v.channel).filter(Boolean);
  return [s.meetingMinutes > 0 ? "video" : "chat"];
}

// ── The record ────────────────────────────────────────────────────
export type UrgentPerson = { id: string; name: string; phone: string; role: string; lexgoId: string; phoneVisible?: boolean | null; phoneHiddenReason?: string };
function normPerson(v: unknown): UrgentPerson | null {
  const d = asDict(v);
  const id = asStr(d.id ?? d.user_id);
  if (!id) return null;
  const gate = phoneGateOf([d]);
  return { id, name: personName(asStr(d.name)), phone: gatedPhone(gate, d.phone), role: asStr(d.role), lexgoId: asStr(d.lexgo_id), phoneVisible: gate.visible, phoneHiddenReason: gate.reason };
}
function normPeople(v: unknown): UrgentPerson[] {
  return asArr(v).map(normPerson).filter((x): x is UrgentPerson => x !== null);
}
// payload.status_history — every move the record has made, oldest first.
export type UrgentStatusChange = { from: string; to: string; byUserId: string; at: string };
// payload.files / payload.voice_messages. The backend standardised this on
// 2026-09-26 and now always answers the full shape (id, name, url, size,
// content_type, uploaded_at, and duration_seconds on a voice note) — verified
// by round-tripping one of each through POST /urgent-advokat/requests. The
// older spellings are still read so a record written before that keeps
// rendering.
export type UrgentAttachment = {
  id: string;
  name: string;
  url: string;
  size: number;
  contentType: string;
  uploadedAt: string;
  durationSeconds: number;
};
function normUrgentAttachment(v: unknown): UrgentAttachment | null {
  if (typeof v === "string") {
    return v ? { id: "", name: v.split("/").pop() || v, url: absUrl(v), size: 0, contentType: "", uploadedAt: "", durationSeconds: 0 } : null;
  }
  const d = asDict(v);
  const url = asStr(d.url ?? d.file_url ?? d.download_url ?? d.path);
  const name = asStr(d.name ?? d.file_name ?? d.filename ?? d.title) || (url ? url.split("/").pop() || url : "");
  if (!url && !name) return null;
  return {
    id: asStr(d.id),
    name,
    url: url ? absUrl(url) : "",
    size: asNum(d.size ?? d.file_size),
    contentType: asStr(d.content_type ?? d.mime_type),
    uploadedAt: asStr(d.uploaded_at ?? d.created_at),
    durationSeconds: asNum(d.duration_seconds ?? d.duration),
  };
}
// What POST /urgent-advokat/requests accepts for each array.
export type UrgentAttachmentInput = {
  name: string;
  url: string;
  size?: number;
  contentType?: string;
  durationSeconds?: number;
};
function attachmentBody(a: UrgentAttachmentInput, voice: boolean): Record<string, unknown> {
  const o: Record<string, unknown> = { name: a.name, url: a.url };
  if (a.size !== undefined) o.size = a.size;
  if (a.contentType) o.content_type = a.contentType;
  if (voice && a.durationSeconds !== undefined) o.duration_seconds = a.durationSeconds;
  return o;
}
// payload.second_opinion_eligible_sources — the earlier Tezkor Himoya services that
// unlocked a second opinion for this client (LEXGO_FRONTEND_SECOND_OPINION_
// PLAN_UPDATE.md). Staff-facing: "Frontend clientga bu listni ko'rsatishi
// shart emas. Admin/callcenter detailda ko'rsatish mumkin."
export type UrgentEligibleSource = { type: string; id: string; status: string; title: string; serviceKind: string; createdAt: string };
// The 15-minute window that opens when the work is completed. Urgent records
// carry it as a nested object; a document request spells the same three
// things out flat (rating_deadline_at / rating_available / rating_submitted)
// — see normDocRating, which reads either.
// LEXGO_RATING_COMPLAINT_WINDOW_2026-09-29.md: the window is a hard 15
// minutes and the backend owns it. `remainingSeconds` is its own count,
// which is what the timer is seeded from rather than the client clock;
// `closedReason` is expired | submitted | not_ready.
export type UrgentRating = {
  deadlineAt: string;
  available: boolean;
  submitted: boolean;
  value: number;
  remainingSeconds: number;
  closedReason: string;
};
export type UrgentRequest = {
  id: string;
  // Human-readable id the client and the advocate quote at each other
  // ("LGT-20260928-C3A5DD71"); the UUID stays internal.
  workId: string;
  serviceKind: string;
  serviceTitle: string;
  channel: string;
  status: string;
  source: string;
  region: string;
  need: string;
  directions: string[];
  // The picked branch of the direction tree, root first.
  directionPath: DirectionStep[];
  // true while the client answered "Bilmayman" and an operator still has to
  // classify the request.
  directionUnknown: boolean;
  lawyerCount: number;
  amount: number;
  currency: string;
  meetingMinutes: number;
  // People, as the record nests them.
  client: UrgentPerson | null;
  assignedLawyer: UrgentPerson | null;
  claimedBy: UrgentPerson | null;
  operator: UrgentPerson | null;
  groupLawyers: UrgentPerson[];
  // Flat ids, for the places that only have an id to compare against (a queue
  // row, the current session).
  clientUserId: string;
  clientName: string;
  clientPhone: string;
  clientPhoneVisible: boolean | null;
  clientPhoneHiddenReason: string;
  assignedLawyerUserId: string;
  assignedLawyerName: string;
  claimedByUserId: string;
  operatorUserId: string;
  groupLawyerUserIds: string[];
  // Where it can go from here, straight from lifecycle.next_statuses — the
  // authority on which status an operator may set. Empty on a final status,
  // which is exactly what disables the control.
  nextStatuses: string[];
  activeStatuses: string[];
  finalStatuses: string[];
  statusHistory: UrgentStatusChange[];
  files: UrgentAttachment[];
  voiceMessages: UrgentAttachment[];
  eligibleSources: UrgentEligibleSource[];
  scheduledAt: string;
  meetingNote: string;
  secureChatRoomId: string;
  callId: string;
  note: string;
  // Result, once completed.
  resultSummary: string;
  resultFiles: UrgentAttachment[];
  nextAction: string;
  completedAt: string;
  // Reason, once cancelled.
  cancelReason: string;
  cancelledAt: string;
  slaBreached: boolean;
  callStatus: string;
  callChannel: string;
  rating: UrgentRating;
  // How the request is routed: "on_duty_pool" for the express and traffic
  // kinds, which go straight to whoever is on duty.
  assignmentMode: string;
  immediateCall: boolean;
  // Per-viewer permission the backend computes on the assigned/detail
  // endpoints: canManage is the staff/operator view (claim, assign, complete),
  // canView alone is the read-only participant view an assigned external
  // advocate gets. Absent on the older list endpoints, where they default to
  // the conservative pair.
  canManage: boolean;
  canView: boolean;
  viaOperator: boolean;
  createdAt: string;
  updatedAt: string;
};
export const URGENT_OPERATOR_SOURCES = new Set(["callcenter_assist", "support_assist", "support", "support_ticket", "operator", "callcenter", "call_center"]);
export function urgentViaOperator(v: unknown): boolean {
  const d = asDict(v);
  if ([d.source, d.created_via].some((s) => URGENT_OPERATOR_SOURCES.has(asStr(s).trim().toLowerCase()))) return true;
  return Boolean(asStr(d.support_ticket_id).trim() || asStr(d.created_by_operator_user_id).trim());
}
function normUrgentRequest(v: unknown): UrgentRequest {
  const d = asDict(v);
  // Everything interesting hangs off `payload`; the few fields the record also
  // repeats at the top level (id, status, service_kind, title, price) are
  // preferred there. Reading both keeps one normalizer for every endpoint.
  const p = asDict(d.payload);
  const pick = (k: string) => (d[k] === undefined || d[k] === null ? p[k] : d[k]);
  const lc = asDict(d.lifecycle);
  const client = normPerson(d.client);
  const assigned = normPerson(d.assigned_lawyer);
  const claimed = normPerson(d.claimed_by);
  const operator = normPerson(d.operator);
  const group = normPeople(d.group_lawyers);
  const groupIds = asArr(p.group_lawyer_user_ids ?? p.lawyer_user_ids).map((x) => asStr(x)).filter(Boolean);
  const strs = (x: unknown) => asArr(x).map((y) => asStr(y)).filter(Boolean);
  const phoneGate = phoneGateOf([d.client, p.client, d, p], [d, p]);
  return {
    id: asStr(pick("id") ?? pick("record_id")),
    workId: asStr(pick("work_id")),
    serviceKind: asStr(pick("service_kind")),
    serviceTitle: asStr(pick("title") ?? pick("service_title")),
    channel: asStr(pick("channel")),
    status: asStr(pick("status")),
    source: asStr(pick("source")),
    region: asStr(pick("region")),
    need: asStr(pick("need") ?? pick("description")),
    // Since the direction tree (backend ea4f3b9) a record also carries
    // direction_path [{key,title}]; its titles stand in when the old flat
    // list is absent, so every screen that prints directions keeps working.
    directions: strs(pick("directions")).length ? strs(pick("directions")) : normDirectionPath(pick("direction_path")).map((x) => x.title || x.key),
    directionPath: normDirectionPath(pick("direction_path")),
    directionUnknown: pick("direction_unknown") === true || pick("direction_needs_classification") === true,
    // The client's asked-for panel size comes back as `requested_lawyer_count`;
    // `lawyer_count` is only the request BODY's key and the record never
    // echoes it, so reading that alone left every panel showing "0 advocates".
    lawyerCount: asNum(pick("requested_lawyer_count") ?? pick("lawyer_count")),
    amount: uzs({ amount: pick("price") ?? pick("amount") }, "amount"),
    currency: asStr(pick("currency"), "UZS"),
    meetingMinutes: asNum(pick("meeting_minutes")),
    client,
    assignedLawyer: assigned,
    claimedBy: claimed,
    operator,
    groupLawyers: group,
    clientUserId: client?.id || asStr(pick("client_user_id")),
    clientName: client?.name || asStr(pick("client_name")),
    clientPhone: gatedPhone(phoneGate, client?.phone, pick("client_phone")),
    clientPhoneVisible: phoneGate.visible,
    clientPhoneHiddenReason: phoneGate.reason,
    assignedLawyerUserId: assigned?.id || asStr(pick("assigned_lawyer_user_id")),
    assignedLawyerName: assigned?.name || asStr(pick("assigned_lawyer_name")),
    claimedByUserId: claimed?.id || asStr(pick("claimed_by_user_id")),
    operatorUserId: operator?.id || asStr(pick("operator_user_id")),
    groupLawyerUserIds: groupIds.length ? groupIds : group.map((g) => g.id),
    nextStatuses: strs(lc.next_statuses),
    activeStatuses: strs(lc.active_statuses),
    finalStatuses: strs(lc.final_statuses),
    statusHistory: asArr(p.status_history).map((x) => {
      const h = asDict(x);
      return { from: asStr(h.from), to: asStr(h.to), byUserId: asStr(h.changed_by_user_id), at: asStr(h.changed_at) };
    }),
    files: asArr(p.files).map(normUrgentAttachment).filter((x): x is UrgentAttachment => x !== null),
    voiceMessages: asArr(p.voice_messages).map(normUrgentAttachment).filter((x): x is UrgentAttachment => x !== null),
    eligibleSources: asArr(p.second_opinion_eligible_sources).map((x) => {
      const s = asDict(x);
      return {
        type: asStr(s.type),
        id: asStr(s.id),
        status: asStr(s.status),
        // The document or service this second-opinion request may be raised
        // from — a catalogue title, so it carries the same import leftovers.
        // The row falls back to serviceKind/type, so a blanked UUID is safe.
        title: cleanDocTitle(asStr(s.title ?? s.service_title ?? s.document_type)),
        serviceKind: asStr(s.service_kind ?? s.document_type),
        createdAt: asStr(s.created_at),
      };
    }),
    scheduledAt: asStr(pick("scheduled_at")),
    meetingNote: asStr(p.meeting_note ?? p.note),
    secureChatRoomId: asStr(pick("secure_chat_room_id") ?? pick("room_id")),
    callId: asStr(p.meeting_call_id ?? pick("call_id")),
    note: asStr(p.status_note ?? p.note),
    resultSummary: asStr(p.result_summary ?? p.summary),
    resultFiles: asArr(p.result_files).map(normUrgentAttachment).filter((x): x is UrgentAttachment => x !== null),
    nextAction: asStr(p.next_action),
    completedAt: asStr(p.completed_at),
    cancelReason: asStr(p.cancel_reason),
    cancelledAt: asStr(p.cancelled_at),
    slaBreached: Boolean(pick("sla_breached")),
    // "calling" while the on-duty advocate's phone is still ringing, then the
    // call's own state. Distinct from `status`, which is the request's.
    callStatus: asStr(p.call_status),
    // "audio" on the express and YTX flows even though the service is sold as
    // a video consultation — the honest label for the row.
    callChannel: asStr(p.call_channel),
    rating: normRating(d.rating, d),
    // "callcenter_pool" for the queued kinds, "direct_on_duty_call" for
  // express and YTX — verified live. Never "on_duty_pool", which an earlier
  // reading of the MD assumed.
  assignmentMode: asStr(p.assignment_mode),
    immediateCall: Boolean(p.immediate_call),
    canManage: d.can_manage === true,
    // A record that came back at all is one this viewer may see; the flag is
    // only authoritative where the backend sends it.
    canView: d.can_view === undefined ? true : d.can_view === true,
    viaOperator: urgentViaOperator(d) || urgentViaOperator(p),
    createdAt: asStr(pick("created_at")),
    updatedAt: asStr(pick("updated_at")),
  };
}

// Urgent sends { rating: { deadline_at, available, submitted, value } };
// a document request sends rating_deadline_at / rating_available /
// rating_submitted / rating alongside each other. Same three facts either way.
function normRating(nested: unknown, flat: Dict): UrgentRating {
  const n = asDict(nested);
  const has = n.deadline_at !== undefined || n.available !== undefined || n.submitted !== undefined;
  if (has) {
    const v = n.value;
    return {
      deadlineAt: asStr(n.deadline_at),
      available: Boolean(n.available),
      submitted: Boolean(n.submitted),
      remainingSeconds: asNum(n.remaining_seconds),
      closedReason: asStr(n.closed_reason),
      // The submitted rating comes back as the whole review record, not a
      // number, once it exists.
      value: typeof v === "number" ? v : asNum(asDict(v).rating),
    };
  }
  return {
    deadlineAt: asStr(flat.rating_deadline_at),
    available: Boolean(flat.rating_available),
    submitted: Boolean(flat.rating_submitted),
    remainingSeconds: asNum(flat.rating_remaining_seconds),
    closedReason: asStr(flat.rating_closed_reason),
    value: typeof flat.rating === "number" ? (flat.rating as number) : asNum(asDict(flat.rating).rating),
  };
}
// True while the client may still rate, and therefore complain.
//
// The 2026-09-29 MD is explicit that the frontend must not decide this for
// itself — "Frontend o'zi vaqt hisoblab qaror qilmasin. Backend qaytargan
// `rating` obyektiga qaraydi" — and gives the test verbatim:
//   available === true && submitted === false
// The old version also compared deadline_at against the browser's clock,
// which on a device a few minutes fast closed the window early and on a slow
// one offered a send the backend answers 409 to. The deadline is still read,
// but only to draw the countdown.
export function ratingOpen(r: UrgentRating | undefined): boolean {
  return !!r && r.available === true && r.submitted === false;
}

export type UrgentRequestInput = {
  serviceKind: string;
  channel: string;
  need: string;
  region?: string;
  directions?: string[];
  // Root-to-leaf keys of GET /urgent-advokat/directions (required since
  // backend ea4f3b9; see lib/services/urgentDirections.ts).
  directionPath?: string[];
  lawyerCount?: number;
  files?: UrgentAttachmentInput[];
  voiceMessages?: UrgentAttachmentInput[];
  // Spend one of the plan's own consultations (video_consultation by video
  // only); requestId is unique per request and repeated on a retry.
  subscription?: { requestId: string };
};
// What comes back from POST /urgent-advokat/requests. For the ordinary
// kinds this is just the record; for express and YTX the backend has already
// found an on-duty advocate and opened an audio call, and `call` is the
// session to join right now.
export type UrgentCreated = {
  request: UrgentRequest;
  // true only when the backend opened a call as part of creating the record.
  immediateCall: boolean;
  // "audio" on the express and traffic kinds, even though the service is
  // named "videokonsultatsiya" — the backend opens an audio session.
  callType: string;
  // Production sends "direct_on_duty_call" here, NOT the "on_duty_pool" this
  // file used to assume. Read rather than compared against a guess.
  assignmentMode: string;
  call: CallSession | null;
  // A ready-to-show Uzbek sentence the backend supplies for this case.
  message: string;
};
export async function createUrgentRequest(input: UrgentRequestInput): Promise<UrgentCreated> {
  const body: Record<string, unknown> = {
    service_kind: input.serviceKind,
    channel: input.channel,
    need: input.need,
    // Both arrays travel even when empty. There is no client-facing upload
    // route yet (/workspace/files/upload is advocates and lawyers only, 403
    // for a client), so nothing populates them from this app today — the
    // shape is wired so it works the moment one ships.
    files: (input.files ?? []).map((a) => attachmentBody(a, false)),
    voice_messages: (input.voiceMessages ?? []).map((a) => attachmentBody(a, true)),
  };
  if (input.region) body.region = input.region;
  if (input.directions?.length) body.directions = input.directions;
  if (input.directionPath?.length) body.direction_path = input.directionPath;
  if (input.lawyerCount) body.lawyer_count = input.lawyerCount;
  if (input.subscription) {
    body.use_subscription = true;
    body.request_id = input.subscription.requestId;
  }
  const d = asDict(await http("/urgent-advokat/requests", { method: "POST", body: JSON.stringify(body) }));
  // The response carries the record at the top level AND repeats it under
  // `urgent_request`; either root normalizes, so the top level is used and
  // the duplicate is the fallback.
  const request = normUrgentRequest(d.urgent_request && !d.id ? d.urgent_request : d);
  const call = d.call_session ? normCall(d.call_session) : null;
  return {
    request,
    // Trusted from either root, and from the payload where it is mirrored.
    immediateCall: d.immediate_call === true || request.immediateCall,
    callType: asStr(d.call_type) || (call ? call.callType : ""),
    assignmentMode: asStr(d.assignment_mode) || request.assignmentMode,
    call,
    message: asStr(d.message),
  };
}
// The refusal body, wherever the backend chose to put it. `ApiError.code`
// is read out of `detail.code`, but the 2026-09-28 update documents the
// refusal as a FLAT `{"code": "..."}` — so a check on `e.code` alone would
// miss it and the client would see a bare error instead of the modal that
// explains what to do. Both are read, plus the human message as a last
// resort, and the payload is walked once for whichever shape arrived.
function refusalCode(e: ApiError): string {
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  return [e.code, asStr(d.code), asStr(e.data.code), e.detail || ""].filter(Boolean).join(" ");
}
// Since 2026-09-28 the rule is per service, not per category:
// `second_opinion_single` is open to everyone and only
// `second_opinion_group` — the advocate panel — is gated. The 2026-09-26
// backend had already tightened the test (a paid payment is no longer enough)
// and renamed the code from `previous_lexgo_purchase_required` to
// `previous_lexgo_advokat_service_required`. Both spellings are matched: a
// frontend that only knew the old one showed a generic error for the new
// refusal, which is the whole thing the client needs explained.
export function isPriorPurchaseRequired(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 402) return false;
  return /previous_lexgo_(purchase|advokat_service)_required/i.test(refusalCode(e));
}
// The service kinds the refusal itself names as ways to qualify, so the
// modal's suggestions track the backend instead of a hardcoded list. Read
// from `detail.eligible_service_examples` or the flat spelling, to match.
export function priorServiceExamples(e: unknown): string[] {
  if (!(e instanceof ApiError)) return [];
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  const from = asArr(d.eligible_service_examples).length ? d.eligible_service_examples : e.data.eligible_service_examples;
  return asArr(from).map((x) => asStr(x)).filter(Boolean);
}
// The client's own requests. This list already comes back in the full detail
// shape, which is what the client screen reads its detail view out of: there
// is no GET /urgent-advokat/requests/{id} (404), and the call-center detail
// endpoint answers 403 for a client even on their own record.
export async function listMyUrgentRequests(): Promise<UrgentRequest[]> {
  return listFrom(await http("/urgent-advokat/requests/me"), "items", "data", "requests").map(normUrgentRequest);
}

// ── Advocate / lawyer side (backend 273953a, 2026-09-26) ──────────
// Until this shipped an assigned advocate had no way to read the request they
// had been invited to — /urgent-advokat/requests/me is the CLIENT's list and
// answers [] for staff, and the call-center detail is 403 for anyone outside
// it. These two are what the advocate cabinet's "my Tezkor cases" is built on.
export type UrgentAssignedFilter = { status?: string; serviceKind?: string };
export async function listAssignedUrgentRequests(f?: UrgentAssignedFilter): Promise<UrgentRequest[]> {
  const qs = new URLSearchParams();
  if (f?.status) qs.set("status", f.status);
  if (f?.serviceKind) qs.set("service_kind", f.serviceKind);
  const q = qs.toString();
  return listFrom(await http("/urgent-advokat/requests/assigned" + (q ? "?" + q : "")), "items", "data", "requests").map(normUrgentRequest);
}
// One record, for anyone who is a participant in it — the client who opened
// it, the operator, and every assigned advocate. An external advocate gets the
// record with the client's phone withheld, which is why nothing here assumes
// clientPhone is present.
export async function getUrgentRequest(id: string): Promise<UrgentRequest> {
  return normUrgentRequest(await http("/urgent-advokat/requests/" + encodeURIComponent(id)));
}

// ── Call-center side ──────────────────────────────────────────────
export type UrgentFilter = { status?: string; serviceKind?: string; channel?: string };
export async function listCcUrgentRequests(f?: UrgentFilter): Promise<UrgentRequest[]> {
  const qs = new URLSearchParams();
  if (f?.status) qs.set("status", f.status);
  if (f?.serviceKind) qs.set("service_kind", f.serviceKind);
  if (f?.channel) qs.set("channel", f.channel);
  const q = qs.toString();
  const url = "/call-center/urgent-advokat/requests" + (q ? "?" + q : "");
  return listFrom(await http(url), "items", "data", "requests").map(normUrgentRequest);
}
const ccUrgent = (id: string, tail = "") => "/call-center/urgent-advokat/requests/" + encodeURIComponent(id) + tail;
// The full record: the client, whoever claimed it, the panel, the files and
// voice notes the client attached, and its whole status history.
export async function getCcUrgentRequest(id: string): Promise<UrgentRequest> {
  return normUrgentRequest(await http(ccUrgent(id)));
}
// Claiming opens the private secure chat and notifies the client; the room id
// comes back in the response so the operator can jump straight into it.
export async function claimUrgentRequest(id: string): Promise<UrgentRequest> {
  return normUrgentRequest(await http(ccUrgent(id, "/claim"), { method: "POST", body: "{}" }));
}

// ── Candidate advocates ───────────────────────────────────────────
// Ranked by the backend (`score`), with the reasons it used. directionMatch
// false means the advocate does not cover the request's practice area — those
// belong last, behind a warning, because assigning one is refused unless the
// operator deliberately overrides it.
export type UrgentCandidate = {
  userId: string;
  name: string;
  role: string;
  sellerType: string;
  isCallcenterMember: boolean;
  isExternalSeller: boolean;
  region: string;
  district: string;
  specializations: string[];
  languages: string[];
  rating: number;
  reviewsCount: number;
  totalCases: number;
  winsCount: number;
  successRate: number;
  experienceYears: number;
  workload: number;
  directionMatch: boolean;
  score: number;
  reasons: string[];
};
function normUrgentCandidate(v: unknown): UrgentCandidate {
  const d = asDict(v);
  const u = asDict(d.user);
  const strs = (x: unknown) => asArr(x).map((y) => asStr(y)).filter(Boolean);
  return {
    userId: asStr(d.lawyer_user_id ?? u.id),
    name: personName(asStr(d.name ?? u.name)) || asStr(u.phone),
    role: asStr(d.role ?? u.role),
    sellerType: asStr(d.seller_type),
    isCallcenterMember: Boolean(d.is_callcenter_member),
    isExternalSeller: Boolean(d.is_external_seller),
    region: asStr(d.region),
    district: asStr(d.district),
    specializations: strs(d.specializations),
    languages: strs(d.languages),
    rating: asNum(d.rating),
    reviewsCount: asNum(d.reviews_count),
    totalCases: asNum(d.total_cases),
    winsCount: asNum(d.wins_count),
    successRate: asNum(d.success_rate),
    // Three experience fields come back; most specific first.
    experienceYears: asNum(d.lawyer_experience_years) || asNum(d.experience_years) || asNum(d.total_experience_years),
    workload: asNum(d.workload),
    directionMatch: d.direction_match !== false,
    score: asNum(d.score),
    reasons: strs(d.reasons),
  };
}
// Best fits for one request, already filtered by its own directions.
export async function listUrgentCandidates(
  id: string,
  opts?: { includeExternal?: boolean; includeCallcenter?: boolean; limit?: number },
): Promise<UrgentCandidate[]> {
  const qs = new URLSearchParams();
  if (opts?.includeExternal !== undefined) qs.set("include_external", String(opts.includeExternal));
  if (opts?.includeCallcenter !== undefined) qs.set("include_callcenter", String(opts.includeCallcenter));
  qs.set("limit", String(opts?.limit ?? 50));
  return listFrom(await http(ccUrgent(id, "/candidates?" + qs.toString())), "items", "data").map(normUrgentCandidate);
}
// The same ranking without a request behind it, for an operator searching by
// practice area and region directly.
export async function searchUrgentCandidates(params: { directions?: string[]; region?: string; limit?: number; includeExternal?: boolean; includeCallcenter?: boolean }): Promise<UrgentCandidate[]> {
  const qs = new URLSearchParams();
  if (params.directions?.length) qs.set("directions", params.directions.join(","));
  if (params.region) qs.set("region", params.region);
  if (params.limit) qs.set("limit", String(params.limit));
  // The wide search was the only one that could not reach outside advocates or
  // the duty desk, although the endpoint accepts both flags.
  if (params.includeExternal) qs.set("include_external", "true");
  if (params.includeCallcenter) qs.set("include_callcenter", "true");
  const q = qs.toString();
  return listFrom(await http("/call-center/urgent-advokat/candidates" + (q ? "?" + q : "")), "items", "data").map(normUrgentCandidate);
}

// ── Group assignment ──────────────────────────────────────────────
// second_opinion_group only. The backend insists the panel is exactly the size
// the client asked for and that every advocate covers one of the request's
// directions; either can be waived, but only deliberately — see
// urgentAssignRefusal, which is what turns a 422 into a specific offer to
// override rather than a dead end.
export type UrgentGroupInput = {
  lawyerUserIds: string[];
  scheduledAt?: string;
  note?: string;
  allowCountOverride?: boolean;
  allowDirectionMismatch?: boolean;
};
export async function assignUrgentGroup(id: string, input: UrgentGroupInput): Promise<UrgentRequest> {
  const body: Record<string, unknown> = { lawyer_user_ids: input.lawyerUserIds };
  // Optional: with a time the record becomes `scheduled`, without it
  // `in_progress` — verified both ways against production.
  if (input.scheduledAt) body.scheduled_at = input.scheduledAt;
  if (input.note) body.note = input.note;
  if (input.allowCountOverride) body.allow_count_override = true;
  if (input.allowDirectionMismatch) body.allow_direction_mismatch = true;
  return normUrgentRequest(await http(ccUrgent(id, "/assign-group"), { method: "POST", body: JSON.stringify(body) }));
}
// What the backend refused, and whether an override can clear it.
//
// Three different 422s, and only two of them are waivable. A panel smaller
// than the service allows ("lawyer_count_below_minimum", structured since
// backend 273953a) is a plain validation error: no override exists and the
// operator has to pick more advocates. The other two — a panel that is not
// the size the client asked for, and an advocate who does not cover the
// request's practice area — are deliberate choices the operator may make.
export type UrgentAssignRefusal =
  | { kind: "count"; overridable: true; requested: number; selected: number; message: string }
  | { kind: "direction"; overridable: true; userIds: string[]; message: string }
  | { kind: "minimum"; overridable: false; minimum: number; selected: number; message: string }
  | null;
export function urgentAssignRefusal(e: unknown): UrgentAssignRefusal {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  const message = asStr(d.message) || errDetail(e);
  if (e.code === "lawyer_count_below_minimum") {
    return { kind: "minimum", overridable: false, minimum: asNum(d.minimum_lawyer_count, 2), selected: asNum(d.selected_lawyer_count), message };
  }
  if (e.code === "lawyer_count_mismatch") {
    return { kind: "count", overridable: true, requested: asNum(d.requested_lawyer_count), selected: asNum(d.selected_lawyer_count), message };
  }
  if (e.code === "lawyer_direction_mismatch") {
    return { kind: "direction", overridable: true, userIds: asArr(d.items).map((x) => asStr(asDict(x).lawyer_user_id)).filter(Boolean), message };
  }
  return null;
}

// Hand a claimed request to a different advocate (backend 2026-09-28).
// Verified against production: the record keeps its status and both
// assigned_lawyer and claimed_by become the target, with transfer_history and
// transferred_at added to the payload. Everyone involved gets
// urgent_advokat.transferred on /ws/users/me.
export async function transferUrgentRequest(
  id: string,
  input: { targetLawyerUserId: string; reason?: string },
): Promise<UrgentRequest> {
  return normUrgentRequest(
    await http(ccUrgent(id, "/transfer"), {
      method: "POST",
      body: JSON.stringify({ target_lawyer_user_id: input.targetLawyerUserId, reason: input.reason || "" }),
    }),
  );
}

// ── 9. Rating ─────────────────────────────────────────────────────
// The client rates the work inside the 15 minutes after it is completed.
// Answers 409 "Faqat yakunlangan ish baholanadi" before completion and 409
// "Bu ish baholangan" on a second attempt — both verified.
// "Group chatni mijoz yakunlay olmaydi. Faqat groupdagi advokat/operator
// yakunlaydi" — the backend enforces it with a 403, so the button is hidden
// for a client rather than the refusal being explained after the fact.
// Completing flips the request to `completed`, marks the room `completed`,
// makes further sends 409, and opens the client's 15-minute rating window.
// Probed live: the route exists and is POST-only.
export async function completeUrgentChat(recordId: string, summary = ""): Promise<void> {
  await http(`/urgent-advokat/requests/${encodeURIComponent(recordId)}/chat/complete`, {
    method: "POST",
    body: JSON.stringify({ summary }),
  });
}
// LEXGO_FRONTEND_CLIENT_WORKS_QUALITY_EDITOR_2026-09-29.md §4: the rating
// body carries an optional `complaint`, and a rating of 1 or 2 makes the
// backend open a quality complaint of its own and name it in the response.
// That is the ONE place a complaint can be tied to the work it is about —
// POST /complaints has no field for a document request or an urgent record
// (verified: a complaint created there comes back with document_request_id
// and lawyer_request_id both null), so a complaint that travels with the
// rating is the one an operator can actually act on.
//
// The extra key was probed against production on a record whose window had
// closed: the answer was 409 "baholash oynasi ochilmagan", not a 422 naming
// the field, so it passes validation on the live build.
export type QualityComplaint = {
  id: string;
  workId: string;
  type: string;
  status: string;
  statusLabel: string;
  detailUrl: string;
};
function normQualityComplaint(v: unknown): QualityComplaint | null {
  const d = asDict(v);
  const id = asStr(d.id);
  const workId = asStr(d.work_id);
  if (!id && !workId) return null;
  return {
    id,
    workId,
    type: asStr(d.type, "quality_complaint"),
    status: asStr(d.status, "new"),
    statusLabel: asStr(d.status_label),
    detailUrl: asStr(d.detail_url),
  };
}
// Both raters answer the same way: null when the send opened no complaint,
// which is every rating of 3 and up and every rating sent without one.
function ratingBody(rating: number, comment: string, complaint: string): string {
  const body: Record<string, unknown> = { rating, comment };
  if (complaint.trim()) body.complaint = complaint.trim();
  return JSON.stringify(body);
}
export async function rateUrgentRequest(id: string, rating: number, comment = "", complaint = ""): Promise<QualityComplaint | null> {
  const d = asDict(await http(`/urgent-advokat/requests/${encodeURIComponent(id)}/rating`, {
    method: "POST",
    body: ratingBody(rating, comment, complaint),
  }));
  return normQualityComplaint(d.quality_complaint);
}
export async function rateDocumentRequest(id: string, rating: number, comment = "", complaint = ""): Promise<QualityComplaint | null> {
  const d = asDict(await http(`/document-requests/${encodeURIComponent(id)}/rating`, {
    method: "POST",
    body: ratingBody(rating, comment, complaint),
  }));
  return normQualityComplaint(d.quality_complaint);
}
// The rating at which the backend opens a quality complaint by itself (§4
// "Agar rating <= 2 bo'lsa backend avtomatik quality complaint ochadi"). The
// form asks for the complaint text at exactly this point rather than after
// the send, when there would be nothing left to attach it to.
export const COMPLAINT_RATING_MAX = 2;
export const opensComplaint = (stars: number) => stars > 0 && stars <= COMPLAINT_RATING_MAX;
// The window is shut: expired, already used, or never opened. All three are
// 409 and all three are states to show rather than errors to log. Since the
// 2026-09-29 MD the refusal also names itself —
// {"code":"rating_window_closed","reason":"expired","deadline_at":…} — and
// the code is matched when present so an unrelated 409 on this route is not
// silently read as a closed window.
export function isRatingClosed(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 409) return false;
  return !e.code || /rating_window_closed|already|expired/i.test(e.code);
}
// Why it shut, when the backend says: expired | submitted | not_ready.
export function ratingClosedReason(e: unknown): string {
  if (!(e instanceof ApiError)) return "";
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  return asStr(d.reason);
}

// ── Meeting, status, result, cancel ───────────────────────────────
// 30-minute LiveKit meeting with the client invited (and, for a group, every
// assigned advocate). Same CallSessionOut the secure-chat calls return, so the
// existing meeting component takes it unchanged. Creating it also moves the
// record to `meeting_active` by itself.
export async function createUrgentMeeting(
  id: string,
  input?: { title?: string; durationMinutes?: number },
): Promise<CallSession> {
  // Both optional: the backend names and times the meeting itself when the
  // operator does not, which is the long-standing behaviour.
  const body: Record<string, unknown> = {};
  if (input?.title) body.title = input.title;
  if (input?.durationMinutes) body.duration_minutes = input.durationMinutes;
  return normCall(await http(ccUrgent(id, "/meeting"), { method: "POST", body: JSON.stringify(body) }));
}
// One endpoint for all four services: the summary and any files reach the
// client as a notification and as a message in the secure chat.
export async function completeUrgentRequest(
  id: string,
  input: { summary: string; files?: unknown[]; nextAction?: string },
): Promise<UrgentRequest> {
  return normUrgentRequest(
    await http(ccUrgent(id, "/complete"), {
      method: "POST",
      body: JSON.stringify({ summary: input.summary, files: input.files ?? [], next_action: input.nextAction ?? "" }),
    }),
  );
}
// Move the record by hand. Only a status in the record's own
// lifecycle.next_statuses is accepted — anything else answers 409 naming both
// states — so the UI offers exactly that list and nothing more.
export async function setUrgentStatus(id: string, status: string, note?: string): Promise<UrgentRequest> {
  return normUrgentRequest(
    await http(ccUrgent(id, "/status"), { method: "PATCH", body: JSON.stringify({ status, note: note ?? "" }) }),
  );
}
// The operator's cancel: the call-center route takes call-center staff only
// (ensure_urgent_advokat_operator), a client gets 403 on it.
export async function cancelUrgentRequest(id: string, reason: string): Promise<UrgentRequest> {
  return normUrgentRequest(await http(ccUrgent(id, "/cancel"), { method: "POST", body: JSON.stringify({ reason }) }));
}
// The client's own cancel. The route takes one field, `reason`, a text of up
// to 1,000 characters (no reason_code): the words of the picked reason, or
// the client's own. 409 urgent_request_not_cancellable once it is over.
export const URGENT_CANCEL_MAX = 1_000;
export async function cancelMyUrgentRequest(id: string, reason: string): Promise<UrgentRequest> {
  return normUrgentRequest(
    await http(`/urgent-advokat/requests/${encodeURIComponent(id)}/cancel`, { method: "POST", body: JSON.stringify({ reason: reason.trim().slice(0, URGENT_CANCEL_MAX) }) }),
  );
}

// ── Realtime ──────────────────────────────────────────────────────
// What /ws/users/me delivers for this module. The MD is explicit that these
// replace polling: "Callcenter queue va request detailni har sekund polling
// qilish kerak emas. WS event kelganda list/detailni refetch qilish yetarli."
export function isUrgentEvent(event: string): boolean {
  return event.startsWith("urgent_advokat.");
}
// record_id / status / the whole record, when the event carries it.
export type UrgentEventInfo = { recordId: string; status: string; request: UrgentRequest | null };
export function urgentEventInfo(e: Record<string, unknown>): UrgentEventInfo {
  const req = e.urgent_request;
  return {
    recordId: asStr(e.record_id ?? e.id),
    status: asStr(e.status),
    request: req && typeof req === "object" ? normUrgentRequest(req) : null,
  };
}

// ── helpers ───────────────────────────────────────────────────────
function listFrom(data: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(data)) return data;
  const d = asDict(data);
  for (const k of keys) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
}

// ════════════════════════════════════════════════════════════════════
// LEXGO_FRONTEND_CLIENT_WORKS_QUALITY_EDITOR_2026-09-29.md
// Three things that arrived together: the client's works list separated from
// their document archive, the call-centre's quality-complaint queue, and the
// advocate choosing what the editor opens on. Every shape below was read off
// production on 2026-09-29 rather than taken from the MD — the two disagree
// in places, and the notes say where.
// ════════════════════════════════════════════════════════════════════

// ── §1-3 Mening ishlarim ──────────────────────────────────────────
// GET /clients/me/works. §9: "Mening hujjatlarim" is the document archive
// (/document-requests) and this is the legal processes — advocate work,
// Tezkor, orders, cases and complaints. The two must not show each other's
// rows, which is the whole point of the endpoint.
export type ClientWorkPerson = { id: string; name: string; phone: string };
export type ClientWork = {
  id: string;
  // DOC-LAW-… / URG-… / ORD-… / CASE-… / QCA-… / CMP-… in the MD; production
  // sends LGD-/LGT-/LGQ- prefixes instead. Either way it is the id to show a
  // human, which is all this cares about.
  workId: string;
  type: string;
  title: string;
  status: string;
  statusLabel: string;
  source: string;
  documentRequestId: string;
  lawyerRequestId: string;
  assignedLawyer: ClientWorkPerson | null;
  operator: ClientWorkPerson | null;
  hasChat: boolean;
  hasMeeting: boolean;
  nextAction: string;
  detailUrl: string;
  createdAt: string;
  updatedAt: string;
};
function normWorkPerson(v: unknown): ClientWorkPerson | null {
  const d = asDict(v);
  const id = asStr(d.id ?? d.user_id);
  const name = asStr(d.name);
  if (!id && !name) return null;
  return { id, name, phone: asStr(d.phone) };
}
function normClientWork(v: unknown): ClientWork {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    workId: asStr(d.work_id),
    type: asStr(d.type),
    title: asStr(d.title),
    status: asStr(d.status),
    statusLabel: asStr(d.status_label),
    source: asStr(d.source),
    documentRequestId: asStr(d.document_request_id),
    lawyerRequestId: asStr(d.lawyer_request_id),
    assignedLawyer: normWorkPerson(d.assigned_lawyer),
    operator: normWorkPerson(d.operator),
    hasChat: Boolean(d.has_chat),
    hasMeeting: Boolean(d.has_meeting),
    nextAction: asStr(d.next_action),
    detailUrl: asStr(d.detail_url),
    createdAt: asStr(d.created_at),
    updatedAt: asStr(d.updated_at),
  };
}
// The tab strip comes from the backend ("Frontend tablarni backenddan olishi
// mumkin"), so a type it adds later needs no frontend release. Read live:
// all / urgent_advokat / document_lawyer_work / quality_complaint /
// service_order / legal_case.
export type ClientWorkTab = { key: string; title: string };
export type ClientWorksPage = {
  items: ClientWork[];
  total: number;
  limit: number;
  offset: number;
  tabs: ClientWorkTab[];
  // The endpoint's own statement of the separation rule, carried so the UI
  // can quote it rather than restating it in three locales.
  documentsEndpoint: string;
  worksEndpoint: string;
};
export type ClientWorksFilter = { type?: string; status?: string; limit?: number; offset?: number };
export const WORKS_PAGE = 50;
export async function listClientWorks(f?: ClientWorksFilter): Promise<ClientWorksPage> {
  const qs = new URLSearchParams();
  if (f?.type && f.type !== "all") qs.set("type", f.type);
  if (f?.status) qs.set("status", f.status);
  qs.set("limit", String(f?.limit ?? WORKS_PAGE));
  qs.set("offset", String(f?.offset ?? 0));
  const d = asDict(await http(`/clients/me/works?${qs.toString()}`));
  const sep = asDict(d.separation);
  const items = listFrom(d, "items", "data").map(normClientWork);
  return {
    items,
    // `total` is the whole filtered count; `count` is this page's length.
    total: asNum(d.total, items.length),
    limit: asNum(d.limit, WORKS_PAGE),
    offset: asNum(d.offset),
    tabs: asArr(d.tabs)
      .map((x) => { const t = asDict(x); return { key: asStr(t.key), title: asStr(t.title) }; })
      .filter((t) => t.key),
    documentsEndpoint: asStr(sep.documents_endpoint),
    worksEndpoint: asStr(sep.works_endpoint),
  };
}
// GET /clients/me/works/{work_id}. The blocks differ per type — verified on
// production, one record of each:
//   document_lawyer_work → summary, lawyer_request, document, chat, meeting,
//                          rating, complaints
//   complaint            → summary, complaint, document, lawyer_request, review
//   urgent_advokat       → summary, urgent_request
//   legal_case           → summary, case, timeline
//   service_order        → summary, order, status_history
// Anything the caller needs beyond `summary` it reads off `blocks` itself:
// typing five unions here would be five things to keep in step with a backend
// that is still adding types.
export type ClientWorkDetail = { summary: ClientWork; type: string; blocks: Dict };
export async function getClientWork(workId: string): Promise<ClientWorkDetail> {
  const d = asDict(await http(`/clients/me/works/${encodeURIComponent(workId)}`));
  const { summary, type, ...rest } = d;
  return { summary: normClientWork(summary), type: asStr(type), blocks: rest as Dict };
}

// ── §5 Call-centre quality complaints ─────────────────────────────
// Opened by the backend itself when a client rates a piece of work 1 or 2
// (see rateDocumentRequest). The operator reads the complaint beside the
// advocate's document and the client's review, then rules on it.
export type QualityComplaintRow = {
  id: string;
  workId: string;
  type: string;
  status: string;
  statusLabel: string;
  title: string;
  clientName: string;
  lawyerName: string;
  rating: number;
  complaint: string;
  // Which piece of work the complaint came off. A complaint is opened by a
  // 1-2 star rating on EITHER a document request or an urgent-advocate
  // record (LEXGO_RATING_COMPLAINT_WINDOW_2026-09-29.md §"Callcenter uchun"),
  // and the summary names whichever it was. Reading only the document id, as
  // this did, left every Tezkor complaint looking like it had no work behind
  // it at all.
  documentRequestId: string;
  urgentRequestId: string;
  detailUrl: string;
  createdAt: string;
  updatedAt: string;
};
function normQcRow(v: unknown): QualityComplaintRow {
  const d = asDict(v);
  const client = asDict(d.client);
  const lawyer = asDict(d.lawyer ?? d.assigned_lawyer);
  const p = asDict(d.payload);
  const pick = (k: string) => (d[k] === undefined || d[k] === null ? p[k] : d[k]);
  return {
    id: asStr(d.id),
    workId: asStr(pick("work_id")),
    type: asStr(d.type, "quality_complaint"),
    status: asStr(d.status, "new"),
    statusLabel: asStr(d.status_label),
    title: asStr(pick("title")),
    clientName: asStr(client.name ?? pick("client_name")),
    lawyerName: asStr(lawyer.name ?? pick("lawyer_name")),
    rating: asNum(pick("rating")),
    complaint: asStr(pick("complaint") ?? pick("description") ?? pick("text")),
    documentRequestId: asStr(pick("document_request_id")),
    urgentRequestId: asStr(pick("urgent_advokat_request_id") ?? pick("urgent_request_id")),
    detailUrl: asStr(d.detail_url),
    createdAt: asStr(d.created_at),
    updatedAt: asStr(d.updated_at),
  };
}
export type QualityComplaintQueue = {
  items: QualityComplaintRow[];
  count: number;
  // The backend names its own status vocabulary and its own realtime events,
  // so the filter strip and the socket wiring both track it instead of a
  // hardcoded list. Live: new, under_review, rework_required, rejected,
  // resolved; events quality_complaint.created / .updated on /ws/users/me.
  statuses: string[];
  realtimeEvents: string[];
};
export async function listQualityComplaints(status?: string): Promise<QualityComplaintQueue> {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  const d = asDict(await http(`/call-center/quality-complaints${q}`));
  const rt = asDict(d.realtime);
  const items = listFrom(d, "items", "data").map(normQcRow);
  return {
    items,
    count: asNum(d.count, items.length),
    statuses: asArr(d.statuses).map((x) => asStr(x)).filter(Boolean),
    realtimeEvents: asArr(rt.events).map((x) => asStr(x)).filter(Boolean),
  };
}
export async function getQualityComplaint(id: string): Promise<{ row: QualityComplaintRow; blocks: Dict }> {
  const d = asDict(await http(`/call-center/quality-complaints/${encodeURIComponent(id)}`));
  return { row: normQcRow(d.summary ?? d.complaint ?? d), blocks: d };
}
// §5: rework_required reopens the work for the SAME advocate, free; rejected
// closes it with a note to the client; resolved just closes it.
export type QcAction = "rework_required" | "rejected" | "resolved";
export const QC_ACTIONS: QcAction[] = ["rework_required", "rejected", "resolved"];
export async function resolveQualityComplaint(id: string, action: QcAction, note: string): Promise<QualityComplaintRow> {
  return normQcRow(
    await http(`/call-center/quality-complaints/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ action, note }),
    }),
  );
}
// §6. Prefix-matched like isUrgentEvent, so a third event costs nothing.
export function isQualityComplaintEvent(event: string): boolean {
  return event.startsWith("quality_complaint.");
}

// ── §7-8 What the editor opens on ─────────────────────────────────
// GET /lawyers/me/document-requests/{id}/editor/sources. The advocate picks
// before the editor opens: a clean template, a blank document, the AI draft
// when one was ordered, or one of the DOCX files the client attached. Only
// .docx is an editable source; everything else stays an attachment.
export type EditorSource = {
  sourceType: string;
  attachmentId: string;
  title: string;
  available: boolean;
  note: string;
};
export type EditorSources = { recordId: string; currentSource: string; options: EditorSource[] };
function normEditorSource(v: unknown): EditorSource {
  const d = asDict(v);
  return {
    sourceType: asStr(d.source_type),
    attachmentId: asStr(d.attachment_id),
    title: asStr(d.title),
    // Absent means offered: the MD only ever spells out `available` to turn
    // one OFF ("Frontend available=false bo'lgan variantni disabled
    // ko'rsatsin"), and defaulting to false would grey out every option on a
    // backend that omits the flag.
    available: d.available === undefined ? true : d.available === true,
    note: asStr(d.note ?? d.reason ?? d.description),
  };
}
function normEditorSources(v: unknown, recordId: string, fallbackCurrent = ""): EditorSources {
  const d = asDict(v);
  return {
    recordId: asStr(d.record_id) || recordId,
    currentSource: asStr(d.current_source) || fallbackCurrent,
    options: listFrom(d, "options", "items", "sources").map(normEditorSource),
  };
}
export async function getEditorSources(recordId: string): Promise<EditorSources> {
  return normEditorSources(await http(`/lawyers/me/document-requests/${encodeURIComponent(recordId)}/editor/sources`), recordId);
}
// "Muhim: source o'zgarsa backend eski editor sessionni yopadi" — so the
// caller re-opens the editor after this, never reuses the session it had.
export async function setEditorSource(recordId: string, input: { sourceType: string; attachmentId?: string }): Promise<EditorSources> {
  const body: Record<string, unknown> = { source_type: input.sourceType };
  if (input.attachmentId) body.attachment_id = input.attachmentId;
  const d = await http(`/lawyers/me/document-requests/${encodeURIComponent(recordId)}/editor/source`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return normEditorSources(d, recordId, input.sourceType);
}
// The advocate's own DOCX. Multipart; authedFetch leaves Content-Type to
// FormData so the boundary survives.
export async function uploadEditorSource(recordId: string, file: File, note = ""): Promise<EditorSources> {
  const form = new FormData();
  form.append("file", file, file.name);
  if (note) form.append("note", note);
  const d = await http(`/lawyers/me/document-requests/${encodeURIComponent(recordId)}/editor/source-upload`, {
    method: "POST",
    body: form,
  });
  return normEditorSources(d, recordId, "attachment");
}
// The one refusal this flow really meets. Verified on production against
// every one of the 13 live records: an unclaimed request answers
// 409 {"detail":{"message":"Editor ochishdan oldin ishni pooldan olish
// kerak","claim_url":"…/claim","status":"open_pool"}}. That is an instruction,
// not a fault — the UI offers the claim rather than printing a raw error.
export type EditorClaimNeeded = { message: string; claimUrl: string; status: string } | null;
export function editorClaimNeeded(e: unknown): EditorClaimNeeded {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const d = e.data.detail && typeof e.data.detail === "object" && !Array.isArray(e.data.detail) ? (e.data.detail as Dict) : {};
  const claimUrl = asStr(d.claim_url);
  if (!claimUrl) return null;
  return { message: asStr(d.message) || errDetail(e), claimUrl, status: asStr(d.status) };
}
// Only .docx is accepted as an editable source (§7). Checked in the browser
// so the advocate is told before the upload rather than by a 4xx after it.
export const isDocxFile = (f: File) => /\.docx$/i.test(f.name);

// ════════════════════════════════════════════════════════════════════
// LEXGO_AI_SYSTEM_ASSISTANT_FRONTEND_BACKEND_2026-09-29.md
// The system assistant: a navigator over Tezkor Himoya itself, not the case-analysis
// tool suite that lives at askAiAssistant() above (that one is POST
// /ai/assistant; this one is POST /api/ai/assistant — different module, and
// the `/api` prefix is real, verified: /ai/health is 404 and /api/ai/health
// is 200).
//
// Shapes below are what production answered on 2026-09-29, which is richer
// and in places different from the MD:
//   • the response also carries session_id and tool_results;
//   • `highlight` is a SENTENCE, not the data-ai-id element reference the
//     MD's UI section implies;
//   • an action is {name, type, route, page_id, title, requires_confirmation}
//     with no action_id — and POST /api/ai/actions/execute answers
//     {"detail":"Action topilmadi"} for one, so actions are navigation only;
//   • `metadata` carries user_id and a documents_sample of real titles and
//     ids. Only provider/model/latency are read out of it here: the rest is
//     the client's own data echoed back, and nothing on screen needs it.
// ════════════════════════════════════════════════════════════════════

export type AiIntent =
  | "answer" | "navigation" | "search" | "read_data"
  | "action_preview" | "clarification" | "permission_denied" | "unsupported";
export type AiNavigation = { type: string; route: string; pageId: string; title: string; params: Dict };
export type AiAction = { name: string; type: string; route: string; pageId: string; title: string; needsConfirm: boolean };
export type AiSource = { type: string; pageId: string; title: string; route: string };
export type AiAnswer = {
  requestId: string;
  sessionId: string;
  intent: AiIntent;
  answer: string;
  confidence: number;
  navigation: AiNavigation | null;
  // One sentence the backend wants emphasised. Rendered as a lead line.
  highlight: string;
  actions: AiAction[];
  sources: AiSource[];
  provider: string;
  model: string;
  latencyMs: number;
};
const AI_INTENTS = new Set<string>([
  "answer", "navigation", "search", "read_data",
  "action_preview", "clarification", "permission_denied", "unsupported",
]);
function normAiNavigation(v: unknown): AiNavigation | null {
  const d = asDict(v);
  const route = asStr(d.route);
  if (!route) return null;
  return {
    type: asStr(d.type, "route"),
    route,
    pageId: asStr(d.page_id),
    title: asStr(d.title),
    params: asDict(d.params),
  };
}
function normAiAnswer(v: unknown, fallbackRequestId: string, fallbackSessionId: string): AiAnswer {
  const d = asDict(v);
  const m = asDict(d.metadata);
  const intent = asStr(d.intent);
  return {
    requestId: asStr(d.request_id) || fallbackRequestId,
    sessionId: asStr(d.session_id) || fallbackSessionId,
    intent: (AI_INTENTS.has(intent) ? intent : "answer") as AiIntent,
    answer: asStr(d.answer),
    // Absent means "no opinion", and the UI's low-confidence caution must not
    // fire on a backend that simply did not send one — so absence reads as 1.
    confidence: d.confidence === undefined || d.confidence === null ? 1 : asNum(d.confidence),
    navigation: normAiNavigation(d.navigation),
    highlight: typeof d.highlight === "string" ? d.highlight : asStr(asDict(d.highlight).text),
    actions: asArr(d.actions).map((x) => {
      const a = asDict(x);
      return {
        name: asStr(a.name ?? a.title),
        type: asStr(a.type),
        route: asStr(a.route),
        pageId: asStr(a.page_id),
        title: asStr(a.title),
        needsConfirm: a.requires_confirmation === true,
      };
    }).filter((a) => a.name || a.route),
    sources: asArr(d.sources).map((x) => {
      const s = asDict(x);
      return { type: asStr(s.type), pageId: asStr(s.page_id ?? s.id), title: asStr(s.title), route: asStr(s.route) };
    }).filter((s) => s.title || s.pageId),
    provider: asStr(m.provider),
    model: asStr(m.model),
    latencyMs: asNum(m.latency_ms),
  };
}
export type AiPageContext = { route: string; pageId: string; title: string; context?: Record<string, unknown> };
export type AiAskInput = {
  message: string;
  sessionId: string;
  requestId: string;
  page: AiPageContext;
  locale: string;
};
export async function aiAssistantAsk(input: AiAskInput): Promise<AiAnswer> {
  // Role, permission and user_id are deliberately NOT sent: "Backend o'zi
  // token orqali aniqlaydi", and sending them would be a claim the client
  // has no business making.
  const body = {
    message: input.message,
    session_id: input.sessionId,
    request_id: input.requestId,
    locale: input.locale,
    client_time: new Date().toISOString(),
    current_page: {
      route: input.page.route,
      page_id: input.page.pageId,
      title: input.page.title,
      context: input.page.context ?? {},
    },
  };
  return normAiAnswer(await http("/api/ai/assistant", { method: "POST", body: JSON.stringify(body) }), input.requestId, input.sessionId);
}
// The registry, filtered by the caller's role server-side — 7 pages for a
// client, 16 for a superadmin (measured). Used for the "what can I ask?"
// hints, and to translate a page_id the answer names into a route this app
// actually has (see lib/aiPages.ts, which is where that mapping lives).
export type AiPage = { pageId: string; title: string; route: string; description: string; capabilities: string[]; keywords: string[] };
export async function aiPages(q?: string): Promise<AiPage[]> {
  const url = "/api/ai/pages" + (q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : "");
  return listFrom(await http(url), "items", "data").map((v) => {
    const d = asDict(v);
    const strs = (x: unknown) => asArr(x).map((y) => asStr(y)).filter(Boolean);
    return {
      pageId: asStr(d.page_id),
      title: asStr(d.title),
      route: asStr(d.route),
      description: asStr(d.description),
      capabilities: strs(d.capabilities),
      keywords: strs(d.keywords),
    };
  }).filter((p) => p.pageId);
}
export type AiHealth = { status: string; provider: string; configured: boolean; model: string; pages: number; tools: string[] };
export async function aiHealth(): Promise<AiHealth> {
  const d = asDict(await http("/api/ai/health"));
  return {
    status: asStr(d.status),
    provider: asStr(d.provider),
    configured: d.configured === true,
    model: asStr(d.model),
    pages: asNum(d.registry_pages),
    tools: asArr(d.tools).map((x) => asStr(x)).filter(Boolean),
  };
}
// Best-effort: a rating that fails to send is not worth telling the client
// about, and the answer it rates is already on screen.
export async function aiFeedback(requestId: string, rating: number, opts?: { comment?: string; useful?: boolean }): Promise<void> {
  await http("/api/ai/feedback", {
    method: "POST",
    body: JSON.stringify({
      request_id: requestId,
      rating,
      comment: opts?.comment ?? "",
      useful: opts?.useful ?? rating >= 4,
    }),
  });
}
