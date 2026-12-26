import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";

// TEZKOR_HIMOYA_ACCOUNT_SETTINGS_FRONTEND_MOBILE_2026_12_01.md (backend
// 5994fcb) on the web: Standart/Premium, active devices, login history, the
// activity journal and self-service account deletion. ACC_SHOTS=<dir> also
// saves light and dark screenshots.

const NOW = "2026-12-01T10:00:00Z";
const SESSIONS = [
  { id: "s-cur", device_name: "Chrome · macOS", device_label: "Chrome · macOS", ip: "203.0.113.10", status: "active", is_current: true, session_count: 3, identity_source: "device", last_used_at: NOW },
  { id: "s-ios", device_name: "iPhone 15 Pro", device_label: "iPhone 15 Pro", ip: "198.51.100.7", status: "active", is_current: false, session_count: 1, identity_source: "device", last_used_at: "2026-11-30T18:20:00Z" },
  { id: "s-old", device_label: "Tezkor Himoya Android", ip: "192.0.2.44", status: "active", is_current: false, session_count: 1, identity_source: "session_family", last_used_at: "2026-11-20T09:05:00Z" },
];
const LOGINS = [
  { id: "l1", type: "login", title: "Kirish", status: "success", device_name: "Chrome · macOS", ip: "203.0.113.10", authentication_method: "password", created_at: NOW },
  { id: "l2", type: "login_failed", status: "failed", title: "Kirish amalga oshmadi", device_name: "iPhone 15 Pro", ip: "198.51.100.7", authentication_method: "password", created_at: "2026-11-30T18:19:00Z" },
  { id: "l3", type: "login", title: "Kirish", status: "success", device_name: "iPhone 15 Pro", ip: "198.51.100.7", authentication_method: "password_2fa", created_at: "2026-11-30T18:20:00Z" },
];
const ACT1 = {
  items: [
    { id: "a1", action: "personal_update", title: "Ma'lumot o'zgartirildi", title_uz: "Ma'lumot o'zgartirildi", description_uz: "Ma'lumot o'zgartirildi: Hudud, Ism", section: "Profil", method: "PATCH", outcome: "success", changes: [{ field: "region", label: "Hudud", before: "Toshkent shahri", after: "Samarqand viloyati" }, { field: "name", label: "Ism", before: "Test", after: "Test Mijoz" }], created_at: NOW },
    { id: "a2", action: "notification_settings_update", title: "Bildirishnomalar o'zgartirildi", title_uz: "Bildirishnomalar o'zgartirildi", section: "Sozlamalar", outcome: "success", changes: [{ field: "sms", label: "SMS xabarlar", before: true, after: false }], created_at: "2026-11-30T12:00:00Z" },
  ],
  has_more: true,
  offset: 0,
  limit: 50,
};
const ACT2 = { items: [{ id: "a3", action: "two_factor_enabled", title: "2FA yoqildi", title_uz: "2FA yoqildi", section: "Xavfsizlik", outcome: "success", created_at: "2026-11-28T08:00:00Z" }], has_more: false, offset: 2, limit: 50 };

const ME = { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone } };
const AUDIT: Routes = {
  ...ME,
  "/auth/sessions": SESSIONS,
  "/auth/login-history": LOGINS,
  "/users/me/activity": (_b: unknown, url: URL) => (url.searchParams.get("offset") === "0" ? ACT1 : ACT2),
};

async function shot(page: Page, name: string, sel?: string) {
  const dir = process.env.ACC_SHOTS;
  if (!dir) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.evaluate((th) => document.documentElement.setAttribute("data-theme", th), theme);
    await page.waitForTimeout(250);
    const target = sel ? page.locator(sel).first() : page;
    await target.screenshot({ path: `${dir}/${name}-${theme}.png`, animations: "disabled" });
  }
}

test("devices, login history and the activity journal read the 2026-12-01 contract", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, AUDIT));
  await page.goto("/uz/portal/client/profile?tab=security");

  const devices = page.locator('[data-ai-id="profile.sessions"]');
  await expect(devices).toContainText("Faol qurilmalar", { timeout: 30000 });
  await expect(devices).toContainText("iPhone 15 Pro");
  await expect(devices).toContainText("Shu qurilma");
  await expect(devices).toContainText("eski kirish");
  await expect(devices).toContainText("IP 198.51.100.7");
  await expect(devices.locator(".pf-row")).toHaveCount(3);
  await shot(page, "devices", '[data-ai-id="profile.sessions"]');

  const logins = page.locator('[data-ai-id="profile.login-history"]');
  await expect(logins).toContainText("Kirish tarixi");
  await expect(logins).toContainText("Kirish amalga oshmadi");
  await expect(logins.locator(".aud-tag--bad")).toHaveCount(1);
  await expect(logins).toContainText("parol va 2FA kod bilan");
  await expect(logins).not.toContainText("Xavfsizlik hodisalari");
  await shot(page, "login-history", '[data-ai-id="profile.login-history"]');

  const journal = page.locator('[data-ai-target="profile:account-audit"]');
  await expect(journal).toContainText("Faoliyat jurnali");
  await journal.getByText("2 ta o'zgarish").click();
  const chg = journal.locator(".aud-chg[open]");
  await expect(chg).toContainText("Hudud");
  await expect(chg).toContainText("Toshkent shahri");
  await expect(chg).toContainText("Samarqand viloyati");
  await journal.getByText("1 ta o'zgarish").click();
  await expect(journal.locator(".aud-chg[open]").nth(1)).toContainText("Yo'q");
  await shot(page, "activity", '[data-ai-target="profile:account-audit"]');
  await journal.getByRole("button", { name: "Yana yuklash" }).click();
  await expect(journal).toContainText("2FA yoqildi");
  await expect(journal.getByRole("button", { name: "Yana yuklash" })).toHaveCount(0);
});

test("deletion is refused with the blockers the server names", async ({ page }) => {
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...ME,
      "POST /users/me/deletion-request/otp": { status: 409, json: { detail: { code: "account_deletion_blocked", message: "blocked", blockers: ["active_orders", { code: "auto_renew_enabled" }] } } },
    }),
  );
  await page.goto("/uz/portal/client/profile?tab=security");
  await page.locator(".accdata").getByRole("button", { name: "Hisobni o'chirish" }).click({ timeout: 30000 });
  const dlg = page.getByRole("dialog", { name: "Hisobni o'chirish" });
  await expect(dlg).toContainText("3 kun (72 soat)");
  await shot(page, "delete-intro", '[role="dialog"][aria-labelledby]');
  await dlg.getByRole("button", { name: "Kod yuborish" }).click();
  await expect(dlg).toContainText("Hisobni hozir o'chirib bo'lmaydi");
  await expect(dlg).toContainText("Faol buyurtmalar bor");
  await expect(dlg).toContainText("avtomatik yangilanishi yoqilgan");
  await shot(page, "delete-blocked", '[role="dialog"][aria-labelledby]');
  expect(mock.count("POST", /\/users\/me\/deletion-request$/)).toBe(0);
});

test("deletion needs the code and an explicit consent, then shows the server's deadline", async ({ page }) => {
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...ME,
      "POST /users/me/deletion-request/otp": { status: 202, json: { verification_id: "otp-del", expires_in_seconds: 120, delivery_method: "sms", consent_required: true, cancellation_window_hours: 72 } },
      "POST /users/me/deletion-request": { status: 201, json: { status: "pending", requested: true, scheduled_for: "2026-12-04T10:00:00Z", cancellation_window_hours: 72, notice: "Hisobingizni o'chirish so'rovi tasdiqlangach, uni 3 kun ichida bekor qilishingiz mumkin." } },
      "POST /auth/logout": {},
    }),
  );
  await page.goto("/uz/portal/client/profile?tab=security");
  await page.locator(".accdata").getByRole("button", { name: "Hisobni o'chirish" }).click({ timeout: 30000 });
  const dlg = page.getByRole("dialog", { name: "Hisobni o'chirish" });
  await dlg.getByRole("button", { name: "Kod yuborish" }).click();
  await expect(dlg).toContainText("Kod SMS orqali yuborildi");
  const submit = dlg.getByRole("button", { name: "Hisobni o'chirish" });
  await expect(submit).toBeDisabled();
  await dlg.getByLabel("Tasdiqlash kodi").fill("123456");
  // The consent is never ticked for the user.
  await expect(submit).toBeDisabled();
  await dlg.getByText("butunlay o'chirilishiga roziman").click();
  await expect(submit).toBeEnabled();
  await shot(page, "delete-code", '[role="dialog"][aria-labelledby]');
  await submit.click();
  await expect(page).toHaveURL(/\/uz\/account\/deletion$/);
  await expect(page.locator(".adel-page")).toContainText("So'rov qabul qilindi");
  await expect(page.locator(".adel__when")).toContainText("2026");
  await expect(page.locator(".adel-page")).toContainText("barcha qurilmalardan chiqdingiz");
  const sent = mock.calls.find((c) => c.method === "POST" && c.path === "/users/me/deletion-request");
  expect(sent?.body).toEqual({ verification_id: "otp-del", code: "123456", consent: true });
  expect(await page.evaluate(() => localStorage.getItem("lexgo_token"))).toBeNull();
  await shot(page, "delete-done");
});

test("a pending account lands on the status screen and can cancel", async ({ page }) => {
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "/clients/me": { status: 403, json: { detail: { code: "account_deletion_pending", message: "pending" } } },
      "/users/me/deletion-request": { status: "pending", requested: true, scheduled_for: "2026-12-04T10:00:00Z", cancellation_window_hours: 72, notice: "" },
      "DELETE /users/me/deletion-request": { status: 200, json: {} },
      "POST /auth/logout": {},
    }),
  );
  await page.goto("/uz/portal/client/profile");
  await expect(page).toHaveURL(/\/uz\/account\/deletion$/, { timeout: 30000 });
  const card = page.locator(".adel-page");
  await expect(card).toContainText("Hisob o'chirilishi kutilmoqda");
  await expect(page.locator(".adel__when")).toContainText("2026");
  await shot(page, "delete-pending");
  await card.getByRole("button", { name: "O'chirishni bekor qilish" }).click();
  await expect(card).toContainText("So'rov bekor qilindi");
  expect(mock.count("DELETE", /\/users\/me\/deletion-request$/)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("lexgo_token"))).toBeNull();
});

test("sign-in sends this browser's device id, label and platform", async ({ page }) => {
  const mock = await mockBackend(page, {
    "POST /auth/login": { access_token: "t1", refresh_token: "r1", user: { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone, role: "client" } },
    "/auth/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone, role: "client", roles: ["client"], permissions: [] },
  });
  await page.goto("/uz/login");
  const phone = page.getByRole("textbox", { name: "Telefon" });
  await expect(phone).toBeEditable({ timeout: 30000 });
  // Digits typed before the page is alive are dropped: a slow machine tries again.
  await expect(async () => {
    await phone.fill("");
    await phone.pressSequentially("901112233");
    await expect(phone).toHaveValue(/90 111 22 33/, { timeout: 1500 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("textbox", { name: "Parol" }).fill("secret-pass-1");
  await page.getByRole("button", { name: "Davom etish" }).click();
  await expect.poll(() => mock.count("POST", /\/auth\/login$/), { timeout: 30000 }).toBe(1);
  const body = mock.calls.find((c) => c.path === "/auth/login")?.body as Record<string, string>;
  const stored = await page.evaluate(() => localStorage.getItem("lexgo_device_id"));
  expect(stored).toBeTruthy();
  expect(body).toMatchObject({ device_id: stored, platform: "web" });
  expect(body.device_label).toMatch(/Chrome/);
});

test("tariffs: only Standart and Premium, named by the API", async ({ page }) => {
  const STD = { id: "p-std", slug: "tezkor-himoya-ai-lite", name: "Standart", price: 49000, monthly_price: 49000, is_active: true, audiences: ["client"], entitlements: { ai_requests: 300 } };
  const PREM = { id: "p-prem", slug: "tezkor-himoya-ai-pro", name: "Premium", price: 99000, monthly_price: 99000, is_active: true, audiences: ["client"], entitlements: { ai_requests: 1000 } };
  const OLD_FREE = { id: "p-free", slug: "lexgo-ai-free", name: "LexGo.AI Free", price: 0, monthly_price: 0, is_active: true, audiences: ["client"] };
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "/subscription-plans": [OLD_FREE, STD, PREM],
      "/subscription-plans/[^/]+/quote": (_b: unknown, url: URL) => ({ billing_period: url.searchParams.get("billing_period") ?? "monthly", currency: "UZS", months: 1, base_amount: url.pathname.includes("p-prem") ? 99000 : 49000, discount_amount: 0, amount: url.pathname.includes("p-prem") ? 99000 : 49000 }),
    }),
  );
  await page.goto("/uz/portal/client/subscription");
  const grid = page.locator('[data-ai-id="pricing.ai-plans"]');
  await expect(grid.locator('[data-ai-id="pricing.plan.tezkor-himoya-ai-lite"]')).toContainText("Standart", { timeout: 30000 });
  await expect(grid.locator('[data-ai-id="pricing.plan.tezkor-himoya-ai-pro"]')).toContainText("Premium");
  await expect(grid).not.toContainText(/\b(Free|Lite|Pro)\b/);
  await expect(page.locator('[data-ai-id="pricing.plan.tezkor-himoya-ai-free"]')).toHaveCount(0);
  await shot(page, "plans", '[data-ai-id="pricing.ai-plans"]');
});
