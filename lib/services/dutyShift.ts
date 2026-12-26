// The next duty window, worked out from the saved weekly schedule. The server
// answers only whether work can come now (practice.py `active`); when it is
// out of hours this says when it starts again. Asia/Tashkent: UTC+5, no
// daylight time. Explains the server's answer, never decides anything.
import { isOvernight, shiftIssue, type Shift } from "@/lib/services/workspaceSos";

const OFFSET = 5 * 3600_000;
const DAY = 86_400_000;
const msOf = (hm: string) => (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60_000;

// The first shift that starts after `at`, or null when the schedule names no
// valid one. Shifts that follow each other without a gap read as one.
export function nextShift(schedule: Shift[], at: Date): { start: string; end: string } | null {
  const local = at.getTime() + OFFSET;
  const midnight = Math.floor(local / DAY) * DAY;
  const runs: { from: number; to: number }[] = [];
  // A week ahead and today's weekday again: today's shift may have passed.
  for (let d = 0; d <= 8; d++) {
    const day = midnight + d * DAY;
    const dow = ((new Date(day).getUTCDay() + 6) % 7) + 1; // Monday 1 … Sunday 7
    for (const s of schedule) {
      if (shiftIssue(s) || !s.days.includes(dow)) continue;
      runs.push({ from: day + msOf(s.start), to: day + msOf(s.end) + (isOvernight(s) ? DAY : 0) });
    }
  }
  runs.sort((a, b) => a.from - b.from || a.to - b.to);
  const i = runs.findIndex((r) => r.from > local);
  if (i < 0) return null;
  const from = runs[i].from;
  let to = runs[i].to;
  for (const r of runs.slice(i + 1)) if (r.from <= to && r.from - from < DAY) to = Math.max(to, r.to);
  return { start: new Date(from - OFFSET).toISOString(), end: new Date(to - OFFSET).toISOString() };
}
