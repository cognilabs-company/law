// This browser as a device (account settings contract 2026-12-01 §2): one
// random id per browser install, kept in localStorage and reused for every
// sign-in, so the backend shows one "Active devices" row however often the
// IP, Wi-Fi or session changes. The id is the identity; the label is only a
// readable name (two devices may share one), and the platform is always web.
import { deviceId } from "./liveOfficeSession";

export type DeviceIdentity = { device_id?: string; device_label: string; platform: "web" };

const BROWSERS: [RegExp, string][] = [
  [/YaBrowser\//, "Yandex Browser"],
  [/Edg(A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPad/, "iPad"],
  [/iPhone|iPod/, "iPhone"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

/** "Chrome · macOS" from a user agent; "" when nothing is recognised. */
export function deviceLabelOf(ua: string): string {
  const pick = (list: [RegExp, string][]) => list.find(([re]) => re.test(ua))?.[1] ?? "";
  return [pick(BROWSERS), pick(SYSTEMS)].filter(Boolean).join(" · ");
}

// Storage blocked (deviceId() answers the shared "web"): no id at all rather
// than one id every such browser would share.
export function deviceIdentity(): DeviceIdentity {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
  const id = typeof window === "undefined" ? "" : deviceId();
  return { ...(id && id !== "web" ? { device_id: id } : {}), device_label: deviceLabelOf(ua) || "Web", platform: "web" };
}
