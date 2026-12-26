import { expect, test } from "@playwright/test";
import { ADMIN, CALL_CENTER, mockBackend, signIn } from "./mock";

// Who answers the client (2026-12-21 web guide §7) and marketing's read-only
// view with its approved rules (§8), against a mocked backend.
const TID = "9d2f4c1e-aaaa-4bbb-8ccc-000000000001";
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const TICKET = { id: TID, work_id: "SUP-1042", subject: "To‘lov o‘tmadi", status: "in_progress", category: "payment", priority: "high", last_message: "Salom", last_message_at: ago(8), client: { id: "u-c1", name: "Dilnoza Karimova", lexgo_id: "LGC-1" }, client_user_id: "u-c1", assigned_operator_user_id: CALL_CENTER.id, assigned_operator_name: CALL_CENTER.name, unread_count: 0, created_at: ago(45) };
const CHANNELS = ["instagram", "facebook", "whatsapp", "telegram", "web", "mobile"].map((channel) => ({ channel, connected: channel === "web" || channel === "mobile" }));
const THREADS = [{ id: "7f3a9b21-aaaa", channel: "web", title: "7f3a9b21", status: "paused", paused_until: null, messages: [{ sender: "ai", text: "Operatorga ulayman, […] kuting.", at: ago(30) }] }];
const RULES = [
  { id: "p-2", channel: "web", text: "Qisqa gapir.\nHazil qilma.", status: "pending" },
  { id: "p-1", channel: "web", text: "Batafsil gapir.\nHazil qilma.", status: "approved" },
];

test("an operator takes the conversation from the AI and gives it back", async ({ page }) => {
  let state: { status: string; paused_until: string | null } = { status: "active", paused_until: null };
  const mock = await mockBackend(page, await signIn(page, CALL_CENTER, {
    "/call-center/support/tickets": { items: [TICKET], total: 1 },
    "/support/meta": { categories: [], priorities: [], statuses: ["in_progress"] },
    [`/support/tickets/${TID}/messages`]: { items: [], total: 0 },
    [`/support/tickets/${TID}`]: TICKET,
    "/workspace/inbox": () => ({ threads: [{ id: TID, channel: "web", title: "x", messages: [], ...state }], policies: [], channels: CHANNELS }),
    [`POST /workspace/inbox/${TID}`]: (b: unknown) => {
      state = (b as { action: string }).action === "pause" ? { status: "paused", paused_until: null } : { status: "active", paused_until: null };
      return { paused: state.status === "paused" };
    },
  }));
  await page.goto("/uz/admin/call-center?view=support");
  await page.locator(".opx-sx-item").filter({ hasText: "Dilnoza Karimova" }).first().click({ timeout: 40_000 });
  const bar = page.locator(".ws-take");
  await expect(bar).toContainText("AI javob beryapti");
  await bar.getByRole("button", { name: "O‘zim javob beraman" }).click();
  await expect(bar).toContainText("AI to‘xtatilgan");
  await bar.getByRole("button", { name: "AI’ga qaytarish" }).click();
  await expect(bar).toContainText("AI javob beryapti");
  expect(mock.calls.filter((c) => c.method === "POST" && c.path.includes("/workspace/inbox/")).map((c) => c.body)).toEqual([{ action: "pause", minutes: null }, { action: "resume" }]);
});

test("marketing reads masked conversations with no id and no reply box, and sends a rule", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, ADMIN, { "/workspace/spaces": { spaces: ["admin", "marketing"] }, "/workspace/inbox": { threads: THREADS, policies: RULES.slice(1), channels: CHANNELS }, "POST /workspace/policies": { id: "p-9" } }));
  await page.goto("/uz/admin/marketing-inbox");
  const box = page.locator(".ws");
  await expect(box.locator("[data-thread]")).toContainText("Operatorga ulayman", { timeout: 30_000 });
  await expect(box).not.toContainText("7f3a9b21");
  await expect(box.getByRole("textbox")).toHaveCount(0);
  await expect(box.locator(".ws-chans")).toContainText("Ulanmagan: Instagram");
  await page.getByRole("button", { name: "Qoida yozish" }).click();
  const modal = page.locator(".amodal__c");
  await expect(modal.getByRole("textbox")).toHaveValue("Batafsil gapir.\nHazil qilma.");
  await modal.getByRole("textbox").fill("Iliq gapir.");
  await modal.getByRole("button", { name: "Tekshiruvga yuborish" }).click();
  await expect(modal).toHaveCount(0);
  expect(mock.calls.find((c) => c.path.endsWith("/workspace/policies"))?.body).toEqual({ channel: "web", text: "Iliq gapir." });
});

test("a developer sees the new rule beside the one in force; the author cannot approve it", async ({ page }) => {
  let tries = 0;
  await mockBackend(page, await signIn(page, ADMIN, { "/workspace/spaces": { spaces: ["developer"] }, "/workspace/inbox": { threads: [], policies: RULES, channels: CHANNELS }, "PATCH /workspace/policies/p-2": () => (++tries === 1 ? { status: 403, json: { detail: "Ruxsat yo‘q" } } : { id: "p-2", status: "approved" }) }));
  await page.goto("/uz/admin/marketing-inbox");
  const rule = page.locator('[data-policy="p-2"]');
  await expect(rule.locator("ins")).toHaveText("Qisqa gapir.", { timeout: 30_000 });
  await expect(rule.locator("del")).toHaveText("Batafsil gapir.");
  await expect(page.locator('[data-policy="p-1"]')).toContainText("Ishlayapti");
  await rule.getByRole("button", { name: "Tasdiqlash" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(rule.getByRole("alert")).toContainText("boshqa dasturchi");
});
