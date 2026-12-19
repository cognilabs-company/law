import { asArr, asDict, asStr, http } from "@/lib/http";

export type PracticeRole = "advokat" | "yurist";
export const DIRECTION_KEYS = ["criminal", "civil", "economic", "administrative"] as const;
export type DirectionKey = (typeof DIRECTION_KEYS)[number];

export type ScheduleRow = { days: number[]; start: string; end: string };

export type WorkspacePractice = {
  role: PracticeRole;
  directions: string[];
  approved: string[];
  rejected: string[];
  specialties: string[];
  sos: boolean;
  onDuty: boolean;
  ordinaryDuringSos: boolean;
  schedule: ScheduleRow[];
  active: boolean;
  choices: string[];
};

export type PracticeDraft = Pick<WorkspacePractice, "directions" | "specialties" | "sos" | "onDuty" | "ordinaryDuringSos" | "schedule">;

export const directionsFor = (role: PracticeRole): readonly DirectionKey[] =>
  role === "yurist" ? (["civil", "economic"] as const) : DIRECTION_KEYS;

const strs = (v: unknown): string[] => {
  const seen = new Set<string>();
  for (const x of asArr(v)) {
    const s = asStr(x).trim();
    if (s) seen.add(s);
  }
  return [...seen];
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clock = (v: unknown): string => {
  const s = asStr(v).slice(0, 5);
  return HHMM.test(s) ? s : "";
};

function rowOf(v: unknown): ScheduleRow | null {
  const d = asDict(v);
  const days = [...new Set(asArr(d.days).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort((a, b) => a - b);
  return { days, start: clock(d.start), end: clock(d.end) };
}

export function practiceOf(raw: unknown): WorkspacePractice {
  const d = asDict(raw);
  return {
    role: asStr(d.role) === "yurist" ? "yurist" : "advokat",
    directions: strs(d.directions),
    approved: strs(d.approved),
    rejected: strs(d.rejected),
    specialties: strs(d.specialties),
    sos: d.sos === true,
    onDuty: d.on_duty === true,
    ordinaryDuringSos: d.ordinary_during_sos === true,
    schedule: asArr(d.schedule)
      .map(rowOf)
      .filter((r): r is ScheduleRow => !!r),
    active: d.active === true,
    choices: strs(d.choices),
  };
}

export const draftOf = (p: WorkspacePractice): PracticeDraft => {
  const allowed = directionsFor(p.role) as readonly string[];
  const advocate = p.role === "advokat";
  return {
    directions: p.directions.filter((k) => allowed.includes(k)),
    specialties: p.specialties,
    sos: advocate && p.sos,
    onDuty: p.onDuty,
    ordinaryDuringSos: advocate && p.sos && p.ordinaryDuringSos,
    schedule: p.schedule.map((r) => ({ ...r, days: [...r.days] })),
  };
};

export const sameDraft = (a: PracticeDraft, b: PracticeDraft): boolean => {
  const norm = (x: PracticeDraft) =>
    JSON.stringify({
      ...x,
      directions: [...x.directions].sort(),
      specialties: [...x.specialties].sort(),
    });
  return norm(a) === norm(b);
};

export function bodyOf(role: PracticeRole, d: PracticeDraft): Record<string, unknown> {
  const advocate = role === "advokat";
  return {
    directions: d.directions,
    specialties: d.specialties,
    sos: advocate && d.sos,
    on_duty: d.onDuty,
    ordinary_during_sos: advocate && d.sos && d.ordinaryDuringSos,
    schedule: d.schedule.map((r) => ({ days: [...r.days].sort((a, b) => a - b), start: r.start, end: r.end })),
  };
}

export type RowIssue = "days" | "time" | "same" | "";
export function rowIssue(r: ScheduleRow): RowIssue {
  if (!r.days.length) return "days";
  if (!HHMM.test(r.start) || !HHMM.test(r.end)) return "time";
  if (r.start === r.end) return "same";
  return "";
}
export const isOvernight = (r: ScheduleRow): boolean => HHMM.test(r.start) && HHMM.test(r.end) && r.end < r.start;

export const SCHEDULE_MAX = 14;

const SIGNUP_DAYS: Record<string, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };

export function signupPractice(
  role: PracticeRole,
  input: { sos?: boolean; areas: readonly string[]; workDays?: readonly string[]; workFrom?: string; workTo?: string },
): PracticeDraft | null {
  const allowed = directionsFor(role) as readonly string[];
  const directions = [...new Set(input.areas.filter((k) => allowed.includes(k)))];
  if (!directions.length) return null;
  const days = [...new Set((input.workDays ?? []).map((k) => SIGNUP_DAYS[k]).filter((n): n is number => !!n))].sort((a, b) => a - b);
  const row: ScheduleRow = { days, start: input.workFrom ?? "", end: input.workTo ?? "" };
  const schedule = role === "advokat" && !rowIssue(row) ? [row] : [];
  return { directions, specialties: [], sos: role === "advokat" && !!input.sos, onDuty: false, ordinaryDuringSos: false, schedule };
}

export async function savePracticeAtSignup(
  role: PracticeRole,
  input: { sos?: boolean; areas: readonly string[]; workDays?: readonly string[]; workFrom?: string; workTo?: string },
): Promise<boolean> {
  const draft = signupPractice(role, input);
  if (!draft) return false;
  await putPractice(role, draft);
  return true;
}

export async function getPractice(signal?: AbortSignal): Promise<WorkspacePractice> {
  return practiceOf(await http("/workspace/practice", { signal }));
}

export async function putPractice(role: PracticeRole, draft: PracticeDraft): Promise<WorkspacePractice | null> {
  const raw = await http("/workspace/practice", { method: "PUT", body: JSON.stringify(bodyOf(role, draft)) });
  const d = asDict(raw);
  return "directions" in d && "role" in d ? practiceOf(d) : null;
}
