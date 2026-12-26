import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn, openDirectory } from "./mock";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// The lawyers list takes seconds on the backend. A client who starts
// scrolling before it arrives must not see the page jump when it does: the
// hero's "Ko'p tanlanadi" chips (built from the sellers' services) used to
// appear late and push everything below down by a row (90 px on a desktop,
// 150 px on a phone).

const svc = (id: string, title: string, cat: string) => ({ id, service_id: id, title, category_id: cat, category_title: cat, base_price: 300000, selected_price: 300000, effective_price: 300000, currency: "UZS" });
const seller = (id: string, name: string, services: ReturnType<typeof svc>[]) => ({ user_id: id, name, seller_type: "advokat", region: "tashkent", rating: 4.8, reviews_count: 3, is_verified: true, services });
const LIST = {
  items: [
    seller("s1", "Advokat Birinchi", [svc("v1", "IT Park rezidenti bo‘lish", "c-it"), svc("v2", "Avans yoki zakalatni qaytarish", "c-civil")]),
    seller("s2", "Advokat Ikkinchi", [svc("v3", "Bankrotlik ishida vakillik", "c-biz")]),
  ],
  count: 2,
  total: 2,
};

for (const vp of [
  { name: "desktop", width: 1360, height: 900 },
  { name: "phone", width: 390, height: 844 },
]) {
  test(`lawyers page (${vp.name}): nothing moves when the list arrives mid-scroll`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await mockBackend(page, await signIn(page, CLIENT, {}));
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route(/\/api\/backend\/marketplace\/lawyers(\?|$)/, async (route) => {
      await held;
      await route.fulfill({ json: LIST });
    });
    await page.goto("/uz/portal/client/lawyers");
    const hero = page.locator(".mk-hero");
    await hero.waitFor();
    await page.locator(".pbody").evaluate((b) => (b.scrollTop = 300));
    const before = await hero.evaluate((h) => Math.round(h.getBoundingClientRect().height));
    const refBefore = await page.locator(".sp").first().evaluate((e) => Math.round(e.getBoundingClientRect().top));
    // While loading the held row is there but unseen and out of the tab order.
    const holding = page.locator(".mk-hero__ex[aria-hidden='true']");
    await expect(holding).toHaveCSS("visibility", "hidden");
    await expect(holding.locator("button").first()).toBeDisabled();

    release();
    await expect(page.locator(".mk-hero__ex button", { hasText: "IT Park" })).toBeVisible();
    const after = await hero.evaluate((h) => Math.round(h.getBoundingClientRect().height));
    const refAfter = await page.locator(".sp").first().evaluate((e) => Math.round(e.getBoundingClientRect().top));
    expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
    expect(Math.abs(refAfter - refBefore)).toBeLessThanOrEqual(2);
  });
}
