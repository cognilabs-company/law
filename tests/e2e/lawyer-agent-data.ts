import type { Routes } from "./mock";

// Mocked backend for the lawyer agent (kdoc 2026-12-07, backend 517cf9b):
// every /agent route answers as if the owner had switched its flag on.
// Shared by lawyer-agent.spec.ts and its width sweep.

const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
const ahead = (min: number) => new Date(now + min * 60_000).toISOString();

export const APPROVAL_HIGH = {
  id: "ap-high",
  action_type: "agent.client_message.send",
  risk: "high",
  summary: "Mijozga sud majlisi 12-dekabrga ko'chirilgani haqida xabar yuborish",
  status: "pending",
  channel: "in_app",
  payload_hash: "7d1e".padEnd(64, "b"),
  requested_by_kind: "agent",
  requested_at: iso(4),
  expires_at: ahead(55),
  execution_state: "",
  payload: { order_id: "so-1", text: "Assalomu alaykum, Malika! Sud majlisi 12-dekabr soat 10:00 ga ko'chirildi.", amount: 0 },
  result: {},
};

export const APPROVAL_MEDIUM = {
  id: "ap-med",
  action_type: "agent.task.create",
  risk: "medium",
  summary: "Vazifa yaratish: da'vo arizasini tayyorlash",
  status: "pending",
  channel: "in_app",
  payload_hash: "3c9b".padEnd(64, "a"),
  requested_by_kind: "agent",
  requested_at: iso(2),
  expires_at: ahead(40),
  execution_state: "",
  payload: { title: "Da'vo arizasini tayyorlash", due_at: "2026-12-10", order_id: "so-1" },
  result: {},
};

export const ANALYTICS = {
  generated_at: iso(1),
  period: { weeks: 8, since: iso(8 * 7 * 1440), timezone: "Asia/Tashkent" },
  orders: { total: 12, counted: 10, completed: 7, completion_rate: 0.7778 },
  assignments: { total: 15, accepted: 11, acceptance_rate: 0.7333, answer_rate: 0.8667, average_response_seconds: 420, median_response_seconds: 300 },
  money: { currency: "UZS", gross_amount: 9000000, net_amount: 7650000, paid_amount: 2000000, pending_amount: 1000000, awaiting_client_payment: { orders: 2, amount: 650000 } },
  tasks: { open: 4, overdue: 1, on_time_rate: 0.8333 },
  agent: { pending_approvals: 2, scheduled_reminders: 3 },
  rating: { status: "rated", overall_score: 82.4, public_rating: 4.6, ranking_score: 79.1, confidence: 0.82, reviews_count: 36, reviews_average: 4.7 },
};

export const RATING_ADVICE = {
  status: "ok",
  current: { overall_score: 82.4, public_rating: 4.6, ranking_score: 79.1 },
  improvements: [
    {
      key: "documents.license",
      kind: "improve",
      criterion: "documents",
      title_uz: "Litsenziya nusxasini yuklang",
      action_uz: "Profilingizga advokatlik litsenziyasi nusxasini qo'shing.",
      reason_uz: "Hujjatlar mezoni bo'yicha balingiz past: litsenziya tasdiqlanmagan.",
      effect_uz: "Umumiy ball taxminan 3,2 ga oshadi, qidiruvda yuqoriroq chiqasiz.",
      impact: { current_overall_score: 82.4, projected_overall_score: 85.6, current_public_rating: 4.6, projected_public_rating: 4.7, current_ranking_score: 79.1, projected_ranking_score: 82.0, overall_score_delta: 3.2 },
    },
    {
      key: "client_reviews.ask",
      kind: "improve",
      criterion: "client_reviews",
      title_uz: "Yakunlangan buyurtmalar bo'yicha sharh so'rang",
      action_uz: "Oxirgi 5 ta yakunlangan buyurtma mijozlaridan baho qoldirishni so'rang.",
      reason_uz: "So'nggi 30 kunda faqat 2 ta sharh olingan.",
      effect_uz: "Ishonch darajasi oshadi.",
      impact: { current_overall_score: 82.4, projected_overall_score: 83.9, overall_score_delta: 1.5 },
    },
  ],
  risks: [
    {
      key: "work_quality.late",
      kind: "risk",
      criterion: "work_quality",
      title_uz: "Kechikkan javoblar",
      action_uz: "Yangi buyurtmalarga 15 daqiqa ichida javob bering.",
      reason_uz: "O'rtacha javob vaqti 7 daqiqadan 12 daqiqaga oshdi.",
      effect_uz: "Davom etsa, ball 2 ga tushishi mumkin.",
      impact: { current_overall_score: 82.4, projected_overall_score: 80.4, overall_score_delta: -2 },
    },
  ],
};

export const OUTREACH_SETTINGS = {
  user_id: "u-adv",
  settings: { quiet_start: "22:00", quiet_end: "07:00", lang: "uz", phone_consent: false, briefing_opt_in: true, briefing_time: "08:00", briefing_voice: false, calls_enabled: true },
};

export const BRIEFING = {
  date: new Date(now).toISOString().slice(0, 10),
  text: "Xayrli tong. Bugungi brifingingiz.\nYangi buyurtmalar: 2 ta.\n- Mehnat nizosi bo'yicha konsultatsiya: 24 daqiqa ichida qabul qiling.\nBugungi muddatlar: 1 ta.\n- Da'vo arizasi: 16:00\nTo'lov kutilmoqda: 2 ta buyurtma.",
  lang: "uz",
  counts: { new_orders: 2, deadlines: 1, payments_waiting: 2 },
};

export const CALLS = {
  items: [
    { id: "call-3", kind: "order_accept", status: "missed", attempt_no: 2, subject_type: "service_order", subject_id: "so-1", created_at: iso(35), sent_at: iso(35) },
    { id: "call-2", kind: "morning_briefing", status: "answered", attempt_no: 1, created_at: iso(60 * 9), sent_at: iso(60 * 9), answered_at: iso(60 * 9 - 1), duration_seconds: 74 },
    { id: "call-1", kind: "approval", status: "declined", attempt_no: 1, created_at: iso(60 * 26), sent_at: iso(60 * 26) },
  ],
};

export const VOICE_INFO = {
  enabled: true,
  ws_path: "/ws/agent/voice",
  languages: ["uz", "ru"],
  audio: { format: "pcm_s16le", sample_rate: 16000, channels: 1, frame_ms: 100 },
  tts: { available: true, format: "pcm_s16le", sample_rate: 24000, channels: 1 },
  limits: { max_session_seconds: 1800, idle_seconds: 90 },
  barge_in: true,
};

// so-1 at work, with its chat open (client updates need the chat).
export const ORDER_IN_WORK = {
  id: "so-1",
  work_id: "MP-10427",
  source: "marketplace",
  status: "in_progress",
  payment_status: "paid",
  service_title: "Mehnat nizosi bo'yicha konsultatsiya",
  price: 350000,
  currency: "UZS",
  created_at: iso(60 * 30),
  started_at: iso(60 * 24),
  secure_chat_room_id: "r1",
  chat_url: "/secure-chats/r1",
  can_start_chat: true,
  contact_unlocked: true,
  client: { id: "u-client", name: "Malika Namunova" },
  client_user_id: "u-client",
};

export const UPDATE_OPTIONS = { languages: ["uz", "ru"], kinds: ["auto", "order_status"], tones: ["neutral", "warm", "formal", "brief"], draft_ttl_hours: 48 };
export const updateDraft = (tone: string, text: string, hash = tone.padEnd(64, "c")) => ({
  id: `upd-${tone}`,
  status: "draft",
  kind: "auto",
  language: "uz",
  tone,
  body_text: text,
  content_hash: hash,
  edited: false,
  order_id: "so-1",
  requires_approval: true,
  expires_at: ahead(48 * 60),
  created_at: iso(0),
});
export const WARM_TEXT = "Assalomu alaykum, Malika!\nSizning «Mehnat nizosi bo'yicha konsultatsiya» buyurtmangiz ustida ishlayapmiz: 2 / 5 bosqich bajarildi.\nHozir hujjatlarni yig'yapmiz. Savollaringiz bo'lsa, shu chatda bemalol yozing.\nHurmat bilan, Sardor Misolov";

export const TRAINING = { granted: false, version: "1", granted_at: null, withdrawn_at: null };

// Everything on; a test overrides single routes (flag-off answers etc.).
export function agentRoutes(over: Routes = {}): Routes {
  return {
    "/agent/approvals": { items: [APPROVAL_HIGH, APPROVAL_MEDIUM], total: 2, limit: 50, offset: 0 },
    "/agent/approvals/ap-high": APPROVAL_HIGH,
    "/agent/approvals/ap-med": APPROVAL_MEDIUM,
    "/agent/analytics": ANALYTICS,
    "/agent/rating-advice": RATING_ADVICE,
    "/agent/outreach/settings": OUTREACH_SETTINGS,
    "/agent/outreach/briefing/today": BRIEFING,
    "/agent/outreach/calls": CALLS,
    "/agent/voice/info": VOICE_INFO,
    "/agent/training/consent": TRAINING,
    "/agent/client-updates/options": UPDATE_OPTIONS,
    "/agent/client-updates/drafts": { items: [], total: 0, count: 0, limit: 1, offset: 0 },
    ...over,
  };
}

// The same agent, switched off on the server (production today).
export const AGENT_OFF: Routes = {
  "/agent/approvals": { status: 404, json: { detail: { code: "agent_core_disabled" } } },
  "/agent/analytics": { status: 404, json: { detail: { code: "agent_core_disabled" } } },
  "/agent/rating-advice": { status: 404, json: { detail: { code: "agent_core_disabled" } } },
  "/agent/outreach/settings": { status: 404, json: { detail: { code: "agent_outreach_disabled" } } },
  "/agent/outreach/briefing/today": { status: 404, json: { detail: { code: "agent_outreach_disabled" } } },
  "/agent/outreach/calls": { status: 404, json: { detail: { code: "agent_outreach_disabled" } } },
  "/agent/voice/info": { status: 404, json: { detail: { code: "agent_voice_disabled" } } },
  "/agent/training/consent": { status: 404, json: { detail: { code: "agent_training_export_disabled" } } },
  "/agent/client-updates/options": { status: 404, json: { detail: { code: "agent_client_updates_disabled" } } },
  "/agent/client-updates/drafts": { status: 404, json: { detail: { code: "agent_client_updates_disabled" } } },
};
