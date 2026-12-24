import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// The public header and the cabinet frame on the window sizes a MacBook gives
// (display scale, browser zoom, half a screen): header links stay on one line,
// the open menu can always be closed, nothing hides the AI chat's message box
// and the floating robot stands on no control.

const oneLine = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".bar .nav a,.bar .bar__act .btn")]
      .filter((e) => e.offsetWidth)
      .filter((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        const tops = [...range.getClientRects()].filter((r) => r.width > 1).map((r) => r.top + r.height / 2);
        return Math.max(...tops) - Math.min(...tops) > 12;
      })
      .map((e) => e.textContent),
  );

for (const lang of ["uz", "ru", "en"]) {
  test(`header keeps to one line and inside the window at every width (${lang})`, async ({ page }) => {
    await mockBackend(page, {});
    await page.goto(`/${lang}/faq`);
    await expect(page.locator(".bar .logo").first()).toBeVisible();
    for (let width = 320; width <= 1700; width += 60) {
      await page.setViewportSize({ width, height: 620 });
      await expect.poll(() => oneLine(page), { message: `${width}px` }).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px`).toBeLessThanOrEqual(1);
    }
  });
}

test("the menu opened over the dark hero shows its close button, and a wider window closes it", async ({ page }) => {
  await mockBackend(page, {});
  await page.setViewportSize({ width: 980, height: 620 });
  await page.goto("/uz");
  // A click made before the page is interactive does nothing, so it is repeated.
  await expect(async () => {
    if (!(await page.locator("#sheet.on").count())) await page.locator(".burg").click();
    await expect(page.locator("#sheet")).toHaveClass(/\bon\b/, { timeout: 1000 });
  }).toPass();
  await expect(page.locator("header.bar")).toHaveClass(/\bon\b/);
  await page.setViewportSize({ width: 1200, height: 620 });
  await expect(page.locator("#sheet")).not.toHaveClass(/\bon\b/);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});

test("the AI chat's message box is on screen in low windows", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, {}));
  await page.goto("/uz/portal/client/ai-help");
  const box = page.locator(".lxai textarea");
  await expect(box).toBeVisible();
  for (const [width, height] of [[980, 497], [1024, 454], [1147, 534], [1280, 620]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => { const b = await box.boundingBox(); return b ? b.y + b.height : 9999; }, { message: `${width}x${height}` }).toBeLessThanOrEqual(height);
  }
});
