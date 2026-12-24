import { test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S, prepare } from "./design1920/shots";
import { agentRoutes, calendarWithCase } from "./agentControls.data";

// Pictures of the advocate agent controls for the owner (1470×900, Uzbek,
// mocked backend). Runs only with AGC_SHOTS=<dir>; AGC_PHASE=before|after
// names the files. Screens that did not exist before are taken only after.
const DIR = process.env.AGC_SHOTS;
const AFTER = process.env.AGC_PHASE !== "before";
test.skip(!DIR, "set AGC_SHOTS=<dir> to take the pictures");
test.use({ viewport: { width: 1470, height: 900 }, locale: "uz-UZ" });

async function open(page: Page, path: string) {
  await prepare(page);
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes(), ...calendarWithCase() }));
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
}
async function snap(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${DIR}/${name}-${AFTER ? "after" : "before"}.png` });
}

test("new workflow", async ({ page }) => {
  await open(page, "/uz/portal/advocate/assistant");
  const target = AFTER ? page.locator("#agc-workflows") : page.locator("section[aria-label='Agent ish jarayonlari']");
  await target.first().evaluate((el) => el.scrollIntoView({ block: "start" }));
  if (AFTER) {
    await page.locator("#agc-workflows .lxs-h .btn").click();
    await page.locator("#agc-wf-goal").fill("Tanlangan ishlar bo'yicha hujjatlarni tayyorlash");
    for (const code of ["MP-10390", "MP-10372", "MP-10368"]) await page.locator("#agc-workflows .agc-picks").first().getByRole("button", { name: code }).click();
    await page.getByRole("radio", { name: /Mustaqil/ }).click();
    await page.locator(".agc-dep").filter({ hasText: "MP-10372 kutadi" }).getByRole("button", { name: "MP-10390" }).click();
    await page.locator("#agc-workflows .agc-policy").evaluate((el) => el.scrollIntoView({ block: "center" }));
  }
  await snap(page, "01");
});

test("workflow progress", async ({ page }) => {
  test.skip(!AFTER);
  await open(page, "/uz/portal/advocate/assistant");
  await page.getByRole("button", { name: "Ruxsat" }).nth(1).click();
  await page.locator("#agc-workflows .agc-list").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await snap(page, "06");
});

test("authorities", async ({ page }) => {
  test.skip(!AFTER);
  await open(page, "/uz/portal/advocate/assistant");
  await page.getByRole("tab", { name: "Ruxsatlar" }).click();
  await page.locator("#agc-authorities").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await snap(page, "02");
});

test("packages", async ({ page }) => {
  test.skip(!AFTER);
  await open(page, "/uz/portal/advocate/assistant");
  await page.getByRole("tab", { name: "Hujjat to'plamlari" }).click();
  await page.locator("#agc-packages").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.locator("#agc-packages").getByRole("button", { name: /Buyurtmani tanlang/ }).click();
  await page.getByRole("option", { name: /MP-10390/ }).click();
  await page.getByRole("button", { name: "Ko'rib chiqish" }).first().click();
  await page.getByText("Tarkib xeshi").waitFor();
  await page.locator("#agc-packages .agc-manifest").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await snap(page, "03");
});

test("calendar", async ({ page }) => {
  await open(page, "/uz/portal/advocate/calendar");
  await page.getByRole("tab", { name: "Ro'yxat" }).click().catch(() => undefined);
  await snap(page, "04");
});

test("briefing", async ({ page }) => {
  test.skip(!AFTER);
  await open(page, "/uz/portal/advocate/calendar");
  await page.getByRole("tab", { name: "Ro'yxat" }).click().catch(() => undefined);
  await page.locator(".calp-main .calev").filter({ hasText: "Onlayn uchrashuv" }).getByRole("button", { name: "Uchrashuv oldidan brifing" }).click();
  await page.getByRole("dialog").getByText("Manbalar").waitFor();
  await snap(page, "05");
});
