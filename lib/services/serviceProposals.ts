// Seller service proposals and their staff review (contract 2026-12-03 §3.1-3.2).
// An advokat or yurist with VERIFIED experience (3+ years legal or 1+ year
// advokat practice) proposes a new service or an improvement to a live one;
// a responsible staff member approves it before anyone else sees it.
// Every write after the first carries the lock_version of the last answer;
// a mismatch is 409 service_proposal_version_conflict → reload and retry.
// Privileges and the author share follow part 2 (2026-12-03 §6).
import { asArr, asDict, asNum, asStr, http, type Dict } from "@/lib/http";

export type ProposalKind = "new_service" | "improvement";
export const PROPOSAL_STATUSES = ["draft", "submitted", "changes_requested", "rejected", "approved", "withdrawn"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
// Still the seller's to finish or the reviewer's to decide.
export const OPEN_STATUSES: readonly string[] = ["draft", "submitted", "changes_requested"];
export const EDITABLE_STATUSES: readonly string[] = ["draft", "changes_requested"];

export const VERIFICATION_METHODS = ["checkbox", "comment", "file"] as const;
export type ChecklistItem = {
  key: string;
  executorTitle: string;
  clientTitle: string;
  required: boolean;
  verificationMethods: string[];
  sectionKey: string;
};
export type PayoutRelease = "on_section_complete" | "after_completion_window";
export type PayoutSection = { key: string; title: string; percent: number; release: PayoutRelease };
export type PayoutPlan = { acceptancePercent: number; sections: PayoutSection[] };
export type DurationUnit = "hour" | "day";
export type ServiceDefinition = {
  categoryId: string;
  categoryTitle: string;
  title: string;
  description: string;
  basePrice: number;
  currency: string;
  durationValue: number;
  durationUnit: DurationUnit;
  executorTypes: string[];
  requiredDocuments: string[];
  discoveryTerms: string[];
  checklist: ChecklistItem[];
  payoutPlan: PayoutPlan;
};
// Only the fields an improvement changes are sent and stored.
export type ProposalChanges = { description?: string; checklist?: ChecklistItem[]; requiredDocuments?: string[] };
export type ProposalEvent = { id: string; type: string; fromStatus: string; toStatus: string; note: string; actorName: string; createdAt: string };
export type DiffRow = { field: string; label: string; base: unknown; live: unknown; proposed: unknown; outdated: boolean };
export type Proposer = { id: string; name: string; role: string };
export type ProposerExperience = { legalYears: number; advokatYears: number; known: boolean };
export type Proposal = {
  id: string;
  kind: ProposalKind;
  status: string;
  lockVersion: number;
  title: string;
  serviceId: string;
  serviceTitle: string;
  aiNote: string;
  rationale: string;
  reviewNote: string;
  definition: ServiceDefinition | null;
  changes: ProposalChanges;
  createdAt: string;
  updatedAt: string;
  submittedAt: string;
  baseOutdated: boolean;
  outdatedFields: string[];
  events: ProposalEvent[];
  proposer: Proposer | null;
  experience: ProposerExperience | null;
  diff: DiffRow[];
  // §6: the proposer created this service from scratch (no automatic
  // privilege then), who could get the −1 point, and what an approval gave.
  proposerIsServiceAuthor: boolean;
  proposerIsServiceAuthorLabel: string;
  privilegePreview: PrivilegePreview | null;
  privilege: PrivilegeResult | null;
};

// ── Rules the backend checks (§3.1), mirrored for live feedback ──
export const ACCEPTANCE_PERCENT = 40;
export const SECTIONS_TOTAL = 60;
// "The delayed sections must together cover the platform commission (18% today)."
export const PLATFORM_COMMISSION_PERCENT = 18;
export type PlanIssue = "sum" | "noDelayed" | "delayedBelowCommission" | "sectionTitle" | "sectionPercent" | "orphanChecklist";

export function payoutPlanIssues(plan: PayoutPlan, checklist: ChecklistItem[], commission = PLATFORM_COMMISSION_PERCENT): PlanIssue[] {
  const out: PlanIssue[] = [];
  const secs = plan.sections;
  if (secs.some((s) => !s.title.trim())) out.push("sectionTitle");
  if (secs.some((s) => !(s.percent > 0))) out.push("sectionPercent");
  if (sectionsSum(plan) !== SECTIONS_TOTAL) out.push("sum");
  const delayed = secs.filter((s) => s.release === "after_completion_window");
  if (!delayed.length) out.push("noDelayed");
  else if (delayed.reduce((n, s) => n + (s.percent || 0), 0) < commission) out.push("delayedBelowCommission");
  const keys = new Set(secs.map((s) => s.key));
  if (checklist.some((c) => !keys.has(c.sectionKey))) out.push("orphanChecklist");
  return out;
}
export const sectionsSum = (plan: PayoutPlan) => Math.round(plan.sections.reduce((n, s) => n + (Number.isFinite(s.percent) ? s.percent : 0), 0) * 100) / 100;

export function emptyPlan(): PayoutPlan {
  return {
    acceptancePercent: ACCEPTANCE_PERCENT,
    sections: [
      { key: "part1", title: "", percent: 30, release: "on_section_complete" },
      { key: "final", title: "", percent: 30, release: "after_completion_window" },
    ],
  };
}
/** A key no other section has yet: part2, part3… */
export function nextSectionKey(secs: PayoutSection[]): string {
  const used = new Set(secs.map((s) => s.key));
  for (let i = 1; ; i++) if (!used.has(`part${i}`)) return `part${i}`;
}
/** A machine key for a checklist step from its title (ASCII, unique). */
export function checklistKey(title: string, used: Iterable<string>): string {
  const taken = new Set(used);
  const base =
    title
      .toLowerCase()
      .replace(/[ʻʼ'`’‘]/g, "")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || "step";
  let k = base;
  for (let i = 2; taken.has(k); i++) k = `${base}_${i}`;
  return k;
}
export const minutesOf = (value: number, unit: DurationUnit) => Math.max(0, Math.round(value)) * (unit === "day" ? 1440 : 60);

// ── Normalisers ──
const strList = (v: unknown) => asArr(v).map((x) => (typeof x === "string" ? x : asStr(asDict(x).title ?? asDict(x).name ?? x))).map((s) => s.trim()).filter(Boolean);

export function normChecklistItem(v: unknown): ChecklistItem {
  const d = asDict(v);
  return {
    key: asStr(d.key),
    executorTitle: asStr(d.executor_title ?? d.title),
    clientTitle: asStr(d.client_title),
    required: d.required !== false,
    verificationMethods: strList(d.verification_methods),
    sectionKey: asStr(d.section_key),
  };
}
function normPlan(v: unknown): PayoutPlan {
  const d = asDict(v);
  return {
    acceptancePercent: asNum(d.acceptance_percent, ACCEPTANCE_PERCENT),
    sections: asArr(d.sections).map((x) => {
      const s = asDict(x);
      return { key: asStr(s.key), title: asStr(s.title), percent: asNum(s.percent, 0), release: asStr(s.release) === "after_completion_window" ? "after_completion_window" : "on_section_complete" };
    }),
  };
}
function normDefinition(v: unknown): ServiceDefinition | null {
  const d = asDict(v);
  if (!Object.keys(d).length) return null;
  const unit = asStr(d.duration_unit) === "hour" ? "hour" : "day";
  const mins = asNum(d.delivery_minutes, 0);
  return {
    categoryId: asStr(d.category_id),
    categoryTitle: asStr(d.category_title ?? asDict(d.category).title),
    title: asStr(d.title),
    description: asStr(d.description),
    basePrice: asNum(d.base_price, 0),
    currency: asStr(d.currency, "UZS") || "UZS",
    durationValue: asNum(d.duration_value, 0) || (mins ? Math.max(1, Math.round(mins / (unit === "day" ? 1440 : 60))) : 0),
    durationUnit: unit,
    executorTypes: strList(d.executor_types),
    requiredDocuments: strList(d.required_documents),
    discoveryTerms: strList(d.discovery_terms),
    checklist: asArr(d.checklist).map(normChecklistItem),
    payoutPlan: normPlan(d.payout_plan),
  };
}
function normChanges(v: unknown): ProposalChanges {
  const d = asDict(v);
  const out: ProposalChanges = {};
  if (typeof d.description === "string") out.description = d.description;
  if (Array.isArray(d.checklist)) out.checklist = d.checklist.map(normChecklistItem);
  if (Array.isArray(d.required_documents)) out.requiredDocuments = strList(d.required_documents);
  return out;
}
function normEvent(v: unknown): ProposalEvent {
  const d = asDict(v);
  const actor = asDict(d.actor);
  return {
    id: asStr(d.id),
    type: asStr(d.type ?? d.event ?? d.action),
    fromStatus: asStr(d.from_status),
    toStatus: asStr(d.to_status ?? d.status),
    note: asStr(d.note ?? d.comment),
    actorName: asStr(d.actor_name ?? actor.name),
    createdAt: asStr(d.created_at),
  };
}
// The diff arrives as rows or as {field: {base, live, proposed}}.
function normDiff(v: unknown, outdated: string[]): DiffRow[] {
  const rows: [string, Dict][] = Array.isArray(v) ? v.map((x) => [asStr(asDict(x).field), asDict(x)]) : Object.entries(asDict(v)).map(([k, x]) => [k, asDict(x)]);
  return rows
    .filter(([f]) => f)
    .map(([field, d]) => ({ field, label: asStr(d.label), base: d.base, live: d.live ?? d.current, proposed: d.proposed ?? d.new, outdated: d.outdated === true || outdated.includes(field) }));
}

export function normProposal(v: unknown): Proposal {
  const d = asDict(v);
  const def = normDefinition(d.definition);
  const svc = asDict(d.service);
  const prop = asDict(d.proposer);
  const expSrc = asDict(d.proposer_experience ?? d.experience);
  const outdated = strList(d.outdated_fields);
  return {
    id: asStr(d.id),
    kind: asStr(d.kind) === "improvement" ? "improvement" : "new_service",
    status: asStr(d.status, "draft") || "draft",
    lockVersion: asNum(d.lock_version, 0),
    title: asStr(d.title) || def?.title || asStr(d.service_title ?? svc.title),
    serviceId: asStr(d.service_id ?? svc.id),
    serviceTitle: asStr(d.service_title ?? svc.title ?? svc.name),
    aiNote: asStr(d.ai_assistance_note),
    rationale: asStr(d.improvement_rationale),
    reviewNote: asStr(d.review_note),
    definition: def,
    changes: normChanges(d.changes),
    createdAt: asStr(d.created_at),
    updatedAt: asStr(d.updated_at),
    submittedAt: asStr(d.submitted_at),
    baseOutdated: d.base_outdated === true,
    outdatedFields: outdated,
    events: asArr(d.events ?? d.history).map(normEvent),
    proposer: Object.keys(prop).length ? { id: asStr(prop.id), name: asStr(prop.name ?? prop.full_name), role: asStr(prop.seller_type ?? prop.role) } : null,
    experience: Object.keys(expSrc).length ? { legalYears: asNum(expSrc.verified_legal_years, 0), advokatYears: asNum(expSrc.verified_advokat_years, 0), known: true } : null,
    diff: normDiff(d.diff, outdated),
    proposerIsServiceAuthor: d.proposer_is_service_author === true,
    proposerIsServiceAuthorLabel: asStr(d.proposer_is_service_author_label),
    privilegePreview: privilegePreviewOf(d.privilege_preview),
    privilege: privilegeResultOf(d.privilege),
  };
}

// ── Seller side (§3.1) ──
export type Eligibility = { eligible: boolean; legalYears: number; advokatYears: number; minLegalYears: number; minAdvokatYears: number; rule: string; reasons: string[] };
export async function getProposalEligibility(kind: ProposalKind = "new_service"): Promise<Eligibility> {
  const d = asDict(await http(`/marketplace/me/service-proposals/eligibility?kind=${kind}`));
  const req = asDict(d.required);
  return {
    eligible: d.eligible === true,
    legalYears: asNum(d.verified_legal_years, 0),
    advokatYears: asNum(d.verified_advokat_years, 0),
    minLegalYears: asNum(req.minimum_verified_legal_years, 3),
    minAdvokatYears: asNum(req.minimum_advokat_years, 1),
    rule: asStr(req.rule),
    reasons: strList(d.reasons),
  };
}

export type ProposalPage = { items: Proposal[]; openCount: number; openLimit: number; hasMore: boolean };
export async function listMyProposals(q: { status?: string; kind?: string; limit?: number; offset?: number } = {}): Promise<ProposalPage> {
  const qs = new URLSearchParams({ limit: String(q.limit ?? 50), offset: String(q.offset ?? 0) });
  if (q.status) qs.set("status", q.status);
  if (q.kind) qs.set("kind", q.kind);
  const raw = await http(`/marketplace/me/service-proposals?${qs}`);
  const d = asDict(raw);
  const items = (Array.isArray(raw) ? raw : asArr(d.items)).map(normProposal);
  return { items, openCount: asNum(d.open_count, items.filter((p) => OPEN_STATUSES.includes(p.status)).length), openLimit: asNum(d.open_limit, 10), hasMore: d.has_more === true };
}
export async function getMyProposal(id: string): Promise<Proposal> {
  return normProposal(await http(`/marketplace/me/service-proposals/${encodeURIComponent(id)}`));
}

function checklistBody(list: ChecklistItem[]): Dict[] {
  return list.map((c) => ({ key: c.key, executor_title: c.executorTitle.trim(), client_title: c.clientTitle.trim(), required: c.required, verification_methods: c.verificationMethods, section_key: c.sectionKey }));
}
export function definitionBody(def: ServiceDefinition): Dict {
  return {
    category_id: def.categoryId,
    title: def.title.trim(),
    description: def.description.trim(),
    base_price: Math.max(0, Math.round(def.basePrice)),
    currency: def.currency || "UZS",
    delivery_minutes: minutesOf(def.durationValue, def.durationUnit),
    duration_value: Math.max(0, Math.round(def.durationValue)),
    duration_unit: def.durationUnit,
    executor_types: def.executorTypes,
    seller_requirements: {},
    required_documents: def.requiredDocuments,
    discovery_terms: def.discoveryTerms,
    checklist: checklistBody(def.checklist),
    payout_plan: {
      acceptance_percent: ACCEPTANCE_PERCENT,
      sections: def.payoutPlan.sections.map((s) => ({ key: s.key, title: s.title.trim(), percent: s.percent, release: s.release })),
    },
  };
}
export function changesBody(c: ProposalChanges): Dict {
  const out: Dict = {};
  if (c.description !== undefined) out.description = c.description.trim();
  if (c.checklist !== undefined) out.checklist = checklistBody(c.checklist);
  if (c.requiredDocuments !== undefined) out.required_documents = c.requiredDocuments;
  return out;
}

export type NewServiceInput = { kind: "new_service"; aiNote: string; definition: ServiceDefinition };
export type ImprovementInput = { kind: "improvement"; serviceId: string; aiNote: string; rationale: string; changes: ProposalChanges };
export type ProposalInput = NewServiceInput | ImprovementInput;
export function proposalBody(input: ProposalInput): Dict {
  if (input.kind === "new_service") return { kind: "new_service", ai_assistance_note: input.aiNote.trim(), definition: definitionBody(input.definition) };
  return { kind: "improvement", service_id: input.serviceId, ai_assistance_note: input.aiNote.trim(), improvement_rationale: input.rationale.trim(), changes: changesBody(input.changes) };
}

const base = "/marketplace/me/service-proposals";
const post = (body: Dict) => ({ method: "POST", body: JSON.stringify(body) });
export async function createProposal(input: ProposalInput): Promise<Proposal> {
  return normProposal(await http(base, post(proposalBody(input))));
}
/** PATCH a draft or a returned proposal: the same body as create, minus kind and service. */
export async function updateProposal(id: string, lockVersion: number, input: ProposalInput): Promise<Proposal> {
  const body = proposalBody(input);
  delete body.kind;
  delete body.service_id;
  return normProposal(await http(`${base}/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ...body, lock_version: lockVersion }) }));
}
export type ProposalAction = "submit" | "withdraw" | "rebase";
export async function proposalAction(id: string, action: ProposalAction, lockVersion: number): Promise<Proposal> {
  return normProposal(await http(`${base}/${encodeURIComponent(id)}/${action}`, post({ lock_version: lockVersion })));
}

// ── Staff review (§3.2) ──
export type AdminProposalPage = { items: Proposal[]; statusCounts: Record<string, number>; hasMore: boolean };
export async function listAdminProposals(q: { status?: string; kind?: string; q?: string; limit?: number; offset?: number } = {}): Promise<AdminProposalPage> {
  const limit = q.limit ?? 50;
  const qs = new URLSearchParams({ status: q.status || "submitted", limit: String(limit), offset: String(q.offset ?? 0) });
  if (q.kind) qs.set("kind", q.kind);
  if (q.q?.trim()) qs.set("q", q.q.trim());
  const raw = await http(`/admin/service-proposals?${qs}`);
  const d = asDict(raw);
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(asDict(d.status_counts))) counts[k] = asNum(v, 0);
  const items = (Array.isArray(raw) ? raw : asArr(d.items)).map(normProposal);
  // Without has_more / total from the server, a full page may have more after it.
  const total = asNum(d.total, -1);
  const hasMore = typeof d.has_more === "boolean" ? d.has_more : total >= 0 ? (q.offset ?? 0) + items.length < total : items.length >= limit;
  return { items, statusCounts: counts, hasMore };
}
export async function getAdminProposal(id: string): Promise<Proposal> {
  return normProposal(await http(`/admin/service-proposals/${encodeURIComponent(id)}`));
}
export type ReviewDecision = "approve" | "reject" | "request-changes";
export const REVIEW_NOTE_MIN = 10;
export type PrivilegeChoice = { grant: boolean; userId?: string };
export function reviewBody(decision: ReviewDecision, lockVersion: number, note: string, privilege?: PrivilegeChoice): Dict {
  const body: Dict = { lock_version: lockVersion };
  if (note.trim()) body.note = note.trim();
  if (decision === "approve" && privilege) {
    body.grant_privilege = privilege.grant;
    if (privilege.grant && privilege.userId) body.privilege_user_id = privilege.userId;
  }
  return body;
}
export async function reviewProposal(id: string, decision: ReviewDecision, lockVersion: number, note: string, privilege?: PrivilegeChoice): Promise<Proposal> {
  const raw = asDict(await http(`/admin/service-proposals/${encodeURIComponent(id)}/${decision}`, post(reviewBody(decision, lockVersion, note, privilege))));
  // The approve answer may wrap the proposal next to its privilege.
  const p = normProposal(raw.proposal ?? raw);
  return { ...p, privilege: privilegeResultOf(raw.privilege) ?? p.privilege };
}

// ── Privileges (part 2 contract 2026-12-03 §6) ──
// Improver: the first approved improvement of a service gets 18% → 17% on
// the improver's own orders automatically; later ones only when the
// reviewer grants it, one point at a time down to 15%. Author of a new
// service: 2% of every later order once 10 other sellers enabled it and 10
// real clients completed paid orders — automatic and permanent.
export const COMMISSION_FLOOR_PERCENT = 15;
export type PrivilegeCandidate = { userId: string; name: string; role: string; currentPercent: number; nextPercent: number; recommended: boolean; atFloor: boolean };
export type PrivilegePreview = { users: PrivilegeCandidate[]; floorPercent: number; automatic: boolean; firstImprovement: boolean };
const pctOf = (...v: unknown[]) => {
  for (const x of v) if (x !== null && x !== undefined && x !== "" && Number.isFinite(Number(x))) return Number(x);
  return NaN;
};
export function privilegePreviewOf(raw: unknown): PrivilegePreview | null {
  if (raw === null || raw === undefined) return null;
  const d = asDict(raw);
  const list = Array.isArray(raw) ? raw : asArr(d.eligible_users ?? d.users ?? d.candidates ?? d.items);
  const floor = asNum(d.floor_percent ?? d.commission_floor_percent, COMMISSION_FLOOR_PERCENT);
  const users = list
    .map((x) => {
      const u = asDict(x);
      const user = asDict(u.user);
      const cur = pctOf(u.current_commission_percent, u.current_percent, u.commission_percent);
      const next = pctOf(u.next_commission_percent, u.next_percent, u.resulting_commission_percent);
      const currentPercent = Number.isFinite(cur) ? cur : NaN;
      const nextPercent = Number.isFinite(next) ? next : Number.isFinite(cur) ? Math.max(floor, cur - 1) : NaN;
      return {
        userId: asStr(u.user_id ?? u.id ?? user.id),
        name: asStr(u.name ?? u.full_name ?? user.name ?? user.full_name),
        role: asStr(u.role ?? u.seller_type ?? user.role),
        currentPercent,
        nextPercent,
        recommended: u.recommended === true || u.is_proposer === true,
        atFloor: u.at_floor === true || u.floor_reached === true || (Number.isFinite(cur) && cur <= floor),
      };
    })
    .filter((u) => u.userId);
  return { users, floorPercent: floor, automatic: d.automatic === true, firstImprovement: d.first_improvement === true };
}
export const PRIVILEGE_REASONS = ["first_improvement_auto", "reviewer_granted", "reviewer_declined", "service_author_reviewer_declined", "commission_floor_reached"] as const;
export type PrivilegeResult = { id: string; granted: boolean; userId: string; userName: string; commissionPercent: number; previousPercent: number; reason: string; automatic: boolean; floorPercent: number; revoked: boolean };
export function privilegeResultOf(raw: unknown): PrivilegeResult | null {
  const d = asDict(raw);
  if (!Object.keys(d).length) return null;
  return {
    id: asStr(d.id ?? d.privilege_id),
    granted: d.granted === true,
    userId: asStr(d.user_id),
    userName: asStr(d.user_name ?? asDict(d.user).name),
    commissionPercent: pctOf(d.commission_percent),
    previousPercent: pctOf(d.previous_commission_percent),
    reason: asStr(d.reason),
    automatic: d.automatic === true,
    floorPercent: asNum(d.floor_percent, COMMISSION_FLOOR_PERCENT),
    revoked: d.revoked === true || !!d.revoked_at || asStr(d.status) === "revoked",
  };
}
export const REVOKE_CATEGORIES = ["fraud_fake_sales", "self_dealing", "rule_violation", "other"] as const;
export type RevokeCategory = (typeof REVOKE_CATEGORIES)[number];
export const REVOKE_REASON_MIN = 10;
/** Violations only: the seller is told. */
export async function revokePrivilege(privilegeId: string, reason: string, category: RevokeCategory): Promise<void> {
  await http(`/admin/service-contributions/privileges/${encodeURIComponent(privilegeId)}/revoke`, post({ reason: reason.trim(), category }));
}

// The author share's progress, per own service (seller cabinet).
export type AuthorProgress = { serviceId: string; serviceTitle: string; status: string; activated: boolean; enabledSellers: number; enabledSellersRequired: number; sales: number; salesRequired: number; thresholdsMet: boolean; percent: number };
export function authorProgressOf(raw: unknown): AuthorProgress {
  const d = asDict(raw);
  const svc = asDict(d.service);
  return {
    serviceId: asStr(d.service_id ?? svc.id),
    serviceTitle: asStr(d.service_title ?? svc.title ?? svc.name),
    status: asStr(d.status),
    activated: d.activated === true,
    enabledSellers: asNum(d.enabled_sellers, 0),
    enabledSellersRequired: asNum(d.enabled_sellers_required, 10),
    sales: asNum(d.sales, 0),
    salesRequired: asNum(d.sales_required, 10),
    thresholdsMet: d.thresholds_met === true,
    percent: asNum(d.percent, 2),
  };
}
export async function getAuthorProgress(): Promise<AuthorProgress[]> {
  const d = asDict(await http("/marketplace/me/service-contributions"));
  return asArr(d.author_share_progress).map(authorProgressOf);
}

// Error codes (§3.1) the UI explains in its own words.
export const PROPOSAL_ERROR_CODES = [
  "service_proposal_open_limit",
  "service_proposal_duplicate_open",
  "service_title_exists",
  "advokat_only_service",
  "proposal_base_outdated",
  "service_proposal_version_conflict",
  "service_proposal_seller_required",
] as const;
