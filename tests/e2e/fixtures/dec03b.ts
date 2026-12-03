import type { Routes } from "../mock";
import { ORDER_ID, order } from "../fixtures";

// Mocked backend for TEZKOR_HIMOYA_PAYOUTS_AI_FEEDBACK_RECORDINGS_ACTIVITY_2026_12_03.md
// (part 2): the 40% + checklist-sections payout schedule (§1), unified AI
// feedback (§2), call recordings with a transcript (§3), the activity
// journal (§4) and the final privilege rules (§6). Every value is made up.

export const NOW = "2026-12-03T10:30:00Z";

// ── §1 Payouts: 40% on acceptance + checklist sections ───────────
export const NOTICE =
  "Xizmatni yakunlashni tasdiqlaysizmi? Yakunlangandan so'ng qolgan mablag' 15 daqiqalik tekshiruv muddati tugagach o'tkaziladi. Shu vaqt ichida mijozdan e'tiroz yoki shikoyat kelib tushsa, yakuniy to'lov masala ko'rib chiqilguncha vaqtincha to'xtatiladi.";

export const SECTIONS = [
  { key: "part1", title: "1-bosqich: hujjatlar", percent: 30, release: "on_section_complete" },
  { key: "final", title: "Yakuniy natija", percent: 30, release: "after_completion_window" },
];

export const V2_ITEMS = () => [
  { id: "s1", executor_title: "Hujjatlarni o'rganish", client_title: "Hujjatlaringiz o'rganilmoqda", status: "done", required: true, section_key: "part1", updated_at: "2026-12-03T08:58:00Z" },
  { id: "s2", executor_title: "Talabnoma loyihasini tayyorlash", client_title: "Talabnoma tayyorlanmoqda", status: "pending", required: true, section_key: "part1" },
  { id: "f1", executor_title: "Talabnomani yuborish", client_title: "Talabnoma yuborildi", status: "pending", required: true, section_key: "final" },
  { id: "f2", executor_title: "Mijozga yakuniy hisobot", client_title: "Yakuniy hisobot", status: "pending", required: false, section_key: "final" },
];

export const EXPECTED_PAYOUTS = [
  { stage: "acceptance", section_key: null, title: "Qabul qilinganda", percent: 40, gross_amount: 400000, commission_amount: 0, payable_amount: 400000, status: "released", release_at: "2026-12-03T08:00:00Z" },
  { stage: "section", section_key: "part1", title: "1-bosqich: hujjatlar", percent: 30, gross_amount: 300000, commission_amount: 0, payable_amount: 300000, status: "scheduled", release_at: null },
  { stage: "section", section_key: "final", title: "Yakuniy natija", percent: 30, gross_amount: 300000, commission_amount: 180000, payable_amount: 120000, status: "scheduled", release_at: null },
];

export const V2_ORDER = (extra: Record<string, unknown> = {}) =>
  order({
    status: "in_progress",
    payment_status: "paid",
    price: 1000000,
    payment: { amount: 1000000, paid_amount: 1000000, status: "paid" },
    service_title: "Ishdan noqonuniy bo'shatish bo'yicha da'vo",
    started_at: "2026-12-03T08:00:00Z",
    schedule_version: "v2_sections",
    complete_url: `/marketplace/me/orders/${ORDER_ID}/complete`,
    can_complete: true,
    completion_preview_url: `/marketplace/me/orders/${ORDER_ID}/completion-preview`,
    completion_notice: NOTICE,
    ...extra,
  });

export const PREVIEW = { can_complete: true, blocked_items: [], completion_notice: NOTICE, amounts: { released: 700000, on_completion: 0, after_window: 120000, held: 0, currency: "UZS" } };

export function checklistAnswer(items: Record<string, unknown>[]) {
  return { order_id: ORDER_ID, items, sections: SECTIONS, expected_payouts: EXPECTED_PAYOUTS, schedule_version: "v2_sections", completion_notice: NOTICE };
}

export function ledger(part1: string, final = "scheduled") {
  return [
    { id: "l-acc", stage: "acceptance", section_key: null, title: "Qabul qilinganda", percent: 40, gross_amount: 400000, commission_amount: 0, payable_amount: 400000, status: "released", release_at: "2026-12-03T08:00:00Z", released_at: "2026-12-03T08:00:00Z" },
    { id: "l-p1", stage: "section", section_key: "part1", title: "1-bosqich: hujjatlar", percent: 30, gross_amount: 300000, commission_amount: 0, payable_amount: 300000, status: part1, release_at: part1 === "released" ? "2026-12-03T10:05:00Z" : null, released_at: part1 === "released" ? "2026-12-03T10:05:00Z" : null },
    { id: "l-fin", stage: "section", section_key: "final", title: "Yakuniy natija", percent: 30, gross_amount: 300000, commission_amount: 180000, payable_amount: 120000, status: final, release_at: null },
  ];
}

export function financialsV2(part1 = "scheduled", final = "scheduled") {
  return { order_id: ORDER_ID, schedule_version: "v2_sections", payout_ledger: ledger(part1, final), payouts: [], settlement: null };
}

// ── §4 Activity journal ──────────────────────────────────────────
export const ACTIVITY = [
  {
    id: "a1",
    action: "order_status",
    title: "Buyurtma holati o'zgartirildi",
    description: "Buyurtma №A1B2C3 — «Ajrim bo'yicha da'vo»: holat «Qabul qilindi» → «Bajarilmoqda»",
    section: "buyurtmalar",
    section_label: "Buyurtmalar",
    detail: "Buyurtmalar",
    object: { type: "order", type_label: "Buyurtma", id: "o-a1b2", label: "№A1B2C3 — Ajrim bo'yicha da'vo" },
    subject: { id: "u-k", name: "Akhmad Karimov", role: "client", role_label: "Mijoz" },
    changes: [{ field: "status", label: "Holat", before: "Qabul qilindi", after: "Bajarilmoqda", before_raw: "accepted", after_raw: "in_progress" }],
    device: { id: "d-cur", name: "iPhone 15", type: "phone", type_label: "Telefon" },
    outcome: "success",
    outcome_label: "Muvaffaqiyatli",
    created_at: "2026-12-03T09:30:00Z",
    created_at_local: "03.12.2026 14:30",
  },
  {
    id: "a2",
    action: "file_downloaded",
    title: "Mijoz fayli yuklab olindi",
    description: "«Qo'ng'iroq yozuvi — Dilshod Karimov — 2026-12-03 14:30 (12 daq)» yuklab olindi",
    section: "fayllar",
    section_label: "Fayllar",
    object: { type: "workspace_file", type_label: "Fayl", id: "f-rec", label: "Qo'ng'iroq yozuvi — Dilshod Karimov" },
    subject: { id: "u-dk", name: "Dilshod Karimov", role: "client", role_label: "Mijoz" },
    changes: [],
    device: { id: "d-cur", name: "Chrome — macOS", type: "desktop", type_label: "Kompyuter" },
    outcome: "success",
    outcome_label: "Muvaffaqiyatli",
    created_at: "2026-12-03T09:12:00Z",
    created_at_local: "03.12.2026 14:12",
  },
  {
    id: "a3",
    action: "service_price_changed",
    title: "Xizmat narxi o'zgartirildi",
    description: "«Ijara shartnomasini tekshirish» xizmatining narxi yangilandi",
    section: "xizmatlar",
    section_label: "Xizmatlar",
    object: { type: "service", type_label: "Xizmat", id: "svc-rent", label: "Ijara shartnomasini tekshirish" },
    subject: null,
    changes: [{ field: "price", label: "Narx", before: "300 000 so'm", after: "350 000 so'm", before_raw: 300000, after_raw: 350000 }],
    device: { id: "d-cur", name: "Chrome — macOS", type: "desktop", type_label: "Kompyuter" },
    outcome: "success",
    outcome_label: "Muvaffaqiyatli",
    created_at: "2026-12-02T15:40:00Z",
    created_at_local: "02.12.2026 20:40",
  },
  {
    id: "a4",
    action: "profile_update",
    title: "Profil ma'lumotlari o'zgartirildi",
    description: "Ish manzili yangilanmadi: manzil topilmadi",
    section: "profil",
    section_label: "Profil",
    object: { type: "profile", type_label: "Profil", id: "u-client", label: "Profil" },
    subject: null,
    changes: [{ field: "office_address", label: "Ish manzili", before: "Toshkent, Chilonzor 7", after: "Toshkent, Yunusobod 4", before_raw: null, after_raw: null }],
    device: { id: "d-ios", name: "iPhone 15", type: "phone", type_label: "Telefon" },
    outcome: "failed",
    outcome_label: "Muvaffaqiyatsiz",
    created_at: "2026-12-01T07:05:00Z",
    created_at_local: "01.12.2026 12:05",
  },
];

export const ACTIVITY_SECTIONS = {
  items: [
    { key: "buyurtmalar", label: "Buyurtmalar", count: 1 },
    { key: "fayllar", label: "Fayllar", count: 1 },
    { key: "xizmatlar", label: "Xizmatlar", count: 1 },
    { key: "profil", label: "Profil", count: 1 },
  ],
  total: 4,
};

export function activityAnswer(_b: unknown, url: URL) {
  const sec = url.searchParams.get("section") || "";
  const q = (url.searchParams.get("q") || "").toLowerCase();
  const offset = Number(url.searchParams.get("offset") || 0);
  const limit = Number(url.searchParams.get("limit") || 50);
  const rows = ACTIVITY.filter((a) => (!sec || a.section === sec) && (!q || `${a.title} ${a.description}`.toLowerCase().includes(q)));
  const page = rows.slice(offset, offset + limit);
  const more = offset + limit < rows.length;
  return { items: page, has_more: more, next_offset: more ? offset + limit : null, limit, offset };
}

export const OBJECT_HISTORY = {
  object: { type: "order", type_label: "Buyurtma", id: "o-a1b2", label: "№A1B2C3 — Ajrim bo'yicha da'vo" },
  items: [
    { ...ACTIVITY[0], id: "h1", action: "order_accepted", title: "Buyurtma qabul qilindi", description: "Buyurtma №A1B2C3 qabul qilindi", changes: [{ field: "status", label: "Holat", before: "To'langan", after: "Qabul qilindi" }], created_at: "2026-12-03T08:00:00Z", created_at_local: "03.12.2026 13:00" },
    ACTIVITY[0],
  ],
  has_more: false,
};

export const ACTIVITY_ROUTES: Routes = {
  "/users/me/activity/sections": ACTIVITY_SECTIONS,
  "/users/me/activity/objects/order/o-a1b2": OBJECT_HISTORY,
  "/users/me/activity": activityAnswer,
};

// ── §2 AI feedback ───────────────────────────────────────────────
export const FEEDBACK_META = {
  features: [
    { key: "client_chat", label: "AI yordamchi suhbati", roles: ["client", "guest"] },
    { key: "document_generation", label: "Hujjat yaratish", roles: ["client", "guest"] },
  ],
  reasons: {
    up: [
      { code: "helpful", label: "Foydali" },
      { code: "accurate", label: "Aniq" },
      { code: "saved_time", label: "Vaqtni tejadi" },
      { code: "other", label: "Boshqa" },
    ],
    down: [
      { code: "wrong_info", label: "Noto'g'ri ma'lumot" },
      { code: "incomplete", label: "To'liq emas" },
      { code: "unclear", label: "Tushunarsiz" },
      { code: "irrelevant", label: "Savolga tegishli emas" },
      { code: "too_slow", label: "Juda sekin" },
      { code: "unsafe", label: "Xavfli maslahat" },
      { code: "other", label: "Boshqa" },
    ],
  },
  actor_roles: ["client", "guest", "advokat", "yurist", "staff"],
  comment_max_length: 1000,
};

export const CHAT_ID = "chat-1";
export const AI_RESULT = "air-1";
export const CHAT_MESSAGES = {
  id: CHAT_ID,
  title: "Ishdan bo'shatish",
  messages: [
    { id: "m1", role: "user", content: "Meni ogohlantirmasdan ishdan bo'shatishdi. Nima qilsam bo'ladi?", created_at: "2026-12-03T09:00:00Z" },
    {
      id: "m2",
      role: "assistant",
      content:
        "Mehnat kodeksiga ko'ra, ish beruvchi xodimni ishdan bo'shatishdan oldin kamida ikki oy oldin yozma ogohlantirishi shart.\n\n1. Bo'shatish to'g'risidagi buyruq nusxasini so'rab oling.\n2. Bir oy ichida sudga yoki mehnat nizolari komissiyasiga murojaat qiling.\n3. Majburiy ishdan chiqarilgan kunlar uchun haq talab qilishingiz mumkin.",
      created_at: "2026-12-03T09:00:05Z",
      ai_result_id: AI_RESULT,
      feedback: { feature_key: "client_chat", result_id: AI_RESULT, ask: true },
    },
  ],
};

export const AI_CHAT_ROUTES: Routes = {
  "/clients/u-client/chats": { items: [{ id: CHAT_ID, title: "Ishdan bo'shatish", last_message: "Mehnat kodeksiga ko'ra…", updated_at: "2026-12-03T09:00:05Z" }] },
  [`/clients/u-client/chats/${CHAT_ID}`]: CHAT_MESSAGES,
  "/api/ai/feedback/meta": FEEDBACK_META,
  [`/api/ai/feedback/results/client_chat/${AI_RESULT}`]: { feature_key: "client_chat", result_id: AI_RESULT, ask: true, rating: null },
};

// ── §3 Call recordings and transcripts ───────────────────────────
export const TRANSCRIPT = {
  status: "ready",
  text: "Assalomu alaykum, Dilshod aka. Hujjatlaringizni ko'rib chiqdim. Buyruqda sana noto'g'ri ko'rsatilgan. Shuning uchun talabnomani shu hafta yuboramiz.",
  language: "uz",
  segments: [
    { start: 0, end: 4.2, text: "Assalomu alaykum, Dilshod aka." },
    { start: 4.2, end: 11.8, text: "Hujjatlaringizni ko'rib chiqdim. Buyruqda sana noto'g'ri ko'rsatilgan." },
    { start: 65, end: 72.5, text: "Shuning uchun talabnomani shu hafta yuboramiz." },
  ],
  duration_seconds: 724,
  completed_at: "2026-12-03T09:50:00Z",
  error_code: null,
  retry_after: null,
  ai_result_id: "tr-1",
  feedback: { feature_key: "transcription", result_id: "tr-1", ask: true },
};

const REC_FILE = {
  id: "f-rec",
  file_name: "Qo'ng'iroq yozuvi — Dilshod Karimov — 2026-12-03 14:30 (12 daq).webm",
  mime_type: "audio/webm",
  extension: "webm",
  size: 5_812_345,
  folder_id: "fo-dk",
  created_at: "2026-12-03T09:43:00Z",
  status: "active",
  download_url: "/secure-chats/room-1/calls/call-1/recording/file",
  source: "call_recording",
  call_recording: { call_id: "call-1", room_id: "room-1", client: { id: "u-dk", name: "Dilshod Karimov" }, duration_seconds: 724, download_url: "/secure-chats/room-1/calls/call-1/recording/file" },
  transcript: TRANSCRIPT,
};

export const WORKSPACE_TREE = {
  folders: [
    { id: "fo-cl", name: "Mijozlarim", created_at: "2026-11-01T10:00:00Z", file_count: 0, folder_count: 1 },
    { id: "fo-dk", name: "Dilshod Karimov", parent_id: "fo-cl", created_at: "2026-12-03T09:43:00Z", file_count: 2, folder_count: 0 },
  ],
  files: [
    REC_FILE,
    { id: "f-doc", file_name: "Bo'shatish buyrug'i.pdf", mime_type: "application/pdf", extension: "pdf", size: 312_000, folder_id: "fo-dk", created_at: "2026-12-02T12:00:00Z", status: "active", download_url: "/workspace/files/f-doc/download" },
  ],
  quota: { quota_bytes: 1073741824, used_bytes: 6124345, remaining_bytes: 1067617479, limit_gb: 1 },
};

// A few seconds of silence as a WAV, so the player has real bytes to load.
export function silentWav(seconds = 3, rate = 8000): Buffer {
  const n = seconds * rate;
  const b = Buffer.alloc(44 + n);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  b.fill(128, 44);
  return b;
}
/** The recording's bytes: the signed link answers, the blob comes from this path (route it with silentWav). */
export const REC_BLOB_PATH = "/workspace/files/f-rec/blob";

export const FILES_ROUTES: Routes = {
  "/workspace/tree": WORKSPACE_TREE,
  "POST /workspace/files/f-rec/signed-url": { url: "http://127.0.0.1:9/workspace/files/f-rec/blob", relative_url: REC_BLOB_PATH, expires_in_seconds: 900 },
  "/workspace/files/f-rec/transcript": TRANSCRIPT,
  "/secure-chats/room-1/calls/call-1/recording/transcript": TRANSCRIPT,
  "/api/ai/feedback/meta": FEEDBACK_META,
  "/api/ai/feedback/results/transcription/tr-1": { feature_key: "transcription", result_id: "tr-1", ask: true, rating: null },
};

// ── §6 Privileges ────────────────────────────────────────────────
export const PRIVILEGE_PREVIEW = {
  eligible_users: [
    { user_id: "u-law", name: "Dilnoza Misolova", role: "yurist", current_commission_percent: 18, next_commission_percent: 17, recommended: true },
    { user_id: "u-adv", name: "Sardor Misolov", role: "advokat", current_commission_percent: 17, next_commission_percent: 16 },
  ],
  floor_percent: 15,
  first_improvement: false,
  automatic: false,
};

export const AUTHOR_PROGRESS = [
  { service_id: "svc-rent", service_title: "Ijara shartnomasini tekshirish", status: "collecting", activated: false, enabled_sellers: 6, enabled_sellers_required: 10, sales: 3, sales_required: 10, thresholds_met: false, percent: 2 },
];
