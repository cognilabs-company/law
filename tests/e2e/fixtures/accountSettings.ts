// Backend answers for the 2026-11-28 account-settings contract
// (TEZKOR_HIMOYA_ACCOUNT_SETTINGS_FRONTEND_MOBILE): the catalog as the live
// API returns it today (Standart / Premium outside the personal-advocate
// family), grouped devices, login history and the personal activity journal.
// Every value is made up for the tests.

const plan = (slug: string, name: string, price: number, sort: number, extra: Record<string, unknown> = {}) => ({
  id: `plan-${slug}`,
  slug,
  name: { uz: name, ru: name, en: name },
  title: name,
  monthly_price: price,
  six_month_price: price * 6,
  yearly_price: price * 12,
  prepaid_yearly_price: Math.round(price * 12 * 0.8),
  audience: "seller",
  target_roles: [],
  billing_type: "subscription",
  is_active: true,
  is_giftable: false,
  sort_order: sort,
  allowed_billing_periods: ["monthly", "six_month", "yearly", "prepaid_yearly"],
  features: { uz: [], ru: [], en: [] },
  ...extra,
});

export const CATALOG = [
  plan("shaxsiy-advokat-standard", "Shaxsiy advokat Standard", 149000, 1, { audience: "personal", is_giftable: true, name: { uz: "Shaxsiy advokat Standard", ru: "Личный адвокат Standard", en: "Personal Lawyer Standard" } }),
  plan("shaxsiy-advokat-premium", "Shaxsiy advokat Premium", 349000, 2, { audience: "personal", is_giftable: true, name: { uz: "Shaxsiy advokat Premium", ru: "Личный адвокат Premium", en: "Personal Lawyer Premium" } }),
  plan("shaxsiy-advokat-gift", "Obunani sovg'a qilish", 149000, 3, { audience: "personal", billing_type: "gift", is_giftable: true }),
  plan("tezkor-himoya-ai-lite", "Standart", 49000, 11, {
    features: {
      uz: ["Oyiga 300 ta AI so'rovi", "Hujjat shablonlarini yuklab olish", "30 kunlik suhbat tarixi"],
      ru: ["300 запросов к ИИ в месяц", "Скачивание шаблонов документов", "История чатов за 30 дней"],
      en: ["300 AI requests a month", "Download document templates", "30-day chat history"],
    },
  }),
  plan("tezkor-himoya-ai-pro", "Premium", 99000, 12, {
    features: {
      uz: ["Oyiga 1000 ta AI so'rovi", "Hujjat tahlili", "Sud amaliyoti qidiruvi", "90 kunlik suhbat tarixi"],
      ru: ["1000 запросов к ИИ в месяц", "Анализ документов", "Поиск судебной практики", "История чатов за 90 дней"],
      en: ["1000 AI requests a month", "Document analysis", "Case-law search", "90-day chat history"],
    },
  }),
];

const ago = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

export const SESSIONS = [
  { id: "sess-web", device_label: "Chrome · macOS", device_name: "Chrome · macOS", ip: "203.0.113.10", status: "active", is_current: true, session_count: 2, identity_source: "device", expires_at: ahead(30), last_used_at: ago(2), created_at: ago(60 * 24 * 3) },
  { id: "sess-iphone", device_label: "Mening iPhone'im", device_name: "Mening iPhone'im", ip: "198.51.100.7", status: "active", is_current: false, session_count: 3, identity_source: "device", expires_at: ahead(21), last_used_at: ago(60 * 5), created_at: ago(60 * 24 * 9) },
  { id: "sess-legacy", device_label: "", device_name: "Android", ip: "192.0.2.44", status: "active", is_current: false, session_count: 1, identity_source: "session_family", expires_at: ahead(4), last_used_at: ago(60 * 24 * 6), created_at: ago(60 * 24 * 26) },
];

export const LOGIN_HISTORY = [
  { id: "lh-1", type: "login", title: "Tizimga kirildi", status: "success", device_name: "Chrome · macOS", ip: "203.0.113.10", authentication_method: "password", created_at: ago(2) },
  { id: "lh-2", type: "login_failed", title: "Kirish amalga oshmadi", status: "failed", device_name: "Chrome · macOS", ip: "203.0.113.10", authentication_method: "password", created_at: ago(4) },
  { id: "lh-3", type: "login", title: "Tizimga kirildi", status: "success", device_name: "Mening iPhone'im", ip: "198.51.100.7", authentication_method: "otp", created_at: ago(60 * 26) },
  { id: "lh-4", type: "login", title: "Tizimga kirildi", status: "success", device_name: "Android", ip: "192.0.2.44", authentication_method: "two_factor", created_at: ago(60 * 24 * 6) },
];

export const ACTIVITY = [
  {
    id: "act-1",
    action: "personal_update",
    title: "Ma'lumot o'zgartirildi",
    title_uz: "Ma'lumot o'zgartirildi",
    description_uz: "Ma'lumot o'zgartirildi: Ism, Elektron pochta",
    detail: "Shaxsiy ma'lumotlar",
    section: "Shaxsiy ma'lumotlar",
    location: "/clients/me",
    method: "PATCH",
    target_type: "ClientProfile",
    target_id: "u-client",
    outcome: "success",
    changes: [
      { field: "name", label: "Ism", before: "Malika", after: "Malika Namunova" },
      { field: "email", label: "Elektron pochta", before: null, after: "malika@example.com" },
      { field: "notify_sms", label: "SMS xabarnomalar", before: true, after: false },
      { field: "languages", label: "Tillar", before: ["uz"], after: ["uz", "ru"] },
    ],
    created_at: ago(15),
  },
  {
    id: "act-2",
    action: "subscription_update",
    title: "Obuna o'zgartirildi",
    title_uz: "Obuna o'zgartirildi",
    description_uz: "Avtomatik yangilanish o'chirildi",
    detail: "Obuna",
    section: "Obuna",
    location: null,
    method: null,
    target_type: "Subscription",
    target_id: "sub-1",
    outcome: "success",
    changes: [{ field: "auto_renew", label: "Avtomatik yangilanish", before: true, after: false }],
    created_at: ago(60 * 3),
  },
  {
    id: "act-3",
    action: "order_status_change",
    title: "Buyurtma holati o'zgardi",
    title_uz: "Buyurtma holati o'zgardi",
    description_uz: "Buyurtma holati: Bajarilmoqda → Yakunlandi",
    detail: "Buyurtmalar",
    section: "Buyurtmalar",
    location: "/marketplace/orders/o-1/status",
    method: "POST",
    target_type: "MarketplaceOrder",
    target_id: "o-1",
    outcome: "success",
    changes: [{ field: "status", label: "Holat", before: "in_progress", after: "completed" }],
    created_at: ago(60 * 27),
  },
  {
    id: "act-4",
    action: "profile_updated",
    title: "Profil yangilandi",
    title_uz: "Profil yangilandi",
    description_uz: "",
    detail: "",
    section: "Profil",
    location: null,
    method: null,
    target_type: null,
    target_id: null,
    outcome: "success",
    changes: [],
    created_at: ago(60 * 24 * 12),
  },
];

export const activityPage = (items: readonly unknown[] = ACTIVITY, hasMore = false, offset = 0, limit = 50) => ({ items, has_more: hasMore, offset, limit });
