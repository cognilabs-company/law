import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Mock, type Routes } from "./mock";
import { ORDER_ID, financials, order } from "./fixtures";

// WEB_HARDENING_ANSWERS_2026-12-02.md (backend 081b002) against a mocked
// backend: no request reaches the real API and no money moves.
test.use({ viewport: { width: 1470, height: 900 }, locale: "uz-UZ" });

const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const EXPIRED = { cancel_reason: "pending_expired", expired_at: "2026-11-26T09:00:00Z", status_before_expiry: "pending" };

const PAYMENTS = [
  { id: "p3", work_id: "PAY-X7EXP", amount: 250000, currency: "UZS", status: "cancelled", provider_payload: EXPIRED, kind: "marketplace_order", description: "marketplace_order", order_id: ORDER_ID, created_at: "2026-11-24T09:00:00Z" },
  { id: "p4", work_id: "PAY-C1CAN", amount: 99000, currency: "UZS", status: "cancelled", provider_payload: { cancel_reason: "client_cancelled" }, kind: "subscription_plan", description: "monthly", created_at: "2026-11-20T09:00:00Z" },
];

function expiredOrder(provider: "click" | "atmos") {
  return order({
    status: "waiting_payment",
    payment_status: "cancelled",
    contact_unlocked: false,
    can_start_chat: false,
    price: 250000,
    service_title: "Mehnat shartnomasini tekshirish",
    payment: { id: "p3", status: "cancelled", provider_payload: EXPIRED, amount: 250000, currency: "UZS", provider },
    details: { assignment_status: "payment_pending", client_status: "payment_required" },
  });
}
const orderRoutes = (provider: "click" | "atmos", extra: Routes = {}): Routes => ({
  [`/marketplace/me/orders/${ORDER_ID}`]: expiredOrder(provider),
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
  ...extra,
});
const NOT_PAYABLE = { status: 409, json: { detail: { code: "payment_not_payable", status: "cancelled" } } };

test("Q1.2: payments history reads cancel_reason from provider_payload", async ({ page }) => {
  await mockBackend(page, await signIn(page, CLIENT, { "/payments": { items: PAYMENTS } }));
  await page.goto("/uz/portal/client/profile?tab=payments");
  await hideDev(page);
  const row = (id: string) => page.locator(`[data-ai-entity-id="${id}"]`);
  await expect(row("p3")).toContainText("Muddati o'tgan");
  await expect(row("p3").getByRole("link", { name: "Qayta to'lash" })).toHaveAttribute("href", `/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  // Cancelled for another reason: a plain cancellation, nothing to pay.
  await expect(row("p4")).toContainText("Bekor qilingan");
  await expect(row("p4").getByRole("link")).toHaveCount(0);
});

test("Q1.1: Click — the expired payment reopens through the same renew call", async ({ page, context }) => {
  let renewed = 0;
  await mockBackend(
    page,
    await signIn(
      page,
      CLIENT,
      orderRoutes("click", {
        "POST /payments/p3/click/checkout": () => {
          renewed += 1;
          return { payment_id: "p3", status: "pending", provider: "click", payment_url: "https://lexgo.api.cognilabs.org/payments/click/checkout/opaque-token-new" };
        },
      }),
    ),
  );
  await context.route(/payments\/click\/checkout\/opaque-token/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>Click</h1>" }));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await hideDev(page);
  const panel = page.locator(".odx-pay .ckp");
  await expect(panel).toHaveAttribute("data-state", "expired");
  const tab = context.waitForEvent("page");
  await panel.getByRole("button", { name: "Yangi to'lov ochish" }).click();
  await (await tab).close();
  expect(renewed).toBe(1);
});

test("Q1.1: Click — a refused reopen (409 payment_not_payable) shows the order closed, no new payment", async ({ page, context }) => {
  let renewed = 0;
  await mockBackend(page, await signIn(page, CLIENT, orderRoutes("click", { "POST /payments/p3/click/checkout": () => (renewed++, NOT_PAYABLE) })));
  context.on("page", (p) => void p.close().catch(() => undefined));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await hideDev(page);
  const panel = page.locator(".odx-pay .ckp");
  await panel.getByRole("button", { name: "Yangi to'lov ochish" }).click();
  await expect(panel).toContainText("Buyurtma yopildi");
  await expect(panel).toContainText("Bu buyurtmani endi to'lab bo'lmaydi.");
  await expect(panel.getByRole("button")).toHaveCount(0);
  await expect(panel.locator(".ckp__err")).toHaveCount(0);
  expect(renewed).toBe(1);
});

test("Q1.1: ATMOS — a refused reopen shows the order closed, no new payment", async ({ page, context }) => {
  await mockBackend(page, await signIn(page, CLIENT, orderRoutes("atmos", { "POST /payments/p3/atmos/checkout": NOT_PAYABLE })));
  context.on("page", (p) => void p.close().catch(() => undefined));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await hideDev(page);
  const panel = page.locator(".ckp--atmos");
  await expect(panel).toHaveAttribute("data-state", "expired");
  await panel.getByRole("button", { name: "Yangi to'lov ochish" }).click();
  await expect(panel).toHaveAttribute("data-state", "closed");
  await expect(panel).toContainText("Buyurtma yopildi");
  await expect(panel.getByRole("button")).toHaveCount(0);
});

const sellerRoutes = (extra: Routes): Routes => ({
  "/lawyers/me/cases": { items: [{ id: "case-1", work_id: "CASE-K7M2Q", title: "Mehnat nizosi", status: "active", client_user_id: "u-client", order_id: "ord-9" }] },
  "/lawyers/me/clients": { items: [] },
  ...extra,
});

test("Q3: a paid order offers the seller accept, start and in-progress", async ({ page }) => {
  let sent: unknown = null;
  await mockBackend(
    page,
    await signIn(
      page,
      ADVOCATE,
      sellerRoutes({
        "/orders/ord-9/status-history": { items: [{ status: "paid", created_at: "2026-11-29T09:00:00Z" }] },
        "PATCH /orders/ord-9/status": (b: unknown) => ((sent = b), { ok: true }),
      }),
    ),
  );
  await page.goto("/uz/portal/advocate/cases");
  await hideDev(page);
  await page.locator(".pcase--btn").first().click();
  const next = page.locator(".ohist__next").first();
  await expect(next.getByRole("button")).toHaveText(["Qabul qilish", "Ishni boshlash", "Jarayonda"]);
  await next.getByRole("button", { name: "Ishni boshlash" }).click();
  await expect.poll(() => sent).toMatchObject({ status: "started" });
});

test("Q3.3: 409 with another current status — said so, and the backend's next steps are drawn", async ({ page }) => {
  let history = [
    { status: "accepted", created_at: "2026-11-29T10:00:00Z" },
    { status: "paid", created_at: "2026-11-29T09:00:00Z" },
  ];
  await mockBackend(
    page,
    await signIn(
      page,
      ADVOCATE,
      sellerRoutes({
        "/orders/ord-9/status-history": () => ({ items: history }),
        "PATCH /orders/ord-9/status": () => {
          history = [{ status: "in_progress", created_at: "2026-11-29T11:00:00Z" }, ...history];
          return { status: 409, json: { detail: { code: "order_status_transition_invalid", current_status: "in_progress", requested_status: "started", allowed_next_statuses: ["result_ready"] } } };
        },
      }),
    ),
  );
  await page.goto("/uz/portal/advocate/cases");
  await hideDev(page);
  await page.locator(".pcase--btn").first().click();
  const next = page.locator(".ohist__next").first();
  await next.getByRole("button", { name: "Ishni boshlash" }).click();
  await expect(page.getByText("Holatni boshqa tomon o'zgartirgan — yangilandi.").first()).toBeVisible();
  // The backend's own list (narrower than the table here) is what is drawn.
  await expect(next.getByRole("button")).toHaveText(["Natija tayyor"]);
});

test("Q3.3: 403 order_status_forbidden_for_role — said so, the steps stay and come from the backend", async ({ page }) => {
  await mockBackend(
    page,
    await signIn(
      page,
      ADVOCATE,
      sellerRoutes({
        "/orders/ord-9/status-history": { items: [{ status: "new", created_at: "2026-11-29T09:00:00Z" }] },
        "PATCH /orders/ord-9/status": { status: 403, json: { detail: { code: "order_status_forbidden_for_role", current_status: "new", requested_status: "cancelled", allowed_next_statuses: ["waiting_info", "waiting_docs", "accepted"] } } },
      }),
    ),
  );
  await page.goto("/uz/portal/advocate/cases");
  await hideDev(page);
  await page.locator(".pcase--btn").first().click();
  const next = page.locator(".ohist__next").first();
  await expect(next.getByRole("button")).toHaveText(["Ma'lumot so'rash", "Hujjat so'rash", "Qabul qilish", "Bekor qilish"]);
  await next.getByRole("button", { name: "Bekor qilish" }).click();
  await expect(page.getByText("Bu holatni siz qo'ya olmaysiz.", { exact: true }).first()).toBeVisible();
  await expect(next.getByRole("button")).toHaveText(["Ma'lumot so'rash", "Hujjat so'rash", "Qabul qilish"]);
});

// Dev mode mounts twice: the live socket is the last one with that URL.
async function lastSocket(mock: Mock, part: string) {
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes(part)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await new Promise((r) => setTimeout(r, 1500));
  const all = mock.sockets.filter((s) => s.url.includes(part));
  return { sock: all[all.length - 1], before: all.length };
}

test("Q4: a 401 frame then 1008 on the user socket — one refresh, back with the new token", async ({ page }) => {
  let refreshes = 0;
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "POST /auth/refresh": () => (refreshes++, { access_token: "fresh-token", refresh_token: "fresh-refresh" }) }));
  await page.goto("/uz/portal/client");
  const { sock } = await lastSocket(mock, "/ws/users/me");
  sock.ws.send(JSON.stringify({ event: "error", detail: "Login qiling", status_code: 401 }));
  await sock.ws.close({ code: 1008, reason: "token expired" });
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me") && s.url.includes("token=fresh-token")), { timeout: 15_000 }).toBe(true);
  expect(refreshes).toBe(1);
});

test("Q4: a 403 frame then 1008 on a chat room — no access shown, no refresh, no retry", async ({ page }) => {
  const ROOM = "room-1";
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      [`/secure-chats/${ROOM}/messages`]: { items: [] },
      [`/secure-chats/${ROOM}`]: { id: ROOM, title: "Test xizmat", participants: [{ user_id: "u-client" }, { user_id: "u-adv", name: "Test Advokat" }] },
    }),
  );
  await page.goto(`/uz/portal/chat/${ROOM}`);
  await expect(page.getByText("Suhbatni boshlang").or(page.getByPlaceholder(/Xabar/)).first()).toBeVisible();
  const { sock } = await lastSocket(mock, `/ws/secure-chats/${ROOM}`);
  sock.ws.send(JSON.stringify({ event: "error", detail: "Ruxsat yo'q", status_code: 403 }));
  await sock.ws.close({ code: 1008, reason: "forbidden" });
  await expect(page.locator(".mxr__conn--denied")).toHaveText("Ruxsat yo'q");
  const after = mock.sockets.filter((s) => s.url.includes(`/ws/secure-chats/${ROOM}`)).length;
  await page.waitForTimeout(4000);
  expect(mock.count("POST", /^\/auth\/refresh$/)).toBe(0);
  expect(mock.sockets.filter((s) => s.url.includes(`/ws/secure-chats/${ROOM}`)).length).toBe(after);
});

test("Q6: an expired authenticator setup starts again instead of 'wrong code'", async ({ page }) => {
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "POST /auth/2fa/totp/setup": { setup_id: "ts-1", secret: "JBSWY3DPEHPK3PXP", otpauth_url: "otpauth://totp/TezkorHimoya:test?secret=JBSWY3DPEHPK3PXP", expires_at: new Date(Date.now() + 600_000).toISOString() },
      "POST /auth/2fa/totp/enable": { status: 400, json: { detail: "TOTP setup muddati tugagan" } },
    }),
  );
  await page.goto("/uz/portal/client/profile?tab=security");
  await hideDev(page);
  const card = page.locator('[data-ai-id="profile.two-factor"]');
  await card.locator('[data-ai-id="profile.two-factor.totp"]').first().click();
  await card.locator('input[inputmode="numeric"]').first().pressSequentially("123456");
  await card.getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(page.getByText("Sozlash vaqti tugadi", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Authenticator ilovasini qaytadan ulang — yangi QR kod beriladi.").first()).toBeVisible();
  // Back at the start: the authenticator can be connected again.
  await expect(card.locator('[data-ai-id="profile.two-factor.totp"]').first()).toBeVisible();
  await expect(card.getByText("Kod noto'g'ri")).toHaveCount(0);
});

test("Q6: a reused code at enable reads as wrong-or-used, with no 'expired' wording", async ({ page }) => {
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "POST /auth/2fa/totp/setup": { setup_id: "ts-1", secret: "JBSWY3DPEHPK3PXP", otpauth_url: "otpauth://totp/TezkorHimoya:test?secret=JBSWY3DPEHPK3PXP", expires_at: new Date(Date.now() + 600_000).toISOString() },
      "POST /auth/2fa/totp/enable": { status: 400, json: { detail: "Authenticator kodi noto'g'ri" } },
    }),
  );
  await page.goto("/uz/portal/client/profile?tab=security");
  await hideDev(page);
  const card = page.locator('[data-ai-id="profile.two-factor"]');
  await card.locator('[data-ai-id="profile.two-factor.totp"]').first().click();
  await card.locator('input[inputmode="numeric"]').first().pressSequentially("123456");
  await card.getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(card.getByText("Kod noto'g'ri yoki allaqachon ishlatilgan. Ilovadagi keyingi kodni kiriting.")).toBeVisible();
  await expect(card.getByText(/muddati/)).toHaveCount(0);
});
