import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// Support calls open in the app-wide call host (IncomingCallWatcher), not on
// the chat page, so the call stays up while the client moves between pages —
// remote assistance opens pages for the client in the middle of the call.
// The LiveKit join isn't mocked: the room shows its error state, which is
// enough to see that it stays mounted.

test("a call opened through the host survives page changes", async ({ page }) => {
  const routes = await signIn(page, CLIENT, {
    "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone, email: "", region: "tashkent" },
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/client/profile");
  await expect(page.locator('a[href$="/portal/client/notifications"]').first()).toBeAttached();

  await page.evaluate(() => {
    const detail: Record<string, unknown> = { roomId: "room-sup-1", callId: "call-sup-1", callType: "video" };
    window.dispatchEvent(new CustomEvent("lexgo:callroom-open", { detail }));
    (window as unknown as { __taken: unknown }).__taken = detail.taken;
  });
  expect(await page.evaluate(() => (window as unknown as { __taken: unknown }).__taken)).toBe(true);
  const call = page.locator(".mtg");
  await expect(call).toBeVisible();
  await expect(page).toHaveURL(/\/uz\/portal\/client\/profile$/);

  // Client-side navigation (what route.navigate does) keeps the same room.
  const marker = await call.evaluate((el) => ((el as HTMLElement).dataset.keep = "1"));
  expect(marker).toBe("1");
  await page.evaluate(() => {
    const a = document.querySelector<HTMLAnchorElement>('a[href$="/portal/client/notifications"]');
    a?.click();
  });
  await expect(page).toHaveURL(/\/portal\/client\/notifications$/);
  await expect(page.locator('.mtg[data-keep="1"]')).toHaveCount(1);
});

// Guide §13.2: with two tabs open one incoming call rings once, and declining
// it in one tab takes the card away in the other without waiting for a word
// from the server.
test("an incoming call declined in one tab is gone in the other", async ({ page, context }) => {
  const invite = { call_id: "call-in-1", room_id: "room-in-1", call_type: "audio", call_status: "active", status: "invited", caller_name: "Dilnoza Karimova" };
  const extra = {
    "/calls/invited": [invite],
    "/secure-chats/room-in-1/calls/call-in-1": { id: "call-in-1", room_id: "room-in-1", call_type: "audio", status: "active", participants: [{ user_id: CLIENT.id, status: "invited" }] },
  };
  // Every tone starts an oscillator: counted per tab.
  await context.addInitScript(() => {
    const w = window as unknown as { __tones: number };
    w.__tones = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...a) {
      w.__tones += 1;
      return start.apply(this, a);
    };
  });
  await mockBackend(page, await signIn(page, CLIENT, extra));
  await page.goto("/uz/portal/client/profile");
  const other = await context.newPage();
  await mockBackend(other, await signIn(other, CLIENT, extra));
  await other.goto("/uz/portal/client/profile");
  await expect(page.locator(".incall")).toBeVisible({ timeout: 20_000 });
  await expect(other.locator(".incall")).toBeVisible({ timeout: 20_000 });
  const tones = (p: typeof page) => p.evaluate(() => (window as unknown as { __tones: number }).__tones);
  const before = [await tones(page), await tones(other)];
  await page.waitForTimeout(5500);
  const rang = [(await tones(page)) - before[0], (await tones(other)) - before[1]];
  expect(rang.filter((n) => n > 0).length).toBeLessThanOrEqual(1);
  await other.locator(".incall__btn--decline").click();
  await expect(other.locator(".incall")).toHaveCount(0);
  await expect(page.locator(".incall")).toHaveCount(0);
});
