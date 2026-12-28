import { expect, test, type Page } from "@playwright/test";
import { mockBackend } from "./mock";
import { AGREEMENT, atLastStep, LAWYER_OFFER, OFFER, PRIVACY, registrationDocs, served, STANDARDS, toMethod } from "./registration-docs";

// Registration contract, 26 December 2026: each role reads and accepts its own
// documents before the code is asked for: a client two, an advocate three, a
// legal specialist one.
const DOCS = "/auth/register/consents";
const START = "POST /auth/register/start";
const VERIFY = "POST /auth/register/verify";
const started = { verification_id: "v-1", expires_at: new Date(Date.now() + 300_000).toISOString(), delivery_method: "sms" };
const list = (page: Page) => page.locator(".rcons");
const goOn = (page: Page) => page.getByRole("button", { name: "Davom etish", exact: true });
// The code is asked for two steps after the documents.
const code = async (page: Page) => (await toMethod(page), page.getByRole("button", { name: "Kod olish" }));
type Body = { role: string; include_standards?: boolean; consent_accepted: boolean; accepted_consents: unknown[]; otp_delivery_method: string };

async function open(page: Page, type: "client" | "advocate" | "lawyer", path = "/uz/register") {
  await atLastStep(page, type);
  await page.goto(path);
  await expect(list(page).getByRole("checkbox")).toHaveCount({ client: 2, advocate: 3, lawyer: 1 }[type], { timeout: 30_000 });
  if (type !== "advocate") await page.locator('input[type="password"]').fill("Parol12345");
}
const tick = (page: Page, i: number) => list(page).locator(".cbx__row").nth(i).click();

test("client: two own documents, both unticked; one is not enough, two go with the code request once", async ({ page }) => {
  const starts: Body[] = [];
  const mock = await mockBackend(page, {
    [DOCS]: registrationDocs,
    [START]: (b: unknown) => (starts.push(b as Body), started),
  });
  await page.route("**/auth/register/start", async (r) => (await new Promise((ok) => setTimeout(ok, 400)), r.fallback()));
  await open(page, "client");
  await expect(list(page)).toContainText(OFFER.title);
  await expect(list(page)).toContainText(PRIVACY.title);
  await expect(list(page)).not.toContainText(AGREEMENT.title);
  for (const i of [0, 1]) await expect(list(page).getByRole("checkbox").nth(i)).not.toBeChecked();
  await tick(page, 0);
  await goOn(page).dispatchEvent("click");
  await expect(page.locator(".rf__missing")).toContainText("Hujjatlarga rozilik");
  expect(starts).toHaveLength(0);
  await tick(page, 1);
  await (await code(page)).evaluate((b: HTMLButtonElement) => (b.click(), b.click(), b.click()));
  await expect(page.locator(".otp__box").first()).toBeVisible();
  expect(starts).toHaveLength(1);
  expect(starts[0]).toMatchObject({
    role: "client",
    otp_delivery_method: "sms",
    consent_accepted: true,
    accepted_consents: [{ document_id: OFFER.id, version: "1.1" }, { document_id: PRIVACY.id, version: "1.0" }],
  });
  // The general list is not asked for, and nothing agreed to is stored.
  expect(mock.count("GET", /^\/legal\/consents$/)).toBe(0);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toMatch(/reg-offer|registration_|Parol12345/);
});

test("the reader: the whole text, no box ticked by it; Escape, the button and Back close it", async ({ page }) => {
  await mockBackend(page, { [DOCS]: registrationDocs });
  await open(page, "client", "/ru/register");
  await expect(list(page)).toContainText("Текст на узбекском");
  const read = list(page).getByRole("button", { name: `Читать полностью: ${OFFER.title}` });
  const dlg = page.getByRole("dialog", { name: OFFER.title });
  await read.focus();
  await page.keyboard.press("Enter");
  await expect(dlg).toContainText("Версия 1.1");
  await dlg.getByText("Ofertaning oxirgi bandi.").scrollIntoViewIfNeeded();
  await expect(dlg.locator(".rcons__text")).toHaveAttribute("lang", "uz");
  expect(await dlg.locator(".rcons__text").textContent()).toBe(OFFER.body);
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(read).toBeFocused();
  await read.click();
  await dlg.getByRole("button", { name: "Закрыть" }).last().click();
  await expect(dlg).toBeHidden();
  await read.click();
  await expect(dlg).toBeVisible();
  await page.goBack();
  await expect(dlg).toBeHidden();
  await expect(page).toHaveURL(/\/ru\/register$/);
  await expect(page.locator('input[type="password"]')).toHaveValue("Parol12345");
  for (const i of [0, 1]) await expect(list(page).getByRole("checkbox").nth(i)).not.toBeChecked();
  // Accepted from the reader: only at the end of the text, and only by the button.
  await read.click();
  const accept = dlg.getByRole("button", { name: "Принимаю" });
  await expect(accept).toBeDisabled();
  await dlg.locator(".amodal__b").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await accept.click();
  await expect(dlg).toBeHidden();
  await expect(list(page).getByRole("checkbox").first()).toBeChecked();
  await expect(list(page).getByRole("checkbox").nth(1)).not.toBeChecked();
  await list(page).locator(".cbx__row").first().click();
  // Space ticks from the keyboard.
  await list(page).getByRole("checkbox").first().focus();
  await page.keyboard.press("Space");
  await expect(list(page).getByRole("checkbox").first()).toBeChecked();
});

test("a phone: the reader fills the screen and nothing runs off the side", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockBackend(page, { [DOCS]: registrationDocs });
  await open(page, "client");
  await list(page).getByRole("button", { name: /To'liq o'qish/ }).first().click();
  const box = page.locator('.amodal__c[data-ai-id="register.document"]');
  await expect.poll(async () => { const b = await box.boundingBox(); return [b?.x, b?.y, b?.width, b?.height].map((n) => Math.round(n ?? -1)); }).toEqual([0, 0, 360, 740]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await box.locator(".amodal__b").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("documents that cannot be loaded block the code: a retry, no stand-in list", async ({ page }) => {
  let down = true;
  const starts: unknown[] = [];
  await mockBackend(page, {
    [DOCS]: (b: unknown, url: URL) => (down ? { status: 503, json: { detail: { code: "registration_terms_unavailable" } } } : registrationDocs(b, url)),
    [START]: (b: unknown) => (starts.push(b), started),
  });
  await atLastStep(page, "client");
  await page.goto("/uz/register");
  await expect(list(page).getByRole("alert")).toContainText("Hujjatlarni yuklab bo'lmadi.", { timeout: 30_000 });
  await expect(list(page).getByRole("checkbox")).toHaveCount(0);
  await page.locator('input[type="password"]').fill("Parol12345");
  await goOn(page).dispatchEvent("click");
  expect(starts).toHaveLength(0);
  down = false;
  await list(page).getByRole("button", { name: "Qayta urinish" }).click();
  await expect(list(page).getByRole("checkbox")).toHaveCount(2);
  await expect(page.locator('input[type="password"]')).toHaveValue("Parol12345");
});

test("a document without its text is not offered", async ({ page }) => {
  await mockBackend(page, { [DOCS]: served([OFFER, { ...PRIVACY, body: " " }]) });
  await atLastStep(page, "client");
  await page.goto("/uz/register");
  await expect(list(page).getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await expect(list(page).getByRole("checkbox")).toHaveCount(0);
});

test("another role: the slow answer for the first is never shown, and its ticks are gone", async ({ page }) => {
  await mockBackend(page, { [DOCS]: registrationDocs });
  // The client's documents take their time.
  let slow = 0;
  await page.route(/\/auth\/register\/consents\?.*role=client/, async (r) => {
    slow++;
    await new Promise((res) => setTimeout(res, 2500));
    await r.fallback().catch(() => {});
  });
  await atLastStep(page, "client");
  await page.goto("/uz/register");
  await expect(page.locator(".rcons__wait").first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => slow).toBeGreaterThan(0);
  await expect(list(page).getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Orqaga" }).click();
  await page.getByRole("button", { name: /Advokat/ }).first().click();
  await page.waitForTimeout(2800);
  await expect(page.locator(".auth__main")).not.toContainText(OFFER.title);
});

test("advocate: the agreement, the Standards and privacy, each with its own box", async ({ page }) => {
  const starts: Body[] = [];
  await mockBackend(page, { [DOCS]: registrationDocs, [START]: (b: unknown) => (starts.push(b as Body), started) });
  await open(page, "advocate");
  await expect(list(page).locator(".cbx__row")).toContainText([AGREEMENT.title, STANDARDS.title, PRIVACY.title]);
  await expect(list(page)).not.toContainText(OFFER.title);
  await tick(page, 0);
  await tick(page, 2);
  // Two of three: the Standards are asked for by name of the block.
  await goOn(page).dispatchEvent("click");
  await expect(page.locator(".rf__missing")).toContainText("Hujjatlarga rozilik");
  await tick(page, 1);
  // Resumed without its password: asked for on its own step, ticks kept.
  await goOn(page).dispatchEvent("click");
  await expect(page.locator(".rf__missing")).toContainText("Parol");
  expect(starts).toHaveLength(0);
  await page.locator('input[type="password"]').fill("Parol12345");
  for (let i = 0; i < 4; i++) await goOn(page).click();
  for (const i of [0, 1, 2]) await expect(list(page).getByRole("checkbox").nth(i)).toBeChecked();
  await (await code(page)).click();
  await expect(page.locator(".otp__box").first()).toBeVisible();
  expect(starts[0]).toMatchObject({ role: "advokat", include_standards: true, consent_accepted: true, accepted_consents: [AGREEMENT, STANDARDS, PRIVACY].map((d) => ({ document_id: d.id, version: "1.0" })) });
});

test("advocate: an answer without the Standards is an error with a retry, never a shorter list", async ({ page }) => {
  let full = false;
  await mockBackend(page, { [DOCS]: (b: unknown, url: URL) => (full ? registrationDocs(b, url) : served([AGREEMENT, PRIVACY])) });
  await atLastStep(page, "advocate");
  await page.goto("/uz/register");
  await expect(list(page).getByRole("alert")).toContainText("Hujjatlarni yuklab bo'lmadi.", { timeout: 30_000 });
  await expect(list(page).getByRole("checkbox")).toHaveCount(0);
  full = true;
  await list(page).getByRole("button", { name: "Qayta urinish" }).click();
  await expect(list(page).getByRole("checkbox")).toHaveCount(3);
});

test("legal specialist: the server's one document, never the advocate's", async ({ page }) => {
  const starts: Body[] = [];
  const mock = await mockBackend(page, { [DOCS]: registrationDocs, [START]: (b: unknown) => (starts.push(b as Body), started) });
  await open(page, "lawyer");
  await expect(list(page)).toContainText(LAWYER_OFFER.title);
  await expect(list(page)).not.toContainText(AGREEMENT.title);
  await tick(page, 0);
  await (await code(page)).click();
  await expect(page.locator(".otp__box").first()).toBeVisible();
  expect(starts[0]).toMatchObject({ role: "yurist", consent_accepted: true, accepted_consents: [{ document_id: LAWYER_OFFER.id, version: "1.0" }] });
  expect(starts[0]).not.toHaveProperty("include_standards");
  expect(mock.count("GET", /^\/legal\/consents$/)).toBe(0);
});

test("a version changed while the code was on its way: the code is dropped, the new texts are asked again", async ({ page }) => {
  let next = false;
  const starts: Body[] = [];
  await mockBackend(page, {
    [DOCS]: (_b: unknown, url: URL) => served([next ? { ...OFFER, version: "1.2", body: `${OFFER.body}\nYangi band.` } : OFFER, PRIVACY], url.searchParams.get("lang") ?? "uz"),
    [START]: (b: unknown) => (starts.push(b as Body), { ...started, verification_id: `v-${starts.length}` }),
    [VERIFY]: () => ((next = true), { status: 409, json: { detail: { code: "registration_terms_changed" } } }),
  });
  await open(page, "client");
  await tick(page, 0);
  await tick(page, 1);
  await (await code(page)).click();
  await page.locator(".otp__box").first().fill("123456");
  await page.getByRole("button", { name: "Tasdiqlash va yakunlash" }).click();
  await expect(list(page).getByRole("alert")).toContainText("Hujjatlar yangilandi.");
  await list(page).getByRole("button", { name: `To'liq o'qish: ${OFFER.title}` }).click();
  await expect(page.getByRole("dialog", { name: OFFER.title })).toContainText("Versiya 1.2");
  await page.keyboard.press("Escape");
  for (const i of [0, 1]) await expect(list(page).getByRole("checkbox").nth(i)).not.toBeChecked();
  await goOn(page).dispatchEvent("click");
  expect(starts).toHaveLength(1);
  await tick(page, 0);
  await tick(page, 1);
  await (await code(page)).click();
  await expect(page.locator(".otp__box").first()).toHaveValue("");
  expect(starts).toHaveLength(2);
  expect(starts[1].accepted_consents).toEqual([{ document_id: OFFER.id, version: "1.2" }, { document_id: PRIVACY.id, version: "1.0" }]);
});

test("the server refuses the pair at the start: fresh texts, nothing accepted for the person", async ({ page }) => {
  let asked = 0;
  await mockBackend(page, {
    [DOCS]: (b: unknown, url: URL) => (asked++, registrationDocs(b, url)),
    [START]: { status: 422, json: { detail: { code: "registration_consent_required", required_documents: [] } } },
  });
  await open(page, "client");
  await tick(page, 0);
  await tick(page, 1);
  const before = asked;
  await (await code(page)).click();
  await expect(list(page).getByRole("alert")).toContainText("Hujjatlar yangilandi.");
  await expect(list(page).getByRole("checkbox")).toHaveCount(2);
  for (const i of [0, 1]) await expect(list(page).getByRole("checkbox").nth(i)).not.toBeChecked();
  expect(asked).toBe(before + 1);
});

test("verified: the pair is not sent again after sign-up", async ({ page }) => {
  const mock = await mockBackend(page, {
    [DOCS]: registrationDocs,
    [START]: started,
    [VERIFY]: { access_token: "t", refresh_token: "r", user: { id: "u-new", name: "Dilnoza Karimova", phone: "+998901112233", role: "client", account_status: "active" } },
    "/legal/consents": [],
    "/legal/consents/me": [],
  });
  await open(page, "client");
  await tick(page, 0);
  await tick(page, 1);
  await (await code(page)).click();
  await page.locator(".otp__box").first().fill("123456");
  await page.getByRole("button", { name: "Tasdiqlash va yakunlash" }).click();
  await expect(page.getByRole("heading", { name: "Hisobingiz tayyor!" })).toBeVisible();
  await page.waitForTimeout(800);
  expect(mock.calls.filter((c) => c.method === "POST" && /\/legal\/consents\/.+\/accept$/.test(c.path))).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem("lexgo_consents_pending"))).toBeNull();
});
