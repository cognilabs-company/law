import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Routes } from "./mock";

// TEZKOR_HIMOYA_ACCOUNT_CLOSURE_AVAILABILITY_FRONTEND_MOBILE 2026-11-27.
// §1 closing the account from the profile (notice, confirmation, blockers,
// renewal off, sign-out), the closure-only screen while it waits and its
// cancel; §2 the client's situation apart from the note; §3 24/7 and the
// 1–30 minute response deadlines. Every write is mocked.

const REQ = { id: "req-1", requested: true, status: "pending", created_at: "2026-11-27T10:00:00Z", requested_at: "2026-11-27T10:00:00Z", scheduled_for: "2026-12-27T10:00:00+00:00", blockers: [] };
// 2026-11-28 §5: the request needs a deletion code first.
const OTP = { "POST /users/me/deletion-request/otp": { status: 202, json: { verification_id: "ver-del-1", expires_in_seconds: 120, delivery_method: "sms", consent_required: true, cancellation_window_hours: 72 } } };
const CLIENT_ME = { "/clients/me": { id: "u-client", name: CLIENT.name, phone: CLIENT.phone } };

// After signIn (its init script writes the session on every load).
async function asStatus(page: Page, accountStatus: string) {
  await page.addInitScript((st) => {
    const raw = localStorage.getItem("lexgo_session");
    if (raw) localStorage.setItem("lexgo_session", JSON.stringify({ ...JSON.parse(raw), accountStatus: st }));
  }, accountStatus);
}
const ADV_PROFILE = { "/lawyers/me": { user_id: "u-adv", name: "Test Advokat", seller_type: "advokat", region: "tashkent" } };

const storedSession = (page: Page) => page.evaluate(() => localStorage.getItem("lexgo_session"));

test("client: closing asks for a code and consent, then signs out and shows the server's date", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...CLIENT_ME, ...OTP, "POST /users/me/deletion-request": { status: 201, json: REQ } }));
  await page.goto("/uz/portal/client/profile?tab=security");
  const card = page.locator(".accdata");
  await card.getByRole("button", { name: "Hisobni yopish" }).click();
  const dlg = page.getByRole("dialog", { name: "Hisobni yopish" });
  await expect(dlg).toContainText("Bu so'rov hech qanday pulni avtomatik qaytarmaydi.");
  await expect(dlg).toContainText("uni 3 kun ichida bekor qilishingiz mumkin");
  await expect(dlg.getByRole("link", { name: "Maxfiylik siyosati" })).toHaveAttribute("href", "/uz/legal/privacy");
  await dlg.getByLabel("Sababi (ixtiyoriy)").fill("Endi kerak emas");
  await dlg.getByRole("button", { name: "Tasdiqlash kodini yuborish" }).click();
  const submit = dlg.getByRole("button", { name: "O'chirishni tasdiqlash" });
  await expect(submit).toBeDisabled();
  await dlg.locator(".cslots__input").fill("123456");
  await expect(submit).toBeDisabled();
  await dlg.getByText("Hisobim o'chirilishiga roziman").click();
  await submit.click();
  await expect(page.getByRole("heading", { name: "So'rovingiz qabul qilindi" })).toBeVisible();
  await expect(page.locator(".aclose")).toContainText("27 Dek 2026");
  expect(mock.calls.find((c) => c.method === "POST" && c.path === "/users/me/deletion-request")?.body).toEqual({ verification_id: "ver-del-1", code: "123456", consent: true, reason: "Endi kerak emas" });
  expect(await storedSession(page)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("lexgo_token"))).toBeNull();
  // Nothing more goes out under the revoked token.
  const after = mock.calls.length;
  await page.waitForTimeout(1500);
  expect(mock.calls.slice(after).filter((c) => c.headers.authorization)).toEqual([]);
  await page.getByRole("button", { name: "Kirish sahifasiga" }).click();
  await expect(page).toHaveURL(/\/uz\/login/);
});

test("client: a 409 lists every blocker, renewal is turned off separately, nothing looks sent", async ({ page }) => {
  const blocked = {
    status: 409,
    json: {
      detail: {
        code: "account_deletion_blocked",
        blockers: [
          { kind: "active_order", id: "o1", title: "Oilaviy nizo bo'yicha maslahat" },
          { kind: "active_subscription", id: "s1", title: "Pro obuna", ends_at: "2026-12-20T10:00:00+00:00", auto_renew: true },
          { kind: "open_payment", id: "p1", title: "To'lov" },
        ],
        renewal_settings_url: "/users/me/deletion-request/auto-renew",
      },
    },
  };
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...CLIENT_ME, "POST /users/me/deletion-request/otp": blocked, "POST /users/me/deletion-request/auto-renew": { auto_renew: false, updated: 1 } }));
  await page.goto("/ru/portal/client/profile?tab=security");
  await page.locator(".accdata").getByRole("button", { name: "Закрыть аккаунт" }).click();
  const dlg = page.locator('[role="dialog"][data-ai-id="profile.account-closure"]');
  await dlg.getByRole("button", { name: "Отправить код подтверждения" }).click();
  await expect(dlg.getByRole("heading", { name: "Пока закрыть аккаунт нельзя" })).toBeVisible();
  const list = dlg.locator(".aclose__list li");
  await expect(list).toHaveCount(3);
  await expect(list.nth(0)).toContainText("Активный заказ");
  await expect(list.nth(1)).toContainText("Активная подписка");
  await expect(list.nth(1)).toContainText("Автопродление включено");
  await expect(list.nth(2)).toContainText("Незавершённый платёж");
  await dlg.getByRole("button", { name: "Отключить автопродление" }).click();
  await page.getByRole("dialog", { name: "Отключить автопродление?" }).getByRole("button", { name: "Да, отключить" }).click();
  await expect(dlg.getByRole("button", { name: "Отключить автопродление" })).toHaveCount(0);
  expect(mock.count("POST", /^\/users\/me\/deletion-request\/auto-renew$/)).toBe(1);
  // Still signed in, still the profile; no request was sent.
  expect(mock.count("POST", /^\/users\/me\/deletion-request$/)).toBe(0);
  expect(await storedSession(page)).not.toBeNull();
  await expect(page.getByRole("heading", { name: "Запрос принят" })).toHaveCount(0);
});

test("deletion_pending sign-in: only the closure status, cancel returns to sign-in", async ({ page }) => {
  const routes = await signIn(page, CLIENT, { "/users/me/deletion-request": REQ, "DELETE /users/me/deletion-request": { status: 204, json: null } });
  await asStatus(page, "deletion_pending");
  const mock = await mockBackend(page, routes);
  await page.goto("/uz/portal/client");
  await expect(page.getByRole("heading", { name: "Hisobingiz yopilish arafasida" })).toBeVisible();
  await expect(page.locator(".aclose")).toContainText("27 Dek 2026");
  // The normal app is not mounted.
  await expect(page.locator(".portal, .psb, nav.bar")).toHaveCount(0);
  expect(mock.calls.filter((c) => c.path !== "/users/me/deletion-request").map((c) => c.path)).toEqual([]);
  await page.getByRole("button", { name: "Yopishni bekor qilish" }).click();
  await page.getByRole("dialog", { name: "Hisobni yopish bekor qilinsinmi?" }).getByRole("button", { name: "Ha, bekor qilish" }).click();
  await expect(page.getByRole("heading", { name: "So'rov bekor qilindi" })).toBeVisible();
  expect(mock.count("DELETE", /^\/users\/me\/deletion-request$/)).toBe(1);
  expect(await storedSession(page)).toBeNull();
});

test("a 403 account_deletion_pending switches the app to the closure screen", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, { ...CLIENT_ME, "/marketplace/me/orders": { status: 403, json: { detail: { code: "account_deletion_pending" } } }, "/users/me/deletion-request": { ...REQ, status: "processing", blockers: [{ kind: "financial_obligation", id: "f1", title: "Payout" }] } }));
  await page.goto("/en/portal/client");
  await expect(page.getByRole("heading", { name: "Your account is about to close" })).toBeVisible();
  await expect(page.locator(".aclose__list li")).toContainText("Open settlement");
});

test("an advocate awaiting verification can also ask to close the account", async ({ page }) => {
  const routes = await signIn(page, ADVOCATE, { "/lawyers/me/cabinet": { account_status: "pending", limited_access: true, available_actions: {} } });
  await asStatus(page, "pending");
  await mockBackend(page, routes);
  await page.goto("/uz/portal/advocate/profile?tab=security");
  await expect(page.locator(".accdata").getByRole("button", { name: "Hisobni yopish" })).toBeVisible({ timeout: 30000 });
});

const AVAIL = { user_id: "u-adv", availability: { timezone: "Asia/Tashkent", always_available: false, weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, enabled: day < 5, start: "09:00", end: "18:00" })), exceptions: [{ date: "2026-12-08", enabled: false, start: "", end: "" }], response_deadlines_minutes: { manual: 30, auto: 30, sos: 5 } }, source: "custom" };

test("advocate hours: 24/7, deadlines 1–30 checked next to the field, exceptions kept", async ({ page }) => {
  let put: Record<string, unknown> | null = null;
  const routes: Routes = {
    "/lawyers/me/availability": AVAIL,
    "PUT /lawyers/me/availability": (b: unknown) => ((put = b as Record<string, unknown>), { ...AVAIL, availability: { ...AVAIL.availability, ...(b as object) } }),
    "PUT /lawyers/me": {},
    ...ADV_PROFILE,
  };
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, routes));
  await page.goto("/uz/portal/advocate/profile?tab=work");
  const panel = page.locator('[data-ai-target="profile:work-hours"]');
  await panel.getByRole("button", { name: "O'zgartirish" }).click();
  await panel.getByText("24/7 ishlayman").click();
  await expect(panel.getByText("Har kuni 00:00–24:00", { exact: false })).toBeVisible();
  await panel.locator("#spe-dl-manual").fill("45");
  await panel.getByRole("button", { name: "Saqlash" }).click();
  await expect(panel.locator("#spe-dl-manual-e")).toContainText("1–30");
  expect(mock.count("PUT", /^\/lawyers\/me\/availability$/)).toBe(0);
  await panel.locator("#spe-dl-manual").fill("20");
  await panel.locator("#spe-dl-auto").fill("20");
  await panel.getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => put).not.toBeNull();
  expect(put).toMatchObject({ always_available: true, response_deadlines_minutes: { manual: 20, auto: 20, sos: 5 }, exceptions: [{ date: "2026-12-08", enabled: false, start: "", end: "" }] });
});

test("advocate hours: the server's 422 for a deadline shows next to that field", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADVOCATE, {
    "/lawyers/me/availability": AVAIL,
    "PUT /lawyers/me/availability": { status: 422, json: { detail: { code: "availability_response_deadline_invalid", field: "response_deadlines_minutes.sos", minimum: 1, maximum: 30 } } },
    "PUT /lawyers/me": {},
    ...ADV_PROFILE,
  }));
  await page.goto("/ru/portal/advocate/profile?tab=work");
  const panel = page.locator('[data-ai-target="profile:work-hours"]');
  await panel.getByRole("button", { name: "Изменить" }).click();
  await panel.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel.locator("#spe-dl-sos-e")).toBeVisible();
  await expect(panel.locator("#spe-dl-manual-e")).toHaveCount(0);
});

test("clients: situation and note are separate on create, in the card and in the edit", async ({ page }) => {
  let created: Record<string, unknown> | null = null;
  let patched: Record<string, unknown> | null = null;
  const detail = { type: "manual", client: { id: "mc-1", name: "Aziz Rahimov", phone: "+998901234567", notes: "Keyingi hafta qo'ng'iroq qilish.", situation: "Ish beruvchi oylikni to'lamadi.", created_at: "2026-11-20T10:00:00Z" }, cases: [], orders: [], chats: [], payments: [], documents: [], timeline: [] };
  await mockBackend(page, await signIn(page, ADVOCATE, {
    "/lawyers/me/clients": { items: [{ id: "mc-1", name: "Aziz Rahimov", phone: "+998901234567" }] },
    "/lawyers/me/clients/mc-1": detail,
    "POST /lawyers/me/clients": (b: unknown) => ((created = b as Record<string, unknown>), { id: "mc-2" }),
    "PATCH /lawyers/me/clients/mc-1": (b: unknown) => ((patched = b as Record<string, unknown>), { id: "mc-1" }),
    "POST /conflicts/check": { status: "clear", matches: [] },
  }));
  await page.goto("/uz/portal/advocate/clients");
  await page.locator('[data-ai-id="advocate.clients.add"]').click();
  const add = page.locator('[data-ai-id="advocate.clients.add-modal"]');
  await add.locator("input[required]").first().fill("Dilshod Karimov");
  await add.getByLabel("Vaziyat").fill("Kvartira bo'yicha nizo, 2026-yil sentabr.");
  await add.getByLabel("Izoh").fill("Hujjatlarni so'rash");
  await add.getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => created).not.toBeNull();
  expect(created).toMatchObject({ name: "Dilshod Karimov", situation: "Kvartira bo'yicha nizo, 2026-yil sentabr.", notes: "Hujjatlarni so'rash" });

  await page.getByText("Aziz Rahimov").first().click();
  const det = page.locator('[data-ai-id="advocate.clients.detail-modal"]');
  await expect(det.locator('[data-ai-id="advocate.clients.detail-modal.situation"]')).toContainText("Ish beruvchi oylikni to'lamadi.");
  await expect(det.locator('[data-ai-id="advocate.clients.detail-modal.notes"]')).toContainText("Keyingi hafta qo'ng'iroq qilish.");
  await det.getByRole("button", { name: "Tahrirlash" }).click();
  await det.getByLabel("Vaziyat").fill("");
  await det.getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => patched).not.toBeNull();
  expect(patched).toEqual({ situation: "", notes: "Keyingi hafta qo'ng'iroq qilish." });
  await expect(det.locator('[data-ai-id="advocate.clients.detail-modal.situation"]')).toContainText("Vaziyat yozilmagan.");
});
