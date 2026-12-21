import { test, type Page } from "@playwright/test";
import { ADMIN, mockBackend, signIn, type Who } from "./mock";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { mocksFor } from "./design1920/data";
import { adminSosRoutes, advocateWorkspaceRoutes, clientWorkspaceRoutes } from "./workspaceSosData";

// Before/after pictures of the screens the 2026-12-21 web contract changes
// most, for the owner. Run with SOS_SHOTS=<dir> SOS_PHASE=before|after;
// skipped otherwise. Uzbek, light theme, viewport shots.
const DIR = process.env.SOS_SHOTS;
const PHASE = process.env.SOS_PHASE || "after";
test.skip(!DIR, "SOS_SHOTS not set");

const ME = { lawyer_name: "Sardor Misolov", region: "tashkent", bio: "", languages: ["uz"], specializations: [], experience_years: 8 };

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string, size = { width: 1470, height: 900 }) {
  await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.addInitScript((id) => {
    localStorage.setItem("lexgo_theme", "light");
    localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
  }, who.id);
  await mockBackend(page, await signIn(page, who, routes));
  await page.goto(path);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" }).catch(() => undefined);
  await page.mouse.move(2, 2);
}
const snap = (page: Page, n: string) => page.screenshot({ path: `${DIR}/${n}-${PHASE}.png` });

test("01 client SOS, desktop", async ({ page }) => {
  await open(page, CLIENT_M, { ...mocksFor("client"), ...clientWorkspaceRoutes() }, "/uz/portal/client/sos");
  await snap(page, "01");
});

test("02 client SOS, phone", async ({ page }) => {
  await open(page, CLIENT_M, { ...mocksFor("client"), ...clientWorkspaceRoutes() }, "/uz/portal/client/sos", { width: 390, height: 844 });
  await snap(page, "02");
});

test("03 advocate SOS work", async ({ page }) => {
  await open(page, ADVOCATE_S, { ...mocksFor("advocate"), ...advocateWorkspaceRoutes() }, "/uz/portal/advocate/urgent");
  await snap(page, "03");
});

test("04 advocate duty settings", async ({ page }) => {
  await open(page, ADVOCATE_S, { ...mocksFor("advocate"), "/lawyers/me": ME, ...advocateWorkspaceRoutes() }, "/uz/portal/advocate/profile?tab=work");
  await page.locator("#duty, .wsp-duty").first().scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
  await snap(page, "04");
});

test("05 admin SOS prices", async ({ page }) => {
  test.skip(PHASE === "before", "the page is new");
  await open(page, ADMIN, adminSosRoutes(), "/uz/admin/sos-settings");
  await snap(page, "05");
});
