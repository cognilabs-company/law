import type { Routes } from "../mock";

// TH AI Agent (contract 2026-12-21): a mocked backend for the professional
// agent page, the client's interview panel and the usage report. Nothing
// here reaches the real API; writes are answered by the specs themselves.

const iso = (minsAgo: number) => new Date(Date.now() - minsAgo * 60_000).toISOString();
const ahead = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString();

export const AGENT_ORDER = "ord-7f3a91c2-0b4d";
export const AGENT_ORDER_2 = "ord-2c8e4410-9a1f";

export const agentOrders = () => ({
  orders: [
    { id: AGENT_ORDER, work_id: "MP-10427", status: "in_progress", payment_status: "paid", service_title: "Mehnat nizosi bo'yicha konsultatsiya", title: "Mehnat nizosi bo'yicha konsultatsiya", price: 350000, currency: "UZS", created_at: iso(60 * 30), client: { id: "u-client", name: "Malika Namunova" }, client_user_id: "u-client" },
    { id: AGENT_ORDER_2, work_id: "MP-10431", status: "accepted", payment_status: "paid", service_title: "Ijara shartnomasini tekshirish", title: "Ijara shartnomasini tekshirish", price: 250000, currency: "UZS", created_at: iso(60 * 50), client: { id: "u-c2", name: "Jasur Karimov" }, client_user_id: "u-c2" },
  ],
});

export const agentProfile = (over: Record<string, unknown> = {}) => ({
  revision: 3,
  enabled: true,
  display_name: "",
  name: "Sardor Misolov",
  telegram_available: true,
  telegram_linked: false,
  permissions: { intake: true, client_calls: false, screen_guidance: true, auto_memory: false, voice_approvals: false, copilot: false, reminders: true },
  ...over,
});

export const agentCase = (order = AGENT_ORDER, over: Record<string, unknown> = {}) => ({
  order_id: order,
  status: "in_progress",
  enabled: true,
  override: null,
  revision: 2,
  brief_ready: true,
  summary: "Mijoz ogohlantirishsiz ishdan bo'shatilgan, oxirgi ikki oylik maosh to'lanmagan.",
  facts: ["Mehnat shartnomasi 2023-yil 1-martda tuzilgan", "Bo'shatish to'g'risidagi buyruq mijozga berilmagan"],
  risks: [{ title: "Da'vo muddati", detail: "Ishga tiklash bo'yicha da'vo uchun bir oylik muddat 9-yanvarda tugaydi." }],
  deadlines: [{ title: "Mehnat inspeksiyasiga ariza", due_at: ahead(60 * 24 * 3) }],
  tasks: [{ title: "Bo'shatish buyrug'i nusxasini so'rash", status: "open" }],
  missing: ["Ish haqi to'g'risidagi ma'lumotnoma", "Mehnat daftarchasi nusxasi"],
  advice: ["Avval ish beruvchiga yozma talabnoma yuboring."],
  items: [],
  ...over,
});

export const agentIntake = (order = AGENT_ORDER, over: Record<string, unknown> = {}) => ({
  order_id: order,
  state: "active",
  revision: 2,
  can_request_call: true,
  call_state: "",
  disclosure: "Bu TH AI Agent. U advokatingiz uchun qisqa savollar beradi. Javoblaringiz faqat shu ish bo'yicha advokatingizga yuboriladi. Istalgan payt mutaxassis bilan gaplashishni so'rashingiz mumkin.",
  question: "Ish beruvchi sizni qachon va qanday shaklda ishdan bo'shatdi?",
  answers: [{ question: "Qaysi tashkilotda ishlagansiz?", text: "«Ipak yo'li» MChJ, omborchi lavozimida." }],
  ...over,
});

export const agentNotes = (order?: string) => ({
  items: order
    ? [{ id: "n-case-1", text: "Mijoz faqat kechqurun 18:00 dan keyin gaplasha oladi.", source: "manual", updated_at: iso(300), revision: 1 }]
    : [{ id: "n-own-1", text: "Javoblarni qisqa va bandlarga bo'lib yoz.", source: "manual", updated_at: iso(60 * 26), revision: 2 }],
});

export const agentApproval = (over: Record<string, unknown> = {}) => ({
  id: "ap-1",
  action_type: "agent.client_message.send",
  summary: "Malika Namunovaga hujjatlar ro'yxatini yuborish",
  status: "pending",
  risk: "medium",
  payload_hash: "hash-1",
  expires_at: ahead(60 * 5),
  client_message: { body_text: "Assalomu alaykum, Malika opa! Ish bo'yicha mehnat shartnomasi va oxirgi oylik hisob varag'ini yuboring.", client_id: "u-client", client_name: "Malika Namunova" },
  ...over,
});

export const agentSchedule = () => ({
  settings: {
    work_start: "09:00", work_end: "18:00", work_days: [1, 2, 3, 4, 5], quiet_start: "22:00", quiet_end: "07:00",
    calls_enabled: true, phone_consent: false,
    briefing_opt_in: true, briefing_time: "08:30", briefing_channels: ["in_app", "telegram"],
    evening_opt_in: false, evening_time: "19:00", evening_channels: ["in_app"],
  },
});

export const agentTasks = () => ({
  items: [
    { id: "t-1", title: "Talabnoma loyihasini tayyorlash", due_at: ahead(60 * 20), status: "open", order_id: AGENT_ORDER },
    { id: "t-2", title: "Mijozga qo'ng'iroq qilish", due_at: ahead(60 * 3), status: "in_progress" },
    { id: "t-3", title: "Sud xarajatlarini hisoblash", status: "done" },
  ],
});

export const agentReminders = () => ({
  items: [{ id: "r-1", title: "Mijozga qo'ng'iroq qilish", remind_at: ahead(60 * 3 - 15), status: "scheduled" }],
});

export const agentUsage = () => ({
  active_users: 14, advocates: 9, jurists: 5, active_now: 3, runs: 412, completed: 371, daily_average: 12.37,
  avg_agent_minutes: 18.5, avg_advocate_minutes: 21.25, avg_jurist_minutes: 13, avg_voice_minutes: 4.75,
  edited: 58, unchanged: 96, unknown_baseline: 11, avg_change_percent: 17.4, tasks: 83, voice_users: 6,
  daily: Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 15 + i));
    return { date: d.toISOString().slice(0, 10), users: 5 + (i % 4), runs: 40 + i * 3, completed: 35 + i * 2, voice_minutes: 10 + i };
  }),
});

// Everything the professional page reads, for one GET each.
export function agentRoutes(): Routes {
  return {
    "/orders": agentOrders(),
    "/agent/assistant/profile": agentProfile(),
    [`/agent/assistant/cases/${AGENT_ORDER}`]: agentCase(),
    [`/agent/assistant/cases/${AGENT_ORDER_2}`]: agentCase(AGENT_ORDER_2, { status: "accepted", summary: "Ijara shartnomasidagi garov bandi tekshirilmoqda.", facts: [], risks: [], deadlines: [], tasks: [], missing: [], advice: [] }),
    [`/agent/assistant/intake/${AGENT_ORDER}`]: agentIntake(),
    [`/agent/assistant/intake/${AGENT_ORDER_2}`]: agentIntake(AGENT_ORDER_2, { state: "unavailable", revision: 0, answers: [], question: "", can_request_call: false }),
    "/agent/assistant/memory": (_b: unknown, url: URL) => agentNotes(url.searchParams.get("order_id") ?? undefined),
    "/agent/approvals": { items: [agentApproval(), agentApproval({ id: "ap-2", action_type: "agent.document.package", summary: "Da'vo arizasi paketini tayyorlash", risk: "high", payload_hash: "hash-9", client_message: undefined, payload: { documents: ["Da'vo arizasi", "Ishonchnoma"], order: "MP-10427" } })] },
    "/agent/approvals/ap-1": agentApproval(),
    "/agent/approvals/ap-2": agentApproval({ id: "ap-2", action_type: "agent.document.package", summary: "Da'vo arizasi paketini tayyorlash", risk: "high", payload_hash: "hash-9", client_message: undefined, payload: { documents: ["Da'vo arizasi", "Ishonchnoma"], order: "MP-10427" } }),
    "/agent/outreach/settings": agentSchedule(),
    "/agent/outreach/calls": { items: [] },
    "/agent/tasks": agentTasks(),
    "/agent/reminders": agentReminders(),
    "/agent/ui/contract": { screens: [{ key: "advocate.dashboard" }, { key: "advocate.cases" }, { key: "advocate.clients" }] },
    "/agent/assistant/usage": agentUsage(),
    "/agent/assistant/interviews": { items: [] },
  };
}

// Interview follow-up (contract 2026-12-21 "Web implementation guide"):
// the professional's open interviews, a legal draft under review, a private
// contact request and the client's in-app ring. Unix seconds in app_call.
const unix = (secsAhead: number) => Math.floor(Date.now() / 1000) + secsAhead;

export const interviewInbox = () => ({
  items: [
    { order_id: AGENT_ORDER_2, revision: 1, state: "requested", kind: "contact", app_call: null },
    { order_id: AGENT_ORDER, revision: 6, state: "review", kind: "legal", app_call: null },
  ],
});

export const proReview = (order = AGENT_ORDER, over: Record<string, unknown> = {}) => ({
  order_id: order,
  state: "review",
  revision: 6,
  kind: "legal",
  room_id: "room-77",
  question: "Ish beruvchi sizni qachon va qanday shaklda ishdan bo'shatdi?",
  client_question: "Ish beruvchi menga oxirgi ikki oylik maoshni to'lamasa, uni sudga berishim mumkinmi?",
  draft: "Ha, mumkin. Avval ish beruvchiga yozma talabnoma yuborasiz, 10 kun ichida javob bo'lmasa, fuqarolik ishlari bo'yicha sudga da'vo arizasi beriladi. Hujjatlaringizni tekshirib, aniq yo'lni aytaman.",
  summary: "Mijoz 2023-yildan omborchi bo'lib ishlagan, ogohlantirishsiz bo'shatilgan.",
  disclosure: "",
  answers: [{ question: "Qaysi tashkilotda ishlagansiz?", text: "«Ipak yo'li» MChJ, omborchi lavozimida." }],
  messages: [],
  app_call: null,
  ...over,
});

export const proRequested = (order = AGENT_ORDER_2) => ({
  order_id: order, state: "requested", revision: 1, kind: "contact", question: "", disclosure: "", answers: [], messages: [], app_call: null,
});

export const clientRinging = (order = "o-1", over: Record<string, unknown> = {}) => ({
  order_id: order,
  state: "active",
  revision: 9,
  disclosure: "Bu TH AI Agent. U advokatingiz uchun qisqa savollar beradi. Javoblaringiz faqat shu ish bo'yicha advokatingizga yuboriladi.",
  question: "Ish beruvchi sizni qachon va qanday shaklda ishdan bo'shatdi?",
  last_reply: "Hujjatlarni keyinroq ham yuborishingiz mumkin. Hozir bitta savolga javob bering.",
  answers: [{ question: "Qaysi tashkilotda ishlagansiz?", text: "«Ipak yo'li» MChJ, omborchi lavozimida." }],
  messages: [],
  app_call: { id: "call-1", state: "ringing", expires_at: unix(40), joined: false },
  ...over,
});
