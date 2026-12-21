import { test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M, prepare } from "./design1920/shots";
import { agentRoutes, AGENT_ORDER, AGENT_ORDER_2, clientRinging, interviewInbox, proRequested, proReview } from "./fixtures/thAgent";

// Owner's pictures for the interview follow-up: TH_SHOTS=<dir>
// TH_PHASE=before|after. Same mocked data in both phases. Skipped otherwise.
const DIR = process.env.TH_SHOTS;
const PHASE = process.env.TH_PHASE || "after";
const AFTER = PHASE === "after";
test.skip(!DIR, "screenshot run only");

const proRoutes = () => ({
  ...mocksFor("advocate"),
  ...agentRoutes(),
  "/agent/assistant/interviews": interviewInbox(),
  [`/agent/assistant/intake/${AGENT_ORDER}`]: proReview(),
  [`/agent/assistant/intake/${AGENT_ORDER_2}`]: proRequested(),
});

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string, size = { width: 1470, height: 900 }) {
  await prepare(page);
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize(size);
  await mockBackend(page, await signIn(page, who, { "POST /analytics/product/events": {}, ...routes } as never));
  await page.goto(path, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
  await page.waitForTimeout(900);
}
const shot = (page: Page, n: string) => page.screenshot({ path: `${DIR}/${n}-${PHASE}.png` });
async function pick(page: Page, work: string) {
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: work }).click();
}

test("agent inbox", async ({ page }) => {
  await open(page, ADVOCATE_S, proRoutes(), "/uz/portal/advocate/agent");
  if (AFTER) await page.locator(".tha-inbox-btn").click();
  await page.waitForTimeout(700);
  await shot(page, "01");
});

test("case card", async ({ page }) => {
  await open(page, ADVOCATE_S, proRoutes(), "/uz/portal/advocate/agent");
  await pick(page, "MP-10431");
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  await page.waitForTimeout(1000);
  await shot(page, "02");
});

test("approvals", async ({ page }) => {
  await open(page, ADVOCATE_S, proRoutes(), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  await page.waitForTimeout(1200);
  await shot(page, "03");
});

test("client cases", async ({ page }) => {
  await open(page, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, "/agent/assistant/intake/o-1": clientRinging() }, "/uz/portal/client/cases");
  await shot(page, "04");
});

test("agent inbox phone", async ({ page }) => {
  await open(page, ADVOCATE_S, proRoutes(), "/uz/portal/advocate/agent", { width: 390, height: 844 });
  if (AFTER) await page.locator(".tha-inbox-btn").click();
  await page.waitForTimeout(700);
  await shot(page, "05");
});
