import { shortDateTime } from "@/lib/date";
import { nextShift } from "@/lib/services/dutyShift";
import { savePractice, type Practice } from "@/lib/services/workspaceSos";

type T = (key: string, values?: Record<string, string | number>) => string;

// Duty changed on this page: every card that shows it reads it again.
export const DUTY_CHANGED = "wsx:duty-changed";

// The schedule is kept in Tashkent time, so the window is told in it too,
// wherever the device is.
const tashkent = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms + 5 * 3600_000).toISOString().slice(0, 16) : "";
};

// "Next shift: 28 Dec, 09:00 – 28 Dec, 18:00" while duty is on and work
// cannot come now: the server's own window when it sends one, else worked out
// from the saved schedule. "" when there is nothing to say.
export function nextShiftText(t: T, p: Practice, locale: string, now: Date): string {
  if (!p.onDuty || p.active !== false) return "";
  const own = p.nextShiftStart ? { start: p.nextShiftStart, end: p.nextShiftEnd } : nextShift(p.schedule, now);
  if (!own) return "";
  const from = shortDateTime(tashkent(own.start), locale);
  return own.end ? t("pro.next", { from, to: shortDateTime(tashkent(own.end), locale) }) : t("pro.nextFrom", { from });
}

// What keeps new work from coming, worst first (§3): no practice area yet,
// none approved, duty off, or out of hours. "" while work can come.
export type DutyBlock = "" | "areas" | "rejected" | "pending" | "off" | "hours";
export function dutyBlock(p: Practice): DutyBlock {
  if (!p.directions.length) return "areas";
  const states = p.directions.map((d) => p.areaStatus[d]);
  if (states.every(Boolean) && !states.includes("approved")) return states.includes("pending") ? "pending" : "rejected";
  if (!p.onDuty) return "off";
  return p.active === false ? "hours" : "";
}

// Duty on or off, everything else as saved.
export async function setDuty(p: Practice, onDuty: boolean): Promise<Practice> {
  const saved = await savePractice({ directions: p.directions, specialties: p.specialties, sos: p.sos, onDuty, ordinaryDuringSos: p.ordinaryDuringSos, schedule: p.schedule });
  window.dispatchEvent(new Event(DUTY_CHANGED));
  return saved;
}
