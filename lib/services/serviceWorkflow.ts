// Service workflow contract 2026-12-15 (backend ba0407f): result acceptance
// with a 120-minute client window, private agreements with handwritten
// signatures, service travel consent, and the operator's rework deadline.
//
// Nothing here is shown until the backend says it is on
// (GET /legal/compliance/capabilities). Its exact shape is not known yet
// (asked in the questions MD): a feature is on when its key is `true` or
// `{enabled|available|active: true}` at the top or under capabilities /
// features / flags — the same reading as the mobile app. Missing, 404 or
// an error: everything stays off.

import { currentLocale } from "@/lib/apiMessage";
import { ApiError, asArr, asDict, asNum, asStr, errDetail, http, httpBlobNamed, parseServerTime, type Dict } from "@/lib/http";

// ── Capabilities ────────────────────────────────────────────────────────

export type FlowCaps = { resultAcceptance: boolean; agreements: boolean; travel: boolean };
export const CAPS_OFF: FlowCaps = { resultAcceptance: false, agreements: false, travel: false };

const KEYS: Record<keyof FlowCaps, string[]> = {
  resultAcceptance: ["result_acceptance", "service_result_acceptance"],
  agreements: ["private_agreements", "agreements", "agreement_signatures", "handwritten_signature"],
  travel: ["travel", "service_travel", "travel_consent", "travel_matching", "travel_enabled"],
};

function on(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  const d = asDict(v);
  return d.enabled === true || d.available === true || d.active === true;
}

export function flowCapsOf(raw: unknown): FlowCaps {
  const root = asDict(raw);
  const scopes = [root, asDict(root.capabilities), asDict(root.features), asDict(root.flags)];
  const any = (keys: string[]) => scopes.some((s) => keys.some((k) => k in s && on(s[k])));
  return { resultAcceptance: any(KEYS.resultAcceptance), agreements: any(KEYS.agreements), travel: any(KEYS.travel) };
}

let capsMemo: Promise<FlowCaps> | null = null;
export function loadFlowCaps(): Promise<FlowCaps> {
  capsMemo ??= http("/legal/compliance/capabilities").then(flowCapsOf, () => {
    capsMemo = null;
    return CAPS_OFF;
  });
  return capsMemo;
}
export function resetFlowCaps(): void {
  capsMemo = null;
}

// ── What the user is told when a call fails ─────────────────────────────

// The server's own sentence for a refusal (4xx) when it has one; otherwise
// the screen's plain fallback. Never a raw "Internal Server Error" or a bare
// HTTP phrase in English on an Uzbek or Russian page.
const HTTP_PHRASE = /^(?:bad request|unauthori[sz]ed|forbidden|not found|method not allowed|conflict|gone|(?:payload|request entity) too large|unsupported media type|unprocessable (?:entity|content)|too many requests|internal server error|bad gateway|service unavailable|gateway timeout)\.?$/i;
export function userErrorText(e: unknown, fallback: string): string {
  if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500) return fallback;
  const d = errDetail(e).trim();
  return d && !HTTP_PHRASE.test(d) && inLanguage(d, currentLocale()) ? d : fallback;
}

// A server sentence is shown only on a page of its own language: Cyrillic on
// ru, English on en, and on uz neither of them ("Organization bank requisites
// are not verified" tells an Uzbek reader nothing).
const ENGLISH = /\b(?:the|an?|is|are|was|be|been|must|not|no|and|or|of|for|to|should|cannot|missing|invalid|required|already|has|have|only|with|failed|too|expired|unsupported)\b/i;
export function inLanguage(text: string, locale: string): boolean {
  const cyrillic = /[а-яё]/i.test(text);
  if (locale === "ru") return cyrillic;
  const english = !cyrillic && ENGLISH.test(text);
  return locale === "en" ? english : !cyrillic && !english;
}

// The local calendar day of a moment as "YYYY-MM-DD" (the date pickers' value).
export function localDayIso(t = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// A real calendar date written as "YYYY-MM-DD" (not "2026-02-31").
export function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// ── Result acceptance (§1) ──────────────────────────────────────────────

export type ResultAcceptance = {
  status: string;
  deliveredAt: string;
  deadlineAt: string;
  windowMinutes: number;
  // The server's version; null when not sent (never invented).
  version: number | null;
  decisionUrl: string;
  // Local clock time the window ends, corrected by remaining_seconds /
  // server_time when the backend sends them.
  expiresAt: number;
};

const PENDING = new Set(["pending", "awaiting", "awaiting_client", "awaiting_decision", "open", "delivered"]);
const ACCEPTED = new Set(["accepted", "auto_accepted", "approved", "auto_approved", "confirmed"]);
const DISPUTED = new Set(["disputed", "complaint", "rejected", "in_review", "under_review", "rework"]);

export const acceptancePending = (a: ResultAcceptance | null): boolean => !!a && PENDING.has(a.status);
export const acceptanceAccepted = (a: ResultAcceptance | null): boolean => !!a && ACCEPTED.has(a.status);
export const acceptanceDisputed = (a: ResultAcceptance | null): boolean => !!a && DISPUTED.has(a.status);

// The window is over once under a second is left. A re-read that says "0
// seconds" lands a moment after the last clock tick; with "<= 0" the clock
// came back for that moment and the page re-read the order every second.
export function acceptanceOver(a: ResultAcceptance | null, now: number): boolean {
  return !!a && acceptancePending(a) && now > 0 && a.expiresAt - now < 1000;
}

export function resultAcceptanceOf(d: Dict, now = Date.now()): ResultAcceptance | null {
  const details = asDict(d.details);
  const a = Object.keys(asDict(d.result_acceptance)).length ? asDict(d.result_acceptance) : asDict(details.result_acceptance);
  if (!Object.keys(a).length) return null;
  const deadlineAt = asStr(a.deadline_at);
  const deadline = parseServerTime(deadlineAt);
  const remaining = typeof a.remaining_seconds === "number" ? a.remaining_seconds : null;
  const server = parseServerTime(a.server_time ?? a.now ?? d.server_time);
  let expiresAt = Number.isFinite(deadline) ? deadline : 0;
  if (remaining !== null) expiresAt = now + Math.max(0, remaining) * 1000;
  else if (Number.isFinite(deadline) && Number.isFinite(server)) expiresAt = now + (deadline - server);
  const v = a.version;
  const version = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null;
  return {
    status: asStr(a.status).trim().toLowerCase(),
    deliveredAt: asStr(a.delivered_at),
    deadlineAt,
    windowMinutes: asNum(a.window_minutes),
    version,
    decisionUrl: asStr(a.decision_url),
    expiresAt,
  };
}

// 409s that mean "the state moved on": re-read the order and say why.
export const DECISION_CONFLICTS = ["rating_window_closed", "result_already_decided", "result_acceptance_version_changed", "result_acceptance_window_closed"] as const;

export function decisionConflictOf(e: unknown): string {
  if (!(e instanceof ApiError) || e.status !== 409) return "";
  const code = e.code || asStr(asDict(e.data.detail).code) || asStr(e.data.code);
  return (DECISION_CONFLICTS as readonly string[]).includes(code) ? code : "";
}

// The rating body: integer 1–5, the comment, and the acceptance version
// only when the server gave one.
export function ratingBody(rating: number, comment: string, version: number | null): Dict {
  const body: Dict = { rating: Math.max(1, Math.min(5, Math.round(rating))), comment: comment.trim() };
  if (version !== null) body.version = version;
  return body;
}

// ── Rating exclusion (§2): a mistaken rating ruled `invalid` ───────────

export type RatingExclusion = { excluded: boolean; note: string; at: string };

export function ratingExclusionOf(d: Dict, ratingValue: number): RatingExclusion {
  const details = asDict(d.details);
  const r = asDict(d.rating);
  const c = asDict(d.complaint ?? details.complaint);
  const ex = asDict(r.exclusion);
  const flags = [r.excluded, r.is_excluded, r.excluded_from_rating, r.excluded_from_calculation, ex.excluded, c.rating_excluded];
  const flag = flags.find((x) => typeof x === "boolean") as boolean | undefined;
  const resolution = asStr(c.resolution ?? c.action).toLowerCase();
  const excluded = flag ?? (Object.keys(ex).length ? true : resolution === "invalid" && ratingValue > 0 && ratingValue <= 2);
  if (!excluded) return { excluded: false, note: "", at: "" };
  // The client- and seller-visible note only; never an internal one.
  return { excluded: true, note: asStr(ex.reason ?? r.exclusion_reason ?? r.excluded_reason), at: asStr(ex.at ?? r.excluded_at ?? c.resolved_at) };
}

// ── Operator rework deadline (§2) ───────────────────────────────────────

export const NOTE_MIN_MEANINGFUL = 10;
export const REWORK_MAX_DAYS = 90;

// "Meaningful" characters: letters and digits, not spaces or punctuation.
export const meaningfulLength = (s: string): number => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;

// A local datetime-local value ("2026-12-16T15:00") as a timezone-aware ISO
// string with the browser's offset ("2026-12-16T15:00:00+05:00").
export function zonedIso(local: string, offsetMin = -new Date(local).getTimezoneOffset()): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return "";
  const sign = offsetMin >= 0 ? "+" : "-";
  const a = Math.abs(offsetMin);
  return `${local}:00${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

// The days a rework deadline may fall on: today to REWORK_MAX_DAYS ahead.
export function reworkDateBounds(now = Date.now()): { min: string; max: string } {
  return { min: localDayIso(now), max: localDayIso(now + REWORK_MAX_DAYS * 86_400_000) };
}

export type ReworkDeadlineError = "" | "required" | "past" | "far";
export function reworkDeadlineError(iso: string, now = Date.now()): ReworkDeadlineError {
  const at = Date.parse(iso);
  if (!iso || !Number.isFinite(at)) return "required";
  if (at <= now) return "past";
  if (at - now > REWORK_MAX_DAYS * 86_400_000) return "far";
  return "";
}

// ── Private agreements (§3) ─────────────────────────────────────────────

export type OrderAgreementState = { required: boolean; status: string; currentId: string; url: string };

export function orderAgreementOf(d: Dict): OrderAgreementState | null {
  const a = asDict(d.agreement ?? asDict(d.details).agreement);
  if (!Object.keys(a).length) return null;
  const cur = asDict(a.current ?? a.agreement);
  return { required: a.required === true, status: asStr(a.status).toLowerCase(), currentId: asStr(cur.id ?? a.contract_id ?? a.id), url: asStr(a.agreements_url ?? a.url) };
}

export type Agreement = { id: string; version: number; status: string; subject: string; current: boolean; signedUserIds: string[]; createdAt: string };

export function agreementOf(v: unknown): Agreement | null {
  const d = asDict(v);
  const id = asStr(d.id ?? d.contract_id);
  if (!id) return null;
  return {
    id,
    version: asNum(d.version) || 1,
    status: asStr(d.status).toLowerCase(),
    subject: asStr(d.subject),
    current: d.is_current !== false && d.current !== false,
    signedUserIds: asArr(d.signed_user_ids).map((x) => asStr(x)).filter(Boolean),
    createdAt: asStr(d.created_at),
  };
}

const enc = encodeURIComponent;
const rel = (u: string) => u.replace(/^https?:\/\/[^/]+/i, "");

export async function listAgreements(orderId: string, signal?: AbortSignal): Promise<Agreement[]> {
  const d = await http(`/marketplace/me/orders/${enc(orderId)}/agreements`, { signal });
  const rows = Array.isArray(d) ? d : asArr(asDict(d).items);
  return rows.map(agreementOf).filter((x): x is Agreement => !!x).sort((a, b) => b.version - a.version);
}

export type AgreementTemplate = { id: string; title: string; kind: string; downloadUrl: string };
export type AgreementTemplates = { items: AgreementTemplate[]; prefill: Dict; organizations: { id: string; name: string }[]; methods: string[] };

export async function loadAgreementTemplates(orderId: string, signal?: AbortSignal): Promise<AgreementTemplates> {
  const d = asDict(await http(`/private-agreements/templates?order_id=${enc(orderId)}`, { signal }));
  return {
    items: asArr(d.items ?? d.templates)
      .map((x) => {
        const t = asDict(x);
        const id = asStr(t.id ?? t.template_id);
        return { id, title: asStr(t.title ?? t.name) || id, kind: asStr(t.kind ?? t.scope), downloadUrl: asStr(t.download_url) || `/private-agreements/templates/${enc(id)}/download` };
      })
      .filter((t) => t.id),
    prefill: asDict(d.prefill),
    organizations: asArr(d.organizations)
      .map((x) => ({ id: asStr(asDict(x).id), name: asStr(asDict(x).name) }))
      .filter((o) => o.id),
    methods: asArr(d.signature_methods).map((x) => asStr(x)),
  };
}

export type AgreementDraft = { templateId: string; organizationId: string; subject: string; scope: string; terms: string; workDeadline: string; travelTerms: string; requestId: string; replacesId?: string };

export const AGREEMENT_MIN = { subject: 10, scope: 10, terms: 30, workDeadline: 3, travelTerms: 10 } as const;

export function agreementDraftErrors(d: AgreementDraft, travel: boolean): (keyof typeof AGREEMENT_MIN | "templateId" | "organizationId")[] {
  const out: (keyof typeof AGREEMENT_MIN | "templateId" | "organizationId")[] = [];
  if (!d.templateId) out.push("templateId");
  if (!d.organizationId) out.push("organizationId");
  for (const k of ["subject", "scope", "terms", "workDeadline"] as const) if (d[k].trim().length < AGREEMENT_MIN[k]) out.push(k);
  if (travel && d.travelTerms.trim().length < AGREEMENT_MIN.travelTerms) out.push("travelTerms");
  return out;
}

export async function createAgreement(orderId: string, d: AgreementDraft): Promise<Agreement | null> {
  const body: Dict = {
    template_id: d.templateId,
    organization_id: d.organizationId,
    subject: d.subject.trim(),
    scope: d.scope.trim(),
    terms: d.terms.trim(),
    work_deadline: d.workDeadline.trim(),
    request_id: d.requestId,
  };
  if (d.travelTerms.trim()) body.travel_expenses_terms = d.travelTerms.trim();
  if (d.replacesId) body.replaces_agreement_id = d.replacesId;
  const r = asDict(await http(`/marketplace/me/orders/${enc(orderId)}/agreements`, { method: "POST", body: JSON.stringify(body) }));
  return agreementOf(r.agreement ?? r);
}

export const AGREEMENT_DOCX_MAX = 5 * 1024 * 1024;
export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function uploadAgreementDocument(contractId: string, file: File): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  await http(`/private-agreements/${enc(contractId)}/document`, { method: "POST", body: form });
}

export type SigningContext = { contractId: string; contentHash: string; consentText: string; signedUserIds: string[]; sourceUrl: string; signedUrl: string };

export async function loadSigningContext(contractId: string, signal?: AbortSignal): Promise<SigningContext> {
  const d = asDict(await http(`/private-agreements/${enc(contractId)}/signing-context`, { signal }));
  return {
    contractId,
    contentHash: asStr(d.content_hash).toLowerCase(),
    consentText: asStr(d.consent_text),
    signedUserIds: asArr(d.signed_user_ids).map((x) => asStr(x)).filter(Boolean),
    sourceUrl: asStr(d.source_url),
    signedUrl: asStr(d.signed_download_url ?? d.signed_file_url),
  };
}

// A protected file, fetched with the bearer token (never a token in the
// query string). The caller shows or saves the blob and revokes any URL.
export async function fetchAgreementFile(url: string): Promise<{ blob: Blob; name: string }> {
  return httpBlobNamed(rel(url));
}

export const signedFileUrl = (contractId: string) => `/private-agreements/${enc(contractId)}/signed-file`;
export const templateDownloadUrl = (templateId: string) => `/private-agreements/templates/${enc(templateId)}/download`;

export type Stroke = [number, number][];
export const MAX_STROKES = 100;
export const MAX_POINTS = 10_000;

// Points clamped to [0,1] with 4 decimals; single-point strokes dropped.
export function normalizeStrokes(strokes: Stroke[]): Stroke[] {
  const c = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10_000) / 10_000;
  return strokes.map((s) => s.map(([x, y]) => [c(x), c(y)] as [number, number])).filter((s) => s.length >= 2);
}

// A real visible signature, not a dot: enough ink and spread over the box.
export function isVisibleSignature(strokes: Stroke[]): boolean {
  const pts = strokes.flat();
  if (pts.length < 5) return false;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  let len = 0;
  for (const s of strokes) for (let i = 1; i < s.length; i++) len += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  return Math.max(w, h) >= 0.08 && len >= 0.15;
}

export function withinLimits(strokes: Stroke[]): boolean {
  return strokes.length <= MAX_STROKES && strokes.reduce((n, s) => n + s.length, 0) <= MAX_POINTS;
}

export function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser}, ${os}` : browser;
}

export async function signAgreement(contractId: string, input: { contentHash: string; strokes: Stroke[]; deviceLabel: string }): Promise<void> {
  await http(`/private-agreements/${enc(contractId)}/sign`, {
    method: "POST",
    body: JSON.stringify({ content_hash: input.contentHash, consent: true, platform: "web", device_label: input.deviceLabel, strokes: normalizeStrokes(input.strokes) }),
  });
}

export const AGREEMENT_RELOAD = ["agreement_content_changed", "agreement_already_signed", "agreement_not_current_or_order_inactive"] as const;
export function agreementErrorCode(e: unknown): string {
  if (!(e instanceof ApiError)) return "";
  return e.code || asStr(asDict(e.data.detail).code) || asStr(e.data.code);
}

// Why the backend refused an agreement or its Word file, when its code or
// sentence says so: told in our own words with what to do about it.
export type AgreementRefusal = "organization" | "anchors" | "unsafe" | "signed" | "notCurrent" | "";
export function agreementRefusal(e: unknown): AgreementRefusal {
  if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500) return "";
  const s = `${agreementErrorCode(e)} ${e.detail ?? ""} ${asStr(asDict(e.data.detail).message)}`.toLowerCase();
  if (/already_signed|already signed|immutable/.test(s)) return "signed";
  if (/not_current|order_inactive/.test(s)) return "notCurrent";
  if (/anchor|\{\{|(?:lawyer|client)_signature/.test(s)) return "anchors";
  if (/macro|malware|virus|embedded|external[ _]relationship|unsafe/.test(s)) return "unsafe";
  if (/organi[sz]ation|requisite|bank_details/.test(s)) return "organization";
  return "";
}

// The order's own word that both sides signed its agreement.
export const agreementSigned = (status: string): boolean => ["signed", "active", "ready", "completed", "fully_signed"].includes(status);

export type SignEvidence = { signer: string; role: string; signedAt: string; platform: string; device: string; ip: string; imageHash: string };
export type AgreementEvidence = { sourceHash: string; signatures: SignEvidence[] };

export async function loadAgreementEvidence(contractId: string): Promise<AgreementEvidence> {
  const d = asDict(await http(`/private-agreements/${enc(contractId)}/evidence`));
  return {
    sourceHash: asStr(d.source_hash),
    signatures: asArr(d.signatures ?? d.items).map((x) => {
      const s = asDict(x);
      return {
        signer: asStr(s.signer_name ?? s.signer ?? s.signer_user_id),
        role: asStr(s.role),
        signedAt: asStr(s.signed_at ?? s.server_timestamp),
        platform: asStr(s.platform),
        device: asStr(s.device_label),
        ip: asStr(s.ip ?? s.network_ip),
        imageHash: asStr(s.image_hash),
      };
    }),
  };
}

// ── Travel (§4) ─────────────────────────────────────────────────────────

export type ServiceTravel = { consent: boolean; regions: string[] };

export function serviceTravelOf(v: unknown): ServiceTravel | null {
  const d = asDict(v);
  const t = asDict(d.travel);
  const consent = [t.consent, t.travel_consent, d.travel_consent].find((x) => typeof x === "boolean") as boolean | undefined;
  const regions = "regions" in t ? t.regions : (t.travel_regions ?? d.travel_regions);
  if (consent === undefined && !Object.keys(t).length && regions === undefined) return null;
  return { consent: consent === true, regions: asArr(regions).map((x) => asStr(x).trim()).filter(Boolean) };
}

// Fields added to a service save: consent with its regions, or a cleared
// list. Not sent at all when the seller did not touch travel, so an older
// consent is never withdrawn by omission.
export function travelPayload(t: ServiceTravel | null): Dict {
  if (!t) return {};
  return t.consent ? { travel_consent: true, travel_regions: [...new Set(t.regions)] } : { travel_consent: false, travel_regions: [] };
}

export type TravelIntake = { required: boolean; region: string; acknowledged: boolean };
export const travelIntakeReady = (t: TravelIntake): boolean => !t.required || (!!t.region && t.acknowledged);
export function travelIntakeFields(t: TravelIntake | null): Dict {
  if (!t) return {};
  return t.required ? { travel_required: true, travel_region: t.region, travel_costs_acknowledged: t.acknowledged } : { travel_required: false };
}
