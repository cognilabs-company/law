import type { Routes } from "../mock";

// Data for the superadmin shots (owner's PDF 2026-11-27, S1–S23).
const SVC = [
  ["Onlayn konsultatsiya", "Fuqarolik", 200000, true],
  ["Da'vo arizasi tayyorlash", "Fuqarolik", 450000, true],
  ["Mehnat nizosi bo'yicha maslahat", "Mehnat", 300000, true],
  ["Ijara shartnomasini tekshirish", "Ko'chmas mulk", 250000, true],
  ["Avtoavariya bo'yicha konsultatsiya", "Avtoavariya", 300000, true],
  ["Meros rasmiylashtirish", "Oila", 500000, false],
  ["Biznes ro'yxatdan o'tkazish", "Biznes", 600000, true],
  ["Jinoiy ish bo'yicha himoya", "Jinoyat", 1500000, true],
] as const;

const CATS = ["Fuqarolik", "Mehnat", "Ko'chmas mulk", "Avtoavariya", "Oila", "Biznes", "Jinoyat"];

const PERMS = ["users.manage", "roles.manage", "services.manage", "subscriptions.manage", "templates.manage", "payments.manage", "approvals.manage", "lawyers.verify", "leads.manage", "callcenter.access", "notifications.manage", "legal_aid.manage"];
const ROLES = [
  ["superadmin", "Superadmin", PERMS],
  ["admin", "Administrator", PERMS.slice(0, 9)],
  ["finance", "Moliya", ["payments.manage", "approvals.manage"]],
  ["call_center", "Call-markaz", ["leads.manage", "callcenter.access"]],
  ["moderator", "Moderator", ["lawyers.verify", "services.manage"]],
  ["marketing", "Marketing", ["notifications.manage"]],
] as const;

const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const REQS = [
  ["Dilshod Rahimov", "advokat", 30], ["Nodira Karimova", "yurist", 120], ["Jasur Toshmatov", "advokat", 60 * 5],
  ["\"Adolat\" advokatlik byurosi", "advokat_tashkiloti", 60 * 26], ["Malika Usmonova", "yurist", 60 * 30],
] as const;

export function adminExtra(): Routes {
  return {
    "/admin/subscription-plans": { items: [
      { id: "pl1", slug: "lexgo-ai-free", name: "Free", monthly_price: 0, is_active: true, sort_order: 1, audience: "client", features: ["AI bilan suhbat", "Shablonlarni ko'rish"] },
      { id: "pl2", slug: "lexgo-ai-lite", name: "Lite", monthly_price: 99000, is_active: true, sort_order: 2, audience: "client", features: ["AI cheksiz", "Hujjat konstruktori"] },
      { id: "pl3", slug: "lexgo-ai-pro", name: "Pro", monthly_price: 199000, is_active: true, sort_order: 3, audience: "client", features: ["Hammasi", "Ustuvor yordam"] },
      { id: "pl4", slug: "shaxsiy-advokat-standart", name: "Shaxsiy advokat · Standart", monthly_price: 350000, is_active: true, sort_order: 4, audience: "personal" },
      { id: "pl5", slug: "shaxsiy-advokat-premium", name: "Shaxsiy advokat · Premium", monthly_price: 650000, is_active: false, sort_order: 5, audience: "personal" },
    ] },
    "/admin/platform/policies": { items: {
      order: { accept_timeout_minutes: 30, auto_cancel_hours: 24, rework_limit: 2 },
      payment: { refund_window_hours: 72, prepayment_percent: 10 },
      document_analysis: { max_pages: 10, price_per_extra_page: 5000 },
      workspace: { file_limit_mb: 50 },
      security: { otp_ttl_seconds: 120, max_sessions: 5 },
      notifications: { sms_enabled: true, telegram_enabled: true },
    } },
    "/admin/compliance/readiness": { overall_status: "partial", checks: [
      { key: "click", label: "Click to'lov", ok: true, status: "ok" },
      { key: "atmos", label: "ATMOS to'lov", ok: true, status: "ok" },
      { key: "sms", label: "SMS provayder", ok: false, status: "waiting", note: "Eskiz shartnomasi kutilmoqda" },
      { key: "backup", label: "Zaxira nusxa", ok: true, status: "ok" },
    ] },
    "/payments/reconciliation": { payments_count: 64, paid_count: 58, gross_amount: 24600000, platform_fee: 4428000, provider_fee: 246000, seller_share: 19926000, payout_statuses: { pending: 6, paid: 41, processing: 3 }, by_provider: [{ provider: "Click", count: 37, amount: 15200000 }, { provider: "ATMOS", count: 21, amount: 9400000 }] },
    "/admin/payouts": { items: [
      { id: "p1", gross: 500000, platform_fee: 90000, provider_fee: 5000, seller_share: 405000, currency: "UZS", status: "pending" },
      { id: "p2", gross: 350000, platform_fee: 63000, provider_fee: 3500, seller_share: 283500, currency: "UZS", status: "processing" },
      { id: "p3", gross: 450000, platform_fee: 81000, provider_fee: 4500, seller_share: 364500, currency: "UZS", status: "paid" },
    ] },
    "/approvals": { items: [
      { id: "a1", type: "refund", work_id: "APR-JFQDL", status: "pending", admin_approved: false, manager_approved: false },
      { id: "a2", type: "lawyer_change", work_id: "APR-KD21Q", status: "partial", admin_approved: true, manager_approved: false },
      { id: "a3", type: "refund", work_id: "APR-LM88X", status: "partial", admin_approved: false, manager_approved: true },
      { id: "a4", type: "refund", work_id: "APR-PZ03A", status: "approved", admin_approved: true, manager_approved: true },
    ] },
    "/admin/seller-requests": { items: REQS.map(([name, role, ago], i) => ({ id: `rr${i}`, verification_id: `v${i}`, status: "pending", role, name, phone: `+99890000${String(1000 + i)}`, created_at: iso(ago) })), stats: { total: 48, advokat: 22, yurist: 19, advokat_tashkiloti: 7, pending: 5, approved: 38, rejected: 5 } },
    "/admin/reviews": { items: [
      { id: "rv1", status: "pending", lawyer_name: "Dilshod Rahimov", seller_type: "advokat", rating: 5, comment: "Ishimni tez va tushunarli tushuntirib berdi, hujjatlarni o'z vaqtida tayyorladi.", created_at: iso(40) },
      { id: "rv2", status: "pending", lawyer_name: "Nodira Karimova", seller_type: "yurist", rating: 2, comment: "Javob kech keldi, ikki kun kutdim.", created_at: iso(180) },
      { id: "rv3", status: "pending", lawyer_name: "Jasur Toshmatov", seller_type: "advokat", rating: 4, comment: "", created_at: iso(60 * 7) },
      { id: "rv4", status: "approved", lawyer_name: "Malika Usmonova", seller_type: "yurist", rating: 5, comment: "Juda yaxshi maslahat.", created_at: iso(60 * 30) },
      { id: "rv5", status: "approved", lawyer_name: "Dilshod Rahimov", seller_type: "advokat", rating: 4, comment: "Hammasi yaxshi.", created_at: iso(60 * 50) },
      { id: "rv6", status: "rejected", lawyer_name: "Sardor Aliyev", seller_type: "advokat", rating: 1, comment: "Reklama havolasi bor sharh.", created_at: iso(60 * 72) },
    ] },
    "/admin/marketplace/ratings/policy": { policy: { version: 3, client_reviews_weight: 40, completion_rate_weight: 25, response_score_weight: 20, verified_experience_weight: 15, cold_start_score: 60, review_confidence_count: 5 } },
    "/admin/marketplace/ratings/status": { ready: true, profiles: 128, current: 128, stale: 0, missing: 0, reconciliation_hours: 24 },
    "/admin/payments/provider-readiness": { mode: "flagged", all_enabled: false, items: [
      { key: "click", configured: true, status: "enabled", latency_ms: 180, checked_at: iso(4) },
      { key: "payme", configured: false, status: "not_configured" },
      { key: "atmos", configured: true, status: "configured_not_verified", detail: "Webhook imzosi hali tekshirilmagan", checked_at: iso(12) },
    ], requirements: ["merchant_contract", "provider_credentials", "signed_webhook", "idempotency", "daily_reconciliation", "refund_support"] },
    "/admin/payments/reconciliation-v2": { checked_count: 64, discrepancy_count: 3, generated_at: iso(6), providers: [
      { provider: "click", count: 41, paid_count: 39, amount: 16400000, paid_amount: 15600000, discrepancies: 2 },
      { provider: "atmos", count: 23, paid_count: 23, amount: 9400000, paid_amount: 9400000, discrepancies: 1 },
    ], discrepancies: [
      { payment_id: "pm1", work_id: "PAY-7Q2KD", payment_work_id: "ORD-11823", service_title: "Da'vo arizasi tayyorlash", provider: "click", status: "pending", amount: 450000, paid_amount: 0, reasons: ["status_mismatch"] },
      { payment_id: "pm2", work_id: "PAY-8LX0M", payment_work_id: "ORD-11840", service_title: "Onlayn konsultatsiya", provider: "click", status: "paid", amount: 200000, paid_amount: 150000, reasons: ["amount_mismatch"] },
      { payment_id: "pm3", work_id: "PAY-9ZT4A", payment_work_id: "ORD-11902", service_title: "Mehnat nizosi bo'yicha maslahat", provider: "atmos", status: "failed", amount: 300000, paid_amount: 0, reasons: ["missing_callback"] },
    ] },
    "/admin/document-templates": { items: [
      { id: "t1", title: "Da'vo arizasi (fuqarolik)", slug: "davo-arizasi", category: "claim", language: "uz-latn", price: 45000, is_active: true, status: "active", revision: 4, sections_count: 6, fields_count: 18, source_file_name: "davo_arizasi.docx", updated_at: iso(60 * 5) },
      { id: "t2", title: "Ijara shartnomasi", slug: "ijara-shartnomasi", category: "contract", language: "uz-latn", price: 30000, is_active: true, status: "active", revision: 2, sections_count: 9, fields_count: 24, source_file_name: "ijara.docx", updated_at: iso(60 * 26) },
      { id: "t3", title: "Mehnat shartnomasi", slug: "mehnat-shartnomasi", category: "contract", language: "ru", price: 30000, is_active: true, status: "active", revision: 1, sections_count: 7, fields_count: 20, updated_at: iso(60 * 50) },
      { id: "t4", title: "Ishonchnoma (avtomobil)", slug: "ishonchnoma-avto", category: "power_of_attorney", language: "uz-latn", price: 0, is_active: false, status: "inactive", revision: 3, sections_count: 3, fields_count: 11, source_file_name: "ishonchnoma.docx", updated_at: iso(60 * 80) },
      { id: "t5", title: "Shikoyat arizasi", slug: "shikoyat", category: "application", language: "uz-latn", price: 25000, is_active: false, status: "draft", revision: 0, sections_count: 2, fields_count: 5, updated_at: iso(20) },
      { id: "t6", title: "Alimentni undirish to'g'risida ariza", slug: "aliment", category: "claim", language: "uz-latn", price: 40000, is_active: true, status: "active", revision: 2, sections_count: 5, fields_count: 14, source_file_name: "aliment.docx", updated_at: iso(60 * 120) },
    ] },
    "/call-center/support/tickets": { items: [
      { id: "st1", subject: "To'lov o'tmadi, pul yechildi", status: "waiting_operator", priority: "high", client_name: "Aziz Qodirov", last_message_at: iso(42), created_at: iso(50) },
      { id: "st2", subject: "Advokat javob bermayapti", status: "waiting_operator", priority: "normal", client_name: "Zarina Ahmedova", last_message_at: iso(9), created_at: iso(12) },
      { id: "st3", subject: "Hujjatni yuklab bo'lmayapti", status: "reopened", priority: "normal", client_name: "Bekzod Sobirov", last_message_at: iso(25), created_at: iso(60 * 20) },
      { id: "st4", subject: "Tarifni almashtirish", status: "claimed", priority: "normal", client_name: "Kamola Rasulova", last_message_at: iso(3), created_at: iso(30) },
      { id: "st5", subject: "Qaytarish so'rovi", status: "claimed", priority: "urgent", client_name: "Sherzod Umarov", last_message_at: iso(6), created_at: iso(70) },
    ], total: 5 },
    "/admin/remote-assistance/monitoring": { active: 2, pending_consent: 1, paused: 0, today_total: 7, today_rejected_commands: 0 },
    "/legal-aid/requests": { items: [
      { id: "la1", module: "legal_aid", title: "Mehnat nizosi", status: "new", payload: { name: "Gulnora Yusupova", phone: "+998901112233", details: "Ishdan asossiz bo'shatildim, maosh to'lanmagan" }, created_at: iso(60 * 30) },
      { id: "la2", module: "legal_aid", title: "Aliment", status: "new", payload: { name: "Nilufar Saidova", details: "Aliment undirish bo'yicha maslahat kerak" }, created_at: iso(60 * 3) },
      { id: "la3", module: "legal_aid", title: "Uy-joy", status: "in_progress", payload: { name: "Rustam Nazarov", details: "Kvartira ijarasi bo'yicha nizo" }, created_at: iso(60 * 50) },
    ] },
    "/call-center/marketplace/cockpit": { total_open: 17, queues: {
      assignments: { total: 3, items: [{ id: "q1", title: "Advokat buyurtmani qabul qilmadi", work_id: "ORD-11823", payload: { client_name: "Aziz Qodirov", opened_at: iso(60 * 26) } }] },
      complaints: { total: 4, items: [{ id: "q2", title: "Past baho: 1 yulduz", work_id: "ORD-11790", payload: { client_name: "Zarina Ahmedova", opened_at: iso(60 * 3) } }] },
      refunds: { total: 2, items: [{ id: "q3", title: "Pulni qaytarish so'rovi", work_id: "ORD-11801", payload: { client_name: "Sherzod Umarov", amount: 450000, opened_at: iso(95) } }] },
      payouts: { total: 5, items: [{ id: "q4", title: "Sotuvchiga to'lov: Dilshod Rahimov", work_id: "PAY-7Q2KD", payload: { amount: 405000, opened_at: iso(40) } }] },
      payout_recoveries: { total: 0, items: [] },
      experience: { total: 2, items: [{ id: "q5", title: "Tajriba: Nodira Karimova", payload: { opened_at: iso(60 * 5) } }] },
      achievements: { total: 1, items: [{ id: "q6", title: "Yutuq: Jasur Toshmatov", payload: { opened_at: iso(25) } }] },
    } },
    "/admin/roles": ROLES.map(([name, title, p], i) => ({ id: `r${i}`, name, title, permissions: p, description: "" })),
    "/admin/permissions": PERMS.map((code) => ({ code, title: code })),
    "/admin/permission-matrix": { roles: ROLES.map(([name, title, p], i) => ({ id: `r${i}`, name, title, permissions: p })), permissions: PERMS, seller_rules: {} },
    "/admin/services": { items: SVC.map(([title, cat, price, on], i) => ({ id: `s${i}`, title, slug: `svc-${i}`, category_title: cat, category_id: `c${CATS.indexOf(cat)}`, standard_price: price, is_active: on, catalog_code: `PRO-${100 + i}`, executor_type: "advokat" })) },
    "/service-categories/tree": { items: CATS.map((title, i) => ({ id: `c${i}`, slug: `cat-${i}`, title, is_active: true, children: [] })) },
  };
}
