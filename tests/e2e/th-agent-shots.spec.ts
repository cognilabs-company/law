import { test, type Page } from "@playwright/test";
import { ADMIN, mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M, prepare } from "./design1920/shots";
import { agentRoutes, AGENT_ORDER, agentIntake } from "./fixtures/thAgent";

// Owner's pictures only: TH_SHOTS=<dir> TH_PHASE=before|after saves 1470×900
// viewport shots in Uzbek. Skipped in ordinary runs.
const DIR = process.env.TH_SHOTS;
const PHASE = process.env.TH_PHASE || "after";
test.skip(!DIR, "screenshot run only");

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string) {
  await prepare(page);
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize({ width: 1470, height: 900 });
  await mockBackend(page, await signIn(page, who, routes as never));
  await page.goto(path, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
  await page.waitForTimeout(800);
}
const shot = (page: Page, n: string) => page.screenshot({ path: `${DIR}/${n}-${PHASE}.png` });

test("client cases", async ({ page }) => {
  await open(page, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, [`/agent/assistant/intake/o-1`]: agentIntake("o-1") }, "/uz/portal/client/cases");
  await shot(page, "01");
});

test("advocate agent", async ({ page }) => {
  test.skip(PHASE === "before", "new screen");
  await open(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes() }, "/uz/portal/advocate/agent");
  await shot(page, "02");
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  await page.waitForTimeout(800);
  await shot(page, "03");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  await page.locator(".tha-appr__open").first().click();
  await page.waitForTimeout(800);
  await shot(page, "04");
  await page.getByRole("tab", { name: "Sozlamalar" }).click();
  await page.waitForTimeout(800);
  await shot(page, "05");
  void AGENT_ORDER;
});

test("admin usage", async ({ page }) => {
  test.skip(PHASE === "before", "new screen");
  await open(page, ADMIN, agentRoutes(), "/uz/admin/ceo/agent");
  await shot(page, "06");
});
