import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toApiError } from "@/lib/http";
import {
  agentDomainOff,
  agentNotifLink,
  agentRingCancelOf,
  agentRingOf,
  briefingPatchBody,
  getAgentAnalytics,
  getBriefingSettings,
  getTodayBriefing,
  getVoiceInfo,
  isAgentFlagOff,
  normAgentCall,
  normAnalytics,
  normBriefing,
  normBriefingSettings,
  normRatingAdvice,
  normUpdateDraft,
  normUpdateOptions,
  normVoiceInfo,
  resetAgentDomains,
  sendUpdateDraft,
  updateProblemOf,
} from "@/lib/services/lawyerAgent";
import { Downsampler, FrameBuffer, floatToPcm16, parseVoiceMessage, pcm16ToFloat, rms, voiceErrorKey, voiceSocketUrl } from "@/lib/agentVoice";
import { approvalConflictOf, needsCarefulConfirm, normApproval, riskLevel } from "@/lib/services/agentApprovals";
import { notifLink } from "@/lib/notifications";

// FINAL lawyer agent contract (2026-12-07, backend 517cf9b) on the website.

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
const apiErr = (status: number, body: unknown) => toApiError(new Response(JSON.stringify(body), { status }));
beforeEach(() => resetAgentDomains());
afterEach(() => vi.unstubAllGlobals());

describe("flag-off handling", () => {
  it("treats disabled, kill-switch and missing routes as 'hide', not as errors", async () => {
    expect(isAgentFlagOff(await apiErr(404, { detail: { code: "agent_core_disabled" } }))).toBe(true);
    expect(isAgentFlagOff(await apiErr(404, { detail: { code: "agent_voice_disabled" } }))).toBe(true);
    expect(isAgentFlagOff(await apiErr(503, { detail: { code: "agent_kill_switch" } }))).toBe(true);
    expect(isAgentFlagOff(await apiErr(403, { detail: { code: "agent_lawyer_required" } }))).toBe(true);
    expect(isAgentFlagOff(await apiErr(404, { detail: "Not Found" }))).toBe(true);
    expect(isAgentFlagOff(await apiErr(500, { detail: "boom" }))).toBe(false);
    expect(isAgentFlagOff(await apiErr(429, { detail: { code: "agent_daily_token_limit" } }))).toBe(false);
  });

  it("remembers a domain that is off and does not ask again", async () => {
    const calls = serve({ status: 404, body: { detail: { code: "agent_core_disabled" } } });
    expect(await getAgentAnalytics()).toBeNull();
    expect(agentDomainOff("core")).toBe(true);
    expect(await getAgentAnalytics()).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("hides voice when info says enabled=false", async () => {
    serve({ body: { enabled: false } });
    expect(await getVoiceInfo()).toBeNull();
    expect(agentDomainOff("voice")).toBe(true);
  });
});

describe("voice info", () => {
  it("folds STT variants into uz/ru and reads the 24 kHz TTS rate", () => {
    const v = normVoiceInfo({ languages: ["uz_latn_new", "uz_cyrl", "ru"], tts: { available: true, sample_rate: 24000 }, limits: { max_session_seconds: 1800 } });
    expect(v).toMatchObject({ enabled: true, wsPath: "/ws/agent/voice", languages: ["uz", "ru"], ttsRate: 24000, maxSessionSec: 1800 });
    expect(normVoiceInfo({}).ttsRate).toBe(24000);
  });
});

describe("agent calls", () => {
  it("reads a ring from the FINAL agent.call event and from the handoff's agent_call_ring", () => {
    const now = 1_000_000;
    expect(agentRingOf({ event: "agent.call", call_id: "c1", kind: "order_accept", body: "Yangi buyurtma", order_id: "o1" }, now)).toMatchObject({ id: "c1", kind: "order_accept", body: "Yangi buyurtma", orderId: "o1", expiresAt: now + 600_000 });
    expect(agentRingOf({ event: "agent.order_accept.call", type: "agent_call_ring", attempt_id: "a9", voice: { call_attempt_id: "a9", ring_ttl_seconds: 60 }, subject_type: "service_order", subject_id: "o2" }, now)).toMatchObject({ id: "a9", kind: "order_accept", orderId: "o2", expiresAt: now + 60_000 });
    expect(agentRingOf({ event: "call.incoming", call_id: "x" })).toBeNull();
    expect(agentRingOf({ event: "agent.call" })).toBeNull();
  });

  it("matches a cancellation to its call", () => {
    expect(agentRingCancelOf({ event: "agent.call.cancelled", call_id: "c1" })).toBe("c1");
    expect(agentRingCancelOf({ event: "agent.call.cancelled" })).toBe("*");
    expect(agentRingCancelOf({ event: "agent.call", call_id: "c1" })).toBeNull();
  });

  it("normalizes the call log", () => {
    expect(normAgentCall({ id: "c1", kind: "ORDER_ACCEPT", status: "Missed", subject_type: "service_order", subject_id: "o1", sent_at: "2026-12-07T08:00:00Z", duration_seconds: 74 })).toMatchObject({ id: "c1", kind: "order_accept", status: "missed", orderId: "o1", durationSec: 74 });
  });
});

describe("briefing", () => {
  it("reads settings wrapped or flat, and sends only what changed", () => {
    expect(normBriefingSettings({ settings: { quiet_start: "23:00", quiet_end: "06:30", briefing_opt_in: true, briefing_time: "08:30", briefing_voice: true, calls_enabled: false, lang: "ru" } })).toEqual({ quietStart: "23:00", quietEnd: "06:30", lang: "ru", briefingOn: true, briefingTime: "08:30", briefingVoice: true, callsEnabled: false });
    expect(normBriefingSettings({ briefing_enabled: true, briefing_channel: "voice" })).toMatchObject({ briefingOn: true, briefingVoice: true, quietStart: "22:00", briefingTime: "08:00" });
    expect(briefingPatchBody({ briefingTime: "09:00", briefingVoice: false })).toEqual({ briefing_time: "09:00", briefing_voice: false });
  });

  it("falls back to /agent/settings when the documented route is not there", async () => {
    const calls = serve({ status: 404, body: { detail: "Not Found" } }, { body: { briefing_opt_in: true } });
    expect(await getBriefingSettings()).toMatchObject({ briefingOn: true });
    expect(calls.map((c) => new URL(c.url, "http://x").pathname)).toEqual(["/api/backend/agent/outreach/settings", "/api/backend/agent/settings"]);
  });

  it("drops the always-zero counters and splits the text into lines", () => {
    const b = normBriefing({ date: "2026-12-07", text: "Xayrli tong.\n- Da'vo arizasi: 16:00\n", counts: { new_orders: 2, deadlines: 1, approvals: 0, tasks: 0 } });
    expect(b.counts).toEqual([{ key: "new_orders", n: 2 }, { key: "deadlines", n: 1 }]);
    expect(b.lines).toEqual(["Xayrli tong.", "- Da'vo arizasi: 16:00"]);
  });

  it("is null while the briefing is not switched on", async () => {
    serve({ status: 409, body: { detail: { code: "briefing_opt_in_required" } } });
    expect(await getTodayBriefing()).toBeNull();
    expect(agentDomainOff("outreach")).toBe(false);
  });
});

describe("analytics and rating advice", () => {
  it("reads money awaiting client payment and the rating block", () => {
    const a = normAnalytics({ money: { currency: "UZS", awaiting_client_payment: { orders: 2, amount: 650000 } }, rating: { status: "rated", overall_score: 82.4, public_rating: 4.6, ranking_score: 79.1, confidence: 0.82, reviews_count: 36, reviews_average: 4.7 }, agent: { pending_approvals: 2 } });
    expect(a).toMatchObject({ awaitingOrders: 2, awaitingAmount: 650000, pendingApprovals: 2, rating: { overallScore: 82.4, publicRating: 4.6, rankingScore: 79.1, confidence: 0.82, reviewsCount: 36, reviewsAverage: 4.7 } });
    expect(normAnalytics({}).rating).toBeNull();
  });

  it("reads reason_uz, effect_uz and the current/projected impact", () => {
    const r = normRatingAdvice({
      status: "ok",
      improvements: [{ key: "k1", title_uz: "Litsenziya", action_uz: "Yuklang", reason_uz: "Ball past", effect_uz: "+3", impact: { current_overall_score: 82.4, projected_overall_score: 85.6 } }],
      risks: [{ key: "k2", kind: "risk", title_uz: "Kechikish", impact: { overall_score_delta: -2 } }],
    });
    expect(r.tips[0]).toMatchObject({ kind: "improve", title: "Litsenziya", reason: "Ball past", effect: "+3", current: 82.4, projected: 85.6, delta: 3.2 });
    expect(r.tips[1]).toMatchObject({ kind: "risk", delta: -2 });
  });
});

describe("voice protocol", () => {
  it("parses the FINAL names and the handoff's names alike", () => {
    expect(parseVoiceMessage('{"type":"final","text":"salom"}')).toEqual({ kind: "final", text: "salom" });
    expect(parseVoiceMessage('{"type":"transcript","text":"salom"}')).toEqual({ kind: "final", text: "salom" });
    expect(parseVoiceMessage('{"type":"tts_start"}')).toEqual({ kind: "tts_start", rate: 24000 });
    expect(parseVoiceMessage('{"type":"tts_end","first_audio_ms":420,"audio_ms":3100}')).toMatchObject({ kind: "tts_end", interrupted: false, firstAudioMs: 420, audioMs: 3100 });
    expect(parseVoiceMessage('{"type":"approval_required","approval_id":"a1","risk":"high"}')).toMatchObject({ kind: "approval", id: "a1", appOnly: true, voiceAllowed: false });
    expect(parseVoiceMessage('{"type":"approval_request","approval_id":"a2","risk":"medium","voice_allowed":true}')).toMatchObject({ kind: "approval", id: "a2", appOnly: false, voiceAllowed: true });
    expect(parseVoiceMessage('{"type":"language_changed","language":"ru"}')).toEqual({ kind: "language", language: "ru" });
    expect(parseVoiceMessage('{"type":"call_summary","summary":{"text":"Xulosa"}}')).toMatchObject({ kind: "summary", text: "Xulosa" });
    expect(parseVoiceMessage('{"type":"error","code":"agent_daily_token_limit"}')).toMatchObject({ kind: "error", code: "agent_daily_token_limit", fatal: true });
    expect(parseVoiceMessage('{"type":"error","code":"stt_unavailable","fatal":false}')).toMatchObject({ fatal: false });
    expect(parseVoiceMessage("not json")).toBeNull();
  });

  it("names each error for the person", () => {
    expect(voiceErrorKey("calls_disabled")).toBe("callsDisabled");
    expect(voiceErrorKey("agent_kill_switch")).toBe("off");
    expect(voiceErrorKey("agent_daily_token_limit")).toBe("dailyLimit");
    expect(voiceErrorKey("call_already_answered")).toBe("callGone");
    expect(voiceErrorKey("whatever")).toBe("generic");
  });

  it("puts the token in the query and talks to the API host directly", () => {
    expect(voiceSocketUrl("/ws/agent/voice", "a b")).toMatch(/^wss:\/\/.+\/ws\/agent\/voice\?token=a%20b$/);
  });
});

describe("audio", () => {
  it("resamples 48 kHz to 16 kHz without losing samples across chunks", () => {
    const d = new Downsampler(48000, 16000);
    const ramp = Float32Array.from({ length: 4800 }, (_, i) => i / 4800);
    const out = [...d.push(ramp.subarray(0, 1000)), ...d.push(ramp.subarray(1000, 2333)), ...d.push(ramp.subarray(2333))];
    expect(out.length).toBe(1600);
    expect(out[0]).toBeCloseTo(0, 5);
    expect(out[800]).toBeCloseTo(2400 / 4800, 5);
  });

  it("cuts 100 ms frames and converts PCM16 both ways", () => {
    const fb = new FrameBuffer(1600);
    expect(fb.push(new Float32Array(1000))).toHaveLength(0);
    expect(fb.push(new Float32Array(2500))).toHaveLength(2);
    const pcm = floatToPcm16(Float32Array.from([0, 1, -1, 0.5, 2]));
    expect([...pcm]).toEqual([0, 32767, -32768, 16384, 32767]);
    const back = pcm16ToFloat(pcm.buffer as ArrayBuffer);
    expect(back[2]).toBe(-1);
    expect(rms(Float32Array.from([1, -1]))).toBe(1);
  });
});

describe("approvals", () => {
  it("reads the FINAL risk levels next to the older names", () => {
    expect(riskLevel({ risk: "high" })).toBe("high");
    expect(riskLevel({ risk: "external" })).toBe("high");
    expect(riskLevel({ risk: "medium" })).toBe("medium");
    expect(riskLevel({ risk: "draft" })).toBe("low");
  });

  it("asks once more for anything high-risk, with money or with documents", () => {
    const base = normApproval({ id: "a", risk: "medium", action_type: "agent.task.create", payload: { title: "x" } });
    expect(needsCarefulConfirm(base)).toBe(false);
    expect(needsCarefulConfirm({ ...base, payload: { amount: 150000 } })).toBe(true);
    expect(needsCarefulConfirm({ ...base, actionType: "agent.document.send" })).toBe(true);
    expect(needsCarefulConfirm({ ...base, risk: "high" })).toBe(true);
  });

  it("re-reads the approval when the server now requires the payload hash", async () => {
    expect(approvalConflictOf(await apiErr(422, { detail: { code: "payload_hash_required" } }))).toBe("changed");
  });
});

describe("notifications", () => {
  it("opens agent approvals, deadline reminders and missed agent calls where they belong", () => {
    expect(notifLink("agent.approval", "system", { approval_id: "ap1" }, "advocate")).toBe("/portal/advocate/assistant?approval=ap1");
    expect(notifLink("agent.reminder", "system", { kind: "deadline", order_id: "o1", deadline_id: "d1", offset_days: 1 }, "lawyer")).toBe("/portal/lawyer/marketplace-orders/o1");
    expect(notifLink("agent.reminder", "system", { kind: "task" }, "lawyer")).toBe("/portal/lawyer/calendar");
    expect(notifLink("missed_call", "system", { call_id: "c1" }, "advocate")).toBe("/portal/advocate/assistant?tab=agent");
    expect(agentNotifLink("order_created", {}, "advocate")).toBeNull();
    expect(notifLink("agent.approval", "system", { approval_id: "ap1" }, "client")).not.toContain("assistant");
  });
});

describe("client updates", () => {
  it("offers all four tones, brief included", () => {
    expect(normUpdateOptions({ tones: ["neutral", "warm", "formal"] }).tones).toEqual(["neutral", "warm", "formal", "brief"]);
    expect(normUpdateOptions({}).languages).toEqual(["uz", "ru"]);
  });

  it("sends exactly the hash of the text on screen", async () => {
    const calls = serve({ body: { draft: { status: "sent" }, message: { id: "m1", room_id: "r1" } } });
    const d = normUpdateDraft({ id: "u1", body_text: "Salom", content_hash: "h".repeat(64), tone: "warm" });
    expect(await sendUpdateDraft(d)).toEqual({ roomId: "r1" });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ approved: true, content_hash: "h".repeat(64) });
  });

  it("names what went wrong", async () => {
    expect(updateProblemOf(await apiErr(409, { detail: { code: "draft_stale" } }))).toBe("stale");
    expect(updateProblemOf(await apiErr(409, { detail: { code: "content_hash_mismatch" } }))).toBe("changed");
    expect(updateProblemOf(await apiErr(409, { detail: { code: "chat_room_missing" } }))).toBe("noChat");
    expect(updateProblemOf(await apiErr(422, { detail: { code: "platform_contact_blocked" } }))).toBe("contact");
    expect(updateProblemOf(await apiErr(410, { detail: { code: "draft_expired" } }))).toBe("expired");
    expect(updateProblemOf(await apiErr(500, { detail: "x" }))).toBe("");
  });
});

describe("sensitive payload keys", () => {
  it("matches whole words, not summary or payload", () => {
    const base = normApproval({ id: "a", risk: "medium", action_type: "agent.task.create", payload: { summary: "x", payload_note: "y" } });
    expect(needsCarefulConfirm(base)).toBe(false);
    expect(needsCarefulConfirm({ ...base, payload: { fee_total: 5 } })).toBe(true);
    expect(needsCarefulConfirm({ ...base, payload: { documents: ["a"] } })).toBe(true);
  });
});
