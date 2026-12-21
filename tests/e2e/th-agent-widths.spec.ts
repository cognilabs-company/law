import { expect, test, type Page } from "@playwright/test";
import { ADMIN, mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { agentIntake, agentRoutes } from "./fixtures/thAgent";

// TH AI Agent screens at the owner's 15 widths in uz/ru/en: no page-level
// sideways scroll, nothing past the right edge or out of its card, no text
// cut, no tab, tag or label wrapping onto a second line.
// Run on demand: TH_SWEEP=1 npx playwright test tests/e2e/th-agent-widths
test.skip(!process.env.TH_SWEEP, "set TH_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const TAB = { uz: ["Suhbat", "Ish kartasi", "Xotira", "Tasdiqlar", "Hisobot va vaqt", "Sozlamalar", "Vazifalar"], ru: ["Чат", "Карточка дела", "Память", "Подтверждения", "Отчёты и время", "Настройки", "Задачи"], en: ["Chat", "Case card", "Memory", "Approvals", "Reports and time", "Settings", "Tasks"] } as const;

async function check(page: Page, scope: string): Promise<string[]> {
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
        if (el.matches(".seg,.ex-tab,.tha-tag,.lxs-kpi__l,.tha-orders__l,.tha-field > span,dt") && lines(el) > 1) out.push(`wrap ${name(el)}`);
      }
    }
    return [...new Set(out)].slice(0, 8);
  }, scope);
}

async function sweep(page: Page, label: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(140);
    const r = await check(page, scope);
    if (r.length) bad.push(`${label} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize({ width: 1470, height: 900 });
  await mockBackend(page, await signIn(page, who, { "POST /analytics/product/events": {}, ...routes } as never));
  await page.goto(path, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
}

for (const lang of ["uz", "ru", "en"] as const) {
  test(`TH AI Agent widths ${lang}`, async ({ page }) => {
    const bad: string[] = [];
    await open(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes() }, `/${lang}/portal/advocate/agent`);
    await expect(page.locator(".tha-chat")).toBeVisible({ timeout: 60000 });
    await sweep(page, "chat", ".tha", bad);
    await page.locator(".tha-orders .dsel__btn").click();
    await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
    for (const [i, tab] of TAB[lang].entries()) {
      if (i === 0) continue;
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await page.waitForTimeout(500);
      if (i === 3) await page.locator(".tha-appr__open").first().click();
      if (i === 6) {
        // Tasks with no order: the reminders card too.
        await sweep(page, `tab-${tab}-order`, ".tha", bad);
        await page.locator(".tha-orders .dsel__btn").click();
        await page.getByRole("option").first().click();
        await page.waitForTimeout(500);
      }
      await page.waitForTimeout(300);
      await sweep(page, `tab-${tab}`, ".tha", bad);
    }

    await page.context().clearCookies();
    await open(page, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, "/agent/assistant/intake/o-1": agentIntake("o-1") }, `/${lang}/portal/client/cases`);
    await expect(page.locator(".thai-intake")).toBeVisible({ timeout: 60000 });
    await sweep(page, "client-intake", ".thai-intake", bad);

    await page.context().clearCookies();
    await open(page, ADMIN, agentRoutes(), `/${lang}/admin/ceo/agent`);
    await expect(page.locator(".ceo-kpis")).toBeVisible({ timeout: 60000 });
    await sweep(page, "admin-usage", ".ceo-sheet,.ex-tabs", bad);

    expect(bad, bad.join("\n")).toEqual([]);
  });
}
