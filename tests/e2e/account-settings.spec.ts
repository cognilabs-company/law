import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ACTIVITY, CATALOG, LOGIN_HISTORY, SESSIONS, activityPage } from "./fixtures/accountSettings";

// TEZKOR_HIMOYA_ACCOUNT_SETTINGS_FRONTEND_MOBILE 2026-11-28 against a mocked
// backend: §1 Standart / Premium from the catalog, §2 one device id on every
// sign-in and the grouped device list with revoke, §3 login history, §4 the
// activity journal, §5 deletion errors and the deadline. Every write is mocked.

const ME = { "/clients/me": { id: "u-client", name: CLIENT.name, phone: CLIENT.phone } };
const storedSession = (page: Page) => page.evaluate(() => localStorage.getItem("lexgo_session"));
async function asStatus(page: Page, accountStatus: string) {
  await page.addInitScript((st) => {
    const raw = localStorage.getItem("lexgo_session");
    if (raw) localStorage.setItem("lexgo_session", JSON.stringify({ ...JSON.parse(raw), accountStatus: st }));
  }, accountStatus);
}

test("§1 the client's plans are Standart and Premium with the API's prices", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, { ...ME, "/subscription-plans": CATALOG }));
  await page.goto("/uz/portal/client/subscription");
  const grid = page.locator('[data-ai-id="pricing.ai-plans"]');
  await expect(grid).toBeVisible();
  const cards = grid.locator('[data-ai-target^="plan:"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText("Standart");
  await expect(cards.nth(0)).toContainText("49 000");
  await expect(cards.nth(0)).toContainText("Oyiga 300 ta AI so'rovi");
  await expect(cards.nth(1)).toContainText("Premium");
  await expect(cards.nth(1)).toContainText("99 000");
  await expect(cards.nth(1)).toContainText("Tavsiya etiladi");
  await expect(page.locator(".plx-main")).not.toContainText(/\b(Free|Lite|Pro)\b/);
  await expect(grid).not.toContainText("Shaxsiy advokat");
});

test("§2 every sign-in sends the same browser device id, label and platform", async ({ page }) => {
  const user = { id: "u-client", name: CLIENT.name, phone: CLIENT.phone, role: "client", roles: ["client"] };
  let logins = 0;
  const mock = await mockBackend(page, {
    ...ME,
    "/auth/me": user,
    "POST /auth/login": () =>
      ++logins === 1
        ? { status: 428, json: { detail: { two_factor_required: true, verification_id: "ver-2fa", method: "sms", expires_in_seconds: 120 } } }
        : { access_token: "tok-2", refresh_token: "ref-2", user },
    "POST /auth/login/2fa": { access_token: "tok-1", refresh_token: "ref-1", user },
  });
  const signInOnce = async () => {
    await page.goto("/uz/login");
    await page.waitForLoadState("networkidle");
    // Typed only once the form is live (a fill before hydration is lost).
    await expect(async () => {
      await page.locator("#l-phone").fill("901234567");
      await page.locator("#l-pw").fill("Parol-12345");
      await expect(page.locator("#l-phone")).toHaveValue(/90/, { timeout: 1000 });
      await expect(page.locator("#l-pw")).toHaveValue("Parol-12345", { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await page.locator("form button[type=submit]").first().click();
  };
  await signInOnce();
  await page.locator("#l-2fa").fill("123456");
  await page.locator("form button[type=submit]").first().click();
  await expect.poll(() => mock.count("POST", /^\/auth\/login\/2fa$/)).toBe(1);
  await expect.poll(() => storedSession(page)).not.toBeNull();
  const id = await page.evaluate(() => localStorage.getItem("lexgo_device_id"));
  expect(id).toMatch(/^[\w-]{16,}$/);
  // Signed out, then in again: the same id, never a new one.
  await page.evaluate(() => {
    localStorage.removeItem("lexgo_session");
    localStorage.removeItem("lexgo_token");
  });
  await signInOnce();
  await expect.poll(() => mock.count("POST", /^\/auth\/login$/)).toBe(2);
  const bodies = mock.calls.filter((c) => c.method === "POST" && /^\/auth\/login(\/2fa)?$/.test(c.path)).map((c) => c.body as Record<string, unknown>);
  expect(bodies).toHaveLength(3);
  for (const b of bodies) expect(b).toMatchObject({ device_id: id, platform: "web", device_label: expect.any(String) });
  expect(bodies[1]).toMatchObject({ verification_id: "ver-2fa", code: "123456" });
});

test("§2 devices: one row per device, the current one marked, revoking another keeps this one", async ({ page }) => {
  let list = SESSIONS;
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...ME,
      "/auth/sessions": () => list,
      "DELETE /auth/sessions/sess-iphone": () => ((list = SESSIONS.filter((s) => s.id !== "sess-iphone")), { status: 204, json: null }),
    }),
  );
  await page.goto("/uz/portal/client/profile?tab=security");
  const panel = page.locator('[data-ai-target="profile:sessions"]');
  await expect(panel.locator(".ppanel__t")).toContainText("Faol qurilmalar");
  const rows = panel.locator(".acs-dev");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Chrome · macOS");
  await expect(rows.nth(0)).toContainText("Joriy qurilma");
  await expect(rows.nth(0)).toContainText("Oxirgi faollik:");
  await expect(rows.nth(0).locator(".acs-dev__ip")).toHaveText("IP 203.0.113.10");
  await expect(rows.nth(1)).toContainText("Mening iPhone'im");
  await expect(rows.nth(1)).not.toContainText("Joriy qurilma");
  await rows.nth(1).getByRole("button", { name: "Chiqarish" }).click();
  await page.getByRole("dialog", { name: "«Mening iPhone'im» qurilmasidan chiqilsinmi?" }).getByRole("button", { name: "Ha, chiqarish" }).click();
  await expect(rows).toHaveCount(2);
  expect(mock.count("DELETE", /^\/auth\/sessions\//)).toBe(1);
  expect(await storedSession(page)).not.toBeNull();
});

test("§2 revoking the current device signs this browser out", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...ME, "/auth/sessions": SESSIONS, "DELETE /auth/sessions/sess-web": { status: 204, json: null } }));
  await page.goto("/uz/portal/client/profile?tab=security");
  const row = page.locator(".acs-dev").first();
  await row.getByRole("button", { name: "Chiqarish" }).click();
  await page.getByRole("dialog", { name: "Shu qurilmadan chiqasizmi?" }).getByRole("button", { name: "Ha, chiqarish" }).click();
  await expect(page).toHaveURL(/\/uz\/login/);
  expect(await storedSession(page)).toBeNull();
  expect(mock.count("DELETE", /^\/auth\/sessions\/sess-web$/)).toBe(1);
  // Nothing went out to /auth/logout under the revoked token.
  expect(mock.count("POST", /^\/auth\/logout$/)).toBe(0);
});

test("§3 login history reads like a history, in the reader's language", async ({ page }) => {
  const withRaw = LOGIN_HISTORY.map((e) => ({ ...e, token_family: "fam-secret-1", payload: { refresh_jti: "jti-secret" } }));
  await mockBackend(page, await signIn(page, CLIENT, { ...ME, "/auth/sessions": SESSIONS, "/auth/login-history": withRaw }));
  await page.goto("/ru/portal/client/profile?tab=security");
  const panel = page.locator('[data-ai-target="profile:security-events"]');
  await expect(panel.locator(".ppanel__t")).toContainText("История входов");
  const rows = panel.locator(".acs-login");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Вход выполнен");
  await expect(rows.nth(0)).toContainText("Chrome · macOS");
  await expect(rows.nth(0)).toContainText("Пароль");
  await expect(rows.nth(1)).toContainText("Вход не выполнен");
  await expect(rows.nth(1).locator(".acs-st--err")).toHaveText("Не выполнен");
  await expect(rows.nth(3)).toContainText("Двухэтапная проверка");
  await expect(panel).not.toContainText(/secret|jti|login_failed|IP .*изменил/);
});

test("§3 an older backend's security-events answer is shown the same way", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, { ...ME, "/auth/sessions": SESSIONS, "/auth/security-events": { items: LOGIN_HISTORY.slice(0, 2) } }));
  await page.goto("/uz/portal/client/profile?tab=security");
  const panel = page.locator('[data-ai-target="profile:security-events"]');
  await expect(panel.locator(".ppanel__t")).toContainText("Kirish tarixi");
  await expect(panel.locator(".acs-login")).toHaveCount(2);
  await expect(panel.locator(".acs-login").nth(1)).toContainText("Kirish amalga oshmadi");
});

test("§4 the journal: day, time, section, action and Before/After, then the next page", async ({ page }) => {
  const offsets: string[] = [];
  const extra = { ...ACTIVITY[0], id: "act-9", title: "Kasbiy profil yangilandi", title_uz: "Kasbiy profil yangilandi", section: "Kasbiy profil", changes: [{ field: "region", label: "Hudud", before: "Toshkent", after: "Samarqand" }], created_at: "2026-10-01T09:00:00Z" };
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...ME,
      "/auth/sessions": SESSIONS,
      "/users/me/activity": (_b: unknown, url: URL) => {
        offsets.push(`${url.searchParams.get("limit")}/${url.searchParams.get("offset")}`);
        return url.searchParams.get("offset") === "0" ? activityPage(ACTIVITY, true) : activityPage([extra], false, 50);
      },
    }),
  );
  await page.goto("/uz/portal/client/profile?tab=security");
  const panel = page.locator('[data-ai-target="profile:account-audit"]');
  const items = panel.locator(".ajr__item");
  await expect(items).toHaveCount(4);
  await expect(panel.locator(".ajr__dayh").first()).toHaveText("Bugun");
  const first = items.first();
  await expect(first.locator(".ajr__time")).toHaveText(/^\d{2}:\d{2}$/);
  await expect(first.locator(".ajr__sec")).toHaveText("Shaxsiy ma'lumotlar");
  await expect(first.locator(".ajr__title")).toHaveText("Ma'lumot o'zgartirildi");
  await first.getByRole("button", { name: "4 ta maydon o'zgardi" }).click();
  const rows = first.locator(".ajr__row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Ism");
  await expect(rows.nth(0).locator(".ajr__was")).toContainText("Malika");
  await expect(rows.nth(0).locator(".ajr__now")).toContainText("Malika Namunova");
  await expect(rows.nth(1).locator(".ajr__was span")).toHaveText("—");
  await expect(rows.nth(2).locator(".ajr__was span")).toHaveText("Ha");
  await expect(rows.nth(2).locator(".ajr__now span")).toHaveText("Yo'q");
  await expect(rows.nth(3).locator(".ajr__now span")).toHaveText("uz, ru");
  // An entry without structured changes stays readable; no API path anywhere.
  await expect(items.nth(3).locator(".ajr__more")).toHaveCount(0);
  await expect(panel).not.toContainText(/\/clients\/me|PATCH|\{|\}/);
  await panel.getByRole("button", { name: "Yana yuklash" }).click();
  await expect(items).toHaveCount(5);
  await expect(panel.getByRole("button", { name: "Yana yuklash" })).toHaveCount(0);
  expect(offsets.filter((o) => o !== "50/0")).toEqual(["50/50"]);
  // Only the user's own journal: no admin audit endpoint is asked.
  expect(mock.calls.filter((c) => /^\/admin\//.test(c.path))).toEqual([]);
});

const OTP_OK = { status: 202, json: { verification_id: "ver-del-1", expires_in_seconds: 120, delivery_method: "sms", consent_required: true, cancellation_window_hours: 72 } };

test("§5 a wrong or expired code is said in words and nothing is scheduled", async ({ page }) => {
  let n = 0;
  const routes: Routes = {
    ...ME,
    "POST /users/me/deletion-request/otp": OTP_OK,
    "POST /users/me/deletion-request": () =>
      ++n === 1 ? { status: 400, json: { detail: { code: "otp_invalid" } } } : { status: 400, json: { detail: { code: "otp_expired_or_blocked" } } },
  };
  const mock = await mockBackend(page, await signIn(page, CLIENT, routes));
  await page.goto("/uz/portal/client/profile?tab=security");
  await page.locator('[data-ai-id="profile.account-data.delete"]').click();
  const dlg = page.getByRole("dialog", { name: "Hisobni yopish" });
  await dlg.getByRole("button", { name: "Tasdiqlash kodini yuborish" }).click();
  await expect(dlg).toContainText("SMS orqali yuborildi");
  await dlg.locator(".cslots__input").fill("111111");
  await dlg.getByText("Hisobim o'chirilishiga roziman").click();
  await dlg.getByRole("button", { name: "O'chirishni tasdiqlash" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("Kod noto'g'ri. Qayta tekshirib kiriting.");
  await dlg.locator(".cslots__input").fill("222222");
  await dlg.getByRole("button", { name: "O'chirishni tasdiqlash" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("Kodning muddati tugagan yoki urinishlar tugadi. Yangi kod oling.");
  await expect(dlg).not.toContainText(/otp_|account_deletion/);
  expect(mock.calls.filter((c) => c.path === "/users/me/deletion-request").map((c) => (c.body as { consent: boolean }).consent)).toEqual([true, true]);
  expect(await storedSession(page)).not.toBeNull();
});

test("§5 after the deadline the closure screen no longer offers cancelling", async ({ page }) => {
  const routes = await signIn(page, CLIENT, { "/users/me/deletion-request": { id: "req-1", status: "pending", requested_at: "2026-11-20T10:00:00Z", scheduled_for: "2026-11-23T10:00:00+00:00", blockers: [] } });
  await asStatus(page, "deletion_pending");
  const mock = await mockBackend(page, routes);
  await page.goto("/uz/portal/client");
  await expect(page.getByRole("heading", { name: "Hisobingiz yopilish arafasida" })).toBeVisible();
  await expect(page.locator(".aclose")).toContainText("Bekor qilish muddati tugagan");
  await expect(page.getByRole("button", { name: "Yopishni bekor qilish" })).toHaveCount(0);
  expect(mock.count("DELETE", /deletion-request/)).toBe(0);
});

test("§5 a cancel the server refuses as too late says so and hides the button", async ({ page }) => {
  const routes = await signIn(page, CLIENT, {
    "/users/me/deletion-request": { id: "req-1", status: "pending", requested_at: "2026-11-30T10:00:00Z", scheduled_for: "2099-01-01T10:00:00+00:00", blockers: [] },
    "DELETE /users/me/deletion-request": { status: 409, json: { detail: { code: "account_deletion_cancellation_expired" } } },
  });
  await asStatus(page, "deletion_pending");
  await mockBackend(page, routes);
  await page.goto("/ru/portal/client");
  await page.getByRole("button", { name: "Отменить закрытие" }).click();
  await page.getByRole("dialog", { name: "Отменить закрытие аккаунта?" }).getByRole("button", { name: "Да, отменить" }).click();
  await expect(page.locator(".aclose").getByRole("alert")).toHaveText("Срок отмены истёк. Запрос больше нельзя отменить.");
  await expect(page.getByRole("button", { name: "Отменить закрытие" })).toHaveCount(0);
  expect(await storedSession(page)).not.toBeNull();
});
