import { expect, test } from "@playwright/test";
import { ADMIN, CLIENT, mockBackend, signIn } from "./mock";

// Owner decision 2026-12-26: no sample figures, made-up staff or demo switch
// anywhere. An empty answer is said in words, even in a browser that still
// keeps the old switch on.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_demo_stats", "1");
    localStorage.setItem("lexgo_live_office_demo", "1");
  });
});

test("an empty overview says so, with no demo switch and no sample figures", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMIN, { "/admin/dashboard": {}, "/analytics/ceo": {}, "/quality/overview": {} } as never));
  await page.goto("/uz/admin");
  await expect(page.locator(".dashf")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".ovw-top__msg")).toContainText("Hozircha ma'lumot yo'q");
  await expect(page.locator(".pbody").getByRole("switch")).toHaveCount(0);
  await expect(page.locator(".pbody")).not.toContainText(/demo|186[\s,.]450/i);
});

test("the call analytics answer an error with a retry, not with zeros", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMIN, { "/calls/analytics": () => ({ status: 500, json: { detail: "x" } }) } as never));
  await page.goto("/uz/admin/call-analytics");
  await expect(page.locator(".pbody").getByRole("button", { name: /Qayta/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".pbody .castat")).toHaveCount(0);
});

test("the live office shows no made-up staff", async ({ page }) => {
  await mockBackend(page, await signIn(page, ADMIN, {} as never));
  await page.goto("/uz/admin/live-office");
  await expect(page.locator(".lo-page")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".lo-page").getByRole("switch")).toHaveCount(0);
  await expect(page.locator(".lo-page")).not.toContainText(/demo|Jasur Toshmatov|Aziz Karimov/i);
});

// The AI chat used to answer from a list of ready-made texts (with prices and
// "similar cases" nobody had counted) when the server was down.
test("the AI chat says it could not answer, with a retry, never a made-up reply", async ({ page }) => {
  let down = true;
  await mockBackend(page, await signIn(page, CLIENT, {
    "POST /clients/[^/]+/chats/[^/]+/messages": () =>
      down ? { status: 500, json: { detail: "boom" } } : { assistant_message: { id: "a1", role: "assistant", content: "Haqiqiy javob." } },
    "POST /clients/[^/]+/chats": { id: "c1", title: "Narx" },
    "/clients/[^/]+/chats": [],
  } as never));
  await page.goto("/uz/chat");
  const field = page.locator(".lxai textarea");
  await expect(async () => {
    await field.fill("Narxi qancha?");
    await expect(page.locator(".lxai__send")).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await field.press("Enter");
  const log = page.locator(".lxai__msgs");
  await expect(log).toContainText("TH AI hozir javob bera olmadi", { timeout: 20_000 });
  await expect(log).not.toContainText(/so'm|amaliyot/);
  await page.screenshot({ path: "/tmp/law-keep/spaces/ai-failed.png" });
  down = false;
  await log.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(log).toContainText("Haqiqiy javob.");
  await expect(log).not.toContainText("javob bera olmadi");
  await expect(log.locator(".lxai__q")).toHaveCount(1);
});
