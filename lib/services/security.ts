// Devices, the security log and password change for a signed-in user
// (TEZKOR_HIMOYA_DEVICES_SECURITY_LOG_SERVICE_PROPOSALS_2026_12_03.md §1-2).
//
// One row per DEVICE, never per IP or session: the backend keeps IPs for
// security staff only, so nothing here reads or shows one. Until the backend
// with /auth/devices and /auth/security-log is deployed, the older
// /auth/sessions and /auth/login-history answers are read instead (`legacy`).
import { ApiError, asArr, asDict, asNum, asStr, http, isRouteMissing, type Dict } from "@/lib/http";
import { listSessions, normChallenge, revokeSession, type TwoFactorChallenge } from "@/lib/services/backend";
import { deviceId } from "@/lib/liveOfficeSession";

// ── Devices (§1.2-1.5) ───────────────────────────────────────────
export type DeviceType = "phone" | "tablet" | "desktop" | "unknown";
export type AccountDevice = {
  id: string;
  name: string;
  autoName: string;
  customName: string;
  type: DeviceType;
  // The server's own word for the type ("Telefon"); Uzbek only.
  typeLabel: string;
  platform: string;
  os: string;
  appVersion: string;
  model: string;
  browser: string;
  firstSeenAt: string;
  lastSeenAt: string;
  // "Hozir faol", "1 soat oldin" — the server's Uzbek wording.
  lastActivityLabel: string;
  current: boolean;
  trusted: boolean;
  activeSessions: number;
  // active | signed_out | revoked
  status: string;
  // stable = the app sent a device_id; fallback = a sign-in without one.
  identityQuality: string;
};
export type DeviceList = { items: AccountDevice[]; count: number; activeCount: number; currentDeviceId: string; legacy: boolean };

const TYPES: DeviceType[] = ["phone", "tablet", "desktop", "unknown"];
// A type for rows that carry none (the older sessions answer): from the name.
export function guessDeviceType(label: string): DeviceType {
  if (/ipad|tablet|planshet|galaxy tab|\btab\b/i.test(label)) return "tablet";
  if (/iphone|android|\bios\b|mobile|phone|telefon/i.test(label)) return "phone";
  return label.trim() ? "desktop" : "unknown";
}

export function normDevice(v: unknown): AccountDevice {
  const d = asDict(v);
  const autoName = asStr(d.auto_name);
  const customName = asStr(d.custom_name);
  const name = asStr(d.name) || customName || autoName;
  const raw = asStr(d.device_type ?? d.type).toLowerCase();
  const type = (TYPES as string[]).includes(raw) ? (raw as DeviceType) : guessDeviceType(`${name} ${asStr(d.device_model)} ${asStr(d.platform)}`);
  const os = asStr(d.os) || [asStr(d.os_name), asStr(d.os_version)].filter(Boolean).join(" ");
  return {
    id: asStr(d.id),
    name,
    autoName,
    customName,
    type,
    typeLabel: asStr(d.device_type_label ?? d.type_label),
    platform: asStr(d.platform),
    os,
    appVersion: asStr(d.app_version),
    model: asStr(d.device_model),
    browser: asStr(d.browser),
    firstSeenAt: asStr(d.first_seen_at),
    lastSeenAt: asStr(d.last_seen_at ?? d.last_used_at),
    lastActivityLabel: asStr(d.last_activity_label),
    current: d.is_current === true || d.current === true,
    trusted: d.trusted === true,
    activeSessions: Math.max(0, asNum(d.active_session_count ?? d.session_count, 0)),
    status: asStr(d.status, "active") || "active",
    identityQuality: asStr(d.identity_quality),
  };
}

// The server's id of THIS browser's device, from the last list read; the
// realtime "device signed out" event names devices by that id.
const SERVER_DEVICE_KEY = "lexgo_server_device_id";
export function rememberCurrentDevice(id: string): void {
  if (!id) return;
  try {
    localStorage.setItem(SERVER_DEVICE_KEY, id);
  } catch {
    /* storage blocked */
  }
}
export function currentServerDeviceId(): string {
  try {
    return localStorage.getItem(SERVER_DEVICE_KEY) ?? "";
  } catch {
    return "";
  }
}
/** Is a `security.device_signed_out` event about this browser? */
export function isThisDevice(eventDeviceId: string): boolean {
  if (!eventDeviceId) return false;
  const local = deviceId();
  return eventDeviceId === currentServerDeviceId() || (local !== "web" && eventDeviceId === local);
}

export async function listDevices(includeInactive = false): Promise<DeviceList> {
  let raw: unknown;
  try {
    raw = await http(`/auth/devices?include_inactive=${includeInactive ? "true" : "false"}`);
  } catch (e) {
    if (!isRouteMissing(e)) throw e;
    // Backend not deployed yet: the sessions answer, already one row per device.
    const rows = await listSessions();
    const items: AccountDevice[] = rows.map((s) => ({
      id: s.id,
      name: s.deviceName || s.deviceLabel,
      autoName: s.deviceLabel,
      customName: "",
      type: guessDeviceType(`${s.deviceName} ${s.deviceLabel}`),
      typeLabel: "",
      platform: "",
      os: "",
      appVersion: "",
      model: "",
      browser: "",
      firstSeenAt: "",
      lastSeenAt: s.lastUsedAt,
      lastActivityLabel: "",
      current: s.current === true,
      trusted: false,
      activeSessions: s.sessionCount,
      status: "active",
      identityQuality: s.identitySource === "session_family" ? "fallback" : "stable",
    }));
    return { items, count: items.length, activeCount: items.length, currentDeviceId: items.find((x) => x.current)?.id ?? "", legacy: true };
  }
  const d = asDict(raw);
  const items = (Array.isArray(raw) ? raw : asArr(d.items)).map(normDevice).filter((x) => x.id);
  const currentDeviceId = asStr(d.current_device_id) || items.find((x) => x.current)?.id || "";
  // The flag from current_device_id when a row doesn't say it itself.
  for (const it of items) if (!it.current && currentDeviceId && it.id === currentDeviceId) it.current = true;
  rememberCurrentDevice(currentDeviceId);
  return {
    items,
    count: asNum(d.count, items.length),
    activeCount: asNum(d.active_count, items.filter((x) => x.status === "active").length),
    currentDeviceId,
    legacy: false,
  };
}

/** An empty name puts the automatic one back (§1.3). */
export async function renameDevice(id: string, name: string): Promise<AccountDevice> {
  return normDevice(await http(`/auth/devices/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name: name.trim() }) }));
}

export type DeviceSignOut = { signedOut: boolean; sessionsRevoked: number; isCurrent: boolean };
export async function signOutDevice(id: string, legacy = false): Promise<DeviceSignOut> {
  if (legacy) {
    await revokeSession(id);
    return { signedOut: true, sessionsRevoked: 0, isCurrent: false };
  }
  const d = asDict(await http(`/auth/devices/${encodeURIComponent(id)}`, { method: "DELETE" }));
  return { signedOut: d.signed_out !== false, sessionsRevoked: asNum(d.sessions_revoked, 0), isCurrent: d.is_current === true };
}

export type NotMeResult = { sessionsRevoked: number; requirePasswordChange: boolean; message: string };
/** "Bu men emasman" (§1.5): signs the device out; the UI then asks for a new password. */
export async function reportNotMe(id: string): Promise<NotMeResult> {
  const d = asDict(await http(`/auth/devices/${encodeURIComponent(id)}/not-me`, { method: "POST", body: "{}" }));
  return { sessionsRevoked: asNum(d.sessions_revoked, 0), requirePasswordChange: d.require_password_change !== false, message: asStr(d.message) };
}

// ── Step-up and password change (§1.6) ───────────────────────────
// A fresh OTP or authenticator check (15 minutes) before the change. The
// challenge has the login 2FA shape: a verification id, the method and,
// for a sent code, its channel and expiry.
export type StepUpChallenge = TwoFactorChallenge;
export async function startStepUp(): Promise<StepUpChallenge> {
  return normChallenge(await http("/auth/step-up/start", { method: "POST", body: JSON.stringify({ purpose: "password_change" }) }));
}
// Some step-up designs hand back a short-lived token for the guarded call;
// when this one does, the change request carries it in the body (the
// /api/backend proxy forwards no custom headers).
let stepUpToken = "";
export async function verifyStepUp(verificationId: string, code: string): Promise<void> {
  const d = asDict(await http("/auth/step-up/verify", { method: "POST", body: JSON.stringify({ verification_id: verificationId, code }) }));
  stepUpToken = asStr(d.step_up_token ?? d.token);
}

export type PasswordChangeResult = { accessToken: string; refreshToken: string; signedOutDevices: number };
export async function changePassword(input: { currentPassword: string; newPassword: string; signOutOtherDevices: boolean }): Promise<PasswordChangeResult> {
  const body: Dict = { current_password: input.currentPassword, new_password: input.newPassword, sign_out_other_devices: input.signOutOtherDevices };
  if (stepUpToken) body.step_up_token = stepUpToken;
  const d = asDict(await http("/auth/password/change", { method: "POST", body: JSON.stringify(body) }));
  stepUpToken = "";
  return { accessToken: asStr(d.access_token), refreshToken: asStr(d.refresh_token), signedOutDevices: asNum(d.signed_out_devices, 0) };
}
export const isStepUpRequired = (e: unknown) => e instanceof ApiError && (e.status === 428 || e.code === "step_up_required");

// ── Security log (§2) ────────────────────────────────────────────
export type SecurityStatus = "ok" | "failed" | "warning";
export type SecurityCategory = { key: string; label: string };
export type SecurityLogItem = {
  id: string;
  type: string;
  category: string;
  categoryLabel: string;
  // Shown as the server wrote them: already readable Uzbek (§2).
  title: string;
  description: string;
  status: SecurityStatus;
  statusLabel: string;
  deviceName: string;
  deviceType: DeviceType;
  deviceTypeLabel: string;
  authMethod: string;
  createdAt: string;
};
export type SecurityLogPage = { items: SecurityLogItem[]; hasMore: boolean; categories: SecurityCategory[]; legacy: boolean };
export type SecurityLogQuery = { category?: string; from?: string; to?: string; limit?: number; offset?: number };

export const SECURITY_CATEGORIES = ["kirish", "chiqish", "xavfsizlik_sozlamasi", "shubhali"] as const;

export function securityStatusOf(v: unknown): SecurityStatus {
  const s = asStr(v).toLowerCase();
  if (/muvaffaqiyatsiz|fail|denied|blocked|error/.test(s)) return "failed";
  if (/ogohlantirish|warn|suspicious/.test(s)) return "warning";
  return "ok";
}
// The older bare lists have no category: sign-ins and failures are "kirish",
// sign-outs "chiqish", the rest by type.
function categoryOf(type: string): string {
  if (/suspicious|new_device|reuse/.test(type)) return "shubhali";
  if (/logout|signed_out|not_me/.test(type)) return "chiqish";
  if (/login/.test(type)) return "kirish";
  return type ? "xavfsizlik_sozlamasi" : "kirish";
}

export function normSecurityItem(v: unknown): SecurityLogItem {
  const d = asDict(v);
  const dev = asDict(d.device);
  const type = asStr(d.type ?? d.action ?? d.event);
  const devName = asStr(dev.name) || asStr(d.device_name ?? d.device_label) || (typeof d.device === "string" ? d.device : "");
  const rawType = asStr(dev.type).toLowerCase();
  return {
    id: asStr(d.id),
    type,
    category: asStr(d.category) || categoryOf(type),
    categoryLabel: asStr(d.category_label),
    title: asStr(d.title ?? d.title_uz),
    description: asStr(d.description ?? d.description_uz),
    status: securityStatusOf(d.status ?? d.outcome ?? (/failed/.test(type) ? "failed" : "")),
    statusLabel: asStr(d.status_label ?? d.status_uz),
    deviceName: devName,
    deviceType: (TYPES as string[]).includes(rawType) ? (rawType as DeviceType) : guessDeviceType(devName),
    deviceTypeLabel: asStr(dev.type_label),
    authMethod: asStr(d.auth_method ?? d.authentication_method),
    createdAt: asStr(d.created_at ?? d.timestamp),
  };
}

/** YYYY-MM-DD of an ISO time in Tashkent (UTC+5, no DST): the day the server filters by. */
export function tashkentDay(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Date(t + 5 * 3600_000).toISOString().slice(0, 10);
}

export async function getSecurityLog(q: SecurityLogQuery = {}): Promise<SecurityLogPage> {
  const limit = q.limit ?? 20;
  const offset = q.offset ?? 0;
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (q.category) qs.set("category", q.category);
  if (q.from) qs.set("from", q.from);
  if (q.to) qs.set("to", q.to);
  let raw: unknown;
  try {
    raw = await http(`/auth/security-log?${qs}`);
  } catch (e) {
    if (!isRouteMissing(e)) throw e;
    return legacySecurityLog(q, limit, offset);
  }
  const d = asDict(raw);
  const items = (Array.isArray(raw) ? raw : asArr(d.items)).map(normSecurityItem);
  const categories = asArr(d.categories)
    .map((x) => {
      const c = asDict(x);
      return { key: asStr(c.key), label: asStr(c.label) };
    })
    .filter((c) => c.key);
  return { items, hasMore: d.has_more === true, categories, legacy: false };
}

// Before the deploy: the older bare list, filtered and paged here.
async function legacySecurityLog(q: SecurityLogQuery, limit: number, offset: number): Promise<SecurityLogPage> {
  let raw: unknown;
  try {
    raw = await http("/auth/login-history");
  } catch (e) {
    if (!isRouteMissing(e)) throw e;
    raw = await http("/auth/security-events");
  }
  const d = asDict(raw);
  const all = (Array.isArray(raw) ? raw : asArr(d.items ?? d.data ?? d.events)).map(normSecurityItem);
  const rows = all.filter((r) => {
    if (q.category && r.category !== q.category) return false;
    const day = tashkentDay(r.createdAt);
    if (q.from && day && day < q.from.slice(0, 10)) return false;
    if (q.to && day && day > q.to.slice(0, 10)) return false;
    return true;
  });
  return { items: rows.slice(offset, offset + limit), hasMore: offset + limit < rows.length, categories: [], legacy: true };
}
