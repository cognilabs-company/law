import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Mock, type Routes } from "./mock";
import { ORDER_ID, financials, order } from "./fixtures";

// WEB_HARDENING_ANSWERS_2026-12-02.md: the screens it changed, at every width
// the product promises, in uz, ru and en — nothing overflows, nothing is cut,
// and buttons, pills and titles keep their words on one line.
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const LOCALES = ["uz", "ru", "en"] as const;

test.use({ colorScheme: "light" });
test.setTimeout(300_000);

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
const EXPIRED = { cancel_reason: "pending_expired", expired_at: "2026-11-26T09:00:00Z" };
const NOT_PAYABLE = { status: 409, json: { detail: { code: "payment_not_payable", status: "cancelled" } } };

const orderRoutes = (provider: "click" | "atmos"): Routes => ({
  [`/marketplace/me/orders/${ORDER_ID}`]: order({
    status: "waiting_payment",
    payment_status: "cancelled",
    contact_unlocked: false,
    can_start_chat: false,
    price: 250000,
    service_title: "Mehnat shartnomasini tekshirish",
    payment: { id: "p3", status: "cancelled", provider_payload: EXPIRED, amount: 250000, currency: "UZS", provider },
    details: { assignment_status: "payment_pending", client_status: "payment_required" },
  }),
  [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "cancelled", amount: 250000 }]),
  [`/marketplace/me/orders/${ORDER_ID}/timeline`]: { items: [] },
  "/payments/providers": {
    items: [
      { provider: "click", enabled: true, label: "Click", status: "configured" },
      { provider: "atmos", enabled: true, label: "ATMOS", status: "configured" },
    ],
    fallback_provider: "click",
    currency: "UZS",
  },
  [`POST /payments/p3/${provider}/checkout`]: NOT_PAYABLE,
});

async function lastSocket(mock: Mock, part: string) {
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes(part)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await new Promise((r) => setTimeout(r, 1500));
  const all = mock.sockets.filter((s) => s.url.includes(part));
  return all[all.length - 1];
}

for (const locale of LOCALES) {
  for (const provider of ["click", "atmos"] as const) {
    test(`a refused ${provider} reopen fits every width (${locale})`, async ({ page, context }) => {
      context.on("page", (p) => void p.close().catch(() => undefined));
      await mockBackend(page, await signIn(page, CLIENT, orderRoutes(provider)));
      await page.setViewportSize({ width: 1470, height: 900 });
      await page.goto(`/${locale}/portal/client/marketplace-orders/${ORDER_ID}`);
      await hideDev(page);
      const scope = provider === "click" ? ".odx-pay .ckp" : ".ckp--atmos";
      const panel = page.locator(scope).first();
      await panel.locator(".ckp__btn").click();
      await expect(panel.locator(".ckp__btn")).toHaveCount(0);
      expect(await sweep(page, provider, scope, [".ckp__pill", ".ckp__done-t b"])).toEqual([]);
    });
  }

  for (const from of ["new", "paid"]) {
    test(`seller step buttons from ${from} fit every width (${locale})`, async ({ page }) => {
      const routes: Routes = {
        "/lawyers/me/cases": { items: [{ id: "case-1", work_id: "CASE-K7M2Q", title: "Mehnat nizosi", status: "active", client_user_id: "u-client", order_id: "ord-9" }] },
        "/lawyers/me/clients": { items: [] },
        "/orders/ord-9/status-history": { items: [{ status: from, created_at: "2026-11-29T09:00:00Z" }] },
      };
      await mockBackend(page, await signIn(page, ADVOCATE, routes));
      await page.setViewportSize({ width: 1470, height: 900 });
      await page.goto(`/${locale}/portal/advocate/cases`);
      await hideDev(page);
      await page.locator(".pcase--btn").first().click();
      await expect(page.locator(".ohist__btns button").first()).toBeVisible();
      expect(await sweep(page, `steps from ${from}`, ".ohist__next", [".ohist__btns button"])).toEqual([]);
    });
  }

  // The refusal is told in a toast whose title and body are clamped (2 and 3
  // lines): every width must show the whole sentence.
  const REFUSALS: Record<string, { status: number; json: unknown }> = {
    moved: { status: 409, json: { detail: { code: "order_status_transition_invalid", current_status: "client_confirmation", requested_status: "result_ready", allowed_next_statuses: ["in_progress"] } } },
    role: { status: 403, json: { detail: { code: "order_status_forbidden_for_role", current_status: "accepted", requested_status: "result_ready", allowed_next_statuses: ["started", "in_progress", "result_ready"] } } },
    none: { status: 403, json: { detail: { code: "order_status_forbidden_for_role", current_status: "accepted", requested_status: "result_ready", allowed_next_statuses: [] } } },
    plain: { status: 409, json: { detail: "conflict" } },
  };
  for (const [kind, answer] of Object.entries(REFUSALS)) {
    test(`a refused step (${kind}) is told whole at every width (${locale})`, async ({ page }) => {
      const routes: Routes = {
        "/lawyers/me/cases": { items: [{ id: "case-1", work_id: "CASE-K7M2Q", title: "Mehnat nizosi", status: "active", client_user_id: "u-client", order_id: "ord-9" }] },
        "/lawyers/me/clients": { items: [] },
        "/orders/ord-9/status-history": { items: [{ status: "accepted", created_at: "2026-11-29T09:00:00Z" }] },
        "PATCH /orders/ord-9/status": answer,
      };
      await mockBackend(page, await signIn(page, ADVOCATE, routes));
      await page.setViewportSize({ width: 1470, height: 900 });
      await page.goto(`/${locale}/portal/advocate/cases`);
      await hideDev(page);
      await page.locator(".pcase--btn").first().click();
      const found: string[] = [];
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: 900 });
        const btn = page.locator(".ohist__btns button").first();
        if (!(await btn.count())) break;
        await btn.scrollIntoViewIfNeeded();
        await btn.click();
        const card = page.locator(".ntf__card").first();
        await expect(card).toBeVisible();
        await page.waitForTimeout(400);
        const cut = await card.evaluate((el) =>
          Array.from(el.querySelectorAll<HTMLElement>(".ntf__t, .ntf__b"))
            .filter((x) => x.scrollHeight > x.clientHeight + 1 || x.scrollWidth > x.clientWidth + 1)
            .map((x) => `"${x.textContent?.trim()}" is cut (${Math.round(x.getBoundingClientRect().width)}px)`),
        );
        for (const c of cut) found.push(`@${w}: ${c}`);
        if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) found.push(`@${w}: page scrolls sideways`);
      }
      expect(found).toEqual([]);
    });
  }

  test(`a chat with no access fits every width (${locale})`, async ({ page }) => {
    const ROOM = "room-1";
    const mock = await mockBackend(
      page,
      await signIn(page, CLIENT, {
        [`/secure-chats/${ROOM}/messages`]: { items: [] },
        [`/secure-chats/${ROOM}`]: { id: ROOM, title: "Test xizmat", participants: [{ user_id: "u-client" }, { user_id: "u-adv", name: "Test Advokat" }] },
      }),
    );
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto(`/${locale}/portal/chat/${ROOM}`);
    await hideDev(page);
    const sock = await lastSocket(mock, `/ws/secure-chats/${ROOM}`);
    sock.ws.send(JSON.stringify({ event: "error", detail: "forbidden", status_code: 403 }));
    await sock.ws.close({ code: 1008, reason: "forbidden" });
    await expect(page.locator(".mxr__conn--denied")).toBeVisible();
    expect(await sweep(page, "chat head", ".mxr__who", [".mxr__conn"])).toEqual([]);
  });
}
