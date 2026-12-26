import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CLIENT, mockBackend, signIn, type Who } from "./mock";

// Every department at an address and with a menu of its own (web guide §1).
const MARKETER: Who = { id: "u-mark", name: "Test Marketolog", phone: "+998900000031", role: "client", backendRole: "marketing", roles: ["marketing"], permissions: ["ads.manage", "workspace.marketing"] };
const DEVELOPER: Who = { id: "u-dev", name: "Test Dasturchi", phone: "+998900000032", role: "client", backendRole: "developer", roles: ["developer"], permissions: ["workspace.developer"] };
const routes = (spaces: string[]) => ({
  "/workspace/spaces": { spaces },
  "/workspace/overview": { layout: { revision: 0, config: {} }, spaces, developer: false, requests: [], metrics: [] },
  "/workspace/inbox": { channels: [], threads: [], policies: [] },
  "/workspace/documents": [],
});
const menu = (page: Page) => page.locator(".psb__nav a.psb__link").evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname.replace(/^\/uz/, "")));
const ready = (page: Page) => expect(page.locator(".psb__nav a.psb__link").first()).toBeVisible({ timeout: 30_000 });

test("the administration's menu leads to the departments and holds none of their pages", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMIN, routes(["admin", "crm", "marketing", "legal", "developer"])));
  await page.goto("/uz/admin/roles");
  await ready(page);
  const admin = await menu(page);
  expect(admin).toEqual(expect.arrayContaining(["/admin", "/admin/roles", "/admin/payments", "/crm", "/marketing", "/hrm", "/legal-team", "/developer"]));
  for (const other of ["/crm/call-center", "/crm/meetings", "/marketing/ads", "/crm/reports"]) expect(admin).not.toContain(other);
  await page.locator('.psb__nav a[href="/uz/crm"]').click();
  await expect(page).toHaveURL(/\/uz\/crm$/);
  await expect(page.locator(".psb__dept")).toHaveText("CRM");
  const crm = await menu(page);
  expect(crm.length).toBeGreaterThan(4);
  expect(crm.every((h) => h === "/crm" || h.startsWith("/crm/"))).toBe(true);
  await expect(page.locator('.psb__nav a[aria-current="page"]')).toHaveAttribute("href", "/uz/crm");
});

test("the menu's search still reaches every department", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMIN, routes(["admin", "marketing"])));
  await page.goto("/uz/admin/roles");
  await ready(page);
  await page.locator('[data-ai-id="admin.nav.search"]').fill("Aksiyalar");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/uz\/marketing\/promotions$/);
});

test("an old address keeps working and shows the new one", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMIN, routes(["admin", "legal"])));
  await page.goto("/uz/admin/internal-documents?x=1");
  await expect(page).toHaveURL(/\/uz\/legal-team\?x=1$/);
  await expect(page.locator(".psb__dept")).toHaveText("Yuridik bo‘lim", { timeout: 30_000 });
  await page.goto("/uz/internal");
  await expect(page).toHaveURL(/\/uz\/hrm$/);
});

test("marketing works in its own department only", async ({ page }) => {
  await mockBackend(page, await signIn(page, MARKETER, routes(["marketing"])));
  await page.goto("/uz/admin");
  await expect(page).toHaveURL(/\/uz\/marketing\/reports$/, { timeout: 30_000 });
  await ready(page);
  expect(await menu(page)).toEqual(["/marketing", "/marketing/ads", "/marketing/promotions", "/marketing/reports"]);
  // One department: its name stands there, nothing to switch.
  await expect(page.locator("[data-space-switcher]")).toHaveCount(0);
  await page.goto("/uz/crm");
  await expect(page).toHaveURL(/\/uz\/marketing/, { timeout: 30_000 });
});

test("a developer has the figures asked for and the AI rules to approve", async ({ page }) => {
  await mockBackend(page, await signIn(page, DEVELOPER, routes(["developer"])));
  await page.goto("/uz/marketing");
  await expect(page).toHaveURL(/\/uz\/developer\/ai-rules$/, { timeout: 30_000 });
  await ready(page);
  expect(await menu(page)).toEqual(["/developer", "/developer/ai-rules"]);
  await page.getByRole("link", { name: "Panel so‘rovlari" }).click();
  await expect(page).toHaveURL(/\/uz\/developer$/);
});

test("someone signed out is told which department they are entering, a client is turned away", async ({ page }) => {
  await mockBackend(page, {});
  await page.goto("/uz/hrm");
  await expect(page).toHaveURL(/\/uz\/login$/, { timeout: 30_000 });
  await expect(page.getByText("HRM bo‘limiga kirish")).toBeVisible();
  await mockBackend(page, await signIn(page, CLIENT, {}));
  await page.goto("/uz/crm");
  await expect(page).toHaveURL(/\/uz\/portal\/client/, { timeout: 30_000 });
});
