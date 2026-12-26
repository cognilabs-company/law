import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CALL_CENTER, CLIENT, mockBackend, signIn, type Who, type Routes, openDirectory } from "../mock";
import { financials } from "../fixtures";
import { COMPLAINT, ORDER_ID, REGIONS, SELLER, SERVICE, SERVICE_CONFIG, agreementRoutes, delivered, shopRoutes, withAgreement } from "./fixture";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// 15 widths × uz/ru/en for the new pieces (SWF_SWEEP=1): no page-wide
// sideways scroll, no clipped or overflowing text inside them.
test.skip(!process.env.SWF_SWEEP, "sweep only on request");
test.setTimeout(300_000);
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const LOCALES = ["uz", "ru", "en"];

async function check(page: Page, scope: string, label: string) {
  const bad = await page.evaluate((sel) => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth - doc.clientWidth > 1) out.push(`page overflow ${doc.scrollWidth - doc.clientWidth}px`);
    for (const root of document.querySelectorAll(sel)) {
      const rb = root.getBoundingClientRect();
      for (const el of root.querySelectorAll<HTMLElement>("*")) {
        if (el.closest(".sr-only,.sx-vh,canvas")) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (!own) continue;
        if (el.scrollWidth - el.clientWidth > 1 && cs.overflowX !== "visible") out.push(`clip: ${el.className} "${el.textContent!.trim().slice(0, 40)}"`);
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > rb.right + 1 || r.left < rb.left - 1)) out.push(`out: ${el.className} "${el.textContent!.trim().slice(0, 40)}"`);
      }
    }
    return out;
  }, scope);
  expect(bad, label).toEqual([]);
}

type Case = { name: string; who: Who; routes: () => Routes; url: (l: string) => string; scope: string; act?: (page: Page) => Promise<void> };
const CASES: Case[] = [
  { name: "client-agreement", who: CLIENT, routes: () => agreementRoutes({ order: withAgreement(["u-adv"]), signed: ["u-adv"] }), url: (l) => `/${l}/portal/client/marketplace-orders/${ORDER_ID}`, scope: ".swf" },
  { name: "seller-agreement", who: ADVOCATE, routes: () => agreementRoutes({ order: withAgreement([]), signed: [] }), url: (l) => `/${l}/portal/advocate/marketplace-orders/${ORDER_ID}`, scope: ".swf" },
  {
    name: "acceptance",
    who: CLIENT,
    routes: () => ({ [`/marketplace/me/orders/${ORDER_ID}`]: delivered({ complaint: { resolution: "invalid", resolved_at: "2026-12-15T10:00:00Z" }, rating: { available: false, value: 1 } }), [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([]) }),
    url: (l) => `/${l}/portal/client/marketplace-orders/${ORDER_ID}`,
    scope: ".swf",
  },
  {
    name: "service-travel",
    who: ADVOCATE,
    routes: () => ({ "/legal/compliance/capabilities": { travel: true }, "/regions": REGIONS, "/lawyers/me": { lawyer_name: "T", region: "tashkent" }, "/lawyers/me/services/manage": { items: [SERVICE], profile: { region: "tashkent", verification_status: "approved" } }, "/marketplace/me/services/s1/configuration": SERVICE_CONFIG }),
    url: (l) => `/${l}/portal/advocate/services`,
    scope: ".svtravel",
    act: async (p) => p.getByRole("article", { name: SERVICE.title }).locator("button").filter({ hasText: /Tahrirlash|Изменить|Edit/ }).first().click(),
  },
  {
    name: "purchase-travel",
    who: CLIENT,
    routes: () => shopRoutes(),
    url: (l) => `/${l}/lawyers/${SELLER}`,
    scope: ".mk-travel",
    act: async (p) => {
      await p.locator(".mk-buy__send, button").filter({ hasText: /Sotib olish|Купить|Buy/ }).last().click();
      await p.locator(".mk-travel .mk-seg__b").nth(1).click();
    },
  },
  {
    name: "operator-rework",
    who: CALL_CENTER,
    routes: () => ({ "/call-center/marketplace/complaints": { items: [COMPLAINT], total: 1 }, "/call-center/queue": { items: [] }, "/call-center/calls": { items: [] } }),
    url: (l) => `/${l}/admin/call-center?view=queues`,
    scope: ".opx-sheet .opx-field",
    act: async (p) => {
      await p.locator(".opx-qbtn, button").filter({ hasText: /Eng eski ishni|самую старую|the oldest job/i }).first().click();
      await p.locator(".opx-sheet .opx-choice button, .opx-sheet .opx-choice label").first().click();
    },
  },
];

for (const c of CASES) {
  for (const l of LOCALES) {
    test(`${c.name} ${l}`, async ({ page }) => {
      await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), c.who.id);
      await mockBackend(page, await signIn(page, c.who, c.routes()));
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(c.url(l));
      await page.waitForLoadState("networkidle").catch(() => undefined);
      if (c.act) await c.act(page);
      await page.locator(c.scope).first().waitFor({ timeout: 60_000 });
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.mouse.move(0, 0);
        await page.waitForTimeout(250);
        await check(page, c.scope, `${c.name} ${l} ${w}`);
      }
    });
  }
}
