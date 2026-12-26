import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import { ADVOCATE, CALL_CENTER, CLIENT, mockBackend, signIn, openDirectory } from "../mock";
import { COMPLAINT, ORDER_ID, REGIONS, SELLER, SERVICE, SERVICE_CONFIG, agreementRoutes, delivered, shopRoutes, withAgreement } from "./fixture";
import { financials } from "../fixtures";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// Before/after pictures for the owner (SWF_SHOTS=<dir> SWF_TAG=before|after):
// the same mocked data, 1470×900, Uzbek, light theme, viewport shots only.
const DIR = process.env.SWF_SHOTS ?? "";
const TAG = process.env.SWF_TAG ?? "after";
test.skip(!DIR, "screenshots only on request");
test.setTimeout(240_000);
test.use({ viewport: { width: 1470, height: 900 }, colorScheme: "light", locale: "uz-UZ" });

async function prepare(page: Page, userId: string) {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.addInitScript((id) => {
    localStorage.setItem("lexgo_theme", "light");
    localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
  }, userId);
}

async function snap(page: Page, n: string) {
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" }).catch(() => undefined);
  await page.mouse.move(1, 1);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(DIR, `${n}-${TAG}.png`) });
}

async function scrollTo(page: Page, sel: string) {
  await page.evaluate((q) => document.querySelector(q)?.scrollIntoView({ block: "start" }), sel);
}

test("01 client: delivered result", async ({ page }) => {
  await prepare(page, CLIENT.id);
  await mockBackend(page, await signIn(page, CLIENT, { "/legal/compliance/capabilities": { capabilities: { result_acceptance: true } }, [`/marketplace/me/orders/${ORDER_ID}`]: delivered(), [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "paid", amount: 110000 }]) }));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await page.locator(".mko__rate").first().waitFor({ timeout: 30_000 });
  await scrollTo(page, ".mod__main");
  await snap(page, "01");
});

test("02 client: agreement to sign", async ({ page }) => {
  await prepare(page, CLIENT.id);
  const state = { order: withAgreement(["u-adv"]), signed: ["u-adv"] };
  await mockBackend(page, await signIn(page, CLIENT, agreementRoutes(state)));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await page.locator(".mod__main").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await snap(page, "02");
});

test("03 advocate: agreement before start", async ({ page }) => {
  await prepare(page, ADVOCATE.id);
  const state = { order: withAgreement([]), signed: [] as string[] };
  await mockBackend(page, await signIn(page, ADVOCATE, agreementRoutes(state)));
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  await page.locator(".mod__main").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await snap(page, "03");
});

test("04 advocate: service travel consent", async ({ page }) => {
  await prepare(page, ADVOCATE.id);
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/legal/compliance/capabilities": { capabilities: { travel: true } },
      "/regions": REGIONS,
      "/lawyers/me": { lawyer_name: "Test Advokat", region: "tashkent" },
      "/lawyers/me/services/manage": { items: [SERVICE], profile: { region: "tashkent", verification_status: "approved" } },
      "/marketplace/me/services/s1/configuration": SERVICE_CONFIG,
    }),
  );
  await page.goto("/uz/portal/advocate/services");
  await page.getByRole("article", { name: SERVICE.title }).getByRole("button", { name: "Tahrirlash" }).click();
  await page.waitForTimeout(800);
  await scrollTo(page, ".svtravel");
  await snap(page, "04");
});

test("05 client: purchase with travel", async ({ page }) => {
  await prepare(page, CLIENT.id);
  await mockBackend(page, await signIn(page, CLIENT, shopRoutes()));
  await page.goto(`/uz/lawyers/${SELLER}`);
  await page.getByRole("button", { name: "Sotib olish" }).last().click();
  const dialog = page.locator("[role=dialog]").filter({ hasText: "Xizmatni sotib olish" }).last();
  await dialog.getByRole("textbox").first().fill("Ajrashish bo'yicha maslahat kerak, bolalar masalasi bor");
  await page.waitForTimeout(500);
  await page.evaluate(() => (document.querySelector(".mk-travel") ?? document.querySelector(".mk-buy__ch"))?.scrollIntoView({ block: "center" }));
  await snap(page, "05");
});

test("06 operator: complaint rework", async ({ page }) => {
  await prepare(page, CALL_CENTER.id);
  await mockBackend(page, await signIn(page, CALL_CENTER, { "/call-center/marketplace/complaints": { items: [COMPLAINT], total: 1, has_more: false }, "/call-center/queue": { items: [] }, "/call-center/calls": { items: [] } }));
  await page.goto("/uz/admin/call-center?view=queues");
  await page.locator(".opx-intro").waitFor({ state: "detached", timeout: 60_000 }).catch(() => undefined);
  await page.getByRole("button", { name: "Eng eski ishni ochish" }).click({ timeout: 60_000 });
  await page.locator(".opx-sheet").first().waitFor({ timeout: 30_000 });
  await page.locator(".opx-sheet").getByText("Asosli — qayta bajarilsin").first().click().catch(() => undefined);
  await page.waitForTimeout(800);
  await page
    .locator(".opx-sheet .opx-pscroll")
    .first()
    .evaluate((el) => el.scrollTo(0, 420))
    .catch(() => undefined);
  await snap(page, "06");
});
