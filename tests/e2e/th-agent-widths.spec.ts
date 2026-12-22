import { expect, test, type Page } from "@playwright/test";
import { ADMIN, mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { agentIntake, agentRoutes } from "./fixtures/thAgent";
import { sweep } from "./fixtures/thWidths";

// TH AI Agent screens at the owner's 15 widths in uz/ru/en: no page-level
// sideways scroll, nothing past the right edge or out of its card, no text
// cut, no tab, tag or label wrapping onto a second line.
// Run on demand: TH_SWEEP=1 npx playwright test tests/e2e/th-agent-widths
test.skip(!process.env.TH_SWEEP, "set TH_SWEEP=1");
test.setTimeout(900_000);

const TAB = { uz: ["Suhbat", "Ish kartasi", "Xotira", "Tasdiqlar", "Hisobot va vaqt", "Sozlamalar", "Vazifalar"], ru: ["Чат", "Карточка дела", "Память", "Подтверждения", "Отчёты и время", "Настройки", "Задачи"], en: ["Chat", "Case card", "Memory", "Approvals", "Reports and time", "Settings", "Tasks"] } as const;

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize({ width: 1470, height: 900 });
  await mockBackend(page, await signIn(page, who, { "POST /analytics/product/events": {}, ...routes } as never));
  await page.goto(path, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
}

for (const lang of ["uz", "ru", "en"] as const) {
  test(`TH AI Agent widths ${lang}`, async ({ page }) => {
    const bad: string[] = [];
    await open(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes() }, `/${lang}/portal/advocate/agent`);
    await expect(page.locator(".tha-chat")).toBeVisible({ timeout: 60000 });
    await sweep(page, "chat", ".tha", bad);
    await page.locator(".tha-orders .dsel__btn").click();
    await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
    for (const [i, tab] of TAB[lang].entries()) {
      if (i === 0) continue;
      await page.getByRole("tab", { name: tab, exact: true }).click();
      await page.waitForTimeout(500);
      if (i === 3) await page.locator(".tha-appr__open").first().click();
      if (i === 6) {
        // Tasks with no order: the reminders card too.
        await sweep(page, `tab-${tab}-order`, ".tha", bad);
        await page.locator(".tha-orders .dsel__btn").click();
        await page.getByRole("option").first().click();
        await page.waitForTimeout(500);
      }
      await page.waitForTimeout(300);
      await sweep(page, `tab-${tab}`, ".tha", bad);
    }

    await page.context().clearCookies();
    await open(page, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, "/agent/assistant/intake/o-1": agentIntake("o-1") }, `/${lang}/portal/client/cases`);
    await expect(page.locator(".thai-intake")).toBeVisible({ timeout: 60000 });
    await sweep(page, "client-intake", ".thai-intake", bad);

    await page.context().clearCookies();
    await open(page, ADMIN, agentRoutes(), `/${lang}/admin/ceo/agent`);
    await expect(page.locator(".ceo-kpis")).toBeVisible({ timeout: 60000 });
    await sweep(page, "admin-usage", ".ceo-sheet,.ex-tabs", bad);

    expect(bad, bad.join("\n")).toEqual([]);
  });
}
