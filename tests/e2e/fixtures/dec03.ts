import type { Routes } from "../mock";

// Mocked backend for TEZKOR_HIMOYA_DEVICES_SECURITY_LOG_SERVICE_PROPOSALS_2026_12_03.md:
// devices (§1), the security log (§2) and seller service proposals (§3).
// The older /auth/sessions and /auth/login-history answers carry the same
// devices and sign-ins, so a page built before the contract shows the same
// data.

export const NOW = "2026-12-03T10:42:51Z";

export const DEVICE_ROWS = [
  { id: "d-cur", name: "Chrome — macOS", auto_name: "Chrome — macOS", custom_name: null, device_type: "desktop", device_type_label: "Kompyuter", platform: "web", os: "macOS", os_name: "macOS", os_version: null, app_version: null, device_model: null, browser: "Chrome", first_seen_at: "2026-11-20T08:11:02Z", last_seen_at: NOW, last_activity_label: "Hozir faol", is_current: true, trusted: true, active_session_count: 1, status: "active", identity_quality: "stable" },
  { id: "d-ios", name: "Ish telefoni", auto_name: "iPhone 15", custom_name: "Ish telefoni", device_type: "phone", device_type_label: "Telefon", platform: "ios", os: "iOS 18.1", os_name: "iOS", os_version: "18.1", app_version: "2.4.0", device_model: "iPhone 15", browser: null, first_seen_at: "2026-11-22T07:00:00Z", last_seen_at: "2026-12-03T09:12:44Z", last_activity_label: "1 soat oldin", is_current: false, trusted: true, active_session_count: 2, status: "active", identity_quality: "stable" },
  { id: "d-tab", name: "Samsung Galaxy Tab S9", auto_name: "Samsung Galaxy Tab S9", custom_name: null, device_type: "tablet", device_type_label: "Planshet", platform: "android", os: "Android 14", os_name: "Android", os_version: "14", app_version: "2.3.1", device_model: "SM-X710", browser: null, first_seen_at: "2026-11-10T10:00:00Z", last_seen_at: "2026-11-28T18:00:00Z", last_activity_label: "5 kun oldin", is_current: false, trusted: false, active_session_count: 0, status: "signed_out", identity_quality: "fallback" },
];

export function devicesAnswer(_b: unknown, url: URL) {
  const all = url.searchParams.get("include_inactive") === "true";
  const items = all ? DEVICE_ROWS : DEVICE_ROWS.filter((d) => d.status === "active");
  return { items, count: items.length, active_count: 2, current_device_id: "d-cur", policy: { ip_visible: false, device_limit: null, identity: "device_id" } };
}

// The same two active devices as the pre-contract sessions answer.
export const SESSION_ROWS = [
  { id: "s-cur", device_id: "d-cur", device_name: "Chrome — macOS", device_label: "Chrome — macOS", ip: null, status: "active", is_current: true, session_count: 1, identity_source: "device", last_used_at: NOW },
  { id: "s-ios", device_id: "d-ios", device_name: "Ish telefoni", device_label: "iPhone 15", ip: null, status: "active", is_current: false, session_count: 2, identity_source: "device", last_used_at: "2026-12-03T09:12:44Z" },
];

const LOG = [
  { id: "g1", type: "login", category: "kirish", category_label: "Kirish", title: "Tizimga kirildi", description: "Chrome — macOS qurilmasidan parol va SMS kodi orqali tizimga kirildi", status: "muvaffaqiyatli", status_label: "Muvaffaqiyatli", device: { id: "d-cur", name: "Chrome — macOS", type: "desktop", type_label: "Kompyuter" }, auth_method: "otp", created_at: NOW },
  { id: "g2", type: "new_device_login", category: "shubhali", category_label: "Shubhali", title: "Yangi qurilmadan kirildi", description: "Hisobingizga Samsung Galaxy Tab S9 qurilmasidan birinchi marta kirildi", status: "ogohlantirish", status_label: "Ogohlantirish", device: { id: "d-tab", name: "Samsung Galaxy Tab S9", type: "tablet", type_label: "Planshet" }, auth_method: "password", created_at: "2026-12-03T09:30:00Z" },
  { id: "g3", type: "login_failed", category: "kirish", category_label: "Kirish", title: "Kirish amalga oshmadi", description: "Noto'g'ri parol kiritildi", status: "muvaffaqiyatsiz", status_label: "Muvaffaqiyatsiz", device: { id: "d-ios", name: "Ish telefoni", type: "phone", type_label: "Telefon" }, auth_method: "password", created_at: "2026-12-03T09:12:00Z" },
  { id: "g4", type: "password_changed", category: "xavfsizlik_sozlamasi", category_label: "Xavfsizlik sozlamasi", title: "Parol o'zgartirildi", description: "Parol o'zgartirildi, boshqa 2 ta qurilmadan chiqildi", status: "muvaffaqiyatli", status_label: "Muvaffaqiyatli", device: { id: "d-cur", name: "Chrome — macOS", type: "desktop", type_label: "Kompyuter" }, auth_method: null, created_at: "2026-12-02T16:05:00Z" },
  { id: "g5", type: "device_signed_out", category: "chiqish", category_label: "Chiqish", title: "Qurilmadan chiqildi", description: "Samsung Galaxy Tab S9 qurilmasi hisobdan chiqarildi", status: "muvaffaqiyatli", status_label: "Muvaffaqiyatli", device: { id: "d-tab", name: "Samsung Galaxy Tab S9", type: "tablet", type_label: "Planshet" }, auth_method: null, created_at: "2026-12-01T12:00:00Z" },
];
export const LOG_CATEGORIES = [
  { key: "kirish", label: "Kirish" },
  { key: "chiqish", label: "Chiqish" },
  { key: "xavfsizlik_sozlamasi", label: "Xavfsizlik sozlamasi" },
  { key: "shubhali", label: "Shubhali" },
];
export function securityLogAnswer(_b: unknown, url: URL) {
  const cat = url.searchParams.get("category") || "";
  const offset = Number(url.searchParams.get("offset") || 0);
  const limit = Number(url.searchParams.get("limit") || 20);
  const rows = cat ? LOG.filter((r) => r.category === cat) : LOG;
  // Two pages when unfiltered and asked 4 at a time; the UI asks 20.
  const page = rows.slice(offset, offset + limit);
  return { items: page, has_more: offset + limit < rows.length, limit, offset, categories: LOG_CATEGORIES };
}
// The same sign-ins as the older bare list.
export const LOGIN_HISTORY = LOG.filter((r) => r.category === "kirish" || r.type === "new_device_login").map((r) => ({
  id: r.id,
  type: r.type,
  category: r.category,
  title: r.title,
  description: r.description,
  status: r.status === "muvaffaqiyatli" ? "success" : r.status === "muvaffaqiyatsiz" ? "failed" : "warning",
  device_name: r.device.name,
  authentication_method: r.auth_method,
  created_at: r.created_at,
}));

export const SECURITY: Routes = {
  "/auth/devices": devicesAnswer,
  "/auth/sessions": SESSION_ROWS,
  "/auth/security-log": securityLogAnswer,
  "/auth/login-history": LOGIN_HISTORY,
  "/users/me/activity": { items: [], has_more: false },
};

// ── Service proposals (§3) ───────────────────────────────────────
export const ELIGIBLE = { eligible: true, verified_legal_years: 4.2, verified_advokat_years: 1.5, required: { minimum_verified_legal_years: 3, minimum_advokat_years: 1, rule: "3 yil tasdiqlangan yuridik tajriba yoki 1 yil advokatlik amaliyoti" }, reasons: [] };
export const NOT_ELIGIBLE = { eligible: false, verified_legal_years: 1.4, verified_advokat_years: 0, required: { minimum_verified_legal_years: 3, minimum_advokat_years: 1, rule: "3 yil tasdiqlangan yuridik tajriba yoki 1 yil advokatlik amaliyoti" }, reasons: ["verified_experience_insufficient"] };

const DEFINITION = {
  category_id: "cat-labor",
  category_title: "Mehnat nizolari",
  title: "Ishdan noqonuniy bo'shatish bo'yicha sudgacha da'vo",
  description: "Ish beruvchiga sudgacha talabnoma tayyorlash va yuborish, javobini kuzatish.",
  base_price: 450000,
  currency: "UZS",
  delivery_minutes: 2880,
  duration_value: 2,
  duration_unit: "day",
  executor_types: ["advokat", "yurist"],
  required_documents: ["Pasport nusxasi", "Mehnat shartnomasi", "Bo'shatish to'g'risidagi buyruq"],
  discovery_terms: ["ishdan bo'shatish", "mehnat nizosi"],
  checklist: [
    { key: "intake", executor_title: "Hujjatlarni o'rganish", client_title: "Hujjatlaringiz o'rganilmoqda", required: true, verification_methods: ["checkbox", "comment"], section_key: "part1" },
    { key: "claim", executor_title: "Talabnoma loyihasi", client_title: "Talabnoma tayyorlanmoqda", required: true, verification_methods: ["file"], section_key: "part1" },
    { key: "send", executor_title: "Talabnomani yuborish", client_title: "Talabnoma yuborildi", required: true, verification_methods: ["file", "comment"], section_key: "final" },
  ],
  payout_plan: {
    acceptance_percent: 40,
    sections: [
      { key: "part1", title: "1-bosqich", percent: 30, release: "on_section_complete" },
      { key: "final", title: "Yakuniy natija", percent: 30, release: "after_completion_window" },
    ],
  },
};

export const PROPOSALS = [
  { id: "p-draft", kind: "new_service", status: "draft", lock_version: 2, title: DEFINITION.title, ai_assistance_note: "Talabnoma loyihasini tayyorlashda yordam bersin", definition: DEFINITION, created_at: "2026-12-02T08:00:00Z", updated_at: "2026-12-03T08:00:00Z" },
  { id: "p-back", kind: "improvement", status: "changes_requested", lock_version: 4, service_id: "svc-div", service_title: "Ajrashish bo'yicha maslahat", improvement_rationale: "Hujjatlar ro'yxati to'liq emas, mijozlar qayta-qayta so'rashadi", review_note: "Nikoh guvohnomasi nusxasini ham qo'shing va sababni aniqroq yozing.", changes: { required_documents: ["Pasport nusxasi", "Nikoh guvohnomasi"] }, created_at: "2026-11-29T10:00:00Z", updated_at: "2026-12-02T15:00:00Z" },
  { id: "p-sent", kind: "new_service", status: "submitted", lock_version: 1, title: "Meros bo'yicha notarial hujjatlarni tayyorlash", definition: { ...DEFINITION, title: "Meros bo'yicha notarial hujjatlarni tayyorlash", category_title: "Meros" }, submitted_at: "2026-12-01T11:00:00Z", created_at: "2026-11-30T10:00:00Z", updated_at: "2026-12-01T11:00:00Z" },
  { id: "p-ok", kind: "new_service", status: "approved", lock_version: 5, title: "Ijara shartnomasini tekshirish", definition: { ...DEFINITION, title: "Ijara shartnomasini tekshirish", category_title: "Ko'chmas mulk" }, review_note: "Yaxshi tayyorlangan.", created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-15T10:00:00Z" },
];

export const PROPOSAL_EVENTS = [
  { id: "e1", type: "created", to_status: "draft", actor_name: "Sardor Misolov", created_at: "2026-11-29T10:00:00Z" },
  { id: "e2", type: "submitted", from_status: "draft", to_status: "submitted", actor_name: "Sardor Misolov", created_at: "2026-11-29T10:20:00Z" },
  { id: "e3", type: "changes_requested", from_status: "submitted", to_status: "changes_requested", note: "Nikoh guvohnomasi nusxasini ham qo'shing va sababni aniqroq yozing.", actor_name: "Moderator", created_at: "2026-12-02T15:00:00Z" },
];

export const SELLER_PROPOSALS: Routes = {
  "/marketplace/me/service-proposals/eligibility": ELIGIBLE,
  "/marketplace/me/service-proposals": { items: PROPOSALS, count: PROPOSALS.length, open_count: 3, open_limit: 10, has_more: false },
  "/marketplace/me/service-proposals/p-back": { ...PROPOSALS[1], events: PROPOSAL_EVENTS },
  "/marketplace/me/service-proposals/p-draft": { ...PROPOSALS[0], events: PROPOSAL_EVENTS.slice(0, 1) },
  "/marketplace/me/service-contributions": { items: [{ proposal_id: "p-ok", service_id: "svc-rent", service_title: "Ijara shartnomasini tekshirish", kind: "new_service", approved_at: "2026-11-15T10:00:00Z", sellers_enabled: 4, paid_orders: 6, completed_orders: 5, author_earnings: 0 }], count: 1 },
  "/service-categories": [{ id: "cat-labor", name: "Mehnat nizolari", slug: "labor" }, { id: "cat-family", name: "Oila va nikoh", slug: "family" }],
  "/marketplace/service-category-tree": { items: [{ id: "cat-labor", title: "Mehnat nizolari", slug: "labor", is_active: true, children: [] }, { id: "cat-family", title: "Oila va nikoh", slug: "family", is_active: true, children: [] }] },
  "/lawyers/me/services/manage": {
    seller: { id: "u-adv", role: "advokat" },
    profile: { user_id: "u-adv", seller_type: "advokat", is_verified: true, verification_status: "approved" },
    items: [
      { id: "svc-div", title: "Ajrashish bo'yicha maslahat", category_title: "Oila va nikoh", status: "active", configured_price: 300000, is_marketplace_visible: true },
      { id: "svc-rent", title: "Ijara shartnomasini tekshirish", category_title: "Ko'chmas mulk", status: "active", configured_price: 250000, is_marketplace_visible: true },
    ],
  },
};

// ── Staff review (§3.2) ──────────────────────────────────────────
const PROPOSER = { id: "u-adv", name: "Sardor Misolov", role: "advokat", seller_type: "advokat" };
export const ADMIN_PROPOSALS = [
  { ...PROPOSALS[2], proposer: PROPOSER },
  { id: "p-imp", kind: "improvement", status: "submitted", lock_version: 3, service_id: "svc-div", service_title: "Ajrashish bo'yicha maslahat", improvement_rationale: "Hujjatlar ro'yxati to'liq emas, mijozlar qayta-qayta so'rashadi", changes: { required_documents: ["Pasport nusxasi", "Nikoh guvohnomasi"], description: "Ajrashish jarayoni, aliment va mol-mulk bo'linishi bo'yicha maslahat." }, submitted_at: "2026-12-02T09:00:00Z", base_outdated: true, outdated_fields: ["description"], proposer: { id: "u-law", name: "Dilnoza Misolova", role: "yurist", seller_type: "yurist" }, created_at: "2026-12-01T10:00:00Z" },
  { ...PROPOSALS[1], proposer: PROPOSER },
  { ...PROPOSALS[3], proposer: PROPOSER },
];
export const ADMIN_STATUS_COUNTS = { submitted: 2, changes_requested: 1, approved: 1, rejected: 0 };
export const ADMIN_DETAIL_IMP = {
  ...ADMIN_PROPOSALS[1],
  proposer_experience: { verified_legal_years: 3.6, verified_advokat_years: 0, profile_verified: true },
  diff: [
    { field: "description", label: "Tavsif", base: "Ajrashish bo'yicha maslahat.", live: "Ajrashish va aliment bo'yicha maslahat.", proposed: "Ajrashish jarayoni, aliment va mol-mulk bo'linishi bo'yicha maslahat." },
    { field: "required_documents", label: "Kerakli hujjatlar", base: ["Pasport nusxasi"], live: ["Pasport nusxasi"], proposed: ["Pasport nusxasi", "Nikoh guvohnomasi"] },
  ],
  events: [
    { id: "x1", type: "created", to_status: "draft", actor_name: "Dilnoza Misolova", created_at: "2026-12-01T10:00:00Z" },
    { id: "x2", type: "submitted", from_status: "draft", to_status: "submitted", actor_name: "Dilnoza Misolova", created_at: "2026-12-02T09:00:00Z" },
  ],
};

export function adminListAnswer(_b: unknown, url: URL) {
  const st = url.searchParams.get("status") || "submitted";
  const items = st === "all" ? ADMIN_PROPOSALS : ADMIN_PROPOSALS.filter((p) => p.status === st);
  return { items, count: items.length, status_counts: ADMIN_STATUS_COUNTS, has_more: false };
}
export const ADMIN_REVIEW: Routes = {
  "/admin/service-proposals": adminListAnswer,
  "/admin/service-proposals/p-imp": ADMIN_DETAIL_IMP,
  "/admin/service-proposals/p-sent": { ...ADMIN_PROPOSALS[0], proposer_experience: { verified_legal_years: 4.2, verified_advokat_years: 1.5 }, events: PROPOSAL_EVENTS.slice(0, 2) },
};
