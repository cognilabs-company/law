import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { FILE_CARD, agentChatRoutes, fileAsk, fileOnScreen, ordersToday, ymd } from "./ai-agent-data";

// The global agent window (LexGo Agent web guide, FINAL) at the owner's 15
// widths in uz/ru/en: the window or phone sheet with cards, a result list
// and suggestion buttons, the agent's filter chips on the page, the tour
// caption and the filled task form. No page-level sideways scroll, nothing
// past the right edge, no cut text, no button or badge on two lines.
// Run on demand: AGENT_SWEEP=1 npx playwright test tests/e2e/ai-agent-sweep
test.skip(!process.env.AGENT_SWEEP, "set AGENT_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const ONE_LINE = ".btn,.agt-card__open,.agt-card__amt,.agt-card__k,.agt-results__h b,.agt-tour__n,.agt-launch__t";

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate(
    ({ sel, oneLine }) => {
      const out: string[] = [];
      const vw = window.innerWidth;
      if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
      const roots = [...document.querySelectorAll(sel)];
      if (!roots.length) return [`missing ${sel}`];
      // Line boxes of TEXT only (an icon beside the text sits at its own
      // height; a smaller unit next to a big number shares its line): a new
      // line starts only below the bottom of the previous one.
      const lines = (el: Element) => {
        const rects: DOMRect[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          for (const x of r.getClientRects()) if (x.width > 0) rects.push(x);
        }
        rects.sort((a, b) => a.top - b.top);
        let count = 0;
        let bottom = -Infinity;
        for (const x of rects) {
          if (x.top >= bottom - 2) count += 1;
          bottom = Math.max(bottom, x.bottom);
        }
        return count;
      };
      for (const root of roots)
        for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,dt,dd,textarea")) {
          const rc = el.getBoundingClientRect();
          if (rc.width <= 1 || rc.height <= 1) continue;
          if (el.closest("[hidden],[aria-hidden='true'],.sr-only")) continue;
          const name = `${el.tagName}.${String(el.className).slice(0, 40)} "${(el.textContent || "").trim().slice(0, 30)}"`;
          if (el.matches(oneLine) && lines(el) > 1) out.push(`wrap ${name}`);
          if (el.closest(".scue-x")) continue;
          let p = el.parentElement;
          let inScroller = false;
          while (p && p !== root.parentElement) {
            const ox = getComputedStyle(p).overflowX;
            if (ox === "auto" || ox === "scroll") {
              inScroller = true;
              break;
            }
            p = p.parentElement;
          }
          if (!inScroller && rc.right > vw + 1) out.push(`out ${name}`);
          const cs = getComputedStyle(el);
          const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
          if (clipped && el.children.length === 0 && el.tagName !== "TEXTAREA") out.push(`clip ${name}`);
          else if (clipped && cs.textOverflow === "ellipsis") out.push(`ellipsis ${name}`);
        }
      // A squeezed text column next to the voice button or a tip's badge.
      for (const m of document.querySelectorAll<HTMLElement>(".agt-card__m,.agt-voice__t")) {
        const w = m.getBoundingClientRect().width;
        if (w > 0 && w < 110) out.push(`narrow ${m.className} ${Math.round(w)}px`);
      }
      return [...new Set(out)].slice(0, 6);
    },
    { sel: scope, oneLine: ONE_LINE },
  );
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(150);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

const PLAN = {
  run_id: "run-plan",
  status: "completed",
  reply: "Bugungi rejangiz: ikkita vazifa, bitta sud majlisi va bitta mijoz.",
  ui_mode: "chat",
  ui_status: "ok",
  ui_actions: [
    {
      id: "a1",
      type: "show_results",
      text: "Bugungi reja",
      items: [
        { type: "task", id: "t-1", title: "Mehnat nizosi bo'yicha da'vo arizasini topshirish", status: "doing", due_at: ymd(Date.now()) },
        { type: "task", id: "t-2", title: "Akhmadga hujjatlar ro'yxatini yuborish", status: "todo", due_at: ymd(Date.now() + 86_400_000) },
        { type: "event", id: "e-1", title: "Toshkent shahar Yunusobod tumanlararo sudida majlis", subtitle: "Fuqarolik ishi", starts_at: new Date().toISOString() },
        { type: "client", id: "c-mal", name: "Malika Namunova", active_orders: 2, last_activity: new Date().toISOString() },
        FILE_CARD,
      ],
    },
  ],
  ui_render: { web: [], mobile: [] },
  cards: [],
  suggestions: [{ label: "Vazifalarni ekranda ko'rsat", message: "Vazifalarni ekranda ko'rsat" }, { label: "Kalendarni och", message: "Kalendarni och" }],
};

const TOUR = {
  run_id: "run-tour",
  status: "completed",
  reply: "Ko'rsataman.",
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
          { screen: "tasks", target: "advocate.tasks.nowhere", text: { uz: "Yangi vazifa yaratish uchun yuqoridagi «Vazifa qo'shish» tugmasini bosing, keyin muddat va mijozni tanlang.", ru: "Чтобы создать задачу, нажмите «Добавить задачу» вверху, затем выберите срок и клиента.", en: "To create a task press “Add task” at the top, then pick the due date and the client." } },
          { screen: "tasks", target: "advocate.tasks.add", text: { uz: "Shu tugma." } },
        ],
      },
    ],
    mobile: [],
  },
  cards: [],
  suggestions: [],
};

const PREFILL = {
  run_id: "run-prefill",
  status: "completed",
  reply: "Vazifani tayyorladim, tekshirib saqlang.",
  ui_mode: "screen",
  ui_status: "ok",
  ui_actions: [],
  ui_render: {
    web: [
      { id: "a1", action_id: "a1", type: "navigate", href: "/portal/advocate/tasks?status=open" },
      { id: "a1b", action_id: "a1", type: "open_modal", modal: "advocate.tasks.add" },
      { id: "a1c", action_id: "a1", type: "fill_form", fields: { "advocate.tasks.form.title": "Akhmadga hujjatlar ro'yxatini yuborish", "advocate.tasks.form.due": ymd(Date.now() + 86_400_000) } },
    ],
    mobile: [],
  },
  cards: [],
  suggestions: [],
};

const FILE_PAGE = {
  ...fileOnScreen(),
  run_id: "run-file-page",
  ui_render: { web: [{ id: "a1", action_id: "a1", type: "navigate", href: "/portal/advocate/files?folder=f-akh&file=fl-1&type=pdf&page=3" }], mobile: [] },
};

function answer(body: Record<string, unknown>) {
  const m = String(body.message || "");
  if (m.startsWith("orders")) return ordersToday("screen");
  if (m.startsWith("ask")) return fileAsk();
  if (m.startsWith("plan")) return PLAN;
  if (m.startsWith("tour")) return TOUR;
  if (m.startsWith("prefill")) return PREFILL;
  if (m.startsWith("file")) return FILE_PAGE;
  return fileOnScreen();
}

async function ask(page: Page, text: string) {
  const win = page.locator(".agt");
  if (!(await win.isVisible())) await page.locator(".agt-launch:visible, .robot-viewport:visible").first().click();
  await expect(win).toBeVisible();
  await win.locator("textarea").fill(text);
  await win.locator("textarea").press("Enter");
}

for (const lang of ["uz", "ru", "en"]) {
  test(`agent window sweep ${lang}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("lexgo_theme", "light");
      localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
      document.addEventListener("DOMContentLoaded", () => {
        const st = document.createElement("style");
        st.textContent = "nextjs-portal{display:none!important}";
        document.head.appendChild(st);
      });
    });
    const bad: string[] = [];
    await page.setViewportSize({ width: 1470, height: 900 });
    const routes = await signIn(page, ADVOCATE, { ...mocksFor("advocate"), ...agentChatRoutes({ "POST /agent/chat": (b: unknown) => answer(b as Record<string, unknown>) }) });
    await mockBackend(page, routes);

    // The launcher on a phone (one corner button).
    await page.goto(`/${lang}/portal/advocate`, { waitUntil: "networkidle" });
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(page.locator(".agt-launch")).toBeVisible();
    await page.setViewportSize({ width: 1470, height: 900 });

    // Intro with the example questions.
    await page.locator(".robot-viewport:visible").first().click();
    await expect(page.locator(".agt")).toBeVisible();
    await sweep(page, "intro", ".agt", bad);

    // Orders today on screen: order cards in the chat, chips on the page.
    await ask(page, "orders");
    await expect(page.locator('.agt-chip[data-ai-id="advocate.marketplace-orders.date"]')).toBeVisible();
    await expect(page.locator(".agt .agt-card--order").first()).toBeVisible();
    await sweep(page, "orders", ".agt, .agt-chips", bad);

    // Ask mode and a long result list with suggestions.
    await ask(page, "ask");
    await expect(page.locator(".agt .agt-sugg").last()).toBeVisible();
    await ask(page, "plan");
    await expect(page.locator(".agt .agt-results")).toBeVisible();
    await sweep(page, "results", ".agt", bad);

    // The file with a type filter and a page pointer.
    await ask(page, "file");
    await expect(page).toHaveURL(/type=pdf/);
    await expect(page.locator(".agt-chips").first()).toBeVisible();
    await sweep(page, "files-chips", ".agt-chips", bad);

    // The tour caption, on its missing-target step.
    await ask(page, "tour");
    const cap = page.locator(".agt-tour");
    await expect(cap.locator(".agt-tour__miss")).toBeVisible({ timeout: 10_000 });
    await sweep(page, "tour", ".agt-tour", bad);
    await cap.locator(".agt-tour__x").click();

    // The task form the agent filled, with the agent's status chip.
    await ask(page, "prefill");
    const form = page.locator('form[data-ai-id="advocate.tasks.form"]');
    await expect(form.locator(".agt-prefill")).toBeVisible();
    await page.locator(".agt").evaluate((el) => ((el as HTMLElement).style.display = "none"));
    await sweep(page, "prefill", 'form[data-ai-id="advocate.tasks.form"]', bad);

    const dir = join(process.cwd(), "test-results", "ai-agent");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
