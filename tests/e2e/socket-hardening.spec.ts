import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// BACKEND_HARDENING_CLIENT_IMPACT_2026-12-02.md §1 against a mocked backend:
// a socket closed with 1008 (token expired / session revoked) refreshes the
// token once and reconnects with the new one, or logs out when the refresh
// is refused; a 1013 (too slow) reconnects and re-reads the state over REST.
test.use({ viewport: { width: 1470, height: 900 }, locale: "uz-UZ" });

const userSockets = (urls: string[]) => urls.filter((u) => u.includes("/ws/users/me"));

test("1008 on the user socket: one refresh, then the socket comes back with the new token", async ({ page }) => {
  let refreshes = 0;
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "POST /auth/refresh": () => {
        refreshes += 1;
        return { access_token: "fresh-token", refresh_token: "fresh-refresh" };
      },
    }),
  );
  await page.goto("/uz/portal/client");
  await expect.poll(() => userSockets(mock.sockets.map((s) => s.url)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const first = mock.sockets.find((s) => s.url.includes("/ws/users/me"))!;
  expect(first.url).toContain("token=test-token");
  await first.ws.close({ code: 1008, reason: "token expired" });
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me") && s.url.includes("token=fresh-token")), { timeout: 15_000 }).toBe(true);
  expect(refreshes).toBe(1);
  // The new token is the session's now; the old one is never reused.
  expect(await page.evaluate(() => localStorage.getItem("lexgo_token"))).toBe("fresh-token");
  const after = userSockets(mock.sockets.map((s) => s.url)).slice(1);
  expect(after.every((u) => !u.includes("token=test-token"))).toBe(true);
});

test("1008 after a password reset elsewhere: the refresh is refused and the user is logged out", async ({ page }) => {
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "POST /auth/refresh": { status: 401, json: { detail: "session_revoked" } },
    }),
  );
  await page.goto("/uz/portal/client");
  await expect.poll(() => userSockets(mock.sockets.map((s) => s.url)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const sock = mock.sockets.find((s) => s.url.includes("/ws/users/me"))!;
  await sock.ws.close({ code: 1008, reason: "session revoked" });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("lexgo_session")), { timeout: 15_000 }).toBeNull();
  await page.waitForTimeout(3000);
  // No reconnect with the revoked token.
  expect(userSockets(mock.sockets.map((s) => s.url)).length).toBe(1);
});

test("1013 on the user socket: reconnect, then the counters are read again over REST", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/notifications/unread-count": { count: 2 } }));
  await page.goto("/uz/portal/client");
  await expect.poll(() => userSockets(mock.sockets.map((s) => s.url)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  const before = mock.count("GET", /^\/notifications\/unread-count$/);
  const sock = mock.sockets.find((s) => s.url.includes("/ws/users/me"))!;
  await sock.ws.close({ code: 1013, reason: "slow consumer" });
  await expect.poll(() => userSockets(mock.sockets.map((s) => s.url)).length, { timeout: 15_000 }).toBe(2);
  await expect.poll(() => mock.count("GET", /^\/notifications\/unread-count$/), { timeout: 15_000 }).toBeGreaterThan(before);
});

test("1008 on a chat room socket: refresh once, reopen with the new token, history read again", async ({ page }) => {
  let refreshes = 0;
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      "/secure-chats/r1": { id: "r1", participants: [{ user_id: "u-client" }, { user_id: "u-adv", name: "Test Advokat" }] },
      "/secure-chats/r1/messages": { messages: [{ id: "m1", sender_user_id: "u-adv", message_type: "text", filtered_content: "Salom", created_at: "2026-12-02T08:00:00Z" }] },
      "POST /auth/refresh": () => {
        refreshes += 1;
        return { access_token: "fresh-token", refresh_token: "fresh-refresh" };
      },
    }),
  );
  await page.goto("/uz/portal/chat/r1");
  const room = () => mock.sockets.filter((s) => s.url.includes("/ws/secure-chats/r1"));
  await expect.poll(() => room().length, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  const history = mock.count("GET", /^\/secure-chats\/r1\/messages$/);
  // The live one (dev mode mounts the chat twice; the first socket is gone).
  await room()[room().length - 1].ws.close({ code: 1008, reason: "token expired" });
  await expect.poll(() => room().some((s) => s.url.includes("token=fresh-token")), { timeout: 15_000 }).toBe(true);
  expect(refreshes).toBe(1);
  await expect.poll(() => mock.count("GET", /^\/secure-chats\/r1\/messages$/), { timeout: 15_000 }).toBeGreaterThan(history);
});
