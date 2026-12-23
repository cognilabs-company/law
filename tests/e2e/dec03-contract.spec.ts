import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADVOCATE, CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADMIN_DETAIL_IMP, ADMIN_REVIEW, NOT_ELIGIBLE, SECURITY, SELLER_PROPOSALS } from "./fixtures/dec03";

// TEZKOR_HIMOYA_DEVICES_SECURITY_LOG_SERVICE_PROPOSALS_2026_12_03.md on the
// web: devices (§1), the security log (§2), seller service proposals (§3.1)
// and their staff review (§3.2), against a mocked backend.

const ME: Routes = { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone } };
const dialog = (page: Page) => page.locator(".amodal__c[role=dialog]").last();
const confirmBox = (page: Page) => page.locator('[role="alertdialog"], .amodal__c[role=dialog]').last();

async function openSecurity(page: Page, extra: Routes = {}) {
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...ME, ...SECURITY, ...extra }));
  await page.goto("/uz/portal/client/profile?tab=security");
  await expect(page.locator('[data-ai-id="profile.sessions"] .pf-row').first()).toBeVisible({ timeout: 30000 });
  return mock;
}

test("devices: one row per device, no IP, rename and sign out", async ({ page }) => {
  const mock = await openSecurity(page, {
    "PATCH /auth/devices/d-ios": (b: unknown) => ({ id: "d-ios", name: (b as { name: string }).name || "iPhone 15", auto_name: "iPhone 15", custom_name: (b as { name: string }).name || null, device_type: "phone", status: "active" }),
    "DELETE /auth/devices/d-ios": { signed_out: true, device_id: "d-ios", sessions_revoked: 2, is_current: false },
  });
  const panel = page.locator('[data-ai-id="profile.sessions"]');
  await expect(panel.locator(".pf-row")).toHaveCount(2);
  await expect(panel).toContainText("Shu qurilma");
  await expect(panel).toContainText("Ish telefoni");
  await expect(panel).toContainText("Telefon · iPhone 15 · iOS 18.1 · Ilova 2.4.0");
  await expect(panel).toContainText("Hozir faol");
  await expect(panel).not.toContainText(/IP\s/);
  // Signed-out devices only on request.
  await panel.getByText("Chiqarilgan qurilmalarni ham ko'rsatish").click();
  await expect(panel.locator(".pf-row")).toHaveCount(3);
  await expect(panel.locator(".pf-row.is-off")).toContainText("Chiqarilgan");
  expect(mock.calls.some((c) => c.path === "/auth/devices" && c.method === "GET")).toBe(true);

  // Rename through the row menu.
  const ios = panel.locator('[data-device="d-ios"]');
  await ios.getByRole("button", { name: /Qurilma amallari/ }).click();
  await page.getByRole("menuitem", { name: "Nomini o'zgartirish" }).click();
  await ios.locator(".secx-ren input").fill("Shaxsiy telefon");
  await ios.getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Shaxsiy telefon" });

  // Sign out: confirm, DELETE, the list reads again.
  await ios.getByRole("button", { name: "Chiqarish" }).click();
  await confirmBox(page).getByRole("button", { name: "Chiqarish" }).click();
  await expect.poll(() => mock.count("DELETE", /^\/auth\/devices\/d-ios$/)).toBe(1);
});

test("'Bu men emasman' signs the device out, then step-up and a new password replace the token", async ({ page }) => {
  let changes = 0;
  const mock = await openSecurity(page, {
    "POST /auth/devices/d-ios/not-me": { signed_out: true, device_id: "d-ios", sessions_revoked: 1, require_password_change: true, password_change_url: "/auth/password/change", message: "ok" },
    "POST /auth/password/change": () => {
      changes += 1;
      if (changes === 1) return { status: 428, json: { detail: { code: "step_up_required", message: "Tasdiqlash kerak" } } };
      return { changed: true, access_token: "fresh-token", token_type: "bearer", signed_out_devices: 2, require_new_access_token: true };
    },
    "POST /auth/step-up/start": { verification_id: "su-1", method: "sms", delivery_method: "sms", expires_in_seconds: 120 },
    "POST /auth/step-up/verify": { verified: true },
  });
  const ios = page.locator('[data-device="d-ios"]');
  await ios.getByRole("button", { name: /Qurilma amallari/ }).click();
  await page.getByRole("menuitem", { name: "Bu men emasman" }).click();
  await confirmBox(page).getByRole("button", { name: "Chiqarish" }).click();
  await expect.poll(() => mock.count("POST", /\/not-me$/)).toBe(1);

  const dlg = dialog(page);
  await expect(dlg).toContainText("Begona qurilma chiqarildi");
  await dlg.locator("#" + (await dlg.locator("input[autocomplete=current-password]").getAttribute("id"))).fill("old-pass-1");
  const fresh = dlg.locator("input[autocomplete=new-password]");
  await fresh.nth(0).fill("short");
  await fresh.nth(1).fill("short");
  await dlg.getByRole("button", { name: "Davom etish" }).click();
  await expect(dlg).toContainText("kamida 8 belgidan");
  await fresh.nth(0).fill("NewPass-2026");
  await fresh.nth(1).fill("NewPass-2026");
  await dlg.getByRole("button", { name: "Davom etish" }).click();

  // 428 → a code was sent; confirm it, and the change goes again by itself.
  await expect(dlg).toContainText("SMS orqali yuborildi");
  await dlg.locator(".cslots__input").pressSequentially("123456");
  await dlg.getByRole("button", { name: "Tasdiqlash" }).click();
  await expect.poll(() => changes).toBe(2);
  await expect(page.locator(".amodal__c[role=dialog]")).toHaveCount(0);
  expect(mock.calls.find((c) => c.path === "/auth/step-up/verify")?.body).toEqual({ verification_id: "su-1", code: "123456" });
  const sent = mock.calls.filter((c) => c.path === "/auth/password/change").pop()?.body as Record<string, unknown>;
  expect(sent).toMatchObject({ current_password: "old-pass-1", new_password: "NewPass-2026", sign_out_other_devices: true });
  expect(await page.evaluate(() => localStorage.getItem("lexgo_token"))).toBe("fresh-token");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("lexgo_session") || "{}").token)).toBe("fresh-token");
});

test("a wrong current password is said next to the field", async ({ page }) => {
  await openSecurity(page, { "POST /auth/password/change": { status: 400, json: { detail: { code: "current_password_invalid", message: "Joriy parol noto'g'ri" } } } });
  await page.locator('[data-ai-id="profile.password.open"]').click();
  const dlg = dialog(page);
  await dlg.locator("input[autocomplete=current-password]").fill("wrong-pass");
  await dlg.locator("input[autocomplete=new-password]").nth(0).fill("NewPass-2026");
  await dlg.locator("input[autocomplete=new-password]").nth(1).fill("NewPass-2026");
  await dlg.getByRole("button", { name: "Davom etish" }).click();
  await expect(dlg).toContainText("Joriy parol noto'g'ri");
});

test("security log: categories, statuses by colour", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/auth/security-log")) asked.push(new URL(r.url()).search);
  });
  await openSecurity(page);
  const log = page.locator('[data-ai-id="profile.login-history"]');
  await expect(log).toContainText("Kirish va xavfsizlik jurnali");
  await expect(log.locator(".secx-ev")).toHaveCount(5);
  await expect(log.locator(".secx-ev--failed")).toHaveCount(1);
  await expect(log.locator(".secx-ev--warning")).toContainText("Yangi qurilmadan kirildi");
  await expect(log).toContainText("Ish telefoni (Telefon)");
  await expect(log).not.toContainText("Xavfsizlik hodisalari");
  expect(asked[0]).toContain("limit=20");
  // Category → the server filters.
  await log.locator(".ppfilters").getByRole("button", { name: /Turi|Barchasi/ }).first().click();
  await page.getByRole("option", { name: "Shubhali" }).click();
  await expect(log.locator(".secx-ev")).toHaveCount(1);
  expect(asked.some((q) => q.includes("category=shubhali"))).toBe(true);
});

test("security log: 'Yana yuklash' asks the next page with an offset", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/auth/security-log")) asked.push(new URL(r.url()).search);
  });
  const row = (id: string, title: string) => ({ id, type: "login", category: "kirish", title, description: "", status: "muvaffaqiyatli", device: { name: "Chrome — macOS", type: "desktop" }, created_at: "2026-12-03T09:00:00Z" });
  await openSecurity(page, {
    "/auth/security-log": (_b: unknown, url: URL) =>
      url.searchParams.get("offset") === "0" ? { items: [row("a", "Birinchi kirish"), row("b", "Ikkinchi kirish")], has_more: true } : { items: [row("c", "Uchinchi kirish")], has_more: false },
  });
  const log = page.locator('[data-ai-id="profile.login-history"]');
  await expect(log.locator(".secx-ev")).toHaveCount(2);
  await log.getByRole("button", { name: "Yana yuklash" }).click();
  await expect(log.locator(".secx-ev")).toHaveCount(3);
  await expect(log).toContainText("Uchinchi kirish");
  await expect(log.getByRole("button", { name: "Yana yuklash" })).toHaveCount(0);
  expect(asked.some((q) => q.includes("offset=2"))).toBe(true);
});

test("before the deploy: sessions and login history still fill both panels", async ({ page }) => {
  await openSecurity(page, { "/auth/devices": { status: 404, json: { detail: "Not Found" } }, "/auth/security-log": { status: 404, json: { detail: "Not Found" } } });
  const panel = page.locator('[data-ai-id="profile.sessions"]');
  await expect(panel.locator(".pf-row")).toHaveCount(2);
  await expect(panel).toContainText("Ish telefoni");
  const log = page.locator('[data-ai-id="profile.login-history"]');
  await expect(log.locator(".secx-ev")).toHaveCount(3);
  await expect(log.locator(".secx-ev--failed")).toContainText("Kirish amalga oshmadi");
});

test("security log on Russian pages: titles by type, no Uzbek sentences", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, { ...ME, ...SECURITY }));
  await page.goto("/ru/portal/client/profile?tab=security");
  const log = page.locator('[data-ai-id="profile.login-history"]');
  await expect(log.locator(".secx-ev").first()).toBeVisible({ timeout: 30000 });
  await expect(log).toContainText("Вход с нового устройства");
  await expect(log).toContainText("Неудачная попытка входа");
  await expect(log).not.toContainText("qurilmasidan");
  await expect(page.locator('[data-ai-id="profile.sessions"]')).toContainText("Компьютер · Chrome · macOS");
  await expect(page.locator('[data-ai-id="profile.sessions"]')).not.toContainText("Hozir faol");
});

test("realtime: this device signed out elsewhere → signed out here", async ({ page }) => {
  const mock = await openSecurity(page);
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me"))).toBe(true);
  await page.waitForTimeout(1500);
  await mock.push({ event: "security.device_signed_out", data: { device_id: "d-cur" } });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("lexgo_session"))).toBeNull();
});

// ── Service proposals ──
async function openProposals(page: Page, extra: Routes = {}) {
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, { ...mocksFor("advocate"), ...SELLER_PROPOSALS, ...extra }));
  await page.goto("/uz/portal/advocate/services?tab=proposals");
  await expect(page.locator('[data-ai-id="seller.proposals.list"] .aq-row').first()).toBeVisible({ timeout: 30000 });
  return mock;
}

test("seller proposals: eligibility, statuses, the reviewer's note and withdraw with lock_version", async ({ page }) => {
  const mock = await openProposals(page, { "POST /marketplace/me/service-proposals/p-sent/withdraw": { id: "p-sent", status: "withdrawn", lock_version: 2 } });
  await expect(page.locator('[data-ai-id="seller.proposals.eligibility"]')).toContainText("Siz xizmat taklif qila olasiz");
  await expect(page.locator('[data-ai-id="seller.proposals.eligibility"]')).toContainText("Ochiq takliflar: 3 / 10");
  const list = page.locator('[data-ai-id="seller.proposals.list"]');
  await expect(list.locator(".aq-row")).toHaveCount(4);
  await expect(list.locator('[data-st="changes_requested"]')).toContainText("Nikoh guvohnomasi nusxasini ham qo'shing");
  await list.locator(".aq-seg").getByRole("tab", { name: /Qaytarilgan/ }).click();
  await expect(list.locator(".aq-row")).toHaveCount(1);
  await list.locator(".aq-seg").getByRole("tab", { name: /Hammasi/ }).click();
  await list.locator('[data-st="submitted"]').getByRole("button", { name: "Qaytarib olish" }).click();
  await confirmBox(page).getByRole("button", { name: "Qaytarib olish" }).click();
  await expect.poll(() => mock.calls.find((c) => c.path.endsWith("/p-sent/withdraw"))?.body).toEqual({ lock_version: 1 });
});

test("seller proposals: not eligible → the reasons and a way to verify experience", async ({ page }) => {
  await openProposals(page, { "/marketplace/me/service-proposals/eligibility": NOT_ELIGIBLE });
  const card = page.locator('[data-ai-id="seller.proposals.eligibility"]');
  await expect(card).toContainText("Hozircha xizmat taklif qila olmaysiz");
  await expect(card).toContainText("Tasdiqlangan tajriba yetarli emas: yuridik — 1.4 yil");
  await expect(card.getByRole("link", { name: "Tajribani tasdiqlash" })).toHaveAttribute("href", /\/portal\/advocate\/profile\?tab=professional/);
  await expect(page.locator('[data-ai-id="seller.proposals.new"]')).toHaveCount(0);
});

test("new service constructor: live payout rules, then a draft and a submit", async ({ page }) => {
  const mock = await openProposals(page, {
    "POST /marketplace/me/service-proposals": { status: 201, json: { id: "p-new", kind: "new_service", status: "draft", lock_version: 1, title: "Mehnat shartnomasini tekshirish" } },
    "POST /marketplace/me/service-proposals/p-new/submit": { id: "p-new", kind: "new_service", status: "submitted", lock_version: 2 },
  });
  await page.locator('[data-ai-id="seller.proposals.new"]').click();
  const dlg = dialog(page);
  await expect(dlg).toContainText("Yangi xizmat taklifi");
  await dlg.locator(".spx-f").filter({ hasText: "Kategoriya" }).getByRole("button").first().click();
  await page.getByRole("option", { name: "Mehnat nizolari" }).click();
  await dlg.getByLabel("Xizmat nomi").fill("Mehnat shartnomasini tekshirish");
  await dlg.getByLabel("Tavsif", { exact: true }).fill("Shartnomani tekshirib, xavfli bandlar bo'yicha xulosa beramiz.");
  await dlg.getByLabel("Asosiy narx").fill("250000");
  await dlg.getByLabel("Mijozdan kerakli hujjatlar").fill("Mehnat shartnomasi");
  await dlg.getByLabel("Mijozdan kerakli hujjatlar").press("Enter");
  // Payout plan: 30 + 30 by default; break it and see the rule.
  await dlg.getByLabel("1-bosqich nomi").fill("Tahlil");
  await dlg.getByLabel("2-bosqich nomi").fill("Yakuniy xulosa");
  await dlg.locator(".spx-pb__row").nth(1).getByLabel("Ulushi").fill("10");
  await expect(dlg.locator(".spx-left")).toContainText("Yana 20% taqsimlang");
  await expect(dlg.locator(".spx-issues")).toContainText("jami 60%");
  await expect(dlg.locator(".spx-issues")).toContainText("kamida 18%");
  await dlg.locator(".spx-pb__row").nth(1).getByLabel("Ulushi").fill("30");
  await expect(dlg.locator(".spx-left")).toContainText("Hammasi taqsimlandi");
  await expect(dlg.locator(".spx-issues")).toHaveCount(0);
  // Checklist step.
  await dlg.getByLabel("Sotuvchi uchun nomi").fill("Shartnomani o'rganish");
  await dlg.getByLabel("Mijozga ko'rinadi").fill("Shartnomangiz o'rganilmoqda");
  await dlg.getByLabel("AI bu xizmatda qanday yordam bersin").fill("Xavfli bandlarni topishda yordam bersin");
  await dlg.getByRole("button", { name: "Ko'rib chiqishga yuborish" }).click();

  await expect.poll(() => mock.count("POST", /\/p-new\/submit$/)).toBe(1);
  const body = mock.calls.find((c) => c.method === "POST" && c.path === "/marketplace/me/service-proposals")?.body as { kind: string; ai_assistance_note: string; definition: { payout_plan: unknown; checklist: unknown[] } & Record<string, unknown> };
  expect(body.kind).toBe("new_service");
  expect(body.ai_assistance_note).toBe("Xavfli bandlarni topishda yordam bersin");
  expect(body.definition).toMatchObject({ category_id: "cat-labor", title: "Mehnat shartnomasini tekshirish", base_price: 250000, delivery_minutes: 1440, duration_unit: "day", executor_types: ["advokat"], required_documents: ["Mehnat shartnomasi"] });
  expect(body.definition.payout_plan).toEqual({ acceptance_percent: 40, sections: [{ key: "part1", title: "Tahlil", percent: 30, release: "on_section_complete" }, { key: "final", title: "Yakuniy xulosa", percent: 30, release: "after_completion_window" }] });
  expect(body.definition.checklist[0]).toMatchObject({ executor_title: "Shartnomani o'rganish", client_title: "Shartnomangiz o'rganilmoqda", required: true, verification_methods: ["checkbox"], section_key: "part1" });
  expect(mock.calls.find((c) => c.path.endsWith("/p-new/submit"))?.body).toEqual({ lock_version: 1 });
});

test("a returned proposal edits with its lock_version; a title clash is said at the title", async ({ page }) => {
  const mock = await openProposals(page, {
    "PATCH /marketplace/me/service-proposals/p-draft": { status: 409, json: { detail: { code: "service_title_exists", message: "exists" } } },
  });
  await page.locator('[data-st="draft"]').getByRole("button", { name: "Tahrirlash" }).click();
  const dlg = dialog(page);
  await expect(dlg).toContainText("Xizmat taklifini tahrirlash");
  await expect(dlg.getByLabel("Xizmat nomi")).toHaveValue("Ishdan noqonuniy bo'shatish bo'yicha sudgacha da'vo");
  await dlg.getByRole("button", { name: "Qoralama saqlash" }).click();
  await expect(dlg).toContainText("Bu kategoriyada shunday nomli xizmat bor");
  const patch = mock.calls.find((c) => c.method === "PATCH")?.body as Record<string, unknown>;
  expect(patch.lock_version).toBe(2);
  expect(patch.kind).toBeUndefined();
});

// ── Staff review ──
test("staff review: queue counts, the improvement diff, and a return that needs a note", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, ADMIN, { ...ADMIN_REVIEW, "POST /admin/service-proposals/p-imp/request-changes": { ...ADMIN_DETAIL_IMP, status: "changes_requested", lock_version: 4 } }));
  await page.goto("/uz/admin/service-proposals");
  await expect(page.locator(".aq-list .aq-row")).toHaveCount(2, { timeout: 30000 });
  await expect(page.locator(".adm-kpis")).toContainText("Ko'rib chiqilmoqda");
  await expect(page.locator(".adm-kpi--pri")).toContainText("2");
  await page.locator(".aq-row").filter({ hasText: "Ajrashish" }).getByRole("button", { name: "Ko'rib chiqish" }).click();
  const dlg = dialog(page);
  await expect(dlg).toContainText("Yuridik: 3.6 yil");
  await expect(dlg.locator(".spx-diff__row.is-outdated")).toContainText("Tavsif");
  await expect(dlg.locator(".spx-diff")).toContainText("Nikoh guvohnomasi");
  await dlg.getByRole("button", { name: "Qaytarish" }).click();
  await dlg.locator(".spx-decide textarea").fill("Qisqa");
  await dlg.locator(".spx-decide").getByRole("button", { name: "Qaytarish" }).click();
  await expect(dlg).toContainText("Kamida 10 belgi");
  await dlg.locator(".spx-decide textarea").fill("Hujjatlar ro'yxatiga izoh qo'shing.");
  await dlg.locator(".spx-decide").getByRole("button", { name: "Qaytarish" }).click();
  await expect.poll(() => mock.calls.find((c) => c.path.endsWith("/p-imp/request-changes"))?.body).toEqual({ lock_version: 3, note: "Hujjatlar ro'yxatiga izoh qo'shing." });
});

test("staff review: the menu item shows for services.proposals.review only", async ({ page }) => {
  const REVIEWER = { id: "u-rev", name: "Moderator", phone: "+998900000009", role: "client" as const, backendRole: "moderator", permissions: ["services.proposals.review"] };
  await mockBackend(page, await signIn(page, REVIEWER, ADMIN_REVIEW));
  await page.goto("/uz/admin/service-proposals");
  await expect(page.locator(".aq-list .aq-row").first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("link", { name: "Xizmat takliflari" })).toBeVisible();
});
