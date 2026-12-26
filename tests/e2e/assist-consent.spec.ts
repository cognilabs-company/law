import { expect, test } from "@playwright/test";
import { CALL_CENTER, mockBackend, signIn } from "./mock";

// 2026-12-21 web guide §4A: an operator acting for a client needs the
// client's permission (POST /workspace/consents/{ticket_id}); assisted
// purchases answer 403 client_consent_required without it. The assist panel
// asks, shows the wait with its countdown, and the client's answer arrives.

const TID = "9d2f4c1e-aaaa-4bbb-8ccc-000000000001";
const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const inMin = (m: number) => new Date(Date.now() + m * 60000).toISOString();
const TICKET = { id: TID, work_id: "SUP-1042", subject: "To'lov o'tmadi", status: "in_progress", category: "payment", priority: "high", last_message: "Obuna olmoqchiman", last_message_at: ago(8), client: { id: "u-c1", name: "Dilnoza Karimova", lexgo_id: "LGC-1" }, client_user_id: "u-c1", assigned_operator_user_id: CALL_CENTER.id, assigned_operator_name: CALL_CENTER.name, unread_count: 0, created_at: ago(45) };
const CTX = { client: { id: "u-c1", first_name: "Dilnoza", last_name: "Karimova", lexgo_id: "LGC-1", role: "client" }, assist_capabilities: { subscription_checkout: true, document_lawyer_request: true, marketplace_purchase_request: true, urgent_advokat_request: true }, recent_orders: [], recent_documents: [], pending_requests: [], supplementals: [] };

test("operator asks the client for permission; the answer arrives while waiting", async ({ page }) => {
  const asked: unknown[] = [];
  let latest: Record<string, unknown>[] = [];
  await mockBackend(
    page,
    await signIn(page, CALL_CENTER, {
      "/call-center/support/tickets": { items: [TICKET], total: 1 },
      "/support/meta": { categories: [], priorities: [], statuses: ["in_progress"] },
      [`/support/tickets/${TID}/messages`]: { items: [], total: 0 },
      [`/support/tickets/${TID}`]: TICKET,
      [`/call-center/support/tickets/${TID}/assist/context`]: CTX,
      "/subscription-plans": [],
      "/workspace/consents": () => latest,
      [`POST /workspace/consents/${TID}`]: (b: unknown) => {
        asked.push(b);
        latest = [{ id: "cs-1", ticket_id: TID, status: "pending", action: "plan", label: "Obuna uchun to'lov so'rovi", operator_id: CALL_CENTER.id, expires_at: inMin(10) }];
        return latest[0];
      },
    }),
  );
  await page.goto("/uz/admin/call-center?view=support");
  await page.locator(".opx-sx-item").filter({ hasText: "Dilnoza Karimova" }).first().click();
  const sw = page.locator('[data-ai-id="call_center.support.view.assist"]');
  if (await sw.isVisible().catch(() => false)) await sw.click();
  const strip = page.locator(".sasst-cons").first();
  await expect(strip).toHaveAttribute("data-consent", "none");
  await strip.getByRole("button", { name: "Mijozdan ruxsat so‘rash" }).click();
  expect(asked).toEqual([{ action: "plan" }]);
  await expect(strip).toContainText("Mijoz javobini kutyapmiz");
  // The client answers "for this conversation" in their app.
  latest = [{ ...latest[0], status: "session" }];
  await expect(strip).toContainText("Mijoz shu suhbat davomida ruxsat berdi", { timeout: 12_000 });
  await expect(strip.getByRole("button")).toHaveCount(0);
  await expect(strip).toContainText(/\d:\d\d qoldi/);
  // They take it back: the panel notices while the grant is still running.
  latest = [{ ...latest[0], status: "revoke" }];
  await expect(strip).toContainText("Mijoz ruxsatni qaytarib oldi", { timeout: 12_000 });
  await strip.getByRole("button", { name: "Mijozdan ruxsat so‘rash" }).click();
  await expect(strip).toContainText("Mijoz javobini kutyapmiz");
  // Declined, in the backend's own word for it.
  latest = [{ ...latest[0], status: "reject" }];
  await expect(strip).toContainText("Mijoz ruxsat bermadi", { timeout: 12_000 });
  await expect(strip.getByRole("button", { name: "Mijozdan ruxsat so‘rash" })).toBeVisible();
  // Asked again; the server drops a request that ran out from its list.
  await strip.getByRole("button", { name: "Mijozdan ruxsat so‘rash" }).click();
  await expect(strip).toContainText("Mijoz javobini kutyapmiz");
  latest = [];
  await expect(strip).toContainText("So‘rov muddati tugadi", { timeout: 12_000 });
});
