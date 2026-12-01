import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ADMIN, mockBackend, signIn } from "../mock";
import { adminExtra } from "./pdfAdminData";

// The superadmin PDF pages (S8, S9, S10, S17) at the owner's 15 widths in
// uz/ru/en, light and dark: no page-level horizontal scroll, nothing past
// the right edge, no text cut without a way to read it. Run on demand:
//   PDF_ADMIN_SWEEP=1 npx playwright test tests/e2e/pdf/pdfAdminSweep
test.skip(!process.env.PDF_ADMIN_SWEEP, "set PDF_ADMIN_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const PAGES = (process.env.PDF_ADMIN_PAGES || "reviews,payments,templates,help,call-center").split(",");

for (const lang of ["uz", "ru", "en"]) for (const theme of ["light", "dark"] as const) {
  test(`admin sweep ${lang} ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.addInitScript((th) => localStorage.setItem("lexgo_theme", th), theme);
    await mockBackend(page, await signIn(page, ADMIN, adminExtra()));
    const bad: string[] = [];
    for (const p of PAGES) {
      await page.setViewportSize({ width: 1470, height: 900 });
      await page.goto(`/${lang}/admin/${p}`, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.waitForTimeout(150);
        const r = await page.evaluate(() => {
          const out: string[] = [];
          const vw = window.innerWidth;
          if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
          const main = document.querySelector(".pbody__in") ?? document.body;
          for (const el of main.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,em,i,th,td")) {
            const rc = el.getBoundingClientRect();
            if (rc.width <= 1 || rc.height <= 1) continue;
            if (el.closest("[hidden],[aria-hidden='true'],.sr-only,.ptable__wrap,.scroller,.segs,[role='tablist']")) continue;
            if (rc.right > vw + 1) out.push(`out ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
            const cs = getComputedStyle(el);
            const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
            if (clipped && cs.textOverflow === "ellipsis" && (el.title || el.closest("[title]"))) continue;
            if (clipped && el.children.length === 0) out.push(`clip ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
          }
          return [...new Set(out)].slice(0, 6);
        });
        if (r.length) bad.push(`${p} @${w}: ${r.join(" | ")}`);
      }
    }
    const dir = join(process.cwd(), "coverage", "pdf-shots");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `admin-sweep-${lang}-${theme}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
