import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";

// The client cancels a Quick Advocate request on the client's own route,
// with the shared reason picker (web guide §5). The operator's route under
// /call-center answers a client 403, as the backend does.
test("client: a Quick Advocate request is cancelled with a picked reason", async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), CLIENT.id);
  let status = "open_pool";
  const row = () => ({ id: "ur-1", work_id: "LGT-1", status, service_kind: "chat_consultation", need: "Ijara shartnomasi bo‘yicha savol", created_at: new Date(Date.now() - 600_000).toISOString(), lifecycle: { next_statuses: status === "cancelled" ? [] : ["claimed", "cancelled"] } });
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...mocksFor("client"),
      "/urgent-advokat/requests/me": () => ({ items: [row()] }),
      "POST /call-center/urgent-advokat/requests/ur-1/cancel": { status: 403, json: { detail: { code: "callcenter_access_required" } } },
      "POST /urgent-advokat/requests/ur-1/cancel": () => {
        status = "cancelled";
        return row();
      },
    }),
  );
  await page.goto("/uz/portal/client/urgent?request=ur-1");
  await page.locator('.uamore button[data-ai-id$="cancel"]').click();
  const dialog = page.getByRole("dialog").filter({ has: page.locator(".wsx-cancel") });
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await dialog.locator('[data-ai-id="urgent_advokat.cancel.submit"]').click();
  await expect(dialog).toContainText("Sababni tanlang");
  await dialog.locator('[data-ai-id="urgent_advokat.cancel.price_high"]').click();
  await dialog.locator('[data-ai-id="urgent_advokat.cancel.submit"]').click();
  await expect(dialog).toHaveCount(0);
  const sent = mock.calls.filter((c) => c.method === "POST" && c.path.endsWith("/cancel"));
  expect(sent.map((c) => [c.path, c.body])).toEqual([["/urgent-advokat/requests/ur-1/cancel", { reason: "Narxi qimmat" }]]);
});
