import type { Page } from "@playwright/test";

// Width-sweep checks shared by the advocate agent sweeps: no page-level
// sideways scroll, nothing past the right edge, no cut text, no unexpected
// wraps in one-line controls, no squeezed text column.

export const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
export const ONE_LINE = ".agc-pill, .agc-acts > .btn, .agc-item__r .btn, .agc-code, .agc-item code, .lxs-h .btn, .agc-tabs button, .calev__type";
export const MIN_COL = [".agc-item__m", ".calev__m", ".agc-file > .cbx", ".agc-wf__h > b"];

export async function check(page: Page, scope: string): Promise<string[]> {
  await page.mouse.move(1, 1);
  return page.evaluate(({ sel, oneLine, minCol }) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const roots = [...document.querySelectorAll<HTMLElement>(sel)].filter((r) => r.getBoundingClientRect().width > 0);
    for (const root of roots) {
      for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,code,legend,textarea,input")) {
        const rc = el.getBoundingClientRect();
        if (rc.width <= 1 || rc.height <= 1) continue;
        if (el.closest("[hidden],[aria-hidden='true'],.sr-only")) continue;
        if (rc.right > vw + 1) out.push(`out ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
        const cs = getComputedStyle(el);
        const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll" && !["TEXTAREA", "INPUT"].includes(el.tagName);
        if (clipped && (el.children.length === 0 || cs.textOverflow === "ellipsis")) out.push(`clip ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      }
      // One-line controls: their own text lines only (icons ignored).
      for (const el of root.querySelectorAll<HTMLElement>(oneLine)) {
        if (el.getBoundingClientRect().width <= 1 || el.closest("[hidden]")) continue;
        const tops = new Set<number>();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!(n.textContent || "").trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          for (const b of r.getClientRects()) if (b.width > 0) tops.add(Math.round(b.bottom));
        }
        if (tops.size > 1) out.push(`wrap ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      }
      for (const s of minCol) for (const el of root.querySelectorAll<HTMLElement>(s)) {
        const w = el.getBoundingClientRect().width;
        if (w > 0 && w < 110) out.push(`squeezed ${s} ${Math.round(w)}px`);
      }
    }
    return [...new Set(out)].slice(0, 8);
  }, { sel: scope, oneLine: ONE_LINE, minCol: MIN_COL });
}

export async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}
