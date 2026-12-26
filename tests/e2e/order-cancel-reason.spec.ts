import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";
import { ORDER_ID, financials, order } from "./fixtures";

// 2026-12-21 web guide §5: a marketplace order is cancelled with one of six
// reason codes; "other" needs the client's own words. The backend answers
// 422 cancellation_reason_required to a cancellation without one, which the
// old free-text dialog ("Sabab (ixtiyoriy)") sent whenever it was left empty.

const unpaid = () =>
  order({
    status: "pending_payment",
    payment_status: "pending",
    price: 300000,
    created_at: new Date().toISOString(),
    cancel_url: `/marketplace/me/orders/${ORDER_ID}/cancel`,
    can_cancel: true,
    payment: { id: "pay-1", status: "pending", amount: 300000, currency: "UZS", provider: "click" },
    details: { assignment_status: "payment_pending", client_status: "payment_required" },
  });

test("client cancels an unpaid order with a reason code; other needs words", async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  let state: Record<string, unknown> = unpaid();
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "/marketplace/me/orders": () => ({ items: [state], total: 1 }),
      [`/marketplace/me/orders/${ORDER_ID}`]: () => state,
      [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "pending", amount: 300000 }]),
      [`POST /marketplace/me/orders/${ORDER_ID}/cancel`]: (b: unknown) => {
        sent.push(b as Record<string, unknown>);
        state = { ...state, status: "cancelled", payment_status: "cancelled", can_cancel: false, cancel_url: "" };
        return { order: state };
      },
    }),
  );
  await page.goto("/uz/portal/client/marketplace-orders");
  await page.getByRole("button", { name: /bekor qilish/i }).first().click();
  const dialog = page.locator(".amodal__c").filter({ has: page.locator(".wsx-cancel") });
  await expect(dialog).toBeVisible();
  const submit = dialog.locator("[data-ai-id$='.submit']");

  // Nothing picked: nothing is sent.
  await submit.click();
  await expect(dialog).toContainText("Sababni tanlang");
  expect(sent).toHaveLength(0);

  // "Other" without words: still nothing sent.
  await dialog.getByRole("radio", { name: "Boshqa sabab" }).click();
  await submit.click();
  await expect(dialog).toContainText("Sababni bir necha so‘z bilan yozing");
  expect(sent).toHaveLength(0);

  // A listed reason goes as its code, with no text.
  await dialog.getByRole("radio", { name: "Fikrimdan qaytdim" }).click();
  await submit.click();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual([{ reason_code: "changed_mind" }]);
});
