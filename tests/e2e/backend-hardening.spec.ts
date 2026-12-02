import { expect, test } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ORDER_ID, financials, order } from "./fixtures";

// BACKEND_HARDENING_CLIENT_IMPACT_2026-12-02.md against a mocked backend: no
// request reaches the real API and no money moves. Sockets are covered in
// socket-hardening.spec.ts.
test.use({ viewport: { width: 1470, height: 900 }, locale: "uz-UZ" });

const hideDev = "nextjs-portal{display:none!important}";

const PAYMENTS = [
  { id: "p2", work_id: "PAY-R2QPM", amount: 300000, currency: "UZS", status: "partially_refunded", kind: "marketplace_order", description: "marketplace_order", order_id: "o-2", created_at: "2026-11-25T09:00:00Z" },
  { id: "p3", work_id: "PAY-X7EXP", amount: 250000, currency: "UZS", status: "cancelled", cancel_reason: "pending_expired", kind: "marketplace_order", description: "marketplace_order", order_id: ORDER_ID, created_at: "2026-11-24T09:00:00Z" },
  { id: "p4", work_id: "PAY-C1CAN", amount: 99000, currency: "UZS", status: "cancelled", kind: "subscription_plan", description: "monthly", created_at: "2026-11-20T09:00:00Z" },
];

test("payments history: a partial refund is named, an expired payment offers to pay again", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, { "/payments": { items: PAYMENTS } }));
  await page.goto("/uz/portal/client/profile?tab=payments");
  await page.addStyleTag({ content: hideDev });
  const row = (id: string) => page.locator(`[data-ai-entity-id="${id}"]`);
  await expect(row("p2")).toContainText("Qisman qaytarilgan");
  await expect(row("p3")).toContainText("Muddati o'tgan");
  const repay = row("p3").getByRole("link", { name: "Qayta to'lash" });
  await expect(repay).toHaveAttribute("href", `/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  // An ordinary cancellation stays "cancelled", with nothing to pay.
  await expect(row("p4")).toContainText("Bekor qilingan");
  await expect(row("p4").getByRole("link")).toHaveCount(0);
});

test("order: a Click payment unpaid for 48 hours says so and opens a new checkout", async ({ page, context }) => {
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
  let renewed = 0;
  const routes: Routes = {
    [`/marketplace/me/orders/${ORDER_ID}`]: expired,
    [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "cancelled", amount: 250000 }]),
    [`/marketplace/me/orders/${ORDER_ID}/timeline`]: { items: [] },
    "/payments/providers": { items: [{ provider: "click", enabled: true, label: "Click", status: "configured" }], fallback_provider: "click", currency: "UZS" },
    "POST /payments/p3/click/checkout": () => {
      renewed += 1;
      return { payment_id: "p3", status: "pending", provider: "click", payment_url: "https://lexgo.api.cognilabs.org/payments/click/checkout/opaque-token-new" };
    },
  };
  await context.route(/payments\/click\/checkout\/opaque-token/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>Click</h1>" }));
  await mockBackend(page, await signIn(page, CLIENT, routes));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await page.addStyleTag({ content: hideDev });
  const panel = page.locator(".odx-pay .ckp");
  await expect(panel).toHaveAttribute("data-state", "expired");
  await expect(panel).toContainText("To'lov muddati o'tdi");
  await expect(panel).toContainText("48 soat");
  const tab = context.waitForEvent("page");
  await panel.getByRole("button", { name: "Yangi to'lov ochish" }).click();
  await (await tab).close();
  expect(renewed).toBe(1);
});

test("seller: the steps the backend allows are offered, and a 409 reloads them", async ({ page }) => {
  let history = [
    { status: "accepted", created_at: "2026-11-29T10:00:00Z" },
    { status: "paid", created_at: "2026-11-29T09:00:00Z" },
  ];
  const routes: Routes = {
    "/lawyers/me/cases": { items: [{ id: "case-1", work_id: "CASE-K7M2Q", title: "Mehnat nizosi", status: "active", client_user_id: "u-client", order_id: "ord-9" }] },
    "/lawyers/me/clients": { items: [] },
    "/orders/ord-9/status-history": () => ({ items: history }),
    "PATCH /orders/ord-9/status": () => {
      // Someone else moved it meanwhile: the server refuses the step.
      history = [{ status: "started", created_at: "2026-11-29T11:00:00Z" }, ...history];
      return { status: 409, json: { detail: "order_status_transition_not_allowed" } };
    },
  };
  await mockBackend(page, await signIn(page, ADVOCATE, routes));
  await page.goto("/uz/portal/advocate/cases");
  await page.addStyleTag({ content: hideDev });
  await page.locator(".pcase--btn").first().click();
  const next = page.locator(".ohist__next").first();
  // accepted → started, in_progress, result_ready (web hardening answers Q3).
  await expect(next.getByRole("button")).toHaveText(["Ishni boshlash", "Jarayonda", "Natija tayyor"]);
  await next.getByRole("button", { name: "Ishni boshlash" }).click();
  // A 409 without the backend's code: the general words.
  await expect(page.getByText("Bu qadam mumkin emas yoki holat o'zgargan. Yangilandi.").first()).toBeVisible();
  // Read again: the moves from "started".
  await expect(next.getByRole("button")).toHaveText(["Jarayonda", "Natija tayyor"]);
});

test("password reset: the stored session of the same phone is dropped, sign in again", async ({ page }) => {
  await signIn(page, CLIENT, {});
  await mockBackend(page, {
    "POST /auth/password/forgot": { verification_id: "v-1", expires_at: new Date(Date.now() + 5 * 60_000).toISOString() },
    "POST /auth/password/reset": { ok: true },
    "POST /auth/logout": {},
    "POST /auth/refresh": { status: 401, json: { detail: "session_revoked" } },
  });
  await page.goto("/uz/reset-password");
  await page.waitForLoadState("networkidle");
  await page.locator('input[type="tel"]').click();
  await page.locator('input[type="tel"]').pressSequentially("900000005");
  await page.locator('button[type="submit"]').click();
  await page.locator('input[inputmode="numeric"]').pressSequentially("123456");
  await page.locator('input[type="password"]').first().fill("YangiParol2026");
  await page.locator('button[type="submit"]').click();
  await expect(page.getByText("barcha qurilmalardagi seanslar yopildi")).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("lexgo_session"))).toBeNull();
});

test("document requests: a 403 on the open pool hides its tab, the seller's own work shows", async ({ page }) => {
  const routes: Routes = {
    "/call-center/document-requests/open": { status: 403, json: { detail: "forbidden" } },
    "/lawyers/me/document-requests": { items: [] },
  };
  await mockBackend(page, await signIn(page, ADVOCATE, routes));
  await page.goto("/uz/portal/advocate/document-requests");
  await page.addStyleTag({ content: hideDev });
  const tabs = page.locator(".dreq__tabs");
  await expect(tabs.getByRole("tab").first()).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /Yangi so'rovlar/ })).toHaveCount(0);
  await expect(tabs.getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
});
