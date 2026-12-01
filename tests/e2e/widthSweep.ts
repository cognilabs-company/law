import type { Page } from "@playwright/test";

// The width sweep used by the account-settings checks (same rules as
// account-closure-widths.spec.ts): at each of the 15 promised widths nothing
// scrolls the page sideways, nothing sticks out of its box or is cut, and the
// given selectors keep their words on one line.
export const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
export const LOCALES = ["uz", "ru", "en"] as const;

export async function problems(page: Page, scope: string, oneLine: string[]): Promise<string[]> {
  return page.evaluate(
    ({ scope, oneLine }) => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
      const root = document.querySelector(scope);
      if (!root) return [`${scope} missing`];
      const box = root.getBoundingClientRect();
      if (box.right > window.innerWidth + 1 || box.left < -1) out.push(`${scope} is wider than the window`);
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        // Screen-reader text (the .sr-only class, the code field's own hint and
        // anything clipped to 1px the same way), and tab rows that scroll
        // sideways by design.
        if (!r.width || !r.height || el.closest(".sr-only, .scue-x, .cslots__sr") || (r.width <= 1 && r.height <= 1)) continue;
        if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} sticks out of ${scope}`);
        if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") out.push(`${el.tagName.toLowerCase()}.${el.className} is cut`);
      }
      const lines = (el: HTMLElement): number => {
        const tops: number[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of Array.from(range.getClientRects())) {
            if (!r.width) continue;
            if (!tops.some((t) => Math.abs(t - r.top) < r.height / 2)) tops.push(r.top);
          }
        }
        return tops.length;
      };
      for (const sel of oneLine) {
        for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
          const n = lines(el);
          if (n > 1) out.push(`"${el.textContent?.trim()}" wraps onto ${n} lines (${Math.round(el.getBoundingClientRect().width)}px)`);
        }
      }
      return out;
    },
    { scope, oneLine },
  );
}

export async function sweep(page: Page, label: string, scope: string, oneLine: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    await page.locator(scope).first().scrollIntoViewIfNeeded();
    for (const p of await problems(page, scope, oneLine)) found.push(`${label} @${w}: ${p}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return found;
}

