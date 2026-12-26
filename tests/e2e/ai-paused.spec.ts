import { expect, test } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// An operator took the conversation over (409 ai_paused): the client's
// assistant says so, no second assistant answers in its place, and nothing
// invites to send the same thing again.
for (const v21 of [true, false]) {
  test(`client: a conversation an operator holds is said as it is (${v21 ? "2.1" : "2.0"} assistant)`, async ({ page }) => {
    await page.addInitScript((k) => localStorage.setItem(`lexgo_onboarding_v1:${k}`, "1"), CLIENT.id);
    const paused = { status: 409, json: { detail: { code: "ai_paused", ticket_id: "t-1", message: "Bu suhbatni operator olib bormoqda." } } };
    const mock = await mockBackend(page, await signIn(page, CLIENT, {
      ...(v21 ? { "/ai/instructor/contract": { contract_version: "2.1", command_types: ["show_steps"], role: "client" } } : {}),
      "POST /ai/instructor/chat": paused,
      "POST /ai/platform-instructor": paused,
    }));
    // On a phone the assistant opens from the button in the header.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/uz/portal/client/profile");
    await page.locator(".lx-robot:visible").first().click();
    const box = page.locator(".ains input:visible, .ains textarea:visible").first();
    await box.fill("Buyurtmam qayerda?");
    await box.press("Enter");
    const note = page.locator(".ains__err");
    await expect(note).toContainText("Bu suhbatni operator olib bormoqda", { timeout: 15_000 });
    await expect(note.getByRole("link", { name: "Suhbatni ochish" })).toHaveAttribute("href", /\/portal\/client\/support$/);
    await expect(note.getByRole("button")).toHaveCount(0);
    expect(mock.calls.filter((c) => c.method === "POST" && /\/ai\//.test(c.path) && !/events|runtime/.test(c.path)).map((c) => c.path)).toEqual([v21 ? "/ai/instructor/chat" : "/ai/platform-instructor"]);
  });
}
