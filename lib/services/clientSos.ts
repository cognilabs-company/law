// The client's own SOS cases (2026-12-21 web contract §2, §4): GET /sos/me,
// GET /sos/{id} and the one change a client may make to a call for help,
// PATCH /sos/{id} {status:"cancelled"}. The list and the detail carry the
// same record (sos_record_to_dict) for all three journeys; `category` is
// urgent_document or urgent_attendance for the two that also have an item of
// their own in /workspace, and the situation's code for a call for help.
import { asArr, asDict, asStr, http, parseServerTime, type Dict } from "@/lib/http";
import { attendanceStage, bareTitle, isLiveAttendance, isLiveDoc, type AttendanceItem, type UrgentDocItem } from "./workspaceSos";

const time = (v: unknown): string => {
  const s = asStr(v);
  return s && Number.isFinite(parseServerTime(s)) ? s : "";
};
const first = (d: Dict, ...keys: string[]): string => {
  for (const k of keys) {
    const v = asStr(d[k]).trim();
    if (v) return v;
  }
  return "";
};

export type SosKind = "call" | "document" | "attendance";
export type SosStep = { status: string; at: string };
export type SosRecord = {
  id: string;
  kind: SosKind;
  ref: string;
  status: string;
  trial: boolean;
  category: string;
  title: string;
  description: string;
  destination: string;
  direction: string;
  operator: string;
  roomId: string;
  callId: string;
  paymentId: string;
  // not_created | pending | paid | subscription (paid with plan minutes) …
  paymentStatus: string;
  timeline: SosStep[];
  createdAt: string;
};

export const kindOf = (category: string): SosKind => (category === "urgent_document" ? "document" : category === "urgent_attendance" ? "attendance" : "call");

export function sosRecordOf(raw: unknown): SosRecord {
  const d = asDict(raw);
  const category = asStr(d.category);
  return {
    id: first(d, "id", "sos_id"),
    kind: kindOf(category),
    ref: first(d, "work_id"),
    status: asStr(d.status, "operator_ringing").toLowerCase(),
    trial: d.trial === true,
    category,
    title: bareTitle(asStr(d.title)),
    description: asStr(d.description).trim(),
    destination: asStr(d.destination).trim(),
    direction: asStr(d.direction),
    operator: first(d, "operator_name"),
    roomId: first(d, "chat_room_id", "room_id"),
    callId: first(d, "operator_call_id"),
    paymentId: first(d, "payment_id"),
    paymentStatus: asStr(d.payment_status).toLowerCase(),
    timeline: asArr(d.timeline ?? d.journey)
      .map((x) => ({ status: asStr(asDict(x).status).toLowerCase(), at: time(asDict(x).at) }))
      .filter((x) => x.status),
    createdAt: time(d.created_at),
  };
}

// ── What each state of a call for help means to the client ───────────────

export type SosStage = "ringing" | "waiting" | "operator" | "pay" | "search" | "offered" | "assigned" | "travel" | "arrived" | "done" | "cancelled" | "falseAlarm" | "expired" | "open";
const STAGES: Record<string, SosStage> = {
  operator_ringing: "ringing",
  operator_pending: "waiting",
  operator_connected: "operator",
  payment_pending: "pay",
  ready_for_assignment: "search",
  lawyer_offered: "offered",
  assigned: "assigned",
  on_the_way: "travel",
  arrived: "arrived",
  completed: "done",
  cancelled: "cancelled",
  canceled: "cancelled",
  false_alarm: "falseAlarm",
  expired: "expired",
};
// A state this list does not know reads "in progress", never as closed and
// never as an advocate being assigned.
export const sosStage = (status: string): SosStage => STAGES[status] ?? "open";
const CLOSED: readonly SosStage[] = ["done", "cancelled", "falseAlarm", "expired"];
export const isLiveSos = (r: { status: string }) => !CLOSED.includes(sosStage(r.status));
// Nobody but the operator can help right now: their number stays on the card.
const WITH_OPERATOR: readonly SosStage[] = ["ringing", "waiting", "operator", "search", "offered", "open"];
export const needsOperator = (s: SosStage) => WITH_OPERATOR.includes(s);
// The backend lets a client cancel until the end; the screen offers it while
// nothing has been paid and no advocate is on the case. Declining the
// operator's payment is this same cancel.
export const canCancelSos = (r: SosRecord) => r.kind === "call" && r.paymentStatus !== "paid" && ["ringing", "waiting", "operator", "pay"].includes(sosStage(r.status));

// Any kind of case, by its own rule.
export const isLiveCase = (r: SosRecord) => (r.kind === "document" ? isLiveDoc(r.status) : r.kind === "attendance" ? isLiveAttendance(r.status) : isLiveSos(r));

// The operator's in-app call: the record says who claimed the case, not
// whether the talk is still on. The call's own status does (§4 A: opening a
// record does not prove a voice connection).
export type OperatorCall = "unknown" | "live" | "ended" | "missed";
export function operatorCallOf(status: string, client = ""): OperatorCall {
  const s = status.toLowerCase();
  // The client's own seat in the call: never taken means it did not connect.
  const seat = client.toLowerCase();
  if (s === "active" || s === "ringing" || s === "paused") return "live";
  if (s === "missed" || s === "declined" || s === "rejected") return "missed";
  if (s === "ended" || s === "completed" || s === "closed") return ["missed", "declined", "invited", "busy"].includes(seat) ? "missed" : "ended";
  return "unknown";
}

// ── The case's steps, in order ───────────────────────────────────────────

const STEPS = new Set([
  "operator_ringing", "operator_pending", "operator_connected", "operator_assisting", "classified", "payment_pending", "ready_for_assignment", "lawyer_offered",
  "calling", "consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived", "completed", "cancelled", "false_alarm", "expired", "review_required",
]);
// "opened" first, then every known step; a step repeated in a row (the case
// offered to the next advocate) is told once, with its latest time.
export function caseSteps(r: Pick<SosRecord, "timeline" | "createdAt" | "status">): SosStep[] {
  const out: SosStep[] = [{ status: "opened", at: r.createdAt }];
  for (const s of r.timeline) {
    if (!STEPS.has(s.status) || s.status === "operator_ringing") continue;
    const last = out[out.length - 1];
    if (last.status === s.status) last.at = s.at || last.at;
    else out.push({ ...s });
  }
  // The current state is always the last step, also when the history is short.
  if (STEPS.has(r.status) && r.status !== "operator_ringing" && out[out.length - 1].status !== r.status) out.push({ status: r.status, at: "" });
  return out;
}

// ── Receipts: the consultation and the visit apart (§2) ──────────────────

export type ReceiptState = "trial" | "plan" | "paid" | "due" | "refunded" | "none";
export type Receipt = { kind: "consultation" | "visit" | "document" | "service"; amount: number | null; state: ReceiptState; label: string };
function stateOf(paymentStatus: string, open: boolean): ReceiptState {
  if (paymentStatus === "paid") return "paid";
  if (paymentStatus === "refunded") return "refunded";
  return open ? "due" : "none";
}
// Paid with plan minutes: the record says "subscription" until a visit is
// invoiced; after that its first step still is not a payment.
export const isByPlan = (r: SosRecord) => r.kind === "attendance" && !r.trial && (r.paymentStatus === "subscription" || (r.timeline.length > 0 && !r.timeline.some((s) => s.status === "payment_pending")));

export function attendanceReceipts(it: AttendanceItem, r: SosRecord | null): Receipt[] {
  const byPlan = r ? isByPlan(r) : it.byPlan;
  const visit = it.selected !== null ? it.options[it.selected] : undefined;
  if (it.trial) return [{ kind: "consultation", amount: null, state: "trial", label: "" }, ...(visit ? [{ kind: "visit" as const, amount: null, state: "trial" as const, label: visit.label }] : [])];
  const paying = attendanceStage(it.status) === "pay";
  const consultation: Receipt = {
    kind: "consultation",
    // The item carries the last invoice only: once the visit is invoiced, the
    // consultation's own sum is no longer known here and is not shown.
    amount: byPlan || visit ? null : it.fee,
    state: byPlan ? "plan" : visit ? "paid" : r ? stateOf(r.paymentStatus, paying) : paying ? "due" : "paid",
    label: "",
  };
  if (!visit) return [consultation];
  return [consultation, { kind: "visit", amount: visit.price, state: stateOf(r?.paymentStatus ?? "", it.status === "attendance_payment"), label: visit.label }];
}
export function documentReceipt(it: UrgentDocItem, r: SosRecord | null): Receipt {
  if (it.trial) return { kind: "document", amount: null, state: "trial", label: "" };
  const due = it.status === "payment_pending";
  return { kind: "document", amount: it.price, state: r ? stateOf(r.paymentStatus, due) : due ? "due" : "paid", label: "" };
}

// /workspace/attendance does not say that a case is paid by the plan, which
// decides whether it may still be cancelled while it waits; the record does.
export function withPlan(items: AttendanceItem[], records: SosRecord[]): AttendanceItem[] {
  const plan = new Set(records.filter(isByPlan).map((r) => r.id));
  return plan.size ? items.map((a) => (plan.has(a.uid) && !a.byPlan ? { ...a, byPlan: true } : a)) : items;
}

// ── Reads and the cancel ─────────────────────────────────────────────────

export async function listMySos(signal?: AbortSignal): Promise<SosRecord[]> {
  const raw = await http("/sos/me?limit=100", { signal });
  return (Array.isArray(raw) ? raw : asArr(asDict(raw).items)).map(sosRecordOf).filter((r) => r.id);
}
export async function getMySos(id: string, signal?: AbortSignal): Promise<SosRecord> {
  return sosRecordOf(await http(`/sos/${encodeURIComponent(id)}`, { signal }));
}
export async function cancelMySos(id: string, note: string): Promise<void> {
  await http(`/sos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled", note }) });
}

// The frames that may move a case: an sos.* event, or a notification about one.
export function isSosEvent(ev: { event?: string; notification?: unknown }): boolean {
  const n = asDict(ev.notification);
  return [ev.event, asStr(n.category), asStr(n.kind), asStr(asDict(n.data).event)].some((x) => String(x ?? "").startsWith("sos.")) || !!asStr(asDict(n.data).sos_id);
}

// ── Document names ───────────────────────────────────────────────────────

// The backend names the nine documents in Uzbek (urgent_docs.py DOCUMENTS);
// the code is what a screen translates by. Where only the name is sent (an
// offer, a record), the code is found by it.
const DOC_NAMES: Record<string, string> = {
  "yengilroq ehtiyot chorasini qollash haqida iltimosnoma": "lighter_measure",
  "prokuror nomiga shikoyat": "prosecutor",
  "jinoyat haqida xabar berish arizasi": "crime_report",
  "ekspertiza tayinlash haqida iltimosnoma": "expert",
  "dalillarni talab qilib olish haqida iltimosnoma": "evidence",
  "yarashuv munosabati bilan ishni tugatish haqida ariza": "reconciliation",
  "qamoqqa olish togrisidagi ajrim ustidan apellyatsiya shikoyati": "detention_appeal",
  "sud hukmi ustidan apellyatsiya shikoyati": "sentence_appeal",
  "boshqa hujjatni boshidan tayyorlash": "other",
};
export function docCodeByName(name: string): string {
  return DOC_NAMES[name.toLowerCase().replace(/[‘’ʻʼ'`]/g, "").replace(/\s+/g, " ").trim()] ?? "";
}
