import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { agentRoutes, AGENT_ORDER, AGENT_ORDER_2, clientRinging, interviewInbox, proRequested, proReview } from "./fixtures/thAgent";

// The interview follow-up (guide 2026-12-21) at the owner's 15 widths in
// uz/ru/en: inbox drawer/sheet, review side by side, case-card decisions,
// the client's ring (inline and floating) and the call bar.
// Run on demand: TH_SWEEP=1 npx playwright test tests/e2e/th-interview-widths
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
      const card = (el: HTMLElement) => el.closest<HTMLElement>(".lx-card,.thai-intake,.ceo-sheet,.amodal__c,.tha-sheet,.thc-ring,.thc-bar") ?? root;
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
        if (el.matches(".seg,.ex-tab,.tha-tag,.lxs-kpi__l,.tha-orders__l,.tha-field > span,dt,.tha-badge,.thc-chip") && lines(el) > 1) out.push(`wrap ${name(el)}`);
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


const pro = (over: Record<string, unknown> = {}) => ({
  ...mocksFor("advocate"),
  ...agentRoutes(),
  "/agent/assistant/interviews": interviewInbox(),
  [`/agent/assistant/intake/${AGENT_ORDER}`]: proReview(),
  [`/agent/assistant/intake/${AGENT_ORDER_2}`]: proRequested(),
  ...over,
});

for (const lang of ["uz", "ru", "en"] as const) {
  test(`TH AI Agent interview widths ${lang}`, async ({ page }) => {
    const bad: string[] = [];
    await open(page, ADVOCATE_S, pro(), `/${lang}/portal/advocate/agent`);
    await expect(page.locator(".tha-inbox-btn .tha-badge")).toBeVisible({ timeout: 60000 });
    await sweep(page, "head", ".tha-bar", bad);
    await page.locator(".tha-inbox-btn").click();
    await expect(page.locator(".tha-sheet")).toBeVisible();
    await sweep(page, "inbox", ".tha-sheet", bad);
    await page.keyboard.press("Escape");

    await page.getByRole("tab", { name: TAB[lang][3], exact: true }).click();
    await expect(page.locator(".thai-rev")).toBeVisible({ timeout: 30000 });
    await sweep(page, "review", ".tha", bad);
    await page.locator(".thai-rev .btn").nth(1).click();
    await sweep(page, "review-edit", ".tha", bad);

    await page.locator(".tha-orders .dsel__btn").click();
    await page.getByRole("option").filter({ hasText: "MP-10431" }).click();
    await page.getByRole("tab", { name: TAB[lang][1], exact: true }).click();
    await expect(page.locator(".tha-case .thai-intake .btn").first()).toBeVisible({ timeout: 30000 });
    await sweep(page, "case-requested", ".tha", bad);

    await page.context().clearCookies();
    await open(page, ADVOCATE_S, pro({ [`/agent/assistant/intake/${AGENT_ORDER}`]: proReview(AGENT_ORDER, { state: "active", revision: 8, draft: "", app_call: { id: "c-9", state: "missed", retry_at: Math.floor(Date.now() / 1000) + 3600 } }) }), `/${lang}/portal/advocate/agent`);
    await page.locator(".tha-orders .dsel__btn").click();
    await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
    await page.getByRole("tab", { name: TAB[lang][1], exact: true }).click();
    await expect(page.locator(".tha-case .thai-intake__call")).toBeVisible({ timeout: 30000 });
    await sweep(page, "case-retry", ".tha", bad);

    await page.context().clearCookies();
    await open(page, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, "/agent/assistant/intake/o-1": clientRinging("o-1", { app_call: { id: "call-1", state: "ringing", expires_at: Math.floor(Date.now() / 1000) + 600 } }) }, `/${lang}/portal/client/cases`);
    await expect(page.locator(".thc-ring--inline")).toBeVisible({ timeout: 60000 });
    await sweep(page, "client-ring-inline", ".thai-intake", bad);
    // Elsewhere in the cabinet the same ring floats.
    await page.locator(`.psb a[href$="/portal/client/documents"]`).first().click();
    await page.waitForURL(/\/portal\/client\/documents/);
    await expect(page.locator(".thc-ring")).toBeVisible({ timeout: 30000 });
    await sweep(page, "client-ring", ".thc-ring", bad);

    expect(bad, bad.join("\n")).toEqual([]);
  });
}
