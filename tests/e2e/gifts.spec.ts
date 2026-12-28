import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// Spec 2026-12-28: a gift is only a plan the backend marks is_giftable, for the
// terms it allows, at the plan's own price (12 months: the prepaid year).
test("only giftable tariffs are offered as a gift, at the plan's own price for the term", async ({ page }) => {
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "/subscription-plans": [
        { id: "p1", slug: "lexgo-ai-pro", name: "LexGo.AI Pro", monthly_price: 99000, is_active: true, is_giftable: false },
        { id: "p2", slug: "shaxsiy-advokat", name: "Shaxsiy advokat", monthly_price: 200000, three_month_price: 590000, six_month_price: 1160000, yearly_price: 2160000, prepaid_yearly_price: 1920000, allowed_gift_durations: [1, 3, 6, 12], is_active: true, is_giftable: true },
        { id: "p3", slug: "lexgo-ai-free", name: "Bepul tarif", monthly_price: 0, is_active: true },
      ],
      "/gifts": { items: [] },
      "/services": { items: [], total: 0 },
    } as never),
  );
  await page.goto("/ru/portal/client/gifts");
  await page.getByRole("button", { name: "Подарить подписку" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Подарить подписку" });
  await expect(dialog.locator(".gift__plan")).toContainText("Shaxsiy advokat");
  await expect(dialog).not.toContainText(/LexGo\.AI Pro|Bepul tarif/);
  const terms = dialog.locator(".gift__terms").getByRole("button");
  await expect(terms).toHaveCount(4);
  await terms.nth(1).click();
  await expect(dialog).toContainText(/590\s000/);
  await terms.nth(3).click();
  await expect(dialog).toContainText(/1\s920\s000/);
});
