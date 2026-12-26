import { expect, test } from "@playwright/test";
import { CALL_CENTER, mockBackend, signIn } from "./mock";

// Guide §7.1 and §7.7 in the operator's desk: tickets waiting for an answer,
// promised callbacks, and the consent, next task and AI handoff of a ticket.
const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const ticket = (id: string, name: string, payload: Record<string, unknown> = {}) => ({
  id, work_id: `SPT-${id}`, module: "support_ticket", title: `Savol ${id}`, subject: `Savol ${id}`, status: "claimed", owner_user_id: `c-${id}`, client_user_id: `c-${id}`, client_name: name,
  assigned_operator_user_id: CALL_CENTER.id, assigned_operator_name: CALL_CENTER.name, category: "payment", priority: "normal", source: "ai_platform_instructor", last_message: "Salom", last_message_at: ago(9),
  unread_count: 0, resolution: "", closed_at: null, created_at: ago(60), updated_at: ago(9), payload,
});
const ASKED = ticket("t-asked", "Dilnoza Karimova", { ai_handoff: true, ai_handoff_at: ago(60), crm_lead_id: "lead-1" });
const ANSWERED = ticket("t-answered", "Botir Aliyev");
const thread = (id: string, ...senders: string[]) => ({ id, channel: "web", title: "x", status: "active", paused_until: null, messages: senders.map((sender, i) => ({ sender, text: "x", at: ago(20 - i) })) });
const LEAD = { id: "lead-1", work_id: "LEAD-1", customer_id: "cust-1", customer: { id: "cust-1", name: "Dilnoza Karimova" }, title: "To‘lov bo‘yicha savol", problem: "", status: "new", assigned_operator_user_id: CALL_CENTER.id, next_action_at: ago(120), details: {}, detail_sections: [], watchers: [], allowed_actions: [], lock_version: 1, created_at: ago(300), updated_at: ago(200) };

const backend = () => ({
  "/call-center/support/tickets": { items: [ASKED, ANSWERED], total: 2, limit: 100, offset: 0 },
  "/support/meta": { categories: [], priorities: [], statuses: [] },
  "/support/tickets/t-asked": ASKED,
  "/support/tickets/t-asked/messages": { items: [], total: 0 },
  "/workspace/inbox": { threads: [thread("t-asked", "operator", "client"), thread("t-answered", "client", "operator")], policies: [], channels: [] },
  "/workspace/consents": [{ id: "k-1", ticket_id: "t-asked", status: "session", action: "plan", label: "x", operator_id: CALL_CENTER.id, operator: CALL_CENTER.name, requested_at: ago(1), expires_at: ago(-9) }],
  "/crm/leads": { items: [LEAD], total: 1, limit: 200, offset: 0, counts: {} },
  "/crm/leads/lead-1": LEAD,
});
const OPERATOR = { ...CALL_CENTER, permissions: [...(CALL_CENTER.permissions ?? []), "callcenter.access", "crm.leads.view"] };

test("waiting for a reply lists only where the client wrote last; the ticket shows handoff, consent and next task", async ({ page }) => {
  await mockBackend(page, await signIn(page, OPERATOR, backend()));
  await page.goto("/uz/admin/call-center?view=support");
  await page.getByRole("button", { name: /Javob kutmoqda/ }).click({ timeout: 40_000 });
  const rows = page.locator(".opx-sx-item");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Dilnoza Karimova");
  await expect(rows.first()).toContainText("AI'dan o'tdi");
  await rows.first().locator(".opx-sx-item__main").click();
  const facts = page.locator(".opx-sx-facts");
  await expect(facts).toContainText("Mijoz operator bilan gaplashishni so'radi");
  await expect(facts.locator('[data-consent="session"]')).toHaveText("Suhbat davomida ruxsat");
  await expect(facts).toContainText("Keyingi vazifa");
  await expect(facts.getByRole("link", { name: "Mijoz kartasi" })).toHaveAttribute("href", /view=crm.*lead=lead-1/);
});

test("callbacks list the promised calls and open the client's card", async ({ page }) => {
  await mockBackend(page, await signIn(page, OPERATOR, backend()));
  await page.goto("/uz/admin/call-center?view=support");
  await page.getByRole("button", { name: /Qayta aloqa/ }).click({ timeout: 40_000 });
  const row = page.locator(".opx-sx-item");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("2 soat kechikdi");
  await expect(row.getByRole("link")).toHaveAttribute("href", /view=crm.*lead=lead-1/);
});

test("a supervisor sees the whole team's unanswered tickets, or only their own", async ({ page }) => {
  const other = { ...ASKED, assigned_operator_user_id: "op-other", assigned_operator_name: "Olim Saidov" };
  await mockBackend(page, await signIn(page, { ...OPERATOR, backendRole: "manager", permissions: [...OPERATOR.permissions, "callcenter.access"] }, { ...backend(), "/call-center/support/tickets": (_b: unknown, url: URL) => ({ items: url.searchParams.get("assigned_to_me") === "true" ? [] : [other, ANSWERED], total: 2, limit: 100, offset: 0 }) }));
  await page.goto("/uz/admin/call-center?view=support");
  await page.getByRole("button", { name: /Javob kutmoqda/ }).click({ timeout: 40_000 });
  const rows = page.locator(".opx-sx-item");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Dilnoza Karimova");
  await page.locator(".opx-sx-mine").click();
  await expect(rows).toHaveCount(0);
});
