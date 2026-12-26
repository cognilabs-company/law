import { expect, test, type Page } from "@playwright/test";
import { mocksFor } from "./design1920/data";
import { CLIENT, mockBackend, signIn, type Routes, openDirectory } from "./mock";
import { agoMin } from "./workspaceSosData";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// The client's dashboard by the 2026-12-21 web guide §2: search and the legal
// areas lead, an open SOS case is on the page, and so are the services opened
// last. Mocked backend only.

test.use({ colorScheme: "light", locale: "uz-UZ" });
const RECENT = [
  { id: "svc-1", title: "Mehnat nizosi bo'yicha maslahat", category: "Mehnat", sellerId: "u-adv", sellerName: "Sardor Misolov", at: 2 },
  { id: "svc-2", title: "Ijara shartnomasini tekshirish", category: "Uy-joy", sellerId: "", sellerName: "", at: 1 },
];
const sos = (over: Record<string, unknown> = {}) => ({ id: "sos-1", category: "traffic_accident", title: "SOS traffic_accident", status: "operator_connected", description: "", client_user_id: CLIENT.id, operator_user_id: "u-cc", operator_name: "Dilshod Operator", chat_room_id: null, operator_call_id: null, payment_id: null, payment_status: "not_created", timeline: [], terminal: false, created_at: agoMin(10), ...over });

async function open(page: Page, routes: Routes, recent: unknown[] = []) {
  await page.addInitScript(
    ([id, list]) => {
      localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
      localStorage.setItem(`th.recentServices.v1:${id}`, list);
    },
    [CLIENT.id, JSON.stringify(recent)],
  );
  await mockBackend(page, await signIn(page, CLIENT, { ...mocksFor("client"), ...routes }));
  await page.goto("/uz/portal/client");
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
}

for (const width of [1440, 390])
  test(`search and the areas lead, then the open SOS case and the services opened last (${width})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, { "/sos/me": { items: [sos(), sos({ id: "sos-0", status: "completed", terminal: true })], total: 2 } }, RECENT);
    const block = page.locator('[data-ai-id="home.sos"]');
    await expect(block.locator('[data-case="sos-1"]')).toContainText("Operator siz bilan ishlamoqda");
    await expect(block.locator("[data-case]")).toHaveCount(1);
    await expect(block).not.toContainText("traffic_accident");
    const top = async (sel: string) => (await page.locator(sel).boundingBox())!.y;
    const order = [await top('.cx [role="search"]'), await top(".cx-areas__grid"), await top('[data-ai-id="home.sos"]'), await top('[data-tour="services"]'), await top('[data-ai-id="home.recent"]'), await top('[data-tour="ai-ask"]')];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const recent = page.locator('[data-ai-id="home.recent"] a');
    await expect(recent).toHaveCount(2);
    await expect(recent.nth(0)).toHaveAttribute("href", "/uz/portal/client/lawyers/u-adv?buy=svc-1");
    await expect(recent.nth(1)).toHaveAttribute("href", "/uz/portal/client/lawyers?service=svc-2");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await block.locator('[data-case="sos-1"]').click();
    await expect(page).toHaveURL(/\/portal\/client\/sos\/sos-1$/);
  });

test("with no open case the SOS block is one line with the hotline", async ({ page }) => {
  await open(page, { "/sos/me": { items: [], total: 0 } });
  const block = page.locator('[data-ai-id="home.sos"]');
  await expect(block).toContainText("Operator hozir bepul gaplashadi");
  await expect(block.locator('[data-ai-id="home.sos.call"]')).toHaveAttribute("href", /^tel:/);
  await expect(block.locator('[data-ai-id="home.sos.open"]')).toHaveAttribute("href", "/uz/portal/client/sos");
  await expect(page.locator('[data-ai-id="home.recent"]')).toHaveCount(0);
});

test("SOS cases that could not be read are said to be so, with a retry", async ({ page }) => {
  let down = true;
  await open(page, { "/sos/me": () => (down ? { status: 503, json: { detail: "unavailable" } } : { items: [sos()], total: 1 }) });
  const block = page.locator('[data-ai-id="home.sos"]');
  await expect(block.getByRole("alert")).toContainText("yuklab bo‘lmadi");
  down = false;
  await block.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(block.locator('[data-case="sos-1"]')).toBeVisible();
});
