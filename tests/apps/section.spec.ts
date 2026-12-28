import { expect, test, type Page } from "@playwright/test";
import { mocksFor } from "../e2e/design1920/data";
import { ADMIN, ADVOCATE, CALL_CENTER, CLIENT, mockBackend, signIn, type Routes, type Who } from "../e2e/mock";

// One section alone on its own domain (docs/SECTION_PROJECTS.md): it opens on
// itself, signs in there, and everything else is another site's.
type App = "admin" | "crm" | "hrm" | "marketing" | "pro";
const APP = process.env.APP as App;
const MARKETER: Who = { id: "u-mark", name: "Test Marketolog", phone: "+998900000031", role: "client", backendRole: "marketing", roles: ["marketing"], permissions: ["ads.manage", "workspace.marketing"] };
const HR: Who = { id: "u-hr", name: "Test Kadrlar", phone: "+998900000041", role: "client", backendRole: "hr_manager", roles: ["hr_manager"], permissions: ["internal_hr.manage"] };
const spaces = ["admin", "crm", "marketing", "hrm", "legal", "developer"];
const STAFF: Routes = {
  "/workspace/spaces": { spaces },
  "/workspace/overview": { layout: { revision: 0, config: {} }, spaces, developer: false, requests: [], metrics: [] },
  "/workspace/inbox": { channels: [], threads: [], policies: [] },
};
// Who works here, who does not, where it opens, and an address of another
// section with the place it must lead to.
const CASES: Record<App, { me: Who; stranger: Who; base: string; opens: RegExp; content: string; other: string; to: string }> = {
  admin: { me: ADMIN, stranger: MARKETER, base: "/admin", opens: /\/uz\/admin$/, content: ".psb__nav", other: "/uz/admin/crm/leads?x=1", to: "https://crm.test/uz/crm/leads?x=1" },
  crm: { me: ADMIN, stranger: MARKETER, base: "/crm", opens: /\/uz\/crm$/, content: ".psb__nav", other: "/uz/admin/roles", to: "https://admin.test/uz/admin/roles" },
  hrm: { me: HR, stranger: CLIENT, base: "/hrm", opens: /\/uz\/hrm$/, content: ".hn__link", other: "/uz/crm", to: "https://crm.test/uz/crm" },
  marketing: { me: MARKETER, stranger: CALL_CENTER, base: "/marketing", opens: /\/uz\/marketing$/, content: ".psb__nav", other: "/uz/hrm/employees", to: "https://hrm.test/uz/hrm/employees" },
  pro: { me: ADVOCATE, stranger: CLIENT, base: "/pro", opens: /\/uz\/portal\/advocate$/, content: ".lx-sb__me", other: "/uz/marketing", to: "https://main.test/uz/marketing" },
};
const { me, stranger, base, opens, content, other, to } = CASES[APP];
const routes = (): Routes => (APP === "pro" ? mocksFor("advocate") : STAFF);

// The other sites, so that nothing leaves this machine.
async function others(page: Page) {
  await page.route(/^https:\/\/[a-z]+\.test\//, (r) => r.fulfill({ contentType: "text/html", body: "<title>other</title>other site" }));
}
async function signInByForm(page: Page) {
  const phone = page.getByRole("textbox", { name: "Telefon" });
  await expect(async () => {
    await phone.fill("");
    await phone.pressSequentially("901112233");
    await expect(phone).toHaveValue(/90 111 22 33/, { timeout: 1500 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("textbox", { name: "Parol" }).fill("secret-pass-1");
  await page.getByRole("button", { name: "Davom etish" }).click();
}

test("the domain opens on its section and nothing else is served", async ({ request }) => {
  const root = await request.get("/", { maxRedirects: 0 });
  expect(root.status()).toBe(307);
  expect(root.headers().location).toMatch(new RegExp(`/uz${base}$`));
  expect((await request.get("/ru", { maxRedirects: 0 })).headers().location).toMatch(new RegExp(`/ru${base}$`));
  expect((await request.get(other, { maxRedirects: 0 })).headers().location).toBe(to);
  for (const p of ["/uz/portal/client", "/uz/services", "/ru/legal/terms"]) expect((await request.get(p, { maxRedirects: 0 })).headers().location).toBe(`https://main.test${p}`);
  const login = await (await request.get("/uz/login")).text();
  expect(login).toContain("· Tezkor Himoya</title>");
  expect(login).toContain('name="robots" content="noindex, nofollow"');
});

test("someone signed out signs in on this domain and lands on the section", async ({ page }) => {
  await others(page);
  const role = me.backendRole;
  await mockBackend(page, {
    ...routes(),
    "POST /auth/login": { access_token: "t1", refresh_token: "r1", user: { id: me.id, name: me.name, phone: me.phone, role } },
    "/auth/me": { id: me.id, name: me.name, phone: me.phone, role, roles: me.roles ?? [role], permissions: me.permissions ?? (role === "superadmin" ? ["*"] : []), is_primary_superadmin: role === "superadmin" },
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/uz\/login$/, { timeout: 30_000 });
  if (process.env.LAW_SHOTS) await page.screenshot({ path: `${process.env.LAW_SHOTS}/${APP}-kirish.png` });
  await signInByForm(page);
  await expect(page).toHaveURL(opens, { timeout: 30_000 });
  await expect(page.locator(content).first()).toBeVisible();
  expect(new URL(page.url()).host).toBe("localhost:3130");
});

test("the menu keeps to the section; other departments are full addresses", async ({ page }) => {
  await others(page);
  await mockBackend(page, await signIn(page, me, routes()));
  await page.goto("/uz/login");
  await expect(page).toHaveURL(opens, { timeout: 30_000 });
  await expect(page.locator(content).first()).toBeVisible();
  await page.waitForTimeout(1500);
  if (process.env.LAW_SHOTS) await page.screenshot({ path: `${process.env.LAW_SHOTS}/${APP}-bolim.png` });
  const links = await page.locator("a[href]").evaluateAll((l) => l.map((a) => (a as HTMLAnchorElement).href).filter((h) => h.startsWith("http")));
  const mine = links.filter((h) => new URL(h).host === "localhost:3130").map((h) => new URL(h).pathname);
  expect(mine.length).toBeGreaterThan(2);
  // Every link that stays is a page this project has.
  for (const path of new Set(mine)) {
    const res = await page.request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(200);
  }
  if (me === ADMIN && APP === "admin") {
    await page.locator('.psb__nav a[href="https://crm.test/uz/crm"]').click();
    await expect(page).toHaveURL("https://crm.test/uz/crm");
  }
});

test("an account with no work here is told so and can change to another", async ({ page }) => {
  await others(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockBackend(page, await signIn(page, stranger, { ...STAFF, "/workspace/spaces": { spaces: [] } }));
  await page.goto("/");
  const door = page.locator(`[data-app-door="${APP}"]`);
  await expect(door).toBeVisible({ timeout: 30_000 });
  await expect(door).toContainText("Bu bo‘limga ruxsatingiz yo‘q");
  await expect(door).toContainText(stranger.name);
  await expect(door.getByRole("link", { name: "Asosiy sayt" })).toHaveAttribute("href", "https://main.test");
  if (process.env.LAW_SHOTS) await page.screenshot({ path: `${process.env.LAW_SHOTS}/${APP}-ruxsat-yoq.png` });
  await door.getByRole("button", { name: "Boshqa hisob bilan kirish" }).click();
  await expect(page).toHaveURL(/\/uz\/login$/);
  await expect(page.getByRole("textbox", { name: "Telefon" })).toBeVisible();
});

if (APP === "crm")
  test("an operator works in the CRM's own workspace on this domain", async ({ page }) => {
    await others(page);
    await mockBackend(page, await signIn(page, CALL_CENTER, STAFF));
    await page.goto("/");
    await expect(page).toHaveURL(/\/uz\/crm\/call-center/, { timeout: 30_000 });
    await expect(page.locator("[data-app-door]")).toHaveCount(0);
  });
