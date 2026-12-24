import { expect, test } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";

// An account the backend gives no urgent work to (404 or 403) saw a blank page.
const LAWYER = { id: "u-law", name: "Test Yurist", phone: "+998900000007", role: "lawyer" as const, backendRole: "yurist" };
for (const [role, who] of [["advocate", ADVOCATE], ["lawyer", LAWYER]] as const) {
  test(`${role}: the urgent work page says there is nothing when the backend has no such list`, async ({ page }) => {
    await mockBackend(page, await signIn(page, who, mocksFor(role)));
    await page.goto(`/uz/portal/${role}/urgent`);
    await expect(page.locator(".uasg__none")).toBeVisible();
    await expect(page.locator(".uasg__none")).not.toBeEmpty();
  });
}
