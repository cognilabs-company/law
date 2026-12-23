import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ORDER_ID, financials, order } from "./fixtures";

// BACKEND_HARDENING_CLIENT_IMPACT_2026-12-02.md: the screens it changed, at
// every width the product promises, in uz, ru and en — nothing overflows,
// nothing is cut, and the buttons and pills keep their words on one line.
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const LOCALES = ["uz", "ru", "en"] as const;

test.use({ colorScheme: "light" });
test.setTimeout(240_000);

async function problems(page: Page, scope: string, oneLine: string[]): Promise<string[]> {
  return page.evaluate(
    ({ scope, oneLine }) => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
      const root = document.querySelector(scope);
      if (!root) return [`${scope} missing`];
      const box = root.getBoundingClientRect();
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        if (el.closest(".sr-only")) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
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

async function sweep(page: Page, label: string, scope: string, oneLine: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    await page.locator(scope).first().scrollIntoViewIfNeeded();
    for (const p of await problems(page, scope, oneLine)) found.push(`${label} @${w}: ${p}`);
  }
  return found;
}

const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

const PAYMENTS = [
  { id: "p2", work_id: "PAY-R2QPM", amount: 300000, currency: "UZS", status: "partially_refunded", kind: "marketplace_order", description: "marketplace_order", order_id: "o-2", created_at: "2026-11-25T09:00:00Z" },
  { id: "p3", work_id: "PAY-X7EXP", amount: 250000, currency: "UZS", status: "cancelled", cancel_reason: "pending_expired", kind: "marketplace_order", description: "marketplace_order", order_id: ORDER_ID, created_at: "2026-11-24T09:00:00Z" },
  { id: "p4", work_id: "PAY-S9SUB", amount: 99000, currency: "UZS", status: "cancelled", cancel_reason: "pending_expired", kind: "subscription_plan", description: "monthly", created_at: "2026-11-20T09:00:00Z" },
];

for (const locale of LOCALES) {
  test(`payments history and an expired Click payment fit every width (${locale})`, async ({ page }) => {
    const expired = order({
      status: "pending_payment",
      payment_status: "cancelled",
      contact_unlocked: false,
      can_start_chat: false,
      price: 250000,
      service_title: "Mehnat shartnomasini tekshirish",
      payment: { id: "p3", status: "cancelled", cancel_reason: "pending_expired", amount: 250000, currency: "UZS", provider: "click" },
      details: { assignment_status: "payment_pending", client_status: "payment_required" },
    });
    const routes: Routes = {
      "/payments": { items: PAYMENTS },
      [`/marketplace/me/orders/${ORDER_ID}`]: expired,
      [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "cancelled", amount: 250000 }]),
      [`/marketplace/me/orders/${ORDER_ID}/timeline`]: { items: [] },
      "/payments/providers": { items: [{ provider: "click", enabled: true, label: "Click", status: "configured" }], fallback_provider: "click", currency: "UZS" },
    };
    await mockBackend(page, await signIn(page, CLIENT, routes));
    await page.goto(`/${locale}/portal/client/profile?tab=payments`);
    await hideDev(page);
    await expect(page.locator(".pf-repay").first()).toBeVisible();
    const found = await sweep(page, "payments", ".ptable__wrap", [".pf-repay", ".pf-pill"]);
    await page.goto(`/${locale}/portal/client/marketplace-orders/${ORDER_ID}`);
    await hideDev(page);
    await expect(page.locator('.odx-pay .ckp[data-state="expired"]')).toBeVisible();
    found.push(...(await sweep(page, "click", ".odx-pay .ckp", [".ckp__btn", ".ckp__pill", ".ckp__done-t b"])));
    expect(found).toEqual([]);
  });

  test(`seller order steps and the reset notice fit every width (${locale})`, async ({ page }) => {
    const routes: Routes = {
      "/lawyers/me/cases": { items: [{ id: "case-1", work_id: "CASE-K7M2Q", title: "Mehnat nizosi", status: "active", client_user_id: "u-client", order_id: "ord-9" }] },
      "/lawyers/me/clients": { items: [] },
      "/orders/ord-9/status-history": { items: [{ status: "in_progress", created_at: "2026-11-29T10:00:00Z" }, { status: "started", created_at: "2026-11-29T09:00:00Z" }] },
      "POST /auth/password/forgot": { verification_id: "v-1", expires_at: new Date(Date.now() + 5 * 60_000).toISOString() },
      "POST /auth/password/reset": { ok: true },
    };
    await mockBackend(page, await signIn(page, ADVOCATE, routes));
    await page.goto(`/${locale}/portal/advocate/cases`);
    await hideDev(page);
    await page.locator(".pcase--btn").first().click();
    await expect(page.locator(".ohist__next").first()).toBeVisible();
    const found = await sweep(page, "steps", ".ohist__next", [".ohist__btns button"]);
    await page.goto(`/${locale}/reset-password`);
    await page.waitForLoadState("networkidle");
    await page.locator('input[type="tel"]').click();
    await page.locator('input[type="tel"]').pressSequentially("901234567");
    await page.locator('button[type="submit"]').click();
    await page.locator('input[inputmode="numeric"]').pressSequentially("123456");
    await page.locator('input[type="password"]').first().fill("YangiParol2026");
    await page.locator('button[type="submit"]').click();
    await expect(page.locator(".plogin__c .btn")).toBeVisible();
    found.push(...(await sweep(page, "reset", ".plogin__c", [".btn", "h1"])));
    expect(found).toEqual([]);
  });
}
