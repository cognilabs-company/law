import { expect, test, type Page } from "@playwright/test";
import { ADMIN, mockBackend, signIn } from "./mock";

// Operating expenses (2026-12-21 web guide §9) against a mocked backend.
const row = (id: string, title: string, over: Record<string, unknown> = {}) => ({
  id, series_id: id, title, category: "Ofis", department: "", vendor: "", note: "", amount: 1_000_000, installment_total: null, currency: "UZS",
  due_date: "2026-12-20", interval: "once", until: null, budget: 0, paid: 0, payments: [] as unknown[], remaining: 1_000_000, overdue: false, over_budget: false, status: "planned", ...over,
});
const LIST = [
  row("e-rent", "Ofis ijarasi", { interval: "monthly", due_date: "2026-11-30", next: 2, overdue: true, over_budget: true, budget: 900_000, vendor: "Bino MChJ" }),
  row("e-ads", "Reklama", { category: "Marketing", currency: "USD", amount: 500, paid: 200, remaining: 300, status: "partial", due_date: "2027-01-05", payments: [{ request_id: "p-1", amount: 200, reference: "CH-7", at: "2026-12-10T09:00:00Z", actor: "u-9" }] }),
  row("e-old", "Mebel", { status: "paid", paid: 1_000_000, remaining: 0, due_date: "2026-10-01" }),
];
const answer = (items: unknown[] = LIST, over = {}) => ({ manage: true, approve: true, items, totals_by_currency: { UZS: { planned: 2_000_000, paid: 1_000_000, remaining: 1_000_000, overdue: 1_000_000 }, USD: { planned: 500, paid: 200, remaining: 300, overdue: 0 } }, ...over });
const open = async (page: Page, over: Record<string, unknown> = {}, lang = "uz") => {
  const mock = await mockBackend(page, await signIn(page, ADMIN, { "/workspace/expenses": answer(), ...over }));
  await page.goto(`/${lang}/admin/expenses`);
  await expect(page.locator('[data-expense="e-rent"]')).toBeVisible({ timeout: 30_000 });
  return mock;
};
const button = (page: Page, name: string) => page.locator(".amodal__c").last().getByRole("button", { name, exact: true });

test("currencies stay apart, the late one comes first, no ids on screen", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-currency="UZS"]')).toContainText("Muddati o‘tgan: 1 000 000");
  await expect(page.locator('[data-currency="USD"]')).toContainText("300");
  const first = page.locator(".ws-row").first();
  await expect(first).toContainText("Ofis ijarasi");
  await expect(first).toContainText("Har oy");
  await expect(first).toContainText("Byudjetdan oshgan");
  await page.locator('[data-expense="e-ads"]').click();
  const sheet = page.locator(".amodal__c");
  await expect(sheet).toContainText("CH-7");
  await expect(sheet).not.toContainText("u-9");
});

test("a payment whose answer is lost is found in the list, not sent again", async ({ page }) => {
  let items = LIST;
  const mock = await open(page, {
    "/workspace/expenses": () => answer(items),
    "POST /workspace/expenses/e-ads/action": (b: unknown) => {
      const p = b as { request_id: string; amount: number };
      items = LIST.map((x) => (x.id === "e-ads" ? { ...x, paid: 350, remaining: 150, payments: [...x.payments, { request_id: p.request_id, amount: p.amount, reference: "", at: "2026-12-26T09:00:00Z" }] } : x));
      return { status: 502, json: { detail: "bad gateway" } };
    },
  });
  await page.locator('[data-expense="e-ads"]').click();
  const sum = page.getByRole("textbox", { name: "To‘lanadigan summa" });
  await expect(sum).toHaveValue("300");
  await sum.fill("301");
  await expect(button(page, "To‘langan deb belgilash")).toBeDisabled();
  await sum.fill("150");
  await button(page, "To‘langan deb belgilash").click();
  await button(page, "To‘langan deb belgilash").click();
  await expect(page.locator(".amodal__c")).toHaveCount(0);
  await expect(page.locator('[data-expense="e-ads"]')).toContainText("qoldi 150");
  const sent = mock.calls.filter((c) => c.method === "POST" && c.path.endsWith("/action"));
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toMatchObject({ action: "pay", amount: 150, reference: "" });
});

test("cancelling one date and ending the repetition are different requests", async ({ page }) => {
  const mock = await open(page, { "POST /workspace/expenses/e-rent/action": LIST[0] });
  const sent = () => mock.calls.filter((c) => c.method === "POST" && c.path.endsWith("/action")).map((c) => (c.body as { action: string }).action);
  await page.locator('[data-expense="e-rent"]').click();
  await button(page, "Bekor qilish").click();
  await expect(page.locator(".amodal__c").last()).toContainText("Keyingilari qoladi");
  await button(page, "Ha, bekor qilish").click();
  await expect.poll(sent).toEqual(["cancel"]);
  await expect(page.locator(".amodal__c")).toHaveCount(0);
  await page.locator('[data-expense="e-rent"]').click();
  await button(page, "Takrorlashni to‘xtatish").click();
  await button(page, "Ha, to‘xtatish").click();
  await expect.poll(sent).toEqual(["cancel", "stop"]);
});

test("a debt paid in parts: the parts are worked out, a retry keeps its id", async ({ page }) => {
  let tries = 0;
  const mock = await open(page, { "POST /workspace/expenses": () => (++tries === 1 ? { status: 503, json: { detail: "x" } } : LIST[0]) });
  await page.getByRole("button", { name: "Xarajat qo‘shish" }).click();
  await button(page, "Saqlash").click();
  await expect(page.locator(".amodal__c")).toContainText("Nomini yozing");
  await page.getByLabel("Nomi", { exact: true }).fill("Server");
  await page.locator(".amodal__c").getByRole("button", { name: "Marketing", exact: true }).click();
  await page.getByRole("radio", { name: "Bo‘lib to‘lash" }).click();
  await page.getByRole("textbox", { name: "Umumiy summa" }).pressSequentially("1000");
  await expect(page.locator(".ws-plan")).toContainText("333,34");
  await button(page, "Saqlash").click();
  await expect(page.getByRole("alert").filter({ hasText: "ikki marta yozilmaydi" })).toBeVisible();
  await button(page, "Saqlash").click();
  await expect(page.locator(".amodal__c")).toHaveCount(0);
  const sent = mock.calls.filter((c) => c.method === "POST" && c.path.endsWith("/workspace/expenses")).map((c) => c.body as Record<string, unknown>);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatchObject({ title: "Server", category: "Marketing", amount: 333.33, installment_total: 1000, interval: "monthly" });
  expect(sent[1].request_id).toBe(sent[0].request_id);
});

test("someone who may only look gets no buttons to change anything", async ({ page }) => {
  await open(page, { "/workspace/expenses": answer(LIST, { manage: false, approve: false }) }, "ru");
  await expect(page.getByRole("button", { name: "Добавить расход" })).toHaveCount(0);
  await page.locator('[data-expense="e-rent"]').click();
  await expect(button(page, "Отметить оплату")).toHaveCount(0);
  await expect(button(page, "Отменить")).toHaveCount(0);
});
