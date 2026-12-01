// This browser's device identity for sign-in (TEZKOR_HIMOYA_ACCOUNT_SETTINGS
// 2026-11-28 §2). The backend groups sessions into one "active device" by
// the device_id the client sends with POST /auth/login, /auth/login/2fa and
// /auth/register/verify, so a Wi-Fi or mobile-network change no longer shows
// up as another device.
//
// - device_id: one random id per browser profile, made once and kept in
//   localStorage under the key the live office already uses, so the two
//   never disagree. It is never regenerated per request, network, IP or
//   login, and signing out keeps it (lib/auth clearPrivateBrowserData leaves
//   it alone). It is a grouping id only — not a secret, not a hardware id,
//   and never a replacement for the OTP / device checks.
// - device_label: a readable name ("Chrome · macOS"). Never the identity:
//   two browsers can have the same name.
// - platform: "web".
// When storage is unavailable no device_id is sent at all: a shared
// fallback value would merge unrelated browsers into one device.

const KEY = "lexgo_device_id";

function randomId(): string {
  const c = typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  if (c && typeof c.getRandomValues === "function") {
    const b = c.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** The persisted id, created on first use; null when storage cannot keep it. */
export function browserDeviceId(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const cur = (localStorage.getItem(KEY) || "").trim();
    if (cur && cur !== "web") return cur;
    const next = randomId();
    localStorage.setItem(KEY, next);
    return localStorage.getItem(KEY) === next ? next : null;
  } catch {
    return null;
  }
}

/** "Chrome · macOS" from a user agent; "" when nothing is recognised. */
export function deviceLabelFrom(ua: string): string {
  const s = ua || "";
  const browser = /Edg(e|A|iOS)?\//.test(s)
    ? "Edge"
    : /OPR\/|Opera/.test(s)
      ? "Opera"
      : /YaBrowser\//.test(s)
        ? "Yandex Browser"
        : /SamsungBrowser\//.test(s)
          ? "Samsung Internet"
          : /Firefox\/|FxiOS\//.test(s)
            ? "Firefox"
            : /Chrome\/|CriOS\//.test(s)
              ? "Chrome"
              : /Safari\//.test(s)
                ? "Safari"
                : "";
  const os = /iPhone/.test(s)
    ? "iPhone"
    : /iPad/.test(s)
      ? "iPad"
      : /Android/.test(s)
        ? "Android"
        : /Windows/.test(s)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(s)
            ? "macOS"
            : /CrOS/.test(s)
              ? "ChromeOS"
              : /Linux/.test(s)
                ? "Linux"
                : "";
  return [browser, os].filter(Boolean).join(" · ");
}

export type DeviceFields = { device_id?: string; device_label?: string; platform: "web" };

/** What POST /auth/login, /auth/login/2fa and /auth/register/verify carry. */
export function deviceFields(): DeviceFields {
  const out: DeviceFields = { platform: "web" };
  const id = browserDeviceId();
  if (id) out.device_id = id;
  const label = typeof navigator !== "undefined" ? deviceLabelFrom(navigator.userAgent) : "";
  if (label) out.device_label = label;
  return out;
}
