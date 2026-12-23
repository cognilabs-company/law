// The lawyer's AI agent beyond approvals (contract "LexGo Lawyer Agent:
// Frontend and Mobile Integration (FINAL)", backend 517cf9b, 2026-12-07;
// details from the 2026-12-06 handoff): voice info, in-app agent calls,
// morning briefing and its settings, analytics with the rating block, rating
// advice and the training-data consent.
//
// Every domain sits behind its own server flag, OFF in production until the
// owner turns it on. A flag-off answer (404/403/503 with an agent_* or
// *_disabled code, or a route that is not deployed yet) hides that domain for
// the rest of the page load without an error toast.
import { ApiError, asArr, asDict, asNum, asStr, http, isRouteMissing, type Dict } from "@/lib/http";

export type AgentDomain = "core" | "voice" | "outreach" | "training" | "updates";
const off = new Set<AgentDomain>();
export const agentDomainOff = (d: AgentDomain) => off.has(d);
export function resetAgentDomains(): void {
  off.clear();
}

// The flag is off, the route is missing, this role has no agent, or the
// owner pulled the kill switch.
export function isAgentFlagOff(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (isRouteMissing(e)) return true;
  const code = e.code ?? "";
  if (code === "agent_kill_switch" || code === "kill_switch") return true;
  if ((e.status === 404 || e.status === 403 || e.status === 503) && (/_disabled$/.test(code) || /^agent_/.test(code) || code === "lawyer_only")) return true;
  return false;
}

async function guarded<T>(domain: AgentDomain, run: () => Promise<T>): Promise<T | null> {
  if (off.has(domain)) return null;
  try {
    return await run();
  } catch (e) {
    if (isAgentFlagOff(e)) {
      off.add(domain);
      return null;
    }
    throw e;
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const bool = (v: unknown, fallback = false): boolean => (typeof v === "boolean" ? v : fallback);

// ── §1 Voice agent: availability ──────────────────────────────────────────
export type VoiceLang = "uz" | "ru";
export type VoiceInfo = {
  enabled: boolean;
  wsPath: string;
  languages: VoiceLang[];
  ttsAvailable: boolean;
  ttsRate: number;
  maxSessionSec: number;
  bargeIn: boolean;
};

// `languages` may come as plain codes (`uz`, `ru`) or as STT variants
// (`uz_latn_new`, `uz_cyrl`, `ru`); both fold into the two agent languages.
export function normVoiceInfo(v: unknown): VoiceInfo {
  const d = asDict(v);
  const tts = asDict(d.tts);
  const langs = new Set<VoiceLang>();
  for (const l of asArr(d.languages)) {
    const s = asStr(l).toLowerCase();
    if (s.startsWith("uz")) langs.add("uz");
    else if (s.startsWith("ru")) langs.add("ru");
  }
  return {
    enabled: d.enabled !== false,
    wsPath: asStr(d.ws_path) || "/ws/agent/voice",
    languages: langs.size ? [...langs] : ["uz", "ru"],
    ttsAvailable: tts.available !== false && tts.enabled !== false,
    ttsRate: num(tts.sample_rate) || 24000,
    maxSessionSec: num(asDict(d.limits).max_session_seconds) || 1800,
    bargeIn: d.barge_in !== false,
  };
}

export async function getVoiceInfo(signal?: AbortSignal): Promise<VoiceInfo | null> {
  const info = await guarded("voice", async () => normVoiceInfo(await http("/agent/voice/info", { signal })));
  if (info && !info.enabled) {
    off.add("voice");
    return null;
  }
  return info;
}

// ── §2 In-app agent calls ─────────────────────────────────────────────────
export type AgentCall = {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  answeredAt: string;
  durationSec: number | null;
  orderId: string;
  summary: string;
  attemptNo: number;
};

export function normAgentCall(v: unknown): AgentCall {
  const d = asDict(v);
  const subjectType = asStr(d.subject_type);
  return {
    id: asStr(d.id) || asStr(d.call_id) || asStr(d.attempt_id),
    kind: asStr(d.kind).toLowerCase(),
    status: asStr(d.status).toLowerCase(),
    createdAt: asStr(d.sent_at) || asStr(d.created_at) || asStr(d.started_at),
    answeredAt: asStr(d.answered_at),
    durationSec: num(d.duration_seconds) ?? num(d.duration_sec),
    orderId: asStr(d.order_id) || (/order/.test(subjectType) ? asStr(d.subject_id) : ""),
    summary: asStr(d.summary) || asStr(d.call_summary) || asStr(asDict(d.result).summary),
    attemptNo: asNum(d.attempt_no),
  };
}

export async function listAgentCalls(signal?: AbortSignal): Promise<AgentCall[] | null> {
  return guarded("outreach", async () => {
    const d = await http("/agent/outreach/calls?limit=20", { signal });
    return (Array.isArray(d) ? d : asArr(asDict(d).items)).map(normAgentCall).filter((c) => c.id);
  });
}

export async function getAgentCall(id: string, signal?: AbortSignal): Promise<AgentCall> {
  return normAgentCall(await http(`/agent/outreach/calls/${encodeURIComponent(id)}`, { signal }));
}

export async function declineAgentCall(id: string): Promise<void> {
  await http(`/agent/outreach/calls/${encodeURIComponent(id)}/decline`, { method: "POST", body: "{}" });
}

// A ring as it reaches the page: the `agent.call` push/socket event (FINAL
// contract) or the handoff's `agent_call_ring` realtime message, whose
// `event` reads `agent.<kind>.call`. The call id is what the voice socket's
// start message carries back.
export type AgentRing = { id: string; kind: string; title: string; body: string; orderId: string; approvalId: string; expiresAt: number };
const RING_EVENT = /^agent\.(?:call(?:\.incoming)?|[a-z_]+\.call)$/;
export function agentRingOf(ev: Record<string, unknown>, now = Date.now()): AgentRing | null {
  const event = asStr(ev.event);
  const type = asStr(ev.type);
  if (!(RING_EVENT.test(event) || type === "agent_call_ring" || type === "agent.call")) return null;
  const data = { ...asDict(ev.data), ...ev } as Dict;
  const voice = asDict(data.voice);
  const id = asStr(data.call_id) || asStr(voice.call_attempt_id) || asStr(data.attempt_id) || asStr(data.id);
  if (!id) return null;
  const ttl = num(voice.ring_ttl_seconds) ?? num(data.ring_ttl_seconds);
  const exp = Date.parse(asStr(data.expires_at));
  return {
    id,
    kind: (asStr(data.kind) || (/^agent\.([a-z_]+)\.call$/.exec(event)?.[1] ?? "")).toLowerCase(),
    title: asStr(data.title),
    body: asStr(data.body) || asStr(data.script),
    orderId: asStr(data.order_id) || (/order/.test(asStr(data.subject_type)) ? asStr(data.subject_id) : ""),
    approvalId: asStr(data.approval_id),
    expiresAt: Number.isFinite(exp) ? exp : now + (ttl ? ttl * 1000 : 600_000),
  };
}
// `agent.call.cancelled` names the call it ends.
export function agentRingCancelOf(ev: Record<string, unknown>): string | null {
  if (asStr(ev.event) !== "agent.call.cancelled" && asStr(ev.type) !== "agent.call.cancelled") return null;
  const data = { ...asDict(ev.data), ...ev } as Dict;
  return asStr(data.call_id) || asStr(data.attempt_id) || asStr(data.id) || "*";
}

// ── §3 Morning briefing and its settings ──────────────────────────────────
export type BriefingSettings = {
  quietStart: string;
  quietEnd: string;
  lang: VoiceLang;
  briefingOn: boolean;
  briefingTime: string;
  briefingVoice: boolean;
  callsEnabled: boolean;
};
export function normBriefingSettings(v: unknown): BriefingSettings {
  const root = asDict(v);
  const d = Object.keys(asDict(root.settings)).length ? asDict(root.settings) : root;
  const hhmm = (x: unknown, fb: string) => (/^\d{2}:\d{2}$/.test(asStr(x)) ? asStr(x) : fb);
  const channel = asStr(d.briefing_channel).toLowerCase();
  return {
    quietStart: hhmm(d.quiet_start, "22:00"),
    quietEnd: hhmm(d.quiet_end, "07:00"),
    lang: asStr(d.lang).toLowerCase() === "ru" ? "ru" : "uz",
    briefingOn: bool(d.briefing_opt_in, bool(d.briefing_enabled)),
    briefingTime: hhmm(d.briefing_time, "08:00"),
    briefingVoice: channel ? channel === "voice" || channel === "call" : bool(d.briefing_voice),
    callsEnabled: bool(d.calls_enabled, true),
  };
}
export type BriefingPatch = Partial<Pick<BriefingSettings, "quietStart" | "quietEnd" | "briefingOn" | "briefingTime" | "briefingVoice" | "callsEnabled" | "lang">>;
export function briefingPatchBody(p: BriefingPatch): Dict {
  const out: Dict = {};
  if (p.quietStart !== undefined) out.quiet_start = p.quietStart;
  if (p.quietEnd !== undefined) out.quiet_end = p.quietEnd;
  if (p.briefingOn !== undefined) out.briefing_opt_in = p.briefingOn;
  if (p.briefingTime !== undefined) out.briefing_time = p.briefingTime;
  if (p.briefingVoice !== undefined) out.briefing_voice = p.briefingVoice;
  if (p.callsEnabled !== undefined) out.calls_enabled = p.callsEnabled;
  if (p.lang !== undefined) out.lang = p.lang;
  return out;
}

// The FINAL contract calls them "the existing /agent/settings endpoints";
// the handoff documents them at /agent/outreach/settings. The documented one
// is asked first; a route that is not there falls back to the other once.
let settingsPath = "/agent/outreach/settings";
export async function getBriefingSettings(signal?: AbortSignal): Promise<BriefingSettings | null> {
  return guarded("outreach", async () => {
    try {
      return normBriefingSettings(await http(settingsPath, { signal }));
    } catch (e) {
      if (settingsPath !== "/agent/settings" && isRouteMissing(e)) {
        settingsPath = "/agent/settings";
        return normBriefingSettings(await http(settingsPath, { signal }));
      }
      throw e;
    }
  });
}
export async function saveBriefingSettings(p: BriefingPatch): Promise<BriefingSettings> {
  return normBriefingSettings(await http(settingsPath, { method: "PUT", body: JSON.stringify(briefingPatchBody(p)) }));
}
// 422 {code:"outreach_setting_invalid", field} names the bad field.
export function settingFieldOf(e: unknown): string {
  if (!(e instanceof ApiError)) return "";
  const d = asDict(e.data.detail);
  return asStr(d.field);
}

export type Briefing = { date: string; lines: string[]; counts: { key: string; n: number }[] };
export function normBriefing(v: unknown): Briefing {
  const d = asDict(v);
  const counts = Object.entries(asDict(d.counts))
    .map(([key, n]) => ({ key, n: num(n) ?? 0 }))
    // approvals/tasks are always 0 with the default source (handoff §7.7).
    .filter((c) => !(c.n === 0 && (c.key === "approvals" || c.key === "tasks")));
  return {
    date: asStr(d.date),
    lines: asStr(d.text).split("\n").map((s) => s.trim()).filter(Boolean),
    counts,
  };
}
// null: the briefing is not switched on (409 briefing_opt_in_required) or
// the outreach domain is off.
export async function getTodayBriefing(signal?: AbortSignal): Promise<Briefing | null> {
  return guarded("outreach", async () => {
    try {
      return normBriefing(await http("/agent/outreach/briefing/today", { signal }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return null;
      throw e;
    }
  });
}

// ── §8 Analytics and rating ───────────────────────────────────────────────
export type AgentRating = {
  status: string;
  overallScore: number | null;
  publicRating: number | null;
  rankingScore: number | null;
  confidence: number | null;
  reviewsCount: number;
  reviewsAverage: number | null;
};
export type AgentAnalytics = {
  currency: string;
  awaitingOrders: number;
  awaitingAmount: number;
  netAmount: number | null;
  pendingAmount: number | null;
  completionRate: number | null;
  acceptanceRate: number | null;
  avgResponseSec: number | null;
  openTasks: number | null;
  overdueTasks: number | null;
  pendingApprovals: number | null;
  rating: AgentRating | null;
};
export function normAnalytics(v: unknown): AgentAnalytics {
  const d = asDict(v);
  const money = asDict(d.money);
  const awaiting = asDict(money.awaiting_client_payment);
  const r = asDict(d.rating);
  const tasks = asDict(d.tasks);
  return {
    currency: asStr(money.currency) || "UZS",
    awaitingOrders: num(awaiting.orders) ?? 0,
    awaitingAmount: num(awaiting.amount) ?? 0,
    netAmount: num(money.net_amount),
    pendingAmount: num(money.pending_amount),
    completionRate: num(asDict(d.orders).completion_rate),
    acceptanceRate: num(asDict(d.assignments).acceptance_rate),
    avgResponseSec: num(asDict(d.assignments).average_response_seconds),
    openTasks: num(tasks.open),
    overdueTasks: num(tasks.overdue),
    pendingApprovals: num(asDict(d.agent).pending_approvals),
    rating: Object.keys(r).length
      ? {
          status: asStr(r.status).toLowerCase(),
          overallScore: num(r.overall_score),
          publicRating: num(r.public_rating),
          rankingScore: num(r.ranking_score),
          confidence: num(r.confidence),
          reviewsCount: num(r.reviews_count) ?? 0,
          reviewsAverage: num(r.reviews_average),
        }
      : null,
  };
}
export async function getAgentAnalytics(signal?: AbortSignal): Promise<AgentAnalytics | null> {
  return guarded("core", async () => normAnalytics(await http("/agent/analytics?weeks=8", { signal })));
}

export type RatingTip = {
  key: string;
  kind: "improve" | "risk";
  title: string;
  action: string;
  reason: string;
  effect: string;
  current: number | null;
  projected: number | null;
  delta: number | null;
};
function normTip(v: unknown, kind: "improve" | "risk"): RatingTip {
  const d = asDict(v);
  const imp = asDict(d.impact);
  const current = num(imp.current_overall_score);
  const projected = num(imp.projected_overall_score);
  return {
    key: asStr(d.key) || asStr(d.metric),
    kind: asStr(d.kind) === "risk" ? "risk" : kind,
    title: asStr(d.title_uz) || asStr(d.title),
    action: asStr(d.action_uz) || asStr(d.action),
    reason: asStr(d.reason_uz),
    effect: asStr(d.effect_uz),
    current,
    projected,
    delta: num(imp.overall_score_delta) ?? (current !== null && projected !== null ? Math.round((projected - current) * 10) / 10 : null),
  };
}
export type RatingAdvice = { status: string; tips: RatingTip[] };
export function normRatingAdvice(v: unknown): RatingAdvice {
  const d = asDict(v);
  const tips = [
    ...asArr(d.improvements).map((x) => normTip(x, "improve")),
    ...asArr(d.risks).map((x) => normTip(x, "risk")),
    // A flat `items` list (FINAL contract wording) is read the same way.
    ...asArr(d.items).map((x) => normTip(x, "improve")),
  ].filter((t) => t.title || t.action);
  return { status: asStr(d.status).toLowerCase() || "ok", tips };
}
export async function getRatingAdvice(signal?: AbortSignal): Promise<RatingAdvice | null> {
  return guarded("core", async () => normRatingAdvice(await http("/agent/rating-advice", { signal })));
}

// ── §9 Training data consent ──────────────────────────────────────────────
export type TrainingConsent = { granted: boolean; version: string; grantedAt: string; withdrawnAt: string };
export function normTrainingConsent(v: unknown): TrainingConsent {
  const d = asDict(v);
  return { granted: d.granted === true, version: asStr(d.version) || "1", grantedAt: asStr(d.granted_at), withdrawnAt: asStr(d.withdrawn_at) };
}
export async function getTrainingConsent(signal?: AbortSignal): Promise<TrainingConsent | null> {
  return guarded("training", async () => normTrainingConsent(await http("/agent/training/consent", { signal })));
}
export async function setTrainingConsent(granted: boolean): Promise<TrainingConsent> {
  return normTrainingConsent(await http("/agent/training/consent", { method: "PUT", body: JSON.stringify({ granted }) }));
}

// ── §7 Client status updates (drafts the lawyer reviews and sends) ────────
export const UPDATE_TONES = ["neutral", "warm", "formal", "brief"] as const;
export type UpdateTone = (typeof UPDATE_TONES)[number];
export type UpdateOptions = { tones: UpdateTone[]; languages: VoiceLang[] };
export function normUpdateOptions(v: unknown): UpdateOptions {
  const d = asDict(v);
  const tones = asArr(d.tones).map((x) => asStr(x).toLowerCase()).filter((x): x is UpdateTone => (UPDATE_TONES as readonly string[]).includes(x));
  const langs = asArr(d.languages).map((x) => asStr(x).toLowerCase()).filter((x): x is VoiceLang => x === "uz" || x === "ru");
  // The FINAL contract adds `brief`; an older options list without it still
  // gets all four, the server answers tone_invalid if one is not there yet.
  return { tones: tones.length ? [...new Set<UpdateTone>([...tones, ...UPDATE_TONES])] : [...UPDATE_TONES], languages: langs.length ? langs : ["uz", "ru"] };
}
export async function getUpdateOptions(signal?: AbortSignal): Promise<UpdateOptions | null> {
  return guarded("updates", async () => normUpdateOptions(await http("/agent/client-updates/options", { signal })));
}

export type UpdateDraft = { id: string; status: string; tone: string; language: string; text: string; contentHash: string; expiresAt: string; edited: boolean };
export function normUpdateDraft(v: unknown): UpdateDraft {
  const root = asDict(v);
  const d = Object.keys(asDict(root.draft)).length && !root.id ? asDict(root.draft) : root;
  return {
    id: asStr(d.id),
    status: asStr(d.status).toLowerCase() || "draft",
    tone: asStr(d.tone),
    language: asStr(d.language),
    text: asStr(d.body_text),
    contentHash: asStr(d.content_hash),
    expiresAt: asStr(d.expires_at),
    edited: d.edited === true,
  };
}
export async function latestUpdateDraft(orderId: string, signal?: AbortSignal): Promise<UpdateDraft | null> {
  const r = await guarded("updates", async () => {
    const d = await http(`/agent/client-updates/drafts?order_id=${encodeURIComponent(orderId)}&status=draft&limit=1&offset=0`, { signal });
    return asArr(asDict(d).items).map(normUpdateDraft).find((x) => x.id && x.status === "draft") ?? null;
  });
  return r ?? null;
}
export async function createUpdateDraft(orderId: string, tone: UpdateTone, language: VoiceLang): Promise<UpdateDraft> {
  return normUpdateDraft(await http("/agent/client-updates/drafts", { method: "POST", body: JSON.stringify({ order_id: orderId, language, kind: "auto", tone, include_next_action: false }) }));
}
export async function getUpdateDraft(id: string): Promise<UpdateDraft> {
  return normUpdateDraft(await http(`/agent/client-updates/drafts/${encodeURIComponent(id)}`));
}
export async function editUpdateDraft(id: string, text: string): Promise<UpdateDraft> {
  return normUpdateDraft(await http(`/agent/client-updates/drafts/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ body_text: text }) }));
}
export async function discardUpdateDraft(id: string): Promise<void> {
  await http(`/agent/client-updates/drafts/${encodeURIComponent(id)}/discard`, { method: "POST", body: "{}" });
}
// The lawyer's approval: exactly the text whose hash they are looking at.
export async function sendUpdateDraft(d: Pick<UpdateDraft, "id" | "contentHash">): Promise<{ roomId: string }> {
  const r = asDict(await http(`/agent/client-updates/drafts/${encodeURIComponent(d.id)}/send`, { method: "POST", body: JSON.stringify({ approved: true, content_hash: d.contentHash }) }));
  return { roomId: asStr(asDict(r.message).room_id) };
}
export type UpdateProblem = "stale" | "changed" | "noChat" | "contact" | "expired" | "noClient" | "noData" | "limit" | "short" | "";
export function updateProblemOf(e: unknown): UpdateProblem {
  if (!(e instanceof ApiError)) return "";
  const c = e.code ?? "";
  if (c === "draft_stale" || c === "client_changed") return "stale";
  if (c === "content_hash_mismatch") return "changed";
  if (c === "chat_room_missing") return "noChat";
  if (c === "platform_contact_blocked") return "contact";
  if (c === "draft_expired" || c === "draft_not_sendable" || c === "draft_not_editable" || e.status === 410) return "expired";
  if (c === "client_missing" || c === "client_mismatch") return "noClient";
  if (c === "no_data_for_kind" || c === "draft_empty") return "noData";
  if (c === "body_invalid") return "short";
  if (e.status === 429) return "limit";
  return "";
}

// ── Notifications ─────────────────────────────────────────────────────────
// §5/§6 push and in-app events of the agent, and where each one opens.
export function agentNotifLink(event: string, data: Dict, role: string): string | null {
  const ev = event.trim().toLowerCase();
  if (!ev.startsWith("agent") && ev !== "missed_call") return null;
  // The TH AI Agent's own events (the daily work check) open its page, not
  // the assistant: lib/notifications.ts names it.
  if (ev === "agent.watch" || asStr(data.type) === "agent.watch") return null;
  const base = `/portal/${role}/assistant`;
  if (ev === "agent.approval" || ev === "agent_approval" || ev === "agent.approval.call") {
    const id = asStr(data.approval_id) || (asStr(data.subject_type) === "approval" ? asStr(data.subject_id) : "");
    return id ? `${base}?approval=${encodeURIComponent(id)}` : base;
  }
  if (ev === "agent.reminder" || ev === "agent.reminder.call") {
    const order = asStr(data.order_id);
    if (asStr(data.kind) === "deadline" && order) return `/portal/${role}/marketplace-orders/${encodeURIComponent(order)}`;
    return `/portal/${role}/calendar`;
  }
  if (ev === "agent.call" || ev === "missed_call" || ev === "agent.call.cancelled" || /^agent\.[a-z_]+\.call$/.test(ev) || ev === "agent.morning_briefing") return `${base}?tab=agent`;
  if (ev === "agent.order_accept") {
    const order = asStr(data.order_id) || asStr(data.subject_id);
    return order ? `/portal/${role}/marketplace-orders/${encodeURIComponent(order)}` : `/portal/${role}/marketplace-orders`;
  }
  return ev.startsWith("agent.") || ev.startsWith("agent_") ? base : null;
}
