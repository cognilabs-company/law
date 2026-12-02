import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";
import { statsAnswer } from "./design1920/sellerStats";

// «Natijalarim» at the owner's 15 widths in uz/ru/en, with the longest
// figures a busy seller may reach (billions of so'm, response time in
// hours) and the 26-week period: no page-level sideways scroll, nothing past
// the block's or the tile's edge, no clipped text, and the one-line parts
// (labels, figures, notes, axis, period buttons) stay on one line.
// Run on demand: RES_SWEEP=1 npx playwright test tests/e2e/seller-results-sweep
test.skip(!process.env.RES_SWEEP, "set RES_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];

function heavy(_body: unknown, url: URL) {
  const n = Number(url.searchParams.get("weeks") ?? 8);
  const a = statsAnswer("busy", n);
  a.weeks = a.weeks.map((w, i) => ({ ...w, new_orders: w.new_orders * 211, net_amount: w.net_amount * 97, profile_views: 1234 + i, average_response_seconds: i === a.weeks.length - 1 ? 7140 : w.average_response_seconds }));
  return { ...a, totals: { clients: 12_345, orders: 123_456, completed_orders: 98_765, gross_amount: 1_548_000_000, net_amount: 1_254_000_000, average_response_seconds: 6300, profile_views: 123_456 } };
}

async function check(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const root = document.querySelector<HTMLElement>(".lxs-res");
    if (!root) return ["no .lxs-res"];
    const rb = root.getBoundingClientRect();
    if (rb.right > vw + 1) out.push(`block past the viewport ${Math.round(rb.right)} > ${vw}`);
    for (const el of root.querySelectorAll<HTMLElement>("b,span,small,button,h2,p,li,i")) {
      const rc = el.getBoundingClientRect();
      if (rc.width <= 1 && rc.height <= 1) continue;
      if (rc.right > rb.right + 1) out.push(`past the block ${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      const tile = el.closest<HTMLElement>(".lxs-res__tile");
      if (tile && el !== tile && rc.right > tile.getBoundingClientRect().right + 1) out.push(`past the tile ${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      const cs = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && el.children.length === 0) out.push(`clip ${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
    }
    // One-line parts: no wrap. The text's own line boxes are measured (a
    // button's fixed height says nothing about its text).
    for (const el of root.querySelectorAll<HTMLElement>(".lxs-res__l,.lxs-res__v,.lxs-res__note,.lxs-res__axis span,.lxs-res__seg button,#lxs-res-h")) {
      const r = document.createRange();
      r.selectNodeContents(el);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0.5 && x.height > 0.5);
      if (!rects.length) continue;
      const span = Math.max(...rects.map((x) => x.bottom)) - Math.min(...rects.map((x) => x.top));
      const tallest = Math.max(...rects.map((x) => x.height));
      if (span > tallest * 1.5) out.push(`wraps ${el.className || el.id} "${(el.textContent || "").trim().slice(0, 40)}"`);
    }
    return [...new Set(out)].slice(0, 8);
  });
}

for (const locale of ["uz", "ru", "en"]) {
  test(`«Natijalarim» holds at every width (${locale})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript((id) => {
      localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
      localStorage.setItem("lexgo_theme", "light");
    }, ADVOCATE_S.id);
    const routes = await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), "/marketplace/me/stats": heavy });
    await mockBackend(page, routes);
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto(`/${locale}/portal/advocate`);
    await expect(page.locator(".lxs-res__tile")).toHaveCount(6);
    await page.locator(".lxs-res__seg button").last().click();
    await expect(page.locator(".lxs-res__tile--orders .lxs-res__bar")).toHaveCount(26);
    const bad: string[] = [];
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(250);
      const issues = await check(page);
      if (issues.length) bad.push(`${w}: ${issues.join(" | ")}`);
    }
    console.log(`[${locale}] ${bad.length ? bad.join("\n") : "clean"}`);
    expect(bad).toEqual([]);
  });
}
