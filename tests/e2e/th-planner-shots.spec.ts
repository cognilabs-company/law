import { test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S, prepare } from "./design1920/shots";
import { plannerRoutes } from "./fixtures/thAgent";

// Owner's pictures only: TH_SHOTS=<dir> TH_PHASE=before|after saves 1470×900
// viewport shots in Uzbek. Skipped in ordinary runs.
const DIR = process.env.TH_SHOTS;
const PHASE = process.env.TH_PHASE || "after";
test.skip(!DIR, "screenshot run only");
test.setTimeout(240_000);

const shot = (page: Page, n: string) => page.screenshot({ path: `${DIR}/${n}-${PHASE}.png` });
const tab = async (page: Page, name: string) => {
  await page.getByRole("tab", { name, exact: true }).click();
  await page.waitForTimeout(1200);
};

test("planner shots", async ({ page }) => {
  await prepare(page);
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), ADVOCATE_S.id);
  await page.setViewportSize({ width: 1470, height: 900 });
  await mockBackend(page, await signIn(page, ADVOCATE_S, { "POST /analytics/product/events": {}, ...mocksFor("advocate"), ...plannerRoutes(), "POST /agent/chat": { reply: "Ertaga soat 15:00 ga uchrashuv taklif qildim. Tasdiqlasangiz, kalendarga qo'shiladi.", run_id: "run-1", conversation_id: "conv-1", status: "waiting_lawyer", approvals: [{ id: "ap-pl-1", action_type: "agent.planner.change" }] } } as never));
  await page.goto("/uz/portal/advocate/agent", { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
  await page.locator(".tha-chat").waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);
  await shot(page, "01");

  // The rest of the page is about the panel under the tabs: bring it up.
  const up = async () => {
    await page.locator(".tha-bar").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(400);
  };
  await page.getByRole("textbox", { name: "Agentga savol" }).fill("Ertaga soat o'n beshga uchrashuv belgilang");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1500);
  await up();
  await shot(page, "02");

  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
  await tab(page, "Ish kartasi");
  await up();
  await shot(page, "03");
  await tab(page, "Xotira");
  await up();
  await shot(page, "04");
  await tab(page, "Hisobot va vaqt");
  await page.locator(".tha-once").evaluate((el) => el.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(400);
  await shot(page, "05");
});
