import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, ADMIN, type Who } from "./mock";

// Guide §13.4: whoever is sent to sign in from a page comes back to it —
// professionals and staff too — unless the page belongs to another role.

const answer = (role: string, roles: string[], permissions: string[]) => {
  const user = { id: `u-${role}`, name: "Test Foydalanuvchi", phone: "+998901112233", role, roles, permissions };
  return { "POST /auth/login": { access_token: "t1", refresh_token: "r1", user }, "/auth/me": user };
};
async function enter(page: Page) {
  const phone = page.getByRole("textbox", { name: "Telefon" });
  await expect(phone).toBeEditable({ timeout: 30_000 });
  await phone.click();
  await phone.pressSequentially("901112233");
  await page.getByRole("textbox", { name: "Parol" }).fill("secret-pass-1");
  await page.getByRole("button", { name: "Davom etish" }).click();
}

test("an advocate comes back to the page of the link, query and all", async ({ page }) => {
  await mockBackend(page, answer("advokat", ["advokat"], []));
  await page.goto("/uz/portal/advocate/support?ticket=t-7");
  await expect(page).toHaveURL(/\/uz\/login/);
  await enter(page);
  await expect(page).toHaveURL(/\/uz\/portal\/advocate\/support\?ticket=t-7$/, { timeout: 30_000 });
});

test("staff come back to the admin page they opened", async ({ page }) => {
  await mockBackend(page, answer("superadmin", ["superadmin"], ["roles.manage", "users.manage"]));
  await page.goto("/uz/admin/roles");
  await expect(page).toHaveURL(/\/uz\/login/);
  await enter(page);
  await expect(page).toHaveURL(/\/uz\/admin\/roles$/, { timeout: 30_000 });
});

test("a client is not sent into the advocate's cabinet", async ({ page }) => {
  await mockBackend(page, answer("client", ["client"], []));
  await page.goto("/uz/portal/advocate/tasks");
  await expect(page).toHaveURL(/\/uz\/login/);
  await enter(page);
  await expect(page).toHaveURL(/\/uz\/portal\/client$/, { timeout: 30_000 });
});

test("signing out keeps nothing for the next person", async ({ page }) => {
  const who: Who = ADMIN;
  await mockBackend(page, await signIn(page, who, {}));
  await page.goto("/uz/admin/roles");
  await expect(page.locator(".adm-roles")).toBeVisible({ timeout: 30_000 });
  await page.locator("[data-ai-id='shell.logout'], button:has-text('Chiqish')").first().click();
  const yes = page.getByRole("dialog").getByRole("button", { name: /Chiqish|Ha/ });
  if (await yes.count()) await yes.first().click();
  await expect(page).not.toHaveURL(/\/admin\/roles/, { timeout: 15_000 });
  expect(await page.evaluate(() => sessionStorage.getItem("lexgo_return_to"))).toBeNull();
});
