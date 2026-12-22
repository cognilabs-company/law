import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";
import { AGENT_ORDER, agendaOf, agentProfile, plannerEvent, plannerPermission, plannerRoutes, proReview, proStrategy, tkAt, tkDay } from "./fixtures/thAgent";
import { sweep } from "./fixtures/thWidths";

// The planner's screens (contract 2026-12-22) at the owner's 15 widths in
// uz/ru/en. On demand: TH_SWEEP=1 npx playwright test th-planner-widths -g uz
test.skip(!process.env.TH_SWEEP, "set TH_SWEEP=1");
test.setTimeout(600_000);

const T = {
  uz: { ask: "Agentga savol", cards: "Ish kartasi", memory: "Xotira", approvals: "Tasdiqlar", schedule: "Hisobot va vaqt", settings: "Sozlamalar", link: "Havola olish" },
  ru: { ask: "Вопрос агенту", cards: "Карточка дела", memory: "Память", approvals: "Подтверждения", schedule: "Отчёты и время", settings: "Настройки", link: "Получить ссылку" },
  en: { ask: "Question for the agent", cards: "Case card", memory: "Memory", approvals: "Approvals", schedule: "Reports and time", settings: "Settings", link: "Get the link" },
} as const;

const CLASH = { payload: { ...plannerEvent().payload, conflicts: [{ title: "Mehnat inspeksiyasiga tashrif" }], suggested_at: tkAt(1, "16:30") } };
const REPORT = { id: "ap-pl-3", action_type: "agent.planner.change", summary: "Hisobot", payload: { override: { date: tkDay(1), slot: "morning", channels: ["push", "telegram", "in_app_call"], time: "09:00" } } };

async function open(page: Page, lang: string, linked: boolean) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), ADVOCATE_S.id);
  await page.setViewportSize({ width: 1470, height: 900 });
  await mockBackend(page, await signIn(page, ADVOCATE_S, {
    "POST /analytics/product/events": {},
    ...mocksFor("advocate"),
    ...plannerRoutes(),
    "/agent/assistant/profile": agentProfile({ telegram_linked: linked }),
    // With the bot linked the day is also full: no free half hour to offer.
    ...(linked ? { "/agent/assistant/agenda": agendaOf(0, { free_at: null }) } : {}),
    [`/agent/assistant/intake/${AGENT_ORDER}`]: proReview(AGENT_ORDER, { strategy: proStrategy() }),
    "POST /agent/assistant/telegram/link": { url: "https://t.me/test_bot?start=x", expires_at: new Date(Date.now() + 1_800_000).toISOString() },
    "POST /agent/chat": { reply: "Taklif tayyor.", run_id: "r", conversation_id: "c", status: "waiting_lawyer", approvals: ["ap-pl-1", "ap-pl-2", "ap-pl-3"] },
    "/agent/approvals/ap-pl-1": plannerEvent(CLASH),
    "/agent/approvals/ap-pl-2": plannerPermission(),
    "/agent/approvals/ap-pl-3": plannerEvent(REPORT),
  } as never));
  await page.goto(`/${lang}/portal/advocate/agent`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
  await expect(page.locator(".tha-line")).toBeVisible({ timeout: 60_000 });
}

for (const lang of ["uz", "ru", "en"] as const) {
  test(`planner widths ${lang}`, async ({ page }) => {
    const bad: string[] = [];
    const t = T[lang];
    const tab = async (name: string) => {
      await page.getByRole("tab", { name, exact: true }).click();
      await page.waitForTimeout(600);
    };
    await open(page, lang, false);
    const more = page.locator(".tha-queue__more");
    if (await more.count()) await more.click();
    await page.getByRole("textbox", { name: t.ask }).fill("x");
    await page.keyboard.press("Enter");
    await expect(page.locator(".tha-decide")).toHaveCount(3);
    await sweep(page, "plan+cards", ".tha", bad);
    // The plan itself is done: folded, the panels are swept alone.
    await page.locator(".tha-plan__fold").click();
    await tab(t.settings);
    await page.getByRole("button", { name: t.link }).click();
    await expect(page.locator(".tha-tg a")).toBeVisible();
    await sweep(page, "telegram-link", ".tha-tg", bad);
    await tab(t.memory);
    await sweep(page, "styles", ".tha-styles", bad);
    await page.locator(".tha-orders .dsel__btn").click();
    await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
    await page.waitForTimeout(600);
    await sweep(page, "case-notes", ".tha-memory,.tha-related", bad);
    await tab(t.cards);
    await sweep(page, "strategy", ".tha-case", bad);
    await tab(t.schedule);
    await sweep(page, "reports", ".tha-next,.tha-once", bad);
    await tab(t.approvals);
    await page.locator(".tha-appr__open").first().click();
    await page.waitForTimeout(500);
    await sweep(page, "approvals", ".tha-approvals", bad);
    expect(bad, bad.join("\n")).toEqual([]);
  });
}

test("planner widths, Telegram linked and a full day", async ({ page }) => {
  const bad: string[] = [];
  for (const lang of ["uz", "ru", "en"] as const) {
    await open(page, lang, true);
    await sweep(page, `full-day-${lang}`, ".tha-plan", bad);
    await page.locator(".tha-plan__fold").click();
    await page.getByRole("tab", { name: T[lang].settings, exact: true }).click();
    await expect(page.locator(".tha-cmds")).toBeVisible();
    await sweep(page, `telegram-linked-${lang}`, ".tha-tg", bad);
  }
  expect(bad, bad.join("\n")).toEqual([]);
});
