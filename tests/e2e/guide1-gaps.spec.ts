import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Routes, openDirectory } from "./mock";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// What the re-check of the first guide found missing, against a mocked
// backend: a specialist who does not take this field now, a used-up SOS call
// allowance met inside the chat, the regions of an organization's form, and
// a service view counted once.
test.use({ viewport: { width: 1470, height: 920 }, colorScheme: "light", locale: "uz-UZ" });
const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

const SELLER = { user_id: "u-adv", name: "Javlonbek Ergashev", seller_type: "advokat", region: "tashkent", rating: 4.8, reviews_count: 12, is_verified: true };
const PURCHASE = "/marketplace/lawyers/u-adv/services/svc-1/purchase-request";
const seller = (): Routes => ({
  "/marketplace/lawyers": { items: [SELLER], count: 1, total: 1 },
  "/marketplace/lawyers/u-adv": SELLER,
  "/marketplace/lawyers/u-adv/services": { items: [{ service_id: "svc-1", title: "Shartnoma tekshiruvi", base_price: 100000, selected_price: 100000, effective_price: 100000, currency: "UZS", category_title: "Shartnoma" }] },
  "POST /marketplace/services/svc-1/quote": { base_price: 100000, total_price: 100000, currency: "UZS", breakdown: [] },
  "/marketplace/me/orders": { items: [], count: 0 },
  "/payments/providers": { items: [{ provider: "click", enabled: true, label: "Click", status: "configured" }], fallback_provider: "click", currency: "UZS" },
});

test("purchase: seller_practice_unavailable is said in the page's language and the seller is read again; the service view is sent once", async ({ page }) => {
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...seller(),
      [`POST ${PURCHASE}`]: { status: 409, json: { detail: { code: "seller_practice_unavailable", message: "Mutaxassis yo‘nalishi yoki navbatchiligi mos kelmadi" } } },
    }),
  );
  await page.goto("/ru/lawyers/u-adv");
  await hideDev(page);
  await page.getByRole("button", { name: "Купить" }).last().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").first().fill("Нужно проверить договор аренды");
  const before = mock.count("GET", /^\/marketplace\/lawyers\/u-adv$/);
  await dialog.getByRole("button", { name: "Купить" }).click();
  await expect(dialog.getByText(/не принимает заказы по этому направлению/)).toBeVisible();
  await expect(dialog.getByText(/navbatchiligi/)).toHaveCount(0);
  await expect.poll(() => mock.count("GET", /^\/marketplace\/lawyers\/u-adv$/)).toBeGreaterThan(before);

  const views = () =>
    mock.calls
      .filter((c) => c.path === "/analytics/product/events")
      .flatMap((c) => (c.body as { events?: { event_name: string; properties: Record<string, unknown> }[] })?.events ?? [])
      .filter((e) => e.event_name === "service_viewed");
  await expect.poll(() => views().length, { timeout: 20_000 }).toBe(1);
  expect(views()[0].properties).toMatchObject({ service_id: "svc-1" });
});

test("chat: a call refused because the SOS minutes are used up says so, with the day they return", async ({ page }) => {
  const room = { id: "ra", status: "active", participants: [{ user_id: CLIENT.id, name: "Test Mijoz", role: "client" }, { user_id: "u-a", name: "Aziza Karimova", role: "advokat" }], unread_count: 0, last_message_at: "2026-12-07T09:00:00Z" };
  await mockBackend(
    page,
    await signIn(page, { ...CLIENT, permissions: ["meetings.manage"] }, {
      "/secure-chats": { rooms: [room] },
      "/secure-chats/ra": room,
      "/secure-chats/ra/messages": { messages: [] },
      "/secure-chats/ra/calls": { calls: [] },
      "POST /secure-chats/ra/calls": { status: 402, json: { detail: { code: "feature_limit_exhausted", feature_key: "sos_call_minutes", remaining_seconds: 0, reset_at: "2027-01-18T09:00:00+00:00" } } },
    }),
  );
  await page.goto("/uz/portal/chat/ra");
  await hideDev(page);
  await page.locator('[data-ai-target="chat-room:calls"]').getByRole("button").first().click();
  await expect(page.getByText(/SOS qo'ng'iroq daqiqalari tugadi, .*18.* da yangilanadi/).first()).toBeVisible();
});

test("organization form: the region is picked from the 14, and its key is sent", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/organizations": [],
      "/organizations/invitations/mine": { items: [] },
      "POST /organizations": (b: unknown) => (bodies.push(b as Record<string, unknown>), { id: "org-1", name: "Adolat", region: "surkhandarya", verification_status: "pending", owner_user_id: ADVOCATE.id }),
    }),
  );
  await page.goto("/uz/portal/advocate/organization");
  await hideDev(page);
  await page.getByRole("button", { name: "Yangi tashkilot" }).first().click();
  const form = page.locator('[data-ai-id="organization.create-modal"]');
  await form.locator('[data-field="name"] input').fill("Adolat");
  await form.locator('[data-field="region"]').getByRole("button").first().click();
  await expect(page.getByRole("option")).toHaveCount(14);
  await page.getByRole("option", { name: "Surxondaryo" }).click();
  await form.locator('button[type="submit"]').click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ name: "Adolat", region: "surkhandarya" });
});
