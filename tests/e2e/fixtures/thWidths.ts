import type { Page } from "@playwright/test";

// The owner's 15 widths, and the check every TH AI Agent sweep runs at each:
// no page-level sideways scroll, nothing past the right edge or out of its
// card, no text cut, no tab, tag or short label on a second line.
export const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];

export async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const roots = Array.from(document.querySelectorAll<HTMLElement>(sel));
    const name = (el: Element) => `${el.tagName}.${String(el.className).split(" ")[0]} "${(el.textContent || "").trim().slice(0, 32)}"`;
    const lines = (el: HTMLElement) => {
      const tops = new Set<number>();
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!(n.textContent || "").trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const rc of Array.from(r.getClientRects())) if (rc.width > 1) tops.add(Math.round(rc.bottom));
      }
      return tops.size;
    };
    for (const root of roots) {
      const card = (el: HTMLElement) => el.closest<HTMLElement>(".lx-card,.thai-intake,.ceo-sheet,.amodal__c") ?? root;
      for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,dt,dd,th,td,summary,legend,textarea,input,.dsel__btn")) {
        const rc = el.getBoundingClientRect();
        if (rc.width <= 1 || rc.height <= 1) continue;
        if (el.closest("[hidden],[aria-hidden='true'],.sr-only")) continue;
        let p = el.parentElement;
        let inScroller = false;
        while (p && p !== root) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === "auto" || ox === "scroll") { inScroller = true; break; }
          p = p.parentElement;
        }
        if (inScroller) continue;
        if (rc.right > vw + 1) out.push(`out ${name(el)}`);
        const c = card(el).getBoundingClientRect();
        if (rc.right > c.right + 1 || rc.left < c.left - 1) out.push(`card ${name(el)}`);
        const cs = getComputedStyle(el);
        const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll" && !["TEXTAREA", "INPUT"].includes(el.tagName);
        if (clipped && (el.children.length === 0 || cs.textOverflow === "ellipsis")) out.push(`clip ${name(el)}`);
        if (el.matches(".seg,.ex-tab,.tha-tag,.lxs-kpi__l,.tha-orders__l,.tha-field > span,.tha-fact,.tha-decide .btn,.tha-plan__fold,dt") && lines(el) > 1) out.push(`wrap ${name(el)}`);
      }
    }
    return [...new Set(out)].slice(0, 8);
  }, scope);
}

export async function sweep(page: Page, label: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(140);
    const r = await check(page, scope);
    if (r.length) bad.push(`${label} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}
