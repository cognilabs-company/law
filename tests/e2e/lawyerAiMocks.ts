import type { Routes } from "./mock";

// Mocked answers for the lawyer AI contract (LexGo Lawyer AI web guide,
// backend c585ce8): reply templates and suggestions, intake questions and
// call recordings. Every value is made up; nothing reaches the real API.

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
export const DISCLAIMER = "AI qoralamasi, yuridik xulosa emas";

export const OPTIONS = {
  languages: [
    { code: "uz", label: "O'zbekcha" },
    { code: "ru", label: "Русский" },
    { code: "en", label: "English" },
  ],
  intents: [
    { key: "payment_reminder", label: "To'lov eslatmasi" },
    { key: "meeting_confirmation", label: "Uchrashuvni tasdiqlash" },
    { key: "document_request", label: "Hujjat so'rash" },
    { key: "status_update", label: "Holat haqida xabar" },
  ],
  tones: ["formal", "friendly"],
  categories: [
    { key: "payment", label: "To'lov" },
    { key: "meeting", label: "Uchrashuv" },
    { key: "documents", label: "Hujjatlar" },
    { key: "status", label: "Holat" },
  ],
  variables: [
    { key: "client_name", label: "Mijoz ismi" },
    { key: "amount", label: "Summa" },
    { key: "meeting_time", label: "Uchrashuv vaqti" },
    { key: "due_date", label: "Muddat" },
  ],
};

export const TEMPLATES = [
  { key: "payment_reminder_uz_1", title: "To'lov eslatmasi (rasmiy)", category: "payment", language: "uz", intent: "payment_reminder", body: "Hurmatli {{client_name}}, xizmat uchun {{amount}} so'm to'lov {{due_date}} gacha kutilmoqda.", variables: ["client_name", "amount", "due_date"], source: "library" },
  { key: "meeting_confirm_uz_1", title: "Uchrashuvni tasdiqlash", category: "meeting", language: "uz", intent: "meeting_confirmation", body: "Assalomu alaykum, {{client_name}}! Uchrashuvimiz {{meeting_time}} da bo'lib o'tadi.", variables: ["client_name", "meeting_time"], source: "library" },
  { key: "documents_request_uz_1", title: "Hujjatlarni so'rash", category: "documents", language: "uz", intent: "document_request", body: "{{client_name}}, ishni davom ettirish uchun pasport nusxasi va shartnomani yuboring.", variables: ["client_name"], source: "library" },
  { key: "payment_reminder_ru_1", title: "Напоминание об оплате", category: "payment", language: "ru", intent: "payment_reminder", body: "Уважаемый(ая) {{client_name}}, ожидаем оплату {{amount}} сум до {{due_date}}.", variables: ["client_name", "amount", "due_date"], source: "library" },
  { id: "ct-1", key: "custom:ct-1", title: "Mening salomim", category: "status", language: "uz", intent: "status_update", body: "{{client_name}}, ishingiz bo'yicha yangilik bor.", variables: ["client_name"], source: "custom" },
];

export const SUGGESTIONS = {
  suggestions: [
    { rank: 1, text: "Hurmatli Akmal aka, xizmat uchun 350 000 so'm to'lovni {{due_date}} gacha amalga oshirishingizni so'raymiz.", rationale: "Rasmiy va aniq: summa va muddat ko'rsatilgan.", risk_notes: ["Muddatni aniqlang"], risk_codes: ["missing_due_date"], missing_variables: ["due_date"] },
    { rank: 2, text: "Akmal aka, to'lov masalasini eslatib qo'ymoqchi edim. Savollar bo'lsa yozing.", rationale: "Yumshoq eslatma, mijozni bezovta qilmaydi.", risk_notes: [], risk_codes: [], missing_variables: [] },
    { rank: 3, text: "Assalomu alaykum! To'lov amalga oshgach, hujjatlarni {{meeting_time}} da topshiraman.", rationale: "To'lovni keyingi qadam bilan bog'laydi.", risk_notes: ["Va'da berilmoqda: vaqtni tekshiring"], risk_codes: ["commitment"], missing_variables: ["meeting_time"] },
  ],
  sent: false,
  disclaimer: DISCLAIMER,
  mode: "llm",
};

export const INTAKE_OPTIONS = {
  practice_areas: ["family", "labor", "civil", "criminal", "administrative", "real_estate", "business", "migration", "inheritance"],
  languages: ["uz", "ru", "en"],
  answer_types: ["text", "date", "number", "yes_no", "choice", "document"],
};

export function intakeStep(answers: number) {
  const ready = answers >= 2;
  return {
    session_id: "is-1",
    practice_area: "labor",
    known_facts: [
      { fact: "Mijoz 2024-yildan beri shu korxonada ishlaydi", confidence: 0.9, source: "case_text" },
      ...(answers >= 1 ? [{ fact: "Ishdan bo'shatish buyrug'i yozma berilgan", confidence: 0.8, source: "answer" }] : []),
    ],
    missing_facts: ready ? [] : ["Buyruq sanasi", "Ish haqi qarzi bormi"],
    next_questions: ready
      ? []
      : answers === 0
        ? [
            { id: "q1", question: "Ishdan bo'shatish buyrug'i yozma berilganmi?", why: "Yozma buyruq bo'lmasa, bo'shatish noqonuniy deb topilishi mumkin.", answer_type: "yes_no", choices: [], priority: 1 },
            { id: "q2", question: "Buyruq qaysi sanada berilgan?", why: "Sudga murojaat muddati shu sanadan hisoblanadi.", answer_type: "date", choices: [], priority: 2 },
          ]
        : [{ id: "q2", question: "Buyruq qaysi sanada berilgan?", why: "Sudga murojaat muddati shu sanadan hisoblanadi.", answer_type: "date", choices: [], priority: 1 }],
    red_flags: [{ code: "deadline_soon", message: "Sudga murojaat muddati 1 oy: tez harakat qiling" }],
    documents_to_request: ["Mehnat shartnomasi", "Bo'shatish buyrug'i"],
    progress: { answered: answers, total: 3, percent: Math.min(100, Math.round((answers / 2) * 100)), ready_for_summary: ready },
    disclaimer: DISCLAIMER,
  };
}

export const RECORDINGS = [
  { id: "rec-1", title: "Akmal bilan qo'ng'iroq", status: "done", client_id: "u-client", client_name: "Akmal Karimov", order_id: null, case_id: null, language: "uz", duration_seconds: 754, recorded_at: ago(60 * 26), created_at: ago(60 * 25), consent: true, audio_file_id: "wf-audio-1", transcript_version: 2 },
  { id: "rec-2", title: "Mehnat nizosi bo'yicha maslahat", status: "processing", client_id: "u-client", client_name: "Akmal Karimov", order_id: null, case_id: null, language: "uz", duration_seconds: 1290, recorded_at: ago(90), created_at: ago(80), consent: true, audio_file_id: "wf-audio-2", transcript_version: 0 },
  { id: "rec-3", title: "Qo'ng'iroq yozuvi", status: "offered", client_id: "u-client", client_name: "Malika Namunova", order_id: null, case_id: null, language: "uz", duration_seconds: 300, recorded_at: ago(30), created_at: ago(29), consent: true, audio_file_id: null, transcript_version: 0 },
];

export const TRANSCRIPT = {
  text: "Advokat: Assalomu alaykum, Akmal aka.\nMijoz: Va alaykum assalom. Meni ishdan bo'shatishdi, buyruq yozma berildi.\nAdvokat: Buyruq sanasini ayting, iltimos.",
  version: 2,
  versions: [
    { version: 1, created_at: ago(60 * 25), source: "ai" },
    { version: 2, created_at: ago(60 * 24), source: "edit" },
  ],
};

export const RECORDING_SUMMARY = {
  summary: "Mijoz ishdan bo'shatilgan; buyruq yozma berilgan. Buyruq sanasi aniqlanishi kerak.",
  action_items: ["Bo'shatish buyrug'i nusxasini so'rash", "Sudga murojaat muddatini hisoblash"],
  key_facts: ["Yozma buyruq bor", "2024-yildan beri ishlaydi"],
  disclaimer: DISCLAIMER,
};

const CLIENTS = [{ id: "u-client", name: "Akmal Karimov", phone: "+998901112233", cases_count: 1, orders_count: 2 }];
const CLIENT_DETAIL = {
  type: "user",
  client: { id: "u-client", name: "Akmal Karimov", phone: "+998901112233", region: "toshkent", created_at: ago(60 * 24 * 40) },
  cases: [{ id: "case-1", title: "Mehnat nizosi", status: "active", stage: "preparation" }],
  orders: [],
  chats: [{ id: "r1", status: "active", created_at: ago(60 * 24) }],
  payments: [],
  documents: [],
  timeline: [{ type: "case", id: "case-1", title: "Mehnat nizosi", status: "active", created_at: ago(60 * 24 * 3), updated_at: ago(60 * 5) }],
};

// Every lawyer-AI route answering as for the pilot account.
export function lawyerAiRoutes(over: Routes = {}): Routes {
  return {
    "/lawyer/ai/options": OPTIONS,
    "/lawyer/ai/templates": { items: TEMPLATES, total: TEMPLATES.length },
    "/lawyer/ai/templates/[^/]+": (_b: unknown, url: URL) => TEMPLATES.find((t) => url.pathname.endsWith(encodeURIComponent(t.key))) ?? TEMPLATES[0],
    "POST /lawyer/ai/templates/render": (b: unknown) => {
      const body = (b ?? {}) as { template_key?: string; variables?: Record<string, string> };
      const tpl = TEMPLATES.find((t) => t.key === body.template_key) ?? TEMPLATES[0];
      const vars = body.variables ?? {};
      const text = tpl.body.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (vars[k] ? vars[k] : m));
      return { text, missing_variables: tpl.variables.filter((v) => !vars[v]), disclaimer: DISCLAIMER };
    },
    "POST /lawyer/ai/templates/custom": (b: unknown) => ({ id: "ct-new", key: "custom:ct-new", source: "custom", ...(b as object) }),
    "PATCH /lawyer/ai/templates/custom/[^/]+": (b: unknown) => ({ id: "ct-1", key: "custom:ct-1", source: "custom", ...(b as object) }),
    "DELETE /lawyer/ai/templates/custom/[^/]+": { ok: true },
    "POST /lawyer/ai/reply-suggestions": SUGGESTIONS,
    "/lawyer/ai/intake/options": INTAKE_OPTIONS,
    "POST /lawyer/ai/intake/next-questions": (b: unknown) => intakeStep(((b as { answers_so_far?: unknown[] })?.answers_so_far ?? []).length),
    "/lawyer/ai/intake/sessions": { items: [{ id: "is-0", practice_area: "family", title: "Aliment bo'yicha savollar", progress: { ready_for_summary: true }, updated_at: ago(60 * 30) }] },
    "/lawyer/ai/intake/sessions/[^/]+": intakeStep(1),
    "DELETE /lawyer/ai/intake/sessions/[^/]+": { ok: true },
    "POST /lawyer/ai/intake/sessions/[^/]+/summary": (b: unknown) => ({ summary: "Mijoz mehnat shartnomasi asosida ishlagan; bo'shatish buyrug'i yozma berilgan. Sudga murojaat muddati tekshirilsin.", saved: !!(b as { save?: boolean })?.save, file_id: "wf-sum-1", disclaimer: DISCLAIMER }),
    "/lawyer/recordings": { items: RECORDINGS, total: RECORDINGS.length, page: 1, pages: 1 },
    "/lawyer/recordings/search": { items: [{ id: "rec-1", title: "Akmal bilan qo'ng'iroq", snippet: "buyruq yozma berildi", status: "done", recorded_at: RECORDINGS[0].recorded_at }] },
    "/lawyer/recordings/rec-1": { ...RECORDINGS[0], transcript: TRANSCRIPT, summary: null },
    "/lawyer/recordings/rec-1/transcript": TRANSCRIPT,
    "/lawyer/recordings/rec-1/versions/1": { version: 1, text: "Advokat: Assalomu alaykum.\nMijoz: Meni ishdan bo'shatishdi.", created_at: TRANSCRIPT.versions[0].created_at },
    "/lawyer/recordings/rec-2": RECORDINGS[1],
    "/lawyer/recordings/rec-3": RECORDINGS[2],
    "POST /lawyer/recordings": { id: "rec-new", title: "Yangi yozuv", status: "queued", client_id: "u-client", consent: true },
    "PATCH /lawyer/recordings/[^/]+": (b: unknown) => ({ ...RECORDINGS[0], ...(b as object) }),
    "PATCH /lawyer/recordings/[^/]+/transcript": (b: unknown) => ({ text: (b as { text?: string })?.text ?? "", version: ((b as { expected_version?: number })?.expected_version ?? 0) + 1 }),
    "POST /lawyer/recordings/[^/]+/summary": RECORDING_SUMMARY,
    "POST /lawyer/recordings/[^/]+/retranscribe": { ...RECORDINGS[0], status: "queued" },
    "POST /lawyer/recordings/[^/]+/accept": { ...RECORDINGS[2], status: "queued" },
    "POST /lawyer/recordings/[^/]+/attach": { ok: true },
    "POST /lawyer/recordings/[^/]+/consent": { ok: true },
    "DELETE /lawyer/recordings/[^/]+": { ok: true },
    "/workspace/files/wf-audio-1/download": { status: 404, json: { detail: "Not Found" } },
    "/lawyers/me/clients": { items: CLIENTS },
    "/lawyers/me/clients/u-client": CLIENT_DETAIL,
    ...over,
  };
}

// The same routes as a non-pilot account sees them.
export function notInPilotRoutes(): Routes {
  const off = { status: 404, json: { detail: { code: "agent_not_in_pilot" } } };
  const out: Routes = {};
  for (const k of Object.keys(lawyerAiRoutes())) {
    if (k.includes("/lawyer/")) out[k] = off;
  }
  return out;
}
