import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// Chat states (TSK-637367): a reply sent with only its target's id still
// quotes it, and a server failure is not blamed on the user's connection.
test("a reply by id quotes the loaded message", async ({ page }) => {
  const routes = await signIn(page, CLIENT, {
    "/secure-chats/r1": { id: "r1", participants: [{ user_id: "u-client" }, { user_id: "u-adv", name: "Test Advokat" }] },
    "/secure-chats/r1/messages": {
      messages: [
        { id: "m1", sender_user_id: "u-adv", message_type: "text", filtered_content: "Shartnomani ko'rib chiqing", created_at: "2026-10-24T08:00:00Z" },
        { id: "m2", sender_user_id: "u-client", message_type: "text", filtered_content: "Ko'rdim", reply_to_message_id: "m1", created_at: "2026-10-24T08:05:00Z" },
      ],
    },
  });
  await mockBackend(page, routes);
  await page.goto("/ru/portal/chat/r1");
  const reply = page.locator(".mxm").filter({ hasText: "Ko'rdim" });
  await expect(reply).toContainText("Shartnomani ko'rib chiqing");
});

test("a server error in the chat list says so, not 'check your internet'", async ({ page }) => {
  const routes = await signIn(page, CLIENT, { "/secure-chats": { status: 500, json: { detail: "boom" } } });
  await mockBackend(page, routes);
  await page.goto("/ru/portal/client/messages");
  await expect(page.getByText("Сервер сейчас не ответил. Попробуйте ещё раз чуть позже.")).toBeVisible();
});

// TSK-637367: the AI chat's own states — its history failing to load says
// so with a retry, and an empty history says there are no chats yet.
test("the AI chat history: an error with a retry, then the empty state", async ({ page }) => {
  // Failing until the retry (React's dev mode may load twice on mount).
  let down = true;
  const routes = await signIn(page, CLIENT, {
    "/clients/[^/]+/chats": () => (down ? { status: 500, json: { detail: "boom" } } : []),
  });
  await mockBackend(page, routes);
  await page.goto("/ru/chat");
  await expect(page.getByText("Не удалось загрузить историю чатов.")).toBeVisible({ timeout: 20000 });
  down = false;
  await page.getByRole("button", { name: "Повторить" }).first().click();
  await expect(page.getByText("Пока нет чатов")).toBeVisible();
});

// Guest AI chat (2026-11-23): the token given with the first chat comes back
// on every later call, also after a reload, so the guest's history opens.
const CORS = { "content-type": "application/json" };
async function guestBackend(page: Page, answer: () => Promise<void> = async () => {}) {
  await mockBackend(page, {});
  const chats: { id: string; title: string; messages: { role: string; content: string }[] }[] = [];
  const seen: string[] = [];
  await page.route(/\/api\/backend\/(clients\/[^/]+\/chats|chats\/)/, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const token = req.headers()["x-guest-token"] || "";
    seen.push(`${req.method()} ${path.split("/").pop()} ${token}`);
    const json = (body: unknown, status = 200, headers = {}) => route.fulfill({ status, headers: { ...CORS, ...headers }, body: JSON.stringify(body) });
    if (req.method() === "POST" && path.endsWith("/chats")) {
      const chat = { id: `g${chats.length + 1}`, title: String(req.postDataJSON()?.title ?? ""), messages: [] };
      chats.push(chat);
      return json(chat, 200, { "X-Guest-Token": "gt.1" });
    }
    if (chats.length && token !== "gt.1") return json({ detail: "Chat topilmadi" }, 404);
    if (path.endsWith("/chats")) return json(chats);
    const chat = chats.find((c) => path.includes(`/chats/${c.id}`));
    if (!chat) return json({ detail: "Chat topilmadi" }, 404);
    if (req.method() !== "POST") return json(path.endsWith("/messages") ? chat.messages : chat);
    chat.messages.push({ role: "user", content: String(req.postDataJSON()?.content ?? "") });
    await answer();
    const reply = { role: "assistant", content: "Можно обратиться в суд." };
    chat.messages.push(reply);
    return json({ assistant_message: reply });
  });
  return seen;
}

test("a guest's AI chat opens again after a reload", async ({ page }) => {
  const seen = await guestBackend(page);
  await page.goto("/ru/chat");
  await page.locator(".lxai__box textarea").fill("Меня уволили без предупреждения");
  // Two clicks in the same moment ask once.
  await page.locator(".lxai__send:enabled").evaluate((b: HTMLButtonElement) => (b.click(), b.click()));
  await expect(page.locator(".lxai__a")).toContainText("Можно обратиться в суд.");
  expect(seen.filter((s) => s.startsWith("POST messages"))).toHaveLength(1);
  await page.reload();
  await page.locator(".lxai__item").filter({ hasText: "Меня уволили" }).click();
  await expect(page.locator(".lxai__a")).toContainText("Можно обратиться в суд.");
  expect(seen.slice(1).filter((s) => s.includes("messages")).every((s) => s.endsWith("gt.1"))).toBe(true);
});

test("a question typed before the page's code arrives is kept and can be sent", async ({ page }) => {
  await guestBackend(page);
  let arrive = () => {};
  const slow = new Promise<void>((r) => (arrive = r));
  await page.route(/_next\/static\/.*\.js/, async (r) => (await slow, r.continue()));
  await page.goto("/ru/chat", { waitUntil: "commit" });
  await page.locator(".lxai__box textarea").fill("Меня уволили без предупреждения");
  await expect(page.locator(".lxai__send")).toBeDisabled();
  arrive();
  await expect(page.locator(".lxai__send")).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator(".lxai__box textarea")).toHaveValue("Меня уволили без предупреждения");
});

test("a new chat started while the AI answers stays empty", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await guestBackend(page, () => held);
  await page.goto("/ru/chat");
  await page.locator(".lxai__box textarea").fill("Меня уволили без предупреждения");
  await page.locator(".lxai__send").click();
  await expect(page.locator(".lxai__q")).toHaveCount(1);
  await expect(page.locator(".lxai__item")).toHaveCount(1);
  await page.locator(".lxai__new").click();
  await expect(page.locator(".lxai__empty")).toBeVisible();
  release();
  await expect(page.locator(".lxai__item")).toContainText("Можно обратиться");
  await expect(page.locator(".lxai__empty")).toBeVisible();
  await expect(page.locator(".lxai__a")).toHaveCount(0);
});
