// TSK-906326 — marketplace 30/30/40 payouts (enterprise contract 2026-10-27
// §9, §13; backend "gaps closed" 2026-10-28 §6–9; answers 2026-10-31 §1.10).
// The backend owns the arithmetic: seller acceptance 30% of the gross, the
// first checklist stage 30% (every first_checklist item done or skipped
// with a reason), completion 40% once the 15-minute rating/complaint window
// closes with no hold, Tezkor Himoya's commission deducted there. Nothing here
// works an amount out.
import { http, asArr, asDict, asNum, asStr, type Dict } from "@/lib/http";
import { uzs } from "@/lib/money";

// The backend's stage values: acceptance | first_checklist | completion.
export type PayoutStage = "accept" | "checklist" | "completion" | "other";
export const PAYOUT_STAGES: readonly PayoutStage[] = ["accept", "checklist", "completion"];
const STAGE: Record<string, PayoutStage> = { acceptance: "accept", first_checklist: "checklist", completion: "completion" };
export const payoutStageOf = (raw: string): PayoutStage => STAGE[raw.toLowerCase()] ?? "other";

// Payout: operator_required | provider_pending | provider_failed |
// recovery_required | paid. Recovery: operator_required | under_review |
// recovered. "held" is the seller view's completion stage while the
// settlement is on hold (settlement.status, never derived).
export type PayoutStatus = "due" | "processing" | "failed" | "recovery" | "review" | "held" | "paid" | "other";
const STATUS: Record<string, PayoutStatus> = {
  operator_required: "due",
  provider_pending: "processing",
  provider_failed: "failed",
  recovery_required: "recovery",
  under_review: "review",
  paid: "paid",
  recovered: "paid",
};
export const payoutStatusOf = (raw: string): PayoutStatus => STATUS[raw.toLowerCase()] ?? "other";
// What the operator can act on: pay by hand, or record a recovery.
export const payoutActionable = (s: PayoutStatus) => s === "due" || s === "failed" || s === "review";

export type Person = { id: string; name: string };
const personOf = (v: unknown, id: unknown): Person | null => {
  const d = asDict(v);
  const pid = asStr(d.id ?? id);
  const pname = asStr(d.name);
  return pid || pname ? { id: pid, name: pname } : null;
};
// Order and seller come with the row now: work_id, service_title, seller{ id, name, … }.

export type Payout = {
  id: string;
  orderId: string;
  workId: string;
  serviceTitle: string;
  stage: PayoutStage;
  percent: number | null;
  gross: number;
  amount: number;
  commission: number;
  status: PayoutStatus;
  automatic: boolean;
  seller: Person | null;
  reason: string;
  reference: string;
  note: string;
  paidAt: string;
  createdAt: string;
};

export function payoutOf(v: unknown): Payout {
  const d = asDict(v);
  const pct = d.gross_percent;
  return {
    id: asStr(d.id),
    orderId: asStr(d.order_id),
    workId: asStr(d.work_id),
    serviceTitle: asStr(d.service_title),
    stage: payoutStageOf(asStr(d.stage)),
    percent: pct === undefined || pct === null || pct === "" ? null : asNum(pct),
    gross: uzs(d, "gross_amount"),
    amount: uzs(d, "payable_amount"),
    commission: uzs(d, "commission_amount"),
    status: payoutStatusOf(asStr(d.status)),
    automatic: asStr(d.mode) === "automatic_provider_payout",
    seller: personOf(d.seller, d.seller_user_id),
    reason: asStr(d.reason),
    reference: asStr(d.transaction_reference),
    note: asStr(d.operator_note),
    paidAt: asStr(d.paid_at),
    createdAt: asStr(d.created_at),
  };
}

export type Page<T> = { items: T[]; total: number; hasMore: boolean };
function pageOf<T>(raw: unknown, map: (v: unknown) => T, limit: number, offset: number): Page<T> {
  const d = asDict(raw);
  const items = asArr(d.items).map(map);
  const total = asNum(d.total) || items.length;
  return { items, total, hasMore: typeof d.has_more === "boolean" ? d.has_more : offset + items.length < total };
}
const qs = (p: Record<string, string | number | undefined>) =>
  Object.entries(p)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

export async function listCcPayouts(p: { status?: string; limit?: number; offset?: number }, signal?: AbortSignal): Promise<Page<Payout>> {
  const limit = p.limit ?? 20;
  const offset = p.offset ?? 0;
  return pageOf(await http(`/call-center/marketplace/payouts?${qs({ status: p.status, limit, offset })}`, { signal }), payoutOf, limit, offset);
}

// The transfer reference is required (§9); evidence and a note are optional.
export type PaidInput = { reference: string; note?: string; evidenceIds?: string[] };
export function paidBody(input: PaidInput): Dict {
  return { transaction_reference: input.reference.trim(), evidence_ids: input.evidenceIds ?? [], note: (input.note ?? "").trim() };
}
export async function markPayoutPaid(id: string, input: PaidInput): Promise<Payout> {
  return payoutOf(await http(`/call-center/marketplace/payouts/${encodeURIComponent(id)}/mark-paid`, { method: "POST", body: JSON.stringify(paidBody(input)) }));
}

// A refund after the seller was already paid (§13): the seller, a legal
// entity, returns the money; the operator records that it came back.
export type Recovery = {
  id: string;
  orderId: string;
  workId: string;
  serviceTitle: string;
  amount: number;
  status: PayoutStatus;
  seller: Person | null;
  reason: string;
  reference: string;
  createdAt: string;
};
export function recoveryOf(v: unknown): Recovery {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    orderId: asStr(d.order_id),
    workId: asStr(d.work_id),
    serviceTitle: asStr(d.service_title),
    amount: uzs(d, "amount"),
    status: payoutStatusOf(asStr(d.status)),
    seller: personOf(d.seller, d.seller_user_id),
    // Gaps closed §7: the normalized top-level reason (payload is not read).
    reason: asStr(d.reason),
    reference: asStr(d.transaction_reference),
    createdAt: asStr(d.created_at),
  };
}
export async function listPayoutRecoveries(p: { status?: string; limit?: number; offset?: number }, signal?: AbortSignal): Promise<Page<Recovery>> {
  const limit = p.limit ?? 20;
  const offset = p.offset ?? 0;
  return pageOf(await http(`/call-center/marketplace/payout-recoveries?${qs({ status: p.status, limit, offset })}`, { signal }), recoveryOf, limit, offset);
}
// Idempotent on the backend: a second resolve returns the finished result.
export async function resolvePayoutRecovery(id: string, input: PaidInput): Promise<Recovery> {
  return recoveryOf(await http(`/call-center/marketplace/payout-recoveries/${encodeURIComponent(id)}/resolve`, { method: "POST", body: JSON.stringify(paidBody(input)) }));
}

// The seller's own view (gaps closed §9; backend answers 2026-10-31 §1.10):
// GET …/financials carries the immutable snapshot with the planned stages,
// the actual payout rows and payout-stage rows (empty for a client), and
// the settlement's own hold status — never worked out here. A planned
// stage and a created payout row are separate things: a stage is only
// paid by a row the backend has created.
export type Settlement = { status: string; held: boolean; heldAmount: number; holdReason: string; releaseAfter: string };
const HELD = new Set(["held", "complaint_hold", "rework_hold"]);
export function settlementOf(raw: unknown): Settlement {
  const s = asDict(asDict(raw).settlement);
  const status = asStr(s.status).toLowerCase();
  return { status, held: HELD.has(status), heldAmount: uzs(s, "held_amount"), holdReason: asStr(s.hold_reason), releaseAfter: asStr(s.release_after) };
}
const stageRank = (s: PayoutStage) => (s === "other" ? 9 : PAYOUT_STAGES.indexOf(s));
function actualRowsOf(v: unknown, settlement: Settlement): Payout[] {
  return asArr(v)
    .map(payoutOf)
    .filter((p) => p.stage !== "other" || p.amount > 0)
    .map((p) => (settlement.held && p.stage === "completion" && p.status !== "paid" ? { ...p, status: "held" as const } : p));
}
// The created payout rows, one per stage: the payout itself (`payouts`)
// first, else the backend's payout-stage row (`payout_stages`).
export function orderPayoutsOf(raw: unknown): Payout[] {
  const d = asDict(raw);
  const settlement = settlementOf(d);
  const out = actualRowsOf(d.payouts, settlement);
  for (const r of actualRowsOf(d.payout_stages, settlement)) if (r.stage === "other" || !out.some((p) => p.stage === r.stage)) out.push(r);
  return out.sort((a, b) => stageRank(a.stage) - stageRank(b.stage));
}

// The planned stages the immutable financial snapshot records, and only
// those: snapshot.payment.payout_stages (backend answers 2026-11-01 Q1),
// each with its stage and gross_percent. The top-level payout_stages are the
// actual payout records, not the plan. A snapshot without the list has no
// plan to show, and none is made up — percents only, never an amount,
// which only a created row has.
export type PlannedStage = { stage: Exclude<PayoutStage, "other">; percent: number };
export function payoutPlanOf(raw: unknown): PlannedStage[] {
  const d = asDict(raw);
  const payment = asDict(asDict(d.snapshot ?? d.financial_snapshot).payment);
  const out: PlannedStage[] = [];
  for (const x of asArr(payment.payout_stages)) {
    const r = asDict(x);
    const stage = payoutStageOf(asStr(r.stage));
    const pct = Number(r.gross_percent);
    if (stage === "other" || !Number.isFinite(pct) || pct <= 0 || out.some((p) => p.stage === stage)) continue;
    out.push({ stage, percent: pct });
  }
  return out.sort((a, b) => stageRank(a.stage) - stageRank(b.stage));
}

// `ledger`: the new schedule's payout_ledger (sellers only; null for a
// client and for an order on the old flow), see below.
export type OrderPayoutData = { rows: Payout[]; plan: PlannedStage[]; settlement: Settlement; ledger: LedgerRow[] | null; scheduleVersion: string };
export function orderPayoutDataOf(raw: unknown): OrderPayoutData {
  const l = orderLedgerOf(raw);
  return { rows: orderPayoutsOf(raw), plan: payoutPlanOf(raw), settlement: settlementOf(raw), ledger: l.ledger, scheduleVersion: l.scheduleVersion };
}
export async function getOrderPayouts(orderId: string, signal?: AbortSignal): Promise<OrderPayoutData> {
  return orderPayoutDataOf(await http(`/marketplace/me/orders/${encodeURIComponent(orderId)}/financials`, { signal }));
}

// ── New schedule (part 2 contract 2026-12-03 §1) ─────────────────
// Orders with schedule_version "v2_sections": 40% on acceptance, the other
// 60% in the service's checklist sections. A section with
// on_section_complete is released as soon as its required items are done
// or skipped; an after_completion_window one 15 minutes after the service
// is completed (held while a complaint is open). The commission comes off
// the delayed sections. "Released" means the payout record went to the
// operator, who transfers the money — not that it is paid yet. Older
// orders keep the 30/30/40 flow above.
export const V2_SCHEDULE = "v2_sections";
export const isV2Schedule = (v: unknown) => asStr(v).toLowerCase() === V2_SCHEDULE;

export type SectionRelease = "on_section_complete" | "after_completion_window";
export type PayoutSection = { key: string; title: string; percent: number; release: SectionRelease };
export function payoutSectionOf(v: unknown): PayoutSection {
  const d = asDict(v);
  return {
    key: asStr(d.key ?? d.section_key),
    title: asStr(d.title ?? d.label),
    percent: asNum(d.percent ?? d.gross_percent),
    release: asStr(d.release ?? d.release_mode) === "after_completion_window" ? "after_completion_window" : "on_section_complete",
  };
}
export function payoutSectionsOf(v: unknown): PayoutSection[] {
  return asArr(v).map(payoutSectionOf).filter((s) => s.key);
}

// scheduled | held | releasable | released | cancelled
export const LEDGER_STATUSES = ["scheduled", "held", "releasable", "released", "cancelled"] as const;
export type LedgerStatus = (typeof LEDGER_STATUSES)[number];
const ledgerStatusOf = (v: unknown): LedgerStatus => {
  const s = asStr(v).toLowerCase();
  return (LEDGER_STATUSES as readonly string[]).includes(s) ? (s as LedgerStatus) : "scheduled";
};
// One row of the seller's payout ledger (financials.payout_ledger,
// checklist.expected_payouts): the acceptance 40% or a section.
export type LedgerRow = {
  id: string;
  stage: string; // acceptance | section | …
  sectionKey: string;
  title: string;
  percent: number;
  gross: number;
  commission: number;
  payable: number;
  status: LedgerStatus;
  releaseAt: string;
  releasedAt: string;
};
export function ledgerRowOf(v: unknown): LedgerRow {
  const d = asDict(v);
  return {
    id: asStr(d.id),
    stage: asStr(d.stage).toLowerCase(),
    sectionKey: asStr(d.section_key),
    title: asStr(d.title ?? d.section_title ?? d.label),
    percent: asNum(d.percent ?? d.gross_percent),
    gross: uzs(d, "gross_amount", "gross"),
    commission: uzs(d, "commission_amount", "commission"),
    payable: uzs(d, "payable_amount", "payable", "net_amount", "amount"),
    status: ledgerStatusOf(d.status),
    releaseAt: asStr(d.release_at ?? d.releases_at ?? d.release_after ?? d.scheduled_at),
    releasedAt: asStr(d.released_at),
  };
}
export function ledgerOf(v: unknown): LedgerRow[] {
  return asArr(v).map(ledgerRowOf).filter((r) => r.stage || r.sectionKey || r.percent > 0);
}
export const isAcceptanceRow = (r: LedgerRow) => r.stage === "acceptance" || r.stage === "accept";

export type OrderLedger = { scheduleVersion: string; ledger: LedgerRow[] | null };
export function orderLedgerOf(raw: unknown): OrderLedger {
  const d = asDict(raw);
  return { scheduleVersion: asStr(d.schedule_version), ledger: Array.isArray(d.payout_ledger) ? ledgerOf(d.payout_ledger) : null };
}

// GET /marketplace/me/stats → totals (part 2 contract 2026-12-03 §1.4): the
// seller's staged payouts — sent for transfer, still to come, held — and
// the author share of services they created (§6). null when the backend
// does not send them yet.
export type PayoutTotals = { released: number; pending: number; held: number; authorReleased: number; authorPending: number };
export function payoutTotalsOf(raw: unknown): PayoutTotals | null {
  const tot = asDict(asDict(raw).totals);
  const keys = ["payout_released_amount", "payout_pending_amount", "payout_held_amount", "author_share_released_amount", "author_share_pending_amount"];
  if (!keys.some((k) => k in tot)) return null;
  return {
    released: uzs(tot, "payout_released_amount"),
    pending: uzs(tot, "payout_pending_amount"),
    held: uzs(tot, "payout_held_amount"),
    authorReleased: uzs(tot, "author_share_released_amount"),
    authorPending: uzs(tot, "author_share_pending_amount"),
  };
}
export async function getPayoutTotals(signal?: AbortSignal): Promise<PayoutTotals | null> {
  return payoutTotalsOf(await http("/marketplace/me/stats", { signal }));
}
