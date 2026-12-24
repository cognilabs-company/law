import { test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S, prepare } from "./design1920/shots";
import { agentRoutes } from "./agentControls.data";

// Pictures of the advocate workflows and saved commands for the owner
// (handoff 2026-12-12; 1470×900, Uzbek, mocked backend). Runs only with
// AGH_SHOTS=<dir>; AGH_PHASE=before|after names the files. Screens that did
// not exist before are taken only after.
const DIR = process.env.AGH_SHOTS;
const AFTER = process.env.AGH_PHASE !== "before";
test.skip(!DIR, "set AGH_SHOTS=<dir> to take the pictures");
test.use({ viewport: { width: 1470, height: 900 }, locale: "uz-UZ" });

async function open(page: Page) {
  await prepare(page);
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes() }));
  await page.goto("/uz/portal/advocate/assistant");
  await page.waitForLoadState("networkidle");
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
}
async function snap(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${DIR}/${name}-${AFTER ? "after" : "before"}.png` });
}

test("workflow needing attention", async ({ page }) => {
  await open(page);
  await page.locator("#agc-workflows .agc-list").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await snap(page, "01");
});

test("older workflows", async ({ page }) => {
  await open(page);
  await page.locator("#agc-workflows .agc-list > li").nth(2).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await snap(page, "02");
});

test("saved commands", async ({ page }) => {
  test.skip(!AFTER);
  await open(page);
  await page.getByRole("tab", { name: "Saqlangan buyruqlar" }).click();
  await page.locator("#agc-templates .agc-list").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await snap(page, "03");
});

test("schedule a saved command", async ({ page }) => {
  test.skip(!AFTER);
  await open(page);
  await page.getByRole("tab", { name: "Saqlangan buyruqlar" }).click();
  const row = page.locator("#agc-templates .agc-wf").filter({ hasText: "Sud majlisidan oldin" });
  await row.getByRole("button", { name: "Jadval qo'yish" }).click();
  await row.locator(".agc-sched").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await snap(page, "04");
});

test("approval inside a workflow", async ({ page }) => {
  test.skip(!AFTER);
  await open(page);
  const item = page.locator("#agc-workflows .agc-wf").first().locator(".agc-item").filter({ hasText: "MP-10368" });
  await item.getByRole("button", { name: "Tasdiqni ko'rish" }).click();
  await item.locator(".agc-approval__p").waitFor();
  await item.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await snap(page, "05");
});
