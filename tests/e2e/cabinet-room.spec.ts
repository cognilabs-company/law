import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";

// The lawyer's cabinet lays out by the room beside the sidebar, not by the
// width of the screen, and a desktop window made small keeps every way
// around the app: its sidebar becomes a drawer.

const ME = { user_id: "u-adv", name: "Test Advokat", role: "advokat" };
const MALIKA = { user_id: "u-c1", name: "Malika Namunova", role: "client" };
const ROOM = { id: "r1", status: "active", participants: [ME, MALIKA], unread_count: 0, last_message_at: "2026-12-20T09:00:00Z", last_message: { id: "m6", sender_user_id: "u-c1", message_type: "text", filtered_content: "Xabar 6", created_at: "2026-12-20T09:00:00Z" } };
const MESSAGES = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `m${n}`, sender_user_id: "u-c1", message_type: "text", filtered_content: `Xabar ${n}`, created_at: `2026-12-20T08:5${n}:00Z` }));
const CHATS = { "/secure-chats": { rooms: [ROOM] }, "/secure-chats/r1": ROOM, "/secure-chats/r1/messages": { messages: MESSAGES } };

async function open(page: Page, path: string, extra: Record<string, unknown> = {}) {
  await mockBackend(page, await signIn(page, ADVOCATE, extra));
  await page.goto(`/uz/portal/advocate${path}`);
}

test("an open chat shows the last message and the message field in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 1147, height: 534 });
  await open(page, "/messages?room=r1", CHATS);
  await expect(page.locator(".mxm").filter({ hasText: "Xabar 6" }).last()).toBeInViewport({ ratio: 0.95 });
  await expect(page.getByRole("textbox", { name: "Xabar yozing…" })).toBeInViewport({ ratio: 0.95 });
});

test("the task board stands two columns in a row on a tablet, and four when there is room", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await open(page, "/tasks", { "/tasks/me": { items: [{ id: "t1", title: "Da'vo arizasini tayyorlash", status: "todo", priority: "high", due_at: "2026-12-30T10:00:00Z", assignee_user_id: "u-adv", created_at: "2026-12-20T10:00:00Z" }] } });
  const columns = page.locator(".pipe--tasks > *");
  await expect(columns).toHaveCount(4);
  const rows = async () => new Set((await columns.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top))))).size;
  await expect.poll(rows).toBe(2);
  await page.setViewportSize({ width: 1470, height: 745 });
  await expect.poll(rows).toBe(1);
});

test("every column of the task board is within the page on a tablet and a sideways phone", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const task = { id: "t1", title: "Da'vo arizasini tayyorlash", status: "todo", priority: "high", due_at: "2026-12-30T10:00:00Z", assignee_user_id: "u-adv", created_at: "2026-12-20T10:00:00Z" };
  await open(page, "/tasks", { "/tasks/me": { items: [task] } });
  const columns = page.locator(".pipe--tasks > *");
  await expect(columns.first()).toBeVisible();
  for (const width of [600, 768, 844, 900, 980]) {
    await page.setViewportSize({ width, height: 700 });
    await expect.poll(() => columns.evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().right > innerWidth).length), { message: `at ${width}` }).toBe(0);
  }
});

test("in a small desktop window the sidebar opens over the content and closes after a pick or Esc", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 860 });
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_desk_mode", "desktop");
    localStorage.setItem("lexgo_desk_os", "mac");
  });
  await open(page, "/messages", CHATS);
  await page.addStyleTag({ content: ".wd-win{width:420px!important;height:480px!important;transition:none!important}" });
  // The small window starts with the list; the chat takes it over once picked.
  await page.locator(".wd-win .dxm-room").first().click();
  const menu = page.locator(".wd-win .dx-navb");
  const side = page.locator(".wd-win .dx-side");
  await expect(menu).toBeVisible();
  await expect(side).toBeHidden();
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(side).toBeVisible();
  await side.locator(".dxm-room").first().click();
  await expect(side).toBeHidden();
  await menu.click();
  await expect(side).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(side).toBeHidden();
});
