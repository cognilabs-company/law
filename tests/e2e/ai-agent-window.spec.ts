import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ADVOCATE, mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { agentChatRoutes, fileAsk, fileOnScreen, ordersToday, ymd } from "./ai-agent-data";

// The global agent window of the lawyer cabinet ("LexGo Agent: Web
// implementation guide (FINAL)", backend 530cd5e): §I.8 acceptance flows
// 1–10 and 12 against a mocked backend (voice, flow 11, is in
// ai-agent-voice.spec.ts). Nothing reaches a real server.

type Chat = (body: Record<string, unknown>) => unknown;

async function open(page: Page, path: string, chat: Chat, over: Routes = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  const sent: Record<string, unknown>[] = [];
  const results: Record<string, unknown>[] = [];
  const routes = await signIn(page, ADVOCATE, {
    ...mocksFor("advocate"),
    ...agentChatRoutes({
      "POST /agent/chat": (body: unknown) => {
        sent.push(body as Record<string, unknown>);
        return chat(body as Record<string, unknown>);
      },
      "POST /agent/ui/results": (body: unknown) => {
        results.push(body as Record<string, unknown>);
        return { ok: true, followup: { type: "chat_note", text: "Ekranni ochib bo'lmadi, fayl chatda.", cards: [] } };
      },
      ...over,
    }),
  });
  const mock = await mockBackend(page, routes);
  await page.goto(path);
  return { mock, sent, results };
}

async function ask(page: Page, text: string) {
  const win = page.locator(".agt");
  if (!(await win.isVisible())) await page.locator(".lx-robot:visible, .robot-viewport:visible").first().click();
  await expect(win).toBeVisible();
  await win.locator("textarea").fill(text);
  await win.locator("textarea").press("Enter");
}

test("1. «Bugun tushgan buyurtmalarni ekranda ko'rsat»: orders open with the today chip, the first order is highlighted", async ({ page }) => {
  const { sent } = await open(page, "/uz/portal/advocate", () => ordersToday("screen"));
  await ask(page, "Bugun tushgan buyurtmalarni ekranda ko'rsat");
  await expect(page).toHaveURL(/\/uz\/portal\/advocate\/marketplace-orders\?.*date=today/);
  const today = ymd(Date.now());
  await expect(page).toHaveURL(new RegExp(`date_from=${today}`));
  await expect(page.locator('.agt-chip[data-ai-id="advocate.marketplace-orders.date"]')).toContainText("Bugun");
  // Only today's three orders are listed.
  await expect(page.locator('[data-ai-id^="advocate.marketplace-orders.item."]:not([data-ai-id*=".item.ord-t"])')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="advocate.marketplace-orders.item.ord-t1"]')).toHaveAttribute("data-agent-focus", "");
  await expect(page.locator(".agt .agt-msg").last()).toContainText("Bugun 3 ta buyurtma tushdi");
  // The request carried the web capabilities and where the lawyer was.
  const body = sent[0];
  expect(body.message).toBe("Bugun tushgan buyurtmalarni ekranda ko'rsat");
  expect(body.ui).toMatchObject({ platform: "web", role_tree: "advocate", locale: "uz", features: ["navigate", "filters", "focus", "cards", "prefill", "tour", "back", "toast"] });
  const screens = (body.ui as { screens: string[] }).screens;
  expect(screens).toEqual(expect.arrayContaining(["files", "orders", "tasks", "calendar", "clients", "chats"]));
  expect(screens).not.toContain("results");
  expect(body.ui_context).toMatchObject({ current_screen: "home", can_go_back: false });
  // The chip's × gives "Hammasi" back and drops the parameters.
  await page.locator('.agt-chip[data-ai-id="advocate.marketplace-orders.date"] button').click();
  await expect(page.locator('[data-ai-id="advocate.marketplace-orders.item.ord-o1"]')).toBeVisible();
  await expect(page).not.toHaveURL(/date=/);
});

test("2. the same words in chat mode: the page stays, the order cards come into the chat", async ({ page }) => {
  await open(page, "/uz/portal/advocate/tasks", () => ordersToday("chat"));
  await ask(page, "Bugun tushgan buyurtmalarni topib ber");
  const msg = page.locator(".agt .agt-msg").last();
  await expect(msg).toContainText("Bugun 3 ta buyurtma tushdi");
  await expect(msg.locator(".agt-card--order")).toHaveCount(3);
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(/\/uz\/portal\/advocate\/tasks$/);
  // A card's Open button shows that order.
  await msg.locator(".agt-card--order").first().getByRole("button").click();
  await expect(page).toHaveURL(/\/uz\/portal\/advocate\/marketplace-orders\/ord-t1$/);
});

test("3. file flow: the client's folder opens, the file is highlighted, its card is in the chat", async ({ page }) => {
  const { results } = await open(page, "/uz/portal/advocate", () => fileOnScreen());
  await ask(page, "Kecha Akhmad mijozdan kelgan hujjatni ekranda ko'rsat");
  await expect(page).toHaveURL(/\/uz\/portal\/advocate\/files\?folder=f-akh/);
  const file = page.locator('[data-ai-id="advocate.files.item.fl-1"]');
  await expect(file).toBeVisible();
  await expect(file).toHaveAttribute("data-agent-focus", "");
  // Inside the folder: only Akhmad's two files.
  await expect(page.locator('[data-ai-id^="advocate.files.item."]')).toHaveCount(2);
  const card = page.locator(".agt .agt-card--file");
  await expect(card).toContainText("Ishonchnoma.pdf");
  await expect(card).toContainText("Akhmad Karimov");
  expect(results).toHaveLength(0);
});

test("3b. a card's Open button opens the file in its folder", async ({ page }) => {
  await open(page, "/uz/portal/advocate/tasks", () => ({ ...fileOnScreen(), ui_mode: "chat", ui_actions: [], ui_render: { web: [], mobile: [] } }));
  await ask(page, "Akhmadning ishonchnomasini topib ber");
  await page.locator(".agt .agt-card--file").getByRole("button").click();
  await expect(page).toHaveURL(/\/files\?folder=f-akh&client=c-akh&file=fl-1/);
  await expect(page.locator('[data-ai-id="advocate.files.item.fl-1"]')).toHaveAttribute("data-agent-focus", "");
});

test("4. ambiguous (ask): «Ekranda ochaymi?» sends the follow-up message", async ({ page }) => {
  let n = 0;
  const { sent } = await open(page, "/uz/portal/advocate", () => (n++ === 0 ? fileAsk() : fileOnScreen()));
  await ask(page, "Akhmadning hujjati");
  const btn = page.locator(".agt .agt-sugg").getByRole("button", { name: "Ekranda ochaymi?" });
  await expect(btn).toBeVisible();
  await expect(page).toHaveURL(/\/uz\/portal\/advocate$/);
  await btn.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].message).toBe("Akhmadning hujjatini ekranda ko'rsat");
  await expect(page).toHaveURL(/\/files\?folder=f-akh/);
});

test("5. a missing target: ui_result failed is posted and the follow-up note appears", async ({ page }) => {
  const reply = {
    ...ordersToday("screen"),
    run_id: "run-missing",
    ui_render: { web: [{ id: "a1", action_id: "a1", type: "navigate", href: "/portal/advocate/marketplace-orders?focus=ord-gone" }], mobile: [] },
  };
  const { results } = await open(page, "/uz/portal/advocate", () => reply);
  await ask(page, "MP-99999 buyurtmani ko'rsat");
  await expect(page).toHaveURL(/marketplace-orders\?focus=ord-gone/);
  await expect.poll(() => results.length, { timeout: 10_000 }).toBe(1);
  expect(results[0]).toMatchObject({ run_id: "run-missing", action_id: "a1", status: "failed", code: "target_not_found", locale: "uz" });
  await expect(page.locator(".agt .agt-note")).toContainText("Ekranni ochib bo'lmadi, fayl chatda.");
});

test("6. a tour steps through, skips a step whose target is missing", async ({ page }) => {
  const tour = {
    run_id: "run-tour",
    status: "completed",
    reply: "Vazifa qanday yaratiladi, ko'rsataman.",
    ui_mode: "screen",
    ui_status: "ok",
    ui_actions: [],
    ui_render: {
      web: [
        {
          id: "a1",
          action_id: "a1",
          type: "show_steps",
          steps: [
            { screen: "tasks", target: "advocate.tasks.add", text: { uz: "Yangi vazifa shu tugmadan boshlanadi.", ru: "Новая задача начинается с этой кнопки." } },
            { screen: "tasks", target: "advocate.tasks.nowhere", text: { uz: "Bu qadamning joyi yo'q." } },
            { screen: "files", target: "advocate.files.folder.f-akh", text: { uz: "Mijoz papkasi shu yerda." } },
          ],
        },
      ],
      mobile: [],
    },
    cards: [],
    suggestions: [],
  };
  await open(page, "/uz/portal/advocate", () => tour);
  await ask(page, "Vazifa yaratishni ko'rsat");
  const cap = page.locator(".agt-tour");
  await expect(cap).toContainText("Yangi vazifa shu tugmadan boshlanadi.");
  await expect(page).toHaveURL(/\/portal\/advocate\/tasks$/);
  await expect(page.locator(".gring")).toBeVisible();
  await cap.getByRole("button", { name: "Keyingi" }).click();
  await expect(cap).toContainText("Bu qadamning joyi yo'q.");
  await expect(cap.locator(".agt-tour__miss")).toBeVisible({ timeout: 8000 });
  await cap.getByRole("button", { name: "Keyingi" }).click();
  await expect(page).toHaveURL(/\/portal\/advocate\/files$/);
  await expect(cap).toContainText("Mijoz papkasi shu yerda.");
  await cap.getByRole("button", { name: "Orqaga" }).click();
  await expect(cap).toContainText("Bu qadamning joyi yo'q.");
  await cap.getByRole("button", { name: "Keyingi" }).click();
  await cap.getByRole("button", { name: "Tayyor" }).click();
  await expect(cap).toHaveCount(0);
  await expect(page.locator(".agt")).toBeVisible();
});

test("7. prefill opens the new task form filled and never submits it", async ({ page }) => {
  const prefill = {
    run_id: "run-prefill",
    status: "completed",
    reply: "Vazifani tayyorladim, tekshirib saqlang.",
    ui_mode: "screen",
    ui_status: "ok",
    ui_actions: [{ id: "a1", type: "prefill", form: "task" }],
    ui_render: {
      web: [
        { id: "a1", action_id: "a1", type: "navigate", href: "/portal/advocate/tasks" },
        { id: "a1b", action_id: "a1", type: "open_modal", modal: "advocate.tasks.add" },
        {
          id: "a1c",
          action_id: "a1",
          type: "fill_form",
          requires_confirmation: true,
          payload: { persist: false },
          fields: { "advocate.tasks.form.title": "Akhmadga hujjatlar ro'yxatini yuborish", "advocate.tasks.form.description": "Ertaga ertalab", "advocate.tasks.form.due": ymd(Date.now() + 86_400_000) },
        },
      ],
      mobile: [],
    },
    cards: [],
    suggestions: [],
  };
  const { mock } = await open(page, "/uz/portal/advocate", () => prefill);
  await ask(page, "Ertaga Akhmadga hujjatlar ro'yxatini yuborish vazifasini tayyorla");
  const form = page.locator('form[data-ai-id="advocate.tasks.form"]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-ai-id="advocate.tasks.form.title"]')).toHaveValue("Akhmadga hujjatlar ro'yxatini yuborish");
  await expect(form.locator('[data-ai-id="advocate.tasks.form.description"]')).toHaveValue("Ertaga ertalab");
  await expect(form.locator(".agt-prefill")).toContainText("Agent tayyorladi, tekshirib saqlang.");
  await expect(form.locator('[data-ai-id="advocate.tasks.form.submit"]')).toBeFocused();
  await page.waitForTimeout(800);
  expect(mock.count("POST", /^\/tasks/)).toBe(0);
  expect(mock.refused).toEqual([]);
});

test("8. back returns to the previous page", async ({ page }) => {
  const back = { run_id: "run-back", status: "completed", reply: "Oldingi sahifaga qaytdim.", ui_mode: "screen", ui_status: "ok", ui_actions: [{ id: "a1", type: "back" }], ui_render: { web: [{ id: "a1", action_id: "a1", type: "navigate", action: "history_back" }], mobile: [] }, cards: [], suggestions: [] };
  const { sent } = await open(page, "/uz/portal/advocate/tasks", () => back);
  await page.locator('a[href$="/portal/advocate/files"]').first().click();
  await expect(page).toHaveURL(/\/portal\/advocate\/files$/);
  await ask(page, "Orqaga qayt");
  await expect(page).toHaveURL(/\/portal\/advocate\/tasks$/);
  expect(sent[0].ui_context).toMatchObject({ current_screen: "files", can_go_back: true });
});

test("8b. back also works for a page move made before the agent's code arrived", async ({ page }) => {
  const back = { run_id: "run-back", status: "completed", reply: "Oldingi sahifaga qaytdim.", ui_mode: "screen", ui_status: "ok", ui_actions: [{ id: "a1", type: "back" }], ui_render: { web: [{ id: "a1", action_id: "a1", type: "navigate", action: "history_back" }], mobile: [] }, cards: [], suggestions: [] };
  // The script with the agent's code is held back until the page has moved.
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    const res = await route.fetch();
    const body = await res.text();
    if (body.includes("agt-tour__miss")) await held;
    await route.fulfill({ response: res, body });
  });
  const opening = open(page, "/uz/portal/advocate/tasks", () => back);
  await page.locator('a[href$="/portal/advocate/files"]').first().click();
  await expect(page).toHaveURL(/\/portal\/advocate\/files$/);
  release();
  const { sent } = await opening;
  await ask(page, "Orqaga qayt");
  await expect(page).toHaveURL(/\/portal\/advocate\/tasks$/);
  expect(sent[0].ui_context).toMatchObject({ can_go_back: true });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("9. the window stays open with the conversation on every sidebar page", async ({ page }) => {
  await open(page, "/uz/portal/advocate", () => ordersToday("chat"));
  await ask(page, "Salom");
  await expect(page.locator(".agt .agt-msg")).toHaveCount(1);
  const hrefs = await page.locator(".psb a[href*='/portal/advocate']").evaluateAll((els) => Array.from(new Set(els.map((e) => e.getAttribute("href") ?? ""))).filter(Boolean));
  expect(hrefs.length).toBeGreaterThan(8);
  for (const href of hrefs) {
    await page.locator(`.psb a[href="${href}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`${href.replace(/[?]/g, "\\?")}(\\?.*)?$`));
    await expect(page.locator(".agt")).toBeVisible();
    await expect(page.locator(".agt .agt-msg")).toHaveCount(1);
  }
});

test("10. outside the pilot (404 agent_not_in_pilot) there is no agent: the robot opens the system assistant", async ({ page }) => {
  const notInPilot = { status: 404, json: { detail: { code: "agent_not_in_pilot" } } };
  const { mock } = await open(page, "/uz/portal/advocate", () => notInPilot, { "/agent/voice/info": notInPilot, "/agent/ui/contract": notInPilot });
  await expect.poll(() => mock.count("GET", /^\/agent\/voice\/info$/)).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.locator('[data-ai-id="agent.window.open"]')).toHaveCount(0);
  await page.locator(".robot-viewport").click();
  await expect(page.locator(".ains")).toBeVisible();
  await expect(page.locator(".agt")).toHaveCount(0);
  expect(mock.count("POST", /^\/agent\/chat$/)).toBe(0);
});

test("10b. on a phone the agent opens from the top bar as a bottom sheet, and nothing floats over the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/uz/portal/advocate", () => ordersToday("chat"));
  const robot = page.locator('.lx-top [data-ai-id="agent.window.open"]');
  await expect(robot).toBeVisible();
  await expect(page.locator(".agt-launch, .ains__launch")).toHaveCount(0);
  await robot.click();
  const box = await page.locator(".agt").boundingBox();
  expect(box && box.y).toBeGreaterThan(100);
  expect(box && Math.round(box.y + box.height)).toBe(844);
});

test("12. accessibility: axe finds nothing serious; keyboard opens it, Tab stays inside, Esc closes", async ({ page }) => {
  await open(page, "/uz/portal/advocate", () => ordersToday("chat"));
  await ask(page, "Bugun tushgan buyurtmalarni topib ber");
  await expect(page.locator(".agt .agt-card--order")).toHaveCount(3);
  const res = await new AxeBuilder({ page }).include(".agt").analyze();
  const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  // Tab never leaves the window.
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest(".agt")))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".agt")).toHaveCount(0);
  // Keyboard reopens it: the robot is a button.
  await page.locator(".robot-viewport").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".agt")).toBeVisible();
  await expect(page.locator(".agt textarea")).toBeFocused();
});

test("13. on a phone the sheet folds to a bar while the agent shows a page, and opens again", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/uz/portal/advocate", () => ordersToday("screen"));
  await ask(page, "Bugun tushgan buyurtmalarni ekranda ko'rsat");
  const bar = page.locator(".agt-peek");
  await expect(bar).toContainText("Bugun 3 ta buyurtma tushdi.");
  await expect(page.locator(".agt")).toHaveCount(0);
  const box = await bar.boundingBox();
  expect(box && box.y).toBeGreaterThan(600);
  await bar.getByRole("button", { name: "Agent suhbatini ochish" }).click();
  await expect(page.locator(".agt .agt-card--order")).toHaveCount(3);
});

test("14. a long wait can be stopped, and what is being typed survives a retry", async ({ page }) => {
  let n = 0;
  await open(page, "/uz/portal/advocate", () => (n++ ? ordersToday("chat") : { status: 500, json: { detail: "x" } }));
  await ask(page, "Bugun tushgan buyurtmalarni topib ber");
  await expect(page.locator(".agt .ains__err")).toBeVisible();
  await page.locator(".agt textarea").fill("Yarim yozilgan savol");
  await page.locator(".agt .ains__err button").click();
  await expect(page.locator(".agt .agt-card--order")).toHaveCount(3);
  await expect(page.locator(".agt textarea")).toHaveValue("Yarim yozilgan savol");
  await page.route(/\/agent\/chat/, () => undefined);
  await page.locator(".agt textarea").press("Enter");
  await page.locator('[data-ai-id="agent.window.stop"]').click();
  await expect(page.locator(".agt .ains__wait")).toHaveCount(0);
  await expect(page.locator('.agt button[type="submit"]')).toBeVisible();
});

test("15. in the desktop view the agent button sits above the taskbar and opens the window", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("lexgo_desk_mode", "desktop"));
  await open(page, "/uz/portal/advocate", () => ordersToday("chat"));
  await page.locator(".wd .agt-launch").click();
  const win = (await page.locator(".agt").boundingBox())!;
  const bar = (await page.locator(".wd-bar").boundingBox())!;
  expect(win.y + win.height).toBeLessThanOrEqual(bar.y);
});

test("16. turning the phone keeps the place a tour points at on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/uz/portal/advocate", () => ({
    run_id: "run-turn",
    status: "completed",
    reply: "Ko'rsataman.",
    ui_mode: "screen",
    ui_status: "ok",
    ui_actions: [],
    ui_render: {
      web: [{ id: "a1", action_id: "a1", type: "show_steps", steps: [{ screen: "tasks", target: "advocate.tasks.add", text: { uz: "Shu tugmadan boshlanadi." } }] }],
      mobile: [],
    },
    cards: [],
    suggestions: [],
  }));
  await ask(page, "Vazifa yaratishni ko'rsat");
  await expect(page.locator(".gring")).toBeVisible();
  const add = page.locator('[data-ai-id="advocate.tasks.add"]');
  await expect(add).toBeInViewport({ ratio: 0.9 });
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(add).toBeInViewport({ ratio: 0.9 });
  await page.waitForTimeout(600);
  await expect(add).toBeInViewport({ ratio: 0.9 });
  // The caption never lies on the place it talks about.
  const clear = async () => {
    const [t, c] = [await add.boundingBox(), await page.locator(".agt-tour").boundingBox()];
    return !!t && !!c && (t.y + t.height <= c.y || c.y + c.height <= t.y);
  };
  await expect.poll(clear).toBe(true);
  await page.setViewportSize({ width: 568, height: 320 });
  await expect.poll(clear).toBe(true);
});
