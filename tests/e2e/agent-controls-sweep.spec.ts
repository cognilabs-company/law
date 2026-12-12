import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S, prepare } from "./design1920/shots";
import { ORDER_A, agentRoutes, calendarWithCase } from "./agentControls.data";

// The advocate agent controls (workflows, authority, packages, meeting
// briefing) at the owner's 15 widths in uz/ru/en: no page-level sideways
// scroll, nothing past the right edge, no cut text, no unexpected wraps in
// one-line controls, no squeezed text column.
// Run on demand: AGC_SWEEP=1 npx playwright test tests/e2e/agent-controls-sweep
test.skip(!process.env.AGC_SWEEP, "set AGC_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const ONE_LINE = ".agc-pill, .agc-acts > .btn, .agc-item__r .btn, .agc-code, .agc-item code, .lxs-h .btn, .agc-tabs button, .calev__type";
const MIN_COL = [".agc-item__m", ".calev__m", ".agc-file > .cbx", ".agc-wf__h > b"];

async function check(page: Page, scope: string): Promise<string[]> {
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

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

const T = {
  uz: { au: "Vakolatlar", pk: "Hujjat to'plamlari", indep: /Mustaqil/, waits: "kutadi", newGrant: "Yangi ruxsat", run: "Shu ruxsat bilan ishga tushirish", pick: /Buyurtmani tanlang/, review: "Ko'rib chiqish", list: "Ro'yxat", brief: "Uchrashuv oldidan brifing", schedule: "Eslatma qo'yish", authority: "Ruxsat" },
  ru: { au: "Полномочия", pk: "Пакеты документов", indep: /Независимо/, waits: "ждёт", newGrant: "Новое полномочие", run: "Запустить с этим полномочием", pick: /Выберите заказ/, review: "Проверить", list: "Список", brief: "Брифинг перед встречей", schedule: "Поставить напоминание", authority: "Полномочие" },
  en: { au: "Authority", pk: "Document packages", indep: /Independent/, waits: "waits for", newGrant: "New authority", run: "Start a run with this authority", pick: /Choose an order/, review: "Review", list: "List", brief: "Pre-meeting briefing", schedule: "Set reminder", authority: "Authority" },
} as const;

for (const lang of ["uz", "ru", "en"] as const) {
  test(`agent controls sweep ${lang}`, async ({ page }) => {
    const L = T[lang];
    const bad: string[] = [];
    await prepare(page);
    await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
    await mockBackend(page, await signIn(page, ADVOCATE_S, {
      ...mocksFor("advocate"),
      ...agentRoutes(),
      ...calendarWithCase(),
      "POST /agent/outreach/meetings/e2/briefing": { status: 201, json: { created: true, reminder: { id: "rem1", remind_at: new Date(Date.now() + 90 * 60_000).toISOString(), status: "scheduled" }, event_id: "e2", order_id: ORDER_A, cancel_path: "/agent/reminders/rem1/cancel" } },
    }));
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto(`/${lang}/portal/advocate/assistant`, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

    // Workflows: three orders, independent, one dependency; the list with a grant opened.
    const wf = page.locator("#agc-workflows");
    await wf.locator("#agc-wf-goal").fill("Tanlangan ishlar bo'yicha hujjatlarni tayyorlash va yetishmayotganini aniqlash");
    for (const code of ["MP-10390", "MP-10372", "MP-10368"]) await wf.locator(".agc-picks").first().getByRole("button", { name: new RegExp(code) }).click();
    await wf.getByRole("radio", { name: L.indep }).click();
    await wf.locator(".agc-dep").filter({ hasText: `MP-10372 ${L.waits}` }).getByRole("button", { name: "MP-10390" }).click();
    await wf.locator(".agc-item").filter({ hasText: "MP-10368" }).getByRole("button", { name: L.authority }).click();
    await sweep(page, "workflows", "#agc-panel-workflows", bad);

    // Authority: the grant form and the run form open.
    await page.getByRole("tab", { name: L.au }).click();
    const au = page.locator("#agc-authorities");
    await au.getByRole("button", { name: L.newGrant }).click();
    await au.locator(".agc-picks").getByRole("button", { name: /MP-10390/ }).click();
    await au.locator(".agc-tools label").first().click();
    await au.locator(".agc-wf").first().getByRole("button", { name: L.run }).click();
    await sweep(page, "authority", "#agc-panel-authorities", bad);

    // Packages: an order, two files, the review open.
    await page.getByRole("tab", { name: L.pk }).click();
    const pk = page.locator("#agc-packages");
    await pk.getByRole("button", { name: L.pick }).click();
    await page.getByRole("option", { name: /MP-10390/ }).click();
    await pk.locator(".agc-file label").first().click();
    await pk.locator(".agc-file label").nth(1).click();
    await pk.getByRole("button", { name: L.review }).first().click();
    await expect(pk.locator(".agc-manifest")).toBeVisible();
    await sweep(page, "packages", "#agc-panel-packages", bad);

    // Calendar: the list with the briefing action, then the dialog before and after scheduling.
    await page.goto(`/${lang}/portal/advocate/calendar`, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    await page.getByRole("tab", { name: L.list }).click();
    await sweep(page, "calendar", ".pbody", bad);
    await page.locator(".calp-main .calev").filter({ hasText: "Onlayn uchrashuv" }).getByRole("button", { name: L.brief }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.locator(".agc-src")).toBeVisible();
    await sweep(page, "briefing", '[role="dialog"]', bad);
    await dlg.getByRole("button", { name: L.schedule }).click();
    await expect(dlg.locator(".agc-sum")).toBeVisible();
    await sweep(page, "briefing-set", '[role="dialog"]', bad);

    const dir = join(process.cwd(), "test-results", "agc-sweep");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
