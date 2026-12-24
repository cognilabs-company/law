import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S, prepare } from "./design1920/shots";
import { agentRoutes } from "./agentControls.data";
import { sweep } from "./agentControls.sweep";

// The handoff's new screens (2026-12-12) at the owner's 15 widths in
// uz/ru/en: an attention workflow with an approval opened, the tab row with
// four tabs, saved commands with the new-command and schedule forms open.
// Run on demand: AGH_SWEEP=1 npx playwright test tests/e2e/agent-handoff-sweep
test.skip(!process.env.AGH_SWEEP, "set AGH_SWEEP=1");
test.setTimeout(900_000);

const T = {
  uz: { review: "Tasdiqni ko'rish", tp: "Saqlangan buyruqlar", add: "Yangi buyruq", schedule: "Jadval qo'yish" },
  ru: { review: "Открыть подтверждение", tp: "Сохранённые команды", add: "Новая команда", schedule: "Задать расписание" },
  en: { review: "Review approval", tp: "Saved commands", add: "New command", schedule: "Set schedule" },
} as const;

for (const lang of ["uz", "ru", "en"] as const) {
  test(`agent handoff sweep ${lang}`, async ({ page }) => {
    const L = T[lang];
    const bad: string[] = [];
    await prepare(page);
    await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...agentRoutes() }));
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto(`/${lang}/portal/advocate/assistant`, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });

    const wf = page.locator("#agc-workflows");
    await wf.locator(".agc-item").filter({ hasText: "MP-10368" }).first().getByRole("button", { name: L.review }).click();
    await expect(wf.locator(".agc-approval__p")).toBeVisible();
    await sweep(page, "workflows", ".agc", bad);

    await page.getByRole("tab", { name: L.tp }).click();
    const tp = page.locator("#agc-templates");
    await tp.getByRole("button", { name: L.add }).click();
    await tp.locator(".agc-picks").first().locator("button").first().click();
    await tp.locator(".agc-wf").nth(1).getByRole("button", { name: L.schedule }).click();
    await expect(tp.locator(".agc-sched")).toBeVisible();
    await sweep(page, "templates", ".agc", bad);

    const dir = join(process.cwd(), "test-results", "agh-sweep");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
