import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// 2026-11-21 §11: a recording made on the server (the mobile app starts
// those) is offered in the chat it belongs to, and downloads through the
// call's own file route.
const call = { id: "call-9", room_id: "r1", call_type: "audio", title: "", status: "ended", started_at: "2026-12-12T07:50:00Z", ended_at: "2026-12-12T08:10:00Z", recording_status: "ready", recording_download_url: "/secure-chats/r1/calls/call-9/recording/file", participants: [] };

test("the finished call's recording downloads from the chat", async ({ page }) => {
  let ready = false;
  const routes = await signIn(page, CLIENT, {
    "/secure-chats/r1": { id: "r1", participants: [{ user_id: "u-client" }, { user_id: "u-adv", name: "Test Advokat" }] },
    "/secure-chats/r1/messages": { messages: [] },
    "/secure-chats/r1/calls": [call],
    "/secure-chats/r1/calls/call-9/recording/file": () => (ready ? { ok: true } : { status: 404, json: { detail: { code: "recording_file_not_ready" } } }),
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/chat/r1");
  const strip = page.locator(".crstrip");
  await expect(strip).toContainText("Qo'ng'iroq yozuvi tayyor");
  await expect(strip).toContainText("12 Dekabr 2026");
  await strip.getByRole("button", { name: "Yuklab olish" }).click();
  await expect(page.getByText("Yozuv hali tayyorlanmoqda. Birozdan keyin urinib ko'ring.").first()).toBeVisible();

  ready = true;
  const saved = page.waitForEvent("download");
  await strip.getByRole("button", { name: "Yuklab olish" }).click();
  expect((await saved).suggestedFilename()).toBe("tezkor-himoya-call.mp4");

  await strip.getByRole("button", { name: "Yopish" }).click();
  await expect(strip).toHaveCount(0);
});
