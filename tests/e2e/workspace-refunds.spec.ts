import { expect, test } from "@playwright/test";
import { mockBackend, signIn } from "./mock";

// An administrator holding only payments.manage reaches the refunds that
// wait for a person (2026-11-21 §2.1), against a mocked backend.
const PAYMENTS = { id: "u-pay", name: "Test Moliya", phone: "+998900000009", role: "client", backendRole: "manager", permissions: ["payments.manage"] } as Parameters<typeof signIn>[1];
test("payments.manage alone is enough to decide a refund", async ({ page }) => {
  let items = [{ id: "rf-1", status: "operator_required", created_at: "2026-12-25T07:00:00Z", payload: { amount: 250000, provider: "click", refund_type: "full", client_name: "Aziz Rahimov", service_title: "Konsultatsiya", provider_error: { code: "provider_refund_unavailable" } } }];
  const mock = await mockBackend(page, await signIn(page, PAYMENTS, {
    "/call-center/marketplace/refund-requests": () => ({ items, total: items.length }),
    "POST /call-center/marketplace/refund-requests/rf-1/decision": () => {
      items = [];
      return { message: "ok" };
    },
  }));
  await page.goto("/uz/admin/payments");
  const row = page.locator('[data-refund="rf-1"]');
  await expect(row).toContainText("Konsultatsiya", { timeout: 30_000 });
  await row.getByRole("button", { name: "Ko‘rib chiqish" }).click();
  const modal = page.locator(".amodal__c");
  await expect(modal).toContainText("avtomatik qaytara olmaydi");
  await expect(modal).not.toContainText("provider_refund_unavailable");
  await modal.getByRole("radio", { name: "Qo‘lda qaytarildi" }).click();
  await modal.getByRole("button", { name: "Qaytarilganini tasdiqlash" }).click();
  await expect(modal.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
  await modal.getByRole("textbox").fill("Bank orqali");
  await modal.getByRole("button", { name: "Qaytarilganini tasdiqlash" }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator("#refunds")).toContainText("so‘rov yo‘q");
  expect(mock.calls.find((c) => c.method === "POST" && c.path.endsWith("/decision"))?.body).toEqual({ action: "confirm_manual_refund", note: "Bank orqali" });
});
