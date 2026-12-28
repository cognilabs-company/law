// The 2026-12-21 web contract (TezkorHimoya_Web_EN_2026-12-21.md, workspace
// source 58effa0): the three SOS journeys, the professional's practice and
// duty settings, the operator's consent requests, the SOS offer answer and
// the SOS price editors.
//
// Field names are the MD's. Where the MD names a field but not its container
// (an item's advocate, a consent's operator…) the reader accepts the usual
// spellings, and anything it does not recognise is left out rather than
// guessed: a missing value is drawn as missing, never as zero.
import { ApiError, asArr, asDict, asNum, asStr, http, parseServerTime, type Dict } from "@/lib/http";

// ── Shared vocabulary ────────────────────────────────────────────────────

export const DIRECTIONS = ["criminal", "civil", "economic", "administrative"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const isDirection = (v: string): v is Direction => (DIRECTIONS as readonly string[]).includes(v);

// Advocates choose one to four areas; legal specialists civil, economic or
// both (§3). Clients have none.
export type ProRole = "advocate" | "lawyer";
export const directionsFor = (role: ProRole): readonly Direction[] => (role === "advocate" ? DIRECTIONS : ["civil", "economic"]);
export function proRoleOf(raw: string): ProRole | null {
  const r = raw.toLowerCase();
  if (r === "advokat" || r === "advocate") return "advocate";
  if (r === "yurist" || r === "lawyer") return "lawyer";
  return null;
}
// Values a role may not hold are dropped before anything is sent (§3: a role
// change during onboarding clears incompatible values).
export function directionsForRole(role: ProRole, picked: readonly string[]): Direction[] {
  const allowed = directionsFor(role);
  return [...new Set(picked)].filter((d): d is Direction => isDirection(d) && allowed.includes(d));
}

export const REVIEW_STATES = ["pending", "approved", "rejected"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];
function reviewStateOf(raw: unknown): ReviewState {
  const s = asStr(raw).toLowerCase();
  if (s === "approved" || s === "verified" || s === "active") return "approved";
  if (s === "rejected" || s === "declined") return "rejected";
  return "pending";
}

export const PROVIDERS = ["click", "atmos"] as const;
export type Provider = (typeof PROVIDERS)[number];

const time = (v: unknown): string => {
  const s = asStr(v);
  return s && Number.isFinite(parseServerTime(s)) ? s : "";
};
const firstStr = (d: Dict, ...keys: string[]): string => {
  for (const k of keys) {
    const v = asStr(d[k]).trim();
    if (v) return v;
  }
  return "";
};
// A person attached to an item: an object with a name, or a bare name.
function personName(d: Dict, ...keys: string[]): string {
  for (const k of keys) {
    const v = d[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    const o = asDict(v);
    const n = firstStr(o, "name", "full_name", "display_name");
    if (n) return n;
  }
  return "";
}
const listOf = (raw: unknown, ...keys: string[]): unknown[] => {
  if (Array.isArray(raw)) return raw;
  const d = asDict(raw);
  for (const k of keys) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
};
// A trial record is titled "Sinov · …" by the server; the screens say it with
// a mark of their own (`trial`), so the name is shown without it.
export const bareTitle = (v: string): string => v.replace(/^\s*sinov\s*·\s*/i, "");
const optNum = (d: Dict, ...keys: string[]): number | null => {
  for (const k of keys) {
    const v = d[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
};

// Seconds left until a server time, never negative; NaN for no time.
export function secondsLeft(iso: string, now = Date.now()): number {
  const at = parseServerTime(iso);
  if (!Number.isFinite(at)) return Number.NaN;
  return Math.max(0, Math.floor((at - now) / 1000));
}
// "4:05" / "1:02:03" for a countdown.
export function fmtCountdown(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "";
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// ── Practice and duty (§3) ───────────────────────────────────────────────

export type Shift = { days: number[]; start: string; end: string };
export type Practice = {
  role: ProRole | null;
  directions: Direction[];
  // Per-area review, apart from the account's own verification.
  areaStatus: Partial<Record<Direction, ReviewState>>;
  specialties: string[];
  choices: { value: string; label: string }[];
  sos: boolean;
  onDuty: boolean;
  ordinaryDuringSos: boolean;
  schedule: Shift[];
  // The server's own verdict on whether new work can arrive now.
  active: boolean | null;
  nextShiftStart: string;
  nextShiftEnd: string;
  // Anything else the server sent, kept so a PUT never drops it.
  extra: Dict;
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
function shiftOf(raw: unknown): Shift | null {
  const d = asDict(raw);
  const days = [...new Set(asArr(d.days).map((x) => asNum(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort((a, b) => a - b);
  const start = asStr(d.start).slice(0, 5);
  const end = asStr(d.end).slice(0, 5);
  if (!HHMM.test(start) || !HHMM.test(end)) return null;
  return { days, start, end };
}

const PRACTICE_KEYS = ["directions", "specialties", "sos", "on_duty", "ordinary_during_sos", "schedule"] as const;
const READ_ONLY_KEYS = ["choices", "active", "next_shift", "next_shift_start", "next_shift_end", "direction_status", "directions_status", "areas", "approved", "rejected", "reviewer", "reviewed_at", "role", "seller_type", "revision"];

export function practiceOf(raw: unknown): Practice {
  const d = asDict(raw);
  const role = proRoleOf(firstStr(d, "role", "seller_type"));
  const areaStatus: Partial<Record<Direction, ReviewState>> = {};
  // The backend's review result (practice.py view): `approved` and `rejected`
  // lists of directions; a chosen direction in neither is still pending.
  if (Array.isArray(d.approved) || Array.isArray(d.rejected)) {
    const ok = new Set(asArr(d.approved).map((x) => asStr(x)));
    const no = new Set(asArr(d.rejected).map((x) => asStr(x)));
    for (const x of asArr(d.directions)) {
      const dir = asStr(x);
      if (isDirection(dir)) areaStatus[dir] = ok.has(dir) ? "approved" : no.has(dir) ? "rejected" : "pending";
    }
  }
  const statusRaw = d.direction_status ?? d.directions_status ?? d.areas;
  if (Array.isArray(statusRaw)) {
    for (const x of statusRaw) {
      const r = asDict(x);
      const dir = firstStr(r, "direction", "area", "key");
      if (isDirection(dir)) areaStatus[dir] = reviewStateOf(r.status);
    }
  } else {
    for (const [k, v] of Object.entries(asDict(statusRaw))) if (isDirection(k)) areaStatus[k] = reviewStateOf(typeof v === "object" ? asDict(v).status : v);
  }
  // `choices`: the specialty list (strings or {value,label}); a dict with a
  // `specialties` list is read too.
  const choicesRaw = Array.isArray(d.choices) ? d.choices : asArr(asDict(d.choices).specialties);
  const choices = choicesRaw
    .map((x) => (typeof x === "string" ? { value: x, label: x } : { value: firstStr(asDict(x), "value", "key", "code"), label: firstStr(asDict(x), "label", "title", "name") }))
    .filter((c) => c.value)
    .map((c) => ({ value: c.value, label: c.label || c.value }));
  const next = asDict(d.next_shift);
  const extra: Dict = {};
  for (const [k, v] of Object.entries(d)) if (!(PRACTICE_KEYS as readonly string[]).includes(k) && !READ_ONLY_KEYS.includes(k)) extra[k] = v;
  return {
    role,
    directions: [...new Set(asArr(d.directions).map((x) => asStr(x)))].filter(isDirection),
    areaStatus,
    specialties: [...new Set(asArr(d.specialties).map((x) => asStr(x)).filter(Boolean))],
    choices,
    sos: d.sos === true,
    onDuty: d.on_duty === true,
    ordinaryDuringSos: d.ordinary_during_sos === true,
    schedule: asArr(d.schedule).map(shiftOf).filter((s): s is Shift => !!s),
    active: typeof d.active === "boolean" ? d.active : null,
    nextShiftStart: time(next.start ?? d.next_shift_start ?? (typeof d.next_shift === "string" ? d.next_shift : "")),
    nextShiftEnd: time(next.end ?? d.next_shift_end),
    extra,
  };
}

export type PracticeEdit = Pick<Practice, "directions" | "specialties" | "sos" | "onDuty" | "ordinaryDuringSos" | "schedule">;

// What a shift row says is wrong, or "" when it is fine (§3: no day, a
// malformed time, or the same start and end).
export type ShiftIssue = "" | "days" | "time" | "same";
export function shiftIssue(s: Shift): ShiftIssue {
  if (!s.days.length) return "days";
  if (!HHMM.test(s.start) || !HHMM.test(s.end)) return "time";
  if (s.start === s.end) return "same";
  return "";
}
// A shift whose end is not after its start runs past midnight into the next
// day; the end minute itself is outside it.
export const isOvernight = (s: Shift): boolean => s.end < s.start;

// Whether a moment falls inside the schedule, in Asia/Tashkent (UTC+5, no
// daylight time). Used only to explain the server's answer, never to decide.
export function inSchedule(schedule: Shift[], at: Date): boolean {
  const t = new Date(at.getTime() + 5 * 3600_000);
  const dow = ((t.getUTCDay() + 6) % 7) + 1; // Monday 1 … Sunday 7
  const hm = `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
  const prev = dow === 1 ? 7 : dow - 1;
  return schedule.some((s) => {
    if (shiftIssue(s)) return false;
    if (!isOvernight(s)) return s.days.includes(dow) && hm >= s.start && hm < s.end;
    return (s.days.includes(dow) && hm >= s.start) || (s.days.includes(prev) && hm < s.end);
  });
}

// §3: the PUT replaces the settings, so the latest profile is fetched first,
// unrelated fields it carries are kept, and the whole editable object goes.
export function practiceBody(latest: Practice, edit: PracticeEdit): Dict {
  const role = latest.role;
  const directions = role ? directionsForRole(role, edit.directions) : edit.directions;
  return {
    ...latest.extra,
    directions,
    specialties: [...new Set(edit.specialties)],
    // SOS is offered to advocates only.
    sos: role === "advocate" ? edit.sos : false,
    on_duty: edit.onDuty,
    ordinary_during_sos: role === "advocate" ? edit.ordinaryDuringSos : false,
    schedule: edit.schedule.map((s) => ({ days: [...s.days].sort((a, b) => a - b), start: s.start, end: s.end })),
  };
}

export async function getPractice(signal?: AbortSignal): Promise<Practice> {
  return practiceOf(await http("/workspace/practice", { signal }));
}
export async function savePractice(edit: PracticeEdit): Promise<Practice> {
  const latest = await getPractice();
  const saved = await http("/workspace/practice", { method: "PUT", body: JSON.stringify(practiceBody(latest, edit)) });
  // Some deployments answer the PUT with {ok:true}: read it back then.
  const d = asDict(saved);
  return "directions" in d || "on_duty" in d ? practiceOf(saved) : getPractice();
}

// The specialty choices are server values (Uzbek names such as "YTH");
// the screen translates the ones it knows and shows any other as sent.
const SPECIALTY_KEYS: Record<string, string> = {
  yth: "roadAccidents", "road accidents": "roadAccidents", road_accidents: "roadAccidents",
  "oila va nikoh": "family", family: "family", "family and marriage": "family", family_marriage: "family",
  meros: "inheritance", inheritance: "inheritance",
  mehnat: "employment", employment: "employment", labor: "employment",
  "kochmas mulk": "realEstate", "real estate": "realEstate", real_estate: "realEstate",
  yer: "land", land: "land",
  soliq: "taxes", taxes: "taxes", tax: "taxes",
  bojxona: "customs", customs: "customs",
  "bank va kredit": "banking", banking: "banking", "banking and credit": "banking", banking_credit: "banking",
  sugurta: "insurance", insurance: "insurance",
  "korporativ nizolar": "corporate", corporate: "corporate", "corporate disputes": "corporate", corporate_disputes: "corporate",
  "intellektual mulk": "ip", ip: "ip", "intellectual property": "ip", intellectual_property: "ip",
  it: "it",
  migratsiya: "migration", migration: "migration",
  "istemolchilar huquqlari": "consumer", consumer: "consumer", "consumer rights": "consumer", consumer_rights: "consumer",
};
export function specialtyKey(value: string): string {
  const k = value.toLowerCase().replace(/[\u2018\u2019\u02BB\u02BC'`]/g, "").replace(/\s+/g, " ").trim();
  return SPECIALTY_KEYS[k] ?? "";
}

// ── Urgent documents (§4 B) ──────────────────────────────────────────────

export const URGENT_DOC_CODES = ["lighter_measure", "prosecutor", "crime_report", "expert", "evidence", "reconciliation", "detention_appeal", "sentence_appeal", "other"] as const;
export const DOC_DESC_MAX = 10_000;
export const DOC_TEXT_MAX = 200_000;

export type DocOffer = { code: string; title: string; price: number | null; minutes: number | null; enabled: boolean; revision: number; direction: string; trial: boolean; templateUrl: string };
export type UrgentDocItem = {
  key: string;
  sosId: string;
  code: string;
  title: string;
  status: string;
  trial: boolean;
  roomId: string;
  // Final files (the backend's own routes); "" while there are none.
  files: { docx: string; pdf: string };
  description: string;
  price: number | null;
  minutes: number | null;
  deadlineAt: string;
  paymentUrl: string;
  advocate: string;
  client: string;
  revision: number;
  // Delivered text (client, completed) and the advocate's own draft.
  result: string;
  draft: string;
  fileUrl: string;
  createdAt: string;
  reason: string;
};
export type UrgentDocs = { role: string; manage: boolean; trial: boolean; catalog: DocOffer[]; items: UrgentDocItem[]; offerTimeout: { seconds: number; revision: number } | null };

function docOfferOf(raw: unknown, catalogRevision: number): DocOffer {
  const d = asDict(raw);
  const price = optNum(d, "price", "amount");
  const minutes = optNum(d, "minutes", "preparation_minutes", "prep_minutes");
  return {
    code: asStr(d.code),
    title: bareTitle(firstStr(d, "title", "name", "label")),
    trial: d.trial === true,
    templateUrl: routeOf(d.template_url),
    price,
    minutes,
    // Placeholders never sell: no price or time means not offered (§6).
    enabled: d.enabled !== false && d.active !== false && price !== null && price > 0 && minutes !== null && minutes > 0,
    revision: optNum(d, "revision") ?? catalogRevision,
    direction: firstStr(d, "direction") || "criminal",
  };
}
// A file route of the backend itself: read with the session, never opened as
// a bare link, and nothing else is accepted.
const routeOf = (v: unknown): string => (typeof v === "string" && /^\/workspace\/urgent-documents\/[\w/.-]+$/.test(v) && !v.includes("..") ? v : "");
function urlOf(d: Dict, ...keys: string[]): string {
  const u = firstStr(d, ...keys);
  return /^https?:\/\//i.test(u) ? u : "";
}
export function urgentDocItemOf(raw: unknown): UrgentDocItem {
  const d = asDict(raw);
  const trial = d.trial === true;
  const files = asDict(d.files);
  return {
    key: firstStr(d, "key", "uid", "id"),
    sosId: firstStr(d, "sos_id"),
    code: asStr(d.code),
    title: bareTitle(firstStr(d, "title", "name")),
    status: asStr(d.status).toLowerCase(),
    trial,
    roomId: firstStr(d, "room_id"),
    files: { docx: routeOf(files.docx), pdf: routeOf(files.pdf) },
    description: asStr(d.description),
    // A trial's amount is 0 because nothing is charged, not because it is free.
    price: trial ? null : optNum(d, "price", "amount"),
    minutes: optNum(d, "minutes", "preparation_minutes"),
    deadlineAt: time(d.deadline_at),
    paymentUrl: urlOf(d, "payment_url", "checkout_url"),
    advocate: personName(d, "advocate", "lawyer", "assignee", "advocate_name"),
    client: personName(d, "client", "client_name"),
    revision: asNum(d.revision),
    result: typeof d.result === "string" ? d.result : asStr(asDict(d.result).text),
    draft: firstStr(d, "text", "draft") || (typeof d.result === "string" ? d.result : asStr(asDict(d.result).text)),
    fileUrl: urlOf(d, "file_url", "result_url", "pdf_url"),
    createdAt: time(d.created_at),
    reason: firstStr(d, "reason", "status_reason", "cancel_reason"),
  };
}
export function urgentDocsOf(raw: unknown): UrgentDocs {
  const d = asDict(raw);
  const catRev = asNum(d.revision ?? d.catalog_revision);
  const ot = asDict(d.offer_timeout);
  const seconds = optNum(ot, "seconds") ?? optNum(d, "offer_timeout_seconds");
  return {
    role: asStr(d.role),
    manage: d.manage === true,
    trial: d.trial === true,
    catalog: listOf(d.catalog, "items").map((x) => docOfferOf(x, catRev)).filter((c) => c.code),
    items: listOf(d.items).map(urgentDocItemOf).filter((x) => x.key),
    offerTimeout: seconds === null ? null : { seconds, revision: asNum(ot.revision ?? d.offer_timeout_revision) },
  };
}
export async function getUrgentDocs(signal?: AbortSignal): Promise<UrgentDocs> {
  return urgentDocsOf(await http("/workspace/urgent-documents", { signal }));
}
export async function orderUrgentDoc(input: { code: string; revision: number; description: string; provider: Provider }): Promise<{ item: UrgentDocItem; paymentUrl: string }> {
  const raw = asDict(await http("/workspace/urgent-documents", { method: "POST", body: JSON.stringify(input) }));
  const item = urgentDocItemOf(raw.item ?? raw);
  return { item, paymentUrl: urlOf(raw, "payment_url", "checkout_url") || item.paymentUrl };
}
export async function saveUrgentDocResult(key: string, input: { revision: number; text: string; deliver: boolean }): Promise<UrgentDocItem> {
  const raw = asDict(await http(`/workspace/urgent-documents/${encodeURIComponent(key)}/result`, { method: "PUT", body: JSON.stringify(input) }));
  return urgentDocItemOf(raw.item ?? raw);
}

// ── Practice area review (staff with lawyers.verify, §3) ─────────────────
// GET /workspace/practice/reviews lists every advocate's and lawyer's chosen
// areas with the review so far; PUT …/{user_id} decides every chosen area as
// approved or rejected, with the record's revision (409 when it changed, or
// when the profile / licence is not verified yet). Ordinary orders and SOS
// reach a professional only for approved areas while on duty.
export type PracticeReview = {
  userId: string;
  name: string;
  role: ProRole | null;
  directions: Direction[];
  approved: Direction[];
  rejected: Direction[];
  specialties: string[];
  onDuty: boolean;
  sos: boolean;
  active: boolean;
  revision: number;
  // Who decided last (an account id, never shown) and when; "" before that.
  reviewer: string;
  reviewedAt: string;
};
export function practiceReviewOf(raw: unknown): PracticeReview {
  const d = asDict(raw);
  const dirs = (v: unknown) => asArr(v).map((x) => asStr(x)).filter(isDirection);
  return {
    userId: firstStr(d, "user_id", "id"),
    name: firstStr(d, "name", "full_name"),
    role: proRoleOf(firstStr(d, "role", "seller_type")),
    directions: dirs(d.directions),
    approved: dirs(d.approved),
    rejected: dirs(d.rejected),
    specialties: asArr(d.specialties).map((x) => asStr(x)).filter(Boolean),
    onDuty: d.on_duty === true,
    sos: d.sos === true,
    active: d.active === true,
    revision: asNum(d.revision),
    reviewer: firstStr(d, "reviewer"),
    reviewedAt: time(d.reviewed_at),
  };
}
/** A chosen area with no decision yet. */
export const reviewPending = (r: PracticeReview) => r.directions.some((x) => !r.approved.includes(x) && !r.rejected.includes(x));
export async function getPracticeReviews(signal?: AbortSignal): Promise<PracticeReview[]> {
  return listOf(await http("/workspace/practice/reviews", { signal }), "items").map(practiceReviewOf).filter((r) => r.userId);
}
export async function savePracticeReview(userId: string, input: { approved: Direction[]; rejected: Direction[]; revision: number }): Promise<PracticeReview> {
  const raw = asDict(await http(`/workspace/practice/reviews/${encodeURIComponent(userId)}`, { method: "PUT", body: JSON.stringify(input) }));
  return practiceReviewOf({ user_id: userId, ...raw });
}

// ── Consultation and attendance (§4 C) ───────────────────────────────────

export const ATT_DESC_MAX = 5_000;
export const DEST_MAX = 500;
export type VisitOption = { label: string; price: number | null };
export type AttendanceOffer = { direction: Direction; trial: boolean; enabled: boolean; fee: number | null; minutes: number | null; holdMinutes: number | null; options: VisitOption[]; revision: number };
export type AttendanceItem = {
  uid: string;
  sosId: string;
  status: string;
  trial: boolean;
  // While the advocate's phone rings: until when this one is asked.
  ringUntil: string;
  answeredAt: string;
  // Nobody answered and nobody is left to ask: an operator is the way on.
  operatorHelp: boolean;
  direction: string;
  description: string;
  destination: string;
  advocate: string;
  client: string;
  roomId: string;
  activeCallId: string;
  options: VisitOption[];
  selected: number | null;
  holdUntil: string;
  checkoutUrl: string;
  paymentUrl: string;
  fee: number | null;
  createdAt: string;
  deadlineAt: string;
  reason: string;
  // Server permissions when sent; null means the item did not say.
  canCancel: boolean | null;
  canSupport: boolean | null;
  // Paid by the plan (the backend lets such a case be cancelled while it waits).
  byPlan: boolean;
  canDecide: boolean | null;
};
export type Usage = { active: boolean; remainingSeconds: number | null; limitSeconds: number | null; resetAt: string };
export type Attendance = { trial: boolean; catalog: AttendanceOffer[]; items: AttendanceItem[]; usage: Usage };

function optionsOf(raw: unknown): VisitOption[] {
  return asArr(raw).map((x) => {
    const o = asDict(x);
    return { label: bareTitle(firstStr(o, "label", "title", "name")), price: optNum(o, "price", "amount") };
  });
}
// Three distinct nonblank labels with positive prices (§6).
export function optionsComplete(opts: VisitOption[]): boolean {
  if (opts.length !== 3) return false;
  const labels = opts.map((o) => o.label.trim().toLowerCase());
  return labels.every(Boolean) && new Set(labels).size === 3 && opts.every((o) => o.price !== null && o.price > 0);
}
function attendanceOfferOf(raw: unknown, catRev: number): AttendanceOffer | null {
  const d = asDict(raw);
  const direction = asStr(d.direction);
  if (!isDirection(direction)) return null;
  const fee = optNum(d, "fee", "price");
  const minutes = optNum(d, "minutes");
  const options = optionsOf(d.options);
  return {
    direction,
    trial: d.trial === true,
    // Never offered with placeholders (§6).
    enabled: d.enabled !== false && fee !== null && fee > 0 && minutes !== null && minutes > 0 && optionsComplete(options),
    fee,
    minutes,
    holdMinutes: optNum(d, "hold_minutes"),
    options,
    revision: optNum(d, "revision") ?? catRev,
  };
}
const flag = (d: Dict, ...keys: string[]): boolean | null => {
  for (const k of keys) if (typeof d[k] === "boolean") return d[k] as boolean;
  return null;
};
export function attendanceItemOf(raw: unknown): AttendanceItem {
  const d = asDict(raw);
  const sel = d.selected;
  const selected = typeof sel === "number" ? sel : typeof asDict(sel).option === "number" ? (asDict(sel).option as number) : typeof sel === "string" && /^[0-2]$/.test(sel) ? Number(sel) : null;
  const actions = asArr(d.allowed_actions ?? d.actions).map((x) => asStr(x));
  const has = (a: string) => (actions.length ? actions.includes(a) : null);
  return {
    uid: firstStr(d, "uid", "key", "id"),
    sosId: firstStr(d, "sos_id"),
    status: asStr(d.status).toLowerCase(),
    trial: d.trial === true,
    ringUntil: time(d.ring_until),
    answeredAt: time(d.answered_at),
    operatorHelp: d.operator_help === true,
    direction: asStr(d.direction),
    description: asStr(d.description),
    destination: asStr(d.destination),
    advocate: personName(d, "advocate", "lawyer", "assignee", "advocate_name"),
    client: personName(d, "client", "client_name"),
    roomId: firstStr(d, "room_id"),
    activeCallId: firstStr(d, "active_call_id"),
    options: optionsOf(d.options),
    selected: selected !== null && selected >= 0 && selected <= 2 ? selected : null,
    holdUntil: time(d.hold_until),
    checkoutUrl: urlOf(d, "checkout_url"),
    // The backend's item carries checkout_url and amount (attendance.py show).
    paymentUrl: urlOf(d, "payment_url", "checkout_url"),
    fee: d.trial === true ? null : optNum(d, "fee", "amount"),
    createdAt: time(d.created_at),
    deadlineAt: time(d.deadline_at),
    reason: firstStr(d, "reason", "status_reason", "cancel_reason", "review_reason"),
    canCancel: flag(d, "can_cancel") ?? has("cancel"),
    canSupport: flag(d, "can_support") ?? has("support"),
    byPlan: d.by_plan === true,
    canDecide: flag(d, "can_decide", "decision_allowed", "call_completed") ?? has("decision"),
  };
}
function usageOf(raw: unknown): Usage {
  const d = asDict(raw);
  return { active: d.active === true, remainingSeconds: optNum(d, "remaining_seconds"), limitSeconds: optNum(d, "limit_seconds"), resetAt: time(d.reset_at) };
}
export function attendanceOf(raw: unknown): Attendance {
  const d = asDict(raw);
  const catRev = asNum(d.revision ?? d.catalog_revision);
  return {
    trial: d.trial === true,
    catalog: listOf(d.catalog, "items").map((x) => attendanceOfferOf(x, catRev)).filter((x): x is AttendanceOffer => !!x),
    items: listOf(d.items).map(attendanceItemOf).filter((x) => x.uid),
    usage: usageOf(d.usage),
  };
}
export async function getAttendance(signal?: AbortSignal): Promise<Attendance> {
  return attendanceOf(await http("/workspace/attendance", { signal }));
}
export type AttendanceProvider = Provider | "subscription";
export async function startAttendance(input: { direction: Direction; revision: number; description: string; destination?: string; provider: AttendanceProvider }): Promise<{ item: AttendanceItem; paymentUrl: string }> {
  const body: Dict = { direction: input.direction, revision: input.revision, description: input.description, provider: input.provider };
  if (input.destination?.trim()) body.destination = input.destination.trim();
  const raw = asDict(await http("/workspace/attendance", { method: "POST", body: JSON.stringify(body) }));
  const item = attendanceItemOf(raw.item ?? raw);
  return { item, paymentUrl: urlOf(raw, "payment_url", "checkout_url") || item.paymentUrl || item.checkoutUrl };
}
export async function attendanceCheckout(uid: string, input: { option: number; provider: Provider; destination?: string }): Promise<{ item: AttendanceItem; checkoutUrl: string }> {
  const body: Dict = { option: input.option, provider: input.provider };
  if (input.destination?.trim()) body.destination = input.destination.trim();
  const raw = asDict(await http(`/workspace/attendance/${encodeURIComponent(uid)}/checkout`, { method: "POST", body: JSON.stringify(body) }));
  const item = attendanceItemOf(raw.item ?? raw);
  return { item, checkoutUrl: urlOf(raw, "checkout_url", "payment_url") || item.checkoutUrl };
}
export async function attendanceDecision(uid: string, input: { action: "finish" | "offer"; destination?: string }): Promise<AttendanceItem> {
  const body: Dict = { action: input.action };
  if (input.destination?.trim()) body.destination = input.destination.trim();
  const raw = asDict(await http(`/workspace/attendance/${encodeURIComponent(uid)}/decision`, { method: "POST", body: JSON.stringify(body) }));
  return attendanceItemOf(raw.item ?? raw);
}
export async function attendanceSupport(uid: string): Promise<void> {
  await http(`/workspace/attendance/${encodeURIComponent(uid)}/support`, { method: "POST", body: "{}" });
}

// The client-facing step for each server state (§4 C table).
export type AttendanceStage = "calling" | "pay" | "search" | "waiting" | "consult" | "choose" | "visitPay" | "confirmed" | "travel" | "arrived" | "done" | "review" | "closed";
export function attendanceStage(status: string): AttendanceStage {
  switch (status) {
    case "calling": return "calling";
    case "payment_pending": return "pay";
    case "ready_for_assignment": return "search";
    case "lawyer_offered": return "waiting";
    case "consulting": return "consult";
    case "attendance_hold": return "choose";
    case "attendance_payment": return "visitPay";
    case "assigned": return "confirmed";
    case "on_the_way": return "travel";
    case "arrived": return "arrived";
    case "completed": return "done";
    case "review_required": return "review";
    default: return "closed";
  }
}
// States that still need someone's attention, as opposed to history.
/** The advocate has answered, no call is on, and the client waits for what comes next. */
export const awaitsDecision = (it: Pick<AttendanceItem, "status" | "activeCallId" | "answeredAt" | "canDecide">): boolean =>
  it.status === "consulting" && !it.activeCallId && (it.canDecide ?? !!it.answeredAt);
export const isLiveAttendance = (s: string) => !["completed", "expired", "cancelled", "canceled"].includes(s);
export const isLiveDoc = (s: string) => !["completed", "expired", "cancelled", "canceled"].includes(s);
// Cancellation, as the backend allows it (attendance.py cancel): before
// payment, while a visit option is held or being paid; a case paid by the
// plan also while it waits for or is offered to a lawyer. The item's own
// flag wins when the backend sends one.
export const CANCELLABLE = ["payment_pending", "attendance_hold", "attendance_payment"];
const CANCELLABLE_BY_PLAN = ["ready_for_assignment", "lawyer_offered"];
export const canCancelAttendance = (it: AttendanceItem) =>
  it.canCancel !== null ? it.canCancel : CANCELLABLE.includes(it.status) || ((it.byPlan || it.trial) && CANCELLABLE_BY_PLAN.includes(it.status));
// "Ask for help" (attendance.py support): during the consultation, and for
// the client also while the case waits for a lawyer.
export const canSupportAttendance = (it: AttendanceItem, side: "client" | "advocate") =>
  it.canSupport !== null ? it.canSupport : it.status === "consulting" || (side === "client" && it.status === "ready_for_assignment");

// ── Cancellation reasons (§5) ────────────────────────────────────────────

export const CANCEL_REASONS = ["price_high", "no_advocate", "changed_mind", "advocate_declined", "unreachable", "other"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
export const CANCEL_TEXT_MAX = 1_500;
// "" when the pick may be sent; otherwise what is missing.
export function cancelIssue(code: string, text: string, max: number = CANCEL_TEXT_MAX): "" | "pick" | "text" | "long" {
  if (!(CANCEL_REASONS as readonly string[]).includes(code)) return "pick";
  if (text.length > max) return "long";
  // "Other" needs a meaningful reason: a few real letters, not dots.
  if (code === "other" && text.replace(/[^\p{L}\p{N}]/gu, "").length < 3) return "text";
  return "";
}
export async function cancelAttendance(uid: string, input: { reason_code: CancelReason; reason?: string }): Promise<AttendanceItem> {
  const body: Dict = { reason_code: input.reason_code };
  if (input.reason?.trim()) body.reason = input.reason.trim();
  const raw = asDict(await http(`/workspace/attendance/${encodeURIComponent(uid)}/cancel`, { method: "POST", body: JSON.stringify(body) }));
  return attendanceItemOf(raw.item ?? raw);
}

// ── Operator consent (§4 A) ──────────────────────────────────────────────

export const CONSENT_DECISIONS = ["once", "session", "reject", "revoke"] as const;
export type ConsentDecision = (typeof CONSENT_DECISIONS)[number];
export type Consent = {
  key: string;
  ticketId: string;
  ticketRef: string;
  operator: string;
  action: string;
  scope: string;
  status: string;
  decision: string;
  expiresAt: string;
};
// The row keeps the client's answer as its state (consent.py): once, session,
// reject, revoke — and "revoked" when the server itself ends a grant. The
// screens read one word for each.
const CONSENT_WORDS: Record<string, string> = { reject: "rejected", declined: "rejected", revoke: "revoked", withdrawn: "revoked" };
export function consentOf(raw: unknown): Consent {
  const d = asDict(raw);
  const ticket = asDict(d.ticket);
  return {
    key: firstStr(d, "key", "id", "uid"),
    ticketId: firstStr(d, "ticket_id") || firstStr(ticket, "id"),
    ticketRef: firstStr(d, "ticket_ref", "ticket_number", "work_id") || firstStr(ticket, "work_id", "number", "ref"),
    operator: personName(d, "operator", "requested_by", "operator_name"),
    action: firstStr(d, "action"),
    scope: firstStr(d, "scope", "scope_text", "description"),
    status: CONSENT_WORDS[firstStr(d, "status").toLowerCase()] ?? (firstStr(d, "status").toLowerCase() || "pending"),
    // After the client answers, the backend keeps the answer as the status
    // (once | session — consent.py); an explicit decision field wins.
    decision: firstStr(d, "decision").toLowerCase() || (["once", "session"].includes(firstStr(d, "status").toLowerCase()) ? firstStr(d, "status").toLowerCase() : ""),
    expiresAt: time(d.expires_at ?? d.expiry ?? d.valid_until),
  };
}
// Waiting for the client's answer / a grant the client can still withdraw.
export const consentPending = (c: Consent, now = Date.now()) => (c.status === "pending" || c.status === "requested") && !(c.expiresAt && secondsLeft(c.expiresAt, now) === 0);
// A grant still in force is "once" or "session" (consent.py; revoke is
// accepted only then); older names are kept for an older backend.
export const consentWithdrawable = (c: Consent, now = Date.now()) => ["once", "session", "granted", "active", "approved"].includes(c.status) && !(c.expiresAt && secondsLeft(c.expiresAt, now) === 0);
// The operator's side (2026-12-21 web guide §4A): ask the ticket's client
// for permission to act for them, and read the latest answer for the ticket.
// One request at a time per ticket; it expires in 10 minutes. Assisted
// purchases answer 403 client_consent_required without one.
export type ConsentAction = "plan" | "document" | "service" | "urgent";
export async function askConsent(ticketId: string, action: ConsentAction): Promise<Consent> {
  return consentOf(await http(`/workspace/consents/${encodeURIComponent(ticketId)}`, { method: "POST", body: JSON.stringify({ action }) }));
}
export async function getTicketConsent(ticketId: string, signal?: AbortSignal): Promise<Consent | null> {
  const list = listOf(await http(`/workspace/consents?ticket_id=${encodeURIComponent(ticketId)}`, { signal }), "items", "consents").map(consentOf).filter((c) => c.key);
  return list[0] ?? null;
}
/** Whether this grant lets the operator do `action` now (consent.py consume). */
export const consentCovers = (c: Consent | null, action: ConsentAction, now = Date.now()) =>
  !!c && !(c.expiresAt && secondsLeft(c.expiresAt, now) === 0) && (c.status === "session" || (c.status === "once" && c.action === action));
export const isConsentRequired = (e: unknown) => e instanceof ApiError && (e.code === "client_consent_required" || asDict(asDict(e.data).detail).code === "client_consent_required");
export async function getConsents(signal?: AbortSignal): Promise<Consent[]> {
  return listOf(await http("/workspace/consents", { signal }), "items", "consents").map(consentOf).filter((c) => c.key);
}
export async function decideConsent(key: string, decision: ConsentDecision): Promise<Consent | null> {
  const raw = await http(`/workspace/consents/${encodeURIComponent(key)}`, { method: "PATCH", body: JSON.stringify({ decision }) });
  const c = consentOf(asDict(raw).item ?? raw);
  return c.key ? c : null;
}
export const CONSENT_EVENT = "assist.consent";

// ── SOS offer to a professional (§3) ─────────────────────────────────────

export const OFFER_EVENT = "sos.assignment_offer";
export type SosOffer = { sosId: string; trial: boolean; kind: string; direction: string; summary: string; deadlineAt: string };
// The event in any of its envelopes: top level, `data`, `payload`, or a
// notification.created wrapping it.
export function sosOfferOf(ev: Dict): SosOffer | null {
  const n = asDict(asDict(ev.notification).data);
  const name = asStr(ev.event) === "notification.created" ? asStr(n.event) : asStr(ev.event);
  if (name !== OFFER_EVENT) return null;
  const src = [ev, asDict(ev.data), asDict(ev.payload), n].find((x) => firstStr(x, "sos_id")) ?? {};
  const sosId = firstStr(src, "sos_id");
  if (!sosId) return null;
  return {
    sosId,
    trial: src.trial === true,
    kind: firstStr(src, "kind", "type"),
    direction: firstStr(src, "direction"),
    summary: bareTitle(firstStr(src, "summary", "description", "case_summary")),
    deadlineAt: time(src.deadline_at),
  };
}
// The advocate's own queue (GET /workspace/sos?space=pro): offers still open
// for an answer, and the cases already accepted. The socket event carries
// only the id and the deadline; this is where the rest of an offer is read,
// and what brings it back after a reload or a lost connection.
export type ProSosCase = { sosId: string; trial: boolean; kind: string; status: string; title: string; direction: string; specialty: string; region: string; description: string; destination: string; createdAt: string };
export type ProSosQueue = { offers: SosOffer[]; cases: ProSosCase[] };
export function proSosQueueOf(raw: unknown): ProSosQueue {
  const offers: SosOffer[] = [];
  const cases: ProSosCase[] = [];
  for (const r of listOf(raw, "items")) {
    const d = asDict(r);
    const sosId = firstStr(d, "id");
    if (!sosId) continue;
    const kind = firstStr(d, "category");
    const status = firstStr(d, "status").toLowerCase();
    // A call for help is titled with its code ("SOS traffic_accident"): the
    // screens name it by its category instead.
    const title = /^SOS\s+[a-z_]+$/.test(firstStr(d, "title")) ? "" : bareTitle(firstStr(d, "title"));
    const trial = d.trial === true;
    const direction = firstStr(d, "direction");
    if (status === "lawyer_offered") offers.push({ sosId, trial, kind, direction, summary: title, deadlineAt: time(d.lawyer_accept_deadline_at) });
    else cases.push({ sosId, trial, kind, status, title, direction, specialty: firstStr(d, "specialty"), region: firstStr(d, "region"), description: firstStr(d, "description"), destination: firstStr(d, "destination"), createdAt: time(d.created_at) });
  }
  return { offers, cases };
}
export async function getProSos(signal?: AbortSignal): Promise<ProSosQueue> {
  return proSosQueueOf(await http("/workspace/sos?space=pro", { signal }));
}
// Urgent documents and visits have panels of their own; what is left are the
// calls for help an operator passed on.
export const isPlainSos = (c: { kind: string }) => c.kind !== "urgent_document" && c.kind !== "urgent_attendance";

// The advocate moves an accepted case one step at a time (PATCH /sos/{id});
// any other step is refused with sos_status_transition_forbidden.
export const PRO_STEPS = ["assigned", "on_the_way", "arrived", "completed"] as const;
export type ProStep = (typeof PRO_STEPS)[number];
export function nextProStep(status: string): ProStep | null {
  const at = (PRO_STEPS as readonly string[]).indexOf(status);
  return at < 0 ? null : (PRO_STEPS[at + 1] ?? null);
}
export async function setProStep(sosId: string, status: ProStep): Promise<void> {
  await http(`/sos/${encodeURIComponent(sosId)}`, { method: "PATCH", body: JSON.stringify({ status }) });
}
export async function answerSosOffer(sosId: string, decision: { decision: "accept" } | { decision: "reject"; reason: string }): Promise<void> {
  await http(`/marketplace/me/sos/${encodeURIComponent(sosId)}/offer-response`, { method: "POST", body: JSON.stringify(decision) });
}

// ── SOS price editors (§6) ───────────────────────────────────────────────

export const DOC_MINUTES = { min: 1, max: 43_200 } as const;
export const OFFER_SECONDS = { min: 5, max: 3_600 } as const;
export const CONSULT_MINUTES = { min: 1, max: 480 } as const;
export const HOLD_MINUTES = { min: 1, max: 1_440 } as const;
const PRICE = { min: 1, max: 2_147_483_647 };
const inRange = (n: number | null, r: { min: number; max: number }) => n !== null && Number.isInteger(n) && n >= r.min && n <= r.max;

// Every field is checked whether or not the entry is on sale: the server
// takes a full, valid set each time (urgent_docs.py Price, attendance.py
// Tariff), and refuses anything less with a 422.
export function docPriceIssue(v: { price: number | null; minutes: number | null; enabled: boolean }): "" | "price" | "minutes" {
  if (!inRange(v.price, PRICE)) return "price";
  if (!inRange(v.minutes, DOC_MINUTES)) return "minutes";
  return "";
}
export function attendancePriceIssue(v: { enabled: boolean; fee: number | null; minutes: number | null; holdMinutes: number | null; options: VisitOption[] }): "" | "fee" | "minutes" | "hold" | "options" {
  if (!inRange(v.fee, PRICE)) return "fee";
  if (!inRange(v.minutes, CONSULT_MINUTES)) return "minutes";
  if (!inRange(v.holdMinutes, HOLD_MINUTES)) return "hold";
  if (!optionsComplete(v.options) || v.options.some((o) => !inRange(o.price, PRICE))) return "options";
  return "";
}
export async function saveDocPrice(code: string, input: { revision: number; price: number; minutes: number; enabled: boolean }): Promise<unknown> {
  return http(`/workspace/urgent-documents/catalog/${encodeURIComponent(code)}`, { method: "PUT", body: JSON.stringify(input) });
}
export async function saveOfferTimeout(input: { revision: number; seconds: number }): Promise<unknown> {
  return http("/workspace/urgent-documents/offer-timeout", { method: "PUT", body: JSON.stringify(input) });
}
export async function saveAttendancePrice(direction: Direction, input: { revision: number; enabled: boolean; fee: number; minutes: number; hold_minutes: number; options: { label: string; price: number }[] }): Promise<unknown> {
  return http(`/workspace/attendance/catalog/${encodeURIComponent(direction)}`, { method: "PUT", body: JSON.stringify(input) });
}

// ── Errors ───────────────────────────────────────────────────────────────

// The few answers the screens treat differently (§13): a stale revision or
// deadline, a payment requirement, missing permission, a gone record, and an
// invalid field. Anything else is "retry".
export type Fault = "conflict" | "busy" | "payment" | "denied" | "gone" | "invalid" | "consent" | "offline" | "retry";
export function faultOf(e: unknown): Fault {
  if (!(e instanceof ApiError)) return "retry";
  if (e.code === "client_consent_required") return "consent";
  if (e.status === 409) return "conflict";
  if (e.status === 423) return "busy";
  if (e.status === 402) return "payment";
  if (e.status === 401 || e.status === 403) return "denied";
  if (e.status === 404 || e.status === 410) return "gone";
  if (e.status === 413 || e.status === 422 || e.status === 400) return "invalid";
  if (e.status === 0) return "offline";
  return "retry";
}

// Registration (§3): advocates send one to four areas and their SOS choice,
// legal specialists civil and/or economic and never SOS, clients nothing.
export function registrationPractice(role: string, picked: readonly string[], sos: boolean): { directions?: Direction[]; sos?: boolean } {
  const pro = proRoleOf(role);
  if (!pro) return {};
  const directions = directionsForRole(pro, picked);
  return pro === "advocate" ? { directions, sos } : { directions };
}
