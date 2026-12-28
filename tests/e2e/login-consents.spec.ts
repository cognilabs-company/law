import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADVOCATE, CLIENT, mockBackend, signIn, type Who } from "./mock";
import { AGREEMENT, LAWYER_OFFER, OFFER, PRIVACY, registrationDocs, served, STANDARDS, type Doc } from "./registration-docs";

// The offer after signing in: an account that has not accepted its role's
// sign-up documents is asked for them with the sign-up step's own list, from
// the same endpoint, over the page it was going to.
const DOCS = "/auth/register/consents";
const ME = "/legal/consents/me";
const ACCEPT = "POST /legal/consents/[^/]+/accept";
const ACCEPT_RE = /^\/legal\/consents\/[^/]+\/accept$/;
const LAWYER: Who = { id: "u-law", name: "Test Yurist", phone: "+998900000007", role: "lawyer", backendRole: "yurist" };
const gate = (page: Page) => page.locator(".cgate");
const list = (page: Page) => gate(page).locator(".rcons");
const go = (page: Page) => gate(page).getByRole("button", { name: "Qabul qilish va davom etish" });
const tick = (page: Page, i: number) => list(page).locator(".cbx__row").nth(i).click();
const mineOf = (docs: Doc[]) => docs.map((d) => ({ consent_id: d.id, slug: d.slug, version: d.version, accepted: true, requires_reaccept: false, consent: { id: d.id, slug: d.slug, version: d.version, title: d.title } }));

async function open(page: Page, who: Who, routes: Record<string, unknown> = {}, path = `/uz/portal/${who.role}`) {
  const mock = await mockBackend(page, await signIn(page, who, { ...routes, [DOCS]: routes[DOCS] ?? registrationDocs, [ME]: routes[ME] ?? [], [ACCEPT]: { accepted: true } } as never));
  await page.goto(path);
  return mock;
}

test("client: the two sign-up documents, unticked; accepted once each, and the page is there", async ({ page }) => {
  const mock = await open(page, CLIENT, {}, "/uz/portal/client/profile");
  await expect(list(page).getByRole("checkbox")).toHaveCount(2, { timeout: 30_000 });
  await expect(list(page).locator(".cbx__row")).toContainText([OFFER.title, PRIVACY.title]);
  for (const i of [0, 1]) await expect(list(page).getByRole("checkbox").nth(i)).not.toBeChecked();
  await tick(page, 0);
  await expect(go(page)).toBeDisabled();
  await tick(page, 1);
  await go(page).evaluate((b: HTMLButtonElement) => (b.click(), b.click(), b.click()));
  await expect(gate(page)).toBeHidden();
  await expect(page).toHaveURL(/\/uz\/portal\/client\/profile$/);
  expect(mock.calls.filter((c) => c.method === "POST" && ACCEPT_RE.test(c.path)).map((c) => c.path)).toEqual([OFFER, PRIVACY].map((d) => `/legal/consents/${d.id}/accept`));
  // The public catalogue is not what is asked for.
  expect(mock.count("GET", /^\/legal\/consents$/)).toBe(0);
});

test("advocate: the agreement, the Standards and privacy", async ({ page }) => {
  await open(page, ADVOCATE);
  await expect(list(page).locator(".cbx__row")).toContainText([AGREEMENT.title, STANDARDS.title, PRIVACY.title], { timeout: 30_000 });
});

test("legal specialist: the server's one document", async ({ page }) => {
  await open(page, LAWYER);
  await expect(list(page).getByRole("checkbox")).toHaveCount(1, { timeout: 30_000 });
  await expect(list(page)).toContainText(LAWYER_OFFER.title);
});

test("staff have no sign-up documents: nothing is asked", async ({ page }) => {
  const mock = await open(page, ADMIN, {}, "/uz/admin");
  await page.waitForTimeout(2500);
  await expect(gate(page)).toHaveCount(0);
  expect(mock.count("GET", /^\/auth\/register\/consents$/)).toBe(0);
});

test("everything accepted: no gate, and no text is loaded", async ({ page }) => {
  const bodies: string[] = [];
  await open(page, CLIENT, { [ME]: mineOf([OFFER, PRIVACY]), [DOCS]: (b: unknown, url: URL) => (bodies.push(url.searchParams.get("include_body") ?? ""), registrationDocs(b, url)) });
  await expect.poll(() => bodies.length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(800);
  await expect(gate(page)).toHaveCount(0);
  expect(bodies).not.toContain("true");
});

test("one accepted before: only the other is asked for", async ({ page }) => {
  await open(page, CLIENT, { [ME]: mineOf([PRIVACY]) });
  await expect(list(page).getByRole("checkbox")).toHaveCount(1, { timeout: 30_000 });
  await expect(list(page)).toContainText(OFFER.title);
  await expect(list(page)).not.toContainText(PRIVACY.title);
});

test("a new version of an accepted document is asked for again", async ({ page }) => {
  await open(page, CLIENT, { [ME]: mineOf([OFFER, PRIVACY]), [DOCS]: (_b: unknown, url: URL) => served([{ ...OFFER, id: "reg-offer-2", version: "1.2" }, PRIVACY], url.searchParams.get("lang") ?? "uz") });
  await expect(list(page).getByRole("checkbox")).toHaveCount(1, { timeout: 30_000 });
  await expect(gate(page).getByRole("heading")).toHaveText("Huquqiy hujjatlar yangilandi");
  await list(page).getByRole("button", { name: /To'liq o'qish/ }).click();
  await expect(page.getByRole("dialog", { name: OFFER.title })).toContainText("Versiya 1.2");
});

test("the reader opens above the gate, Escape closes the reader only, and it can accept at the end", async ({ page }) => {
  await open(page, CLIENT);
  await list(page).getByRole("button", { name: /To'liq o'qish/ }).first().click({ timeout: 30_000 });
  const dlg = page.getByRole("dialog", { name: OFFER.title });
  expect(await dlg.locator(".rcons__text").textContent()).toBe(OFFER.body);
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(gate(page)).toBeVisible();
  await list(page).getByRole("button", { name: /To'liq o'qish/ }).first().click();
  await dlg.locator(".amodal__b").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await dlg.getByRole("button", { name: "Qabul qilaman" }).click();
  await expect(dlg).toBeHidden();
  await expect(list(page).getByRole("checkbox").first()).toBeChecked();
});

test("texts that cannot be loaded: no stand-in, a retry and a way out", async ({ page }) => {
  let down = true;
  await open(page, CLIENT, { [DOCS]: (b: unknown, url: URL) => (down && url.searchParams.get("include_body") === "true" ? { status: 503, json: { detail: { code: "registration_terms_unavailable" } } } : registrationDocs(b, url)) });
  await expect(list(page).getByRole("alert")).toContainText("Hujjatlarni yuklab bo'lmadi.", { timeout: 30_000 });
  await expect(list(page).getByRole("checkbox")).toHaveCount(0);
  await expect(go(page)).toBeDisabled();
  await expect(gate(page).getByRole("button", { name: "Chiqish" })).toBeEnabled();
  await expect(gate(page)).not.toContainText("registration_terms_unavailable");
  down = false;
  await list(page).getByRole("button", { name: "Qayta urinish" }).click();
  await expect(list(page).getByRole("checkbox")).toHaveCount(2);
});

test("a failed save says so and keeps the tick; what was saved is not asked for twice", async ({ page }) => {
  let down = true;
  const mock = await open(page, CLIENT, { [`POST /legal/consents/${PRIVACY.id}/accept`]: () => (down ? { status: 500, json: { detail: "x" } } : { accepted: true }) });
  await tick(page, 0);
  await tick(page, 1);
  await go(page).click();
  await expect(gate(page).locator(".cgate__err")).toContainText("Roziligingiz saqlanmadi.");
  await expect(list(page).getByRole("checkbox")).toHaveCount(1);
  await expect(list(page).getByRole("checkbox")).toBeChecked();
  down = false;
  await go(page).click();
  await expect(gate(page)).toBeHidden();
  expect(mock.count("POST", new RegExp(`/${OFFER.id}/accept$`))).toBe(1);
});

test("a document replaced while it was read: the new text, unticked", async ({ page }) => {
  let next = false;
  const NEW = { ...OFFER, id: "reg-offer-2", version: "1.2" };
  await open(page, CLIENT, {
    [ME]: mineOf([PRIVACY]),
    [DOCS]: (_b: unknown, url: URL) => served([next ? NEW : OFFER, PRIVACY], url.searchParams.get("lang") ?? "uz"),
    [`POST /legal/consents/${OFFER.id}/accept`]: () => ((next = true), { status: 404, json: { detail: "x" } }),
  });
  await tick(page, 0);
  await go(page).click();
  await expect(list(page).getByRole("alert")).toContainText("Hujjatlar yangilandi.");
  await expect(list(page).getByRole("checkbox")).toHaveCount(1);
  await expect(list(page).getByRole("checkbox")).not.toBeChecked();
  await tick(page, 0);
  await go(page).click();
  await expect(gate(page)).toBeHidden();
});

test("a phone: nothing runs off the side and only the card scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await open(page, ADVOCATE);
  await expect(list(page).getByRole("checkbox")).toHaveCount(3, { timeout: 30_000 });
  const box = gate(page).locator(".cgate__c");
  expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const b = await box.boundingBox();
  expect((b?.y ?? -1) >= 0 && (b?.y ?? 0) + (b?.height ?? 999) <= 640).toBe(true);
  await gate(page).getByRole("button", { name: "Chiqish" }).scrollIntoViewIfNeeded();
  await expect(gate(page).getByRole("button", { name: "Chiqish" })).toBeInViewport();
});
