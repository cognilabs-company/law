import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";

// The advocate's lists on real-shaped data (long names, phone and order
// number in one line): at the widths of phones, tablets and Mac windows no
// text of a row may lie over another, and no page may scroll sideways.
const WIDTHS = [320, 390, 768, 1024, 1147, 1280, 1470, 1920];
const PAGES = ["marketplace-orders", "clients", "cases", "calendar", "services", "files"];

const overlaps = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const main = document.querySelector(".pbody")!;
    const texts: { r: DOMRect; t: string }[] = [];
    const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement!;
      if (!n.textContent!.trim() || el.closest("[aria-hidden=true],script,style") || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2) continue; // a label only for screen readers
      const g = document.createRange();
      g.selectNodeContents(n);
      for (const r of g.getClientRects()) if (r.width > 2 && r.height > 2) texts.push({ r, t: n.textContent!.trim().slice(0, 30) });
    }
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i].r, b = texts[j].r;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 3 && h > Math.min(a.height, b.height) * 0.45) out.push(`${texts[i].t} / ${texts[j].t}`);
      }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push("the page scrolls sideways");
    return out;
  });

for (const path of PAGES) {
  test(`advocate ${path}: nothing overlaps from a phone to a wide screen`, async ({ page }) => {
    await mockBackend(page, await signIn(page, ADVOCATE, mocksFor("advocate")));
    await page.goto(`/uz/portal/advocate/${path}`);
    await expect(page.locator(".pbody")).toBeVisible();
    await page.waitForLoadState("networkidle");
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 745 });
      await page.waitForTimeout(250);
      expect(await overlaps(page), `${width}px`).toEqual([]);
    }
  });
}
