import { expect, test } from "@playwright/test";
import { ADMIN, mockBackend, signIn } from "./mock";

// The backend names system roles and permissions in English; the admin page
// shows LexGo's own names for them, and an admin-made role keeps its own.
test("admin roles page shows translated role and permission names", async ({ page }) => {
  const routes = await signIn(page, ADMIN, {
    "/admin/roles": [
      { id: "r1", name: "task_manager", title: "Task Manager", description: "", permissions: ["tasks.view", "tasks.manage", "tasks.assign", "tasks.delete"] },
      { id: "r2", name: "custom_reviewers", title: "Tekshiruvchilar guruhi", description: "", permissions: ["tasks.view"] },
    ],
    "/admin/permissions": [
      { code: "tasks.view", title: "View tasks" },
      { code: "tasks.manage", title: "Manage tasks" },
      { code: "tasks.assign", title: "Assign tasks" },
      { code: "tasks.delete", title: "Delete tasks" },
    ],
    "/admin/permission-matrix": { roles: [], permissions: [], matrix: {} },
  });
  const mock = await mockBackend(page, routes);
  await page.goto("/ru/admin/roles");
  await expect(page.getByText("Менеджер задач").first()).toBeVisible();
  await expect(page.getByText("Tekshiruvchilar guruhi").first()).toBeVisible();
  await expect(page.getByText("Task Manager")).toHaveCount(0);
  // Russian plural: 4 → "разрешения".
  await expect(page.getByText("4 разрешения").first()).toBeVisible();
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("View tasks");
  expect(mock.refused).toEqual([]);
});

// §6.5: before a role is given, the page says what it would add to what the
// person can already do, in words.
test("assigning a role shows the permissions it adds, translated", async ({ page }) => {
  const mock = await mockBackend(
    page,
    await signIn(page, ADMIN, {
      "/admin/roles": [{ id: "r9", name: "sos_desk", title: "SOS bo‘limi", description: "", permissions: ["workspace.sos_prices", "workspace.expenses", "leads.manage"] }],
      "/admin/permissions": [
        { code: "workspace.sos_prices", title: "SOS hujjat narxlari va muddatlarini boshqarish" },
        { code: "workspace.expenses", title: "Xarajatlarni kiritish" },
        { code: "leads.manage", title: "Manage leads" },
      ],
      "/admin/permission-matrix": { roles: [], permissions: [], matrix: {} },
      "/admin/users": [{ id: "u-77", platform_id: "CC-7", role: "call_center", name: "Dilnoza Karimova", phone: "+998901112233", account_status: "active", roles: [], permissions: ["leads.manage", "callcenter.access"], created_at: "2026-10-01T08:00:00+00:00" }],
    }),
  );
  await page.goto("/ru/admin/roles");
  const form = page.locator(".adm-roles__assign");
  await form.getByRole("button", { name: /^Роль/ }).or(form.getByRole("combobox", { name: /^Роль/ })).first().click();
  await page.getByRole("option", { name: "SOS bo‘limi" }).click();
  const effect = form.locator('[data-ai-id="roles.effect"]');
  await expect(effect).toContainText("Управление ценами и сроками SOS");
  await expect(effect.locator("li")).toHaveCount(3);
  await form.getByRole("combobox", { name: /^Пользователь/ }).fill("Dilnoza");
  await page.getByRole("option", { name: /Dilnoza Karimova/ }).click();
  // What the account already has is not counted as new.
  await expect(effect).toContainText("С этой ролью добавится");
  await expect(effect.locator("> ul li")).toHaveCount(2);
  await expect(effect).not.toContainText("workspace.");
  expect(mock.refused).toEqual([]);
});
