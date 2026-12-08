import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn, type Mock } from "./mock";
import { ORDER_ID, order } from "./fixtures";
import { mocksFor } from "./design1920/data";
import { lawyerAiRoutes } from "./lawyerAiMocks";

// Lawyer AI screens at the owner's 15 widths in uz/ru/en: no page-level
// sideways scroll, nothing past the right edge, no cut or ellipsed text, no
// button/pill/tag text broken onto two lines, no text column squeezed.
// Run on demand: LAI_SWEEP=1 npx playwright test tests/e2e/lawyer-ai-sweep
test.skip(!process.env.LAI_SWEEP, "set LAI_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const ME = { user_id: "u-adv", name: "Test Advokat", role: "advokat" };
const CL = { user_id: "u-client", name: "Akmal Karimov", role: "client" };
const ROOM = { id: "r1", status: "active", order_id: ORDER_ID, client_user_id: "u-client", seller_user_id: "u-adv", participants: [ME, CL], unread_count: 0 };

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const roots = [...document.querySelectorAll<HTMLElement>(sel)];
    if (!roots.length) out.push(`missing ${sel}`);
    const name = (el: Element) => `${el.tagName}.${String((el as HTMLElement).className).split(" ")[0]} "${(el.textContent || "").trim().slice(0, 28)}"`;
    const inScroller = (el: HTMLElement, root: HTMLElement) => {
      let p = el.parentElement;
      while (p && p !== root.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === "auto" || ox === "scroll") return true;
        p = p.parentElement;
      }
      return false;
    };
    for (const root of roots) {
      for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,em,mark,summary,strong")) {
        const rc = el.getBoundingClientRect();
        if (rc.width <= 1 || rc.height <= 1) continue;
        if (el.closest("[hidden],[aria-hidden='true'],.sr-only")) continue;
        if (inScroller(el, root)) continue;
        if (rc.right > vw + 1) out.push(`out ${name(el)}`);
        const cs = getComputedStyle(el);
        if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) out.push(`ellipsis ${name(el)}`);
        const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
        if (clipped && el.children.length === 0) out.push(`clip ${name(el)}`);
        const vclip = el.scrollHeight > el.clientHeight + 2 && (cs.overflowY === "hidden" || cs.overflow === "hidden") && el.children.length === 0;
        if (vclip) out.push(`vclip ${name(el)}`);
      }
      // Short controls keep their words on one line.
      for (const el of root.querySelectorAll<HTMLElement>(".btn,.lai-pill,.lai-chip,.lai-tag,.lai-st,.seg,.lai-conf,.lai-ph--btn")) {
        if (el.closest("[hidden],[aria-hidden='true']") || inScroller(el, root)) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const bottoms = new Set<number>();
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!(n.textContent || "").trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          for (const rect of r.getClientRects()) if (rect.width > 0) bottoms.add(Math.round(rect.bottom / 4));
        }
        if (bottoms.size > 1) out.push(`wrap ${name(el)}`);
      }
      // Text columns beside buttons stay readable.
      for (const el of root.querySelectorAll<HTMLElement>(".lai-rec__m,.lai-entry__m,.lai-tpl,.lai-session__open,.lai-q,.lai-sug__t")) {
        const w = el.getBoundingClientRect().width;
        if (w > 0 && w < 120) out.push(`squeezed ${name(el)} ${Math.round(w)}px`);
      }
    }
    return [...new Set(out)].slice(0, 8);
  }, scope);
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(0, 899);
    await page.waitForTimeout(150);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
  if (process.env.LAI_SWEEP_LOG) console.log(`${name}: ${bad.length} issue(s) so far`);
}

async function start(page: Page, lang: string, path: string): Promise<Mock> {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_theme", "light");
    localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
  });
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...mocksFor("advocate"),
      ...lawyerAiRoutes(),
      "/secure-chats": { rooms: [ROOM] },
      "/secure-chats/r1": ROOM,
      "/secure-chats/r1/messages": { messages: [{ id: "m1", sender_user_id: "u-client", message_type: "text", filtered_content: "Assalomu alaykum", created_at: new Date().toISOString() }] },
      "/secure-chats/r1/calls": { items: [] },
      [`/marketplace/me/orders/${ORDER_ID}`]: order({ client: { id: "u-client", name: "Akmal Karimov" } }),
    }),
  );
  await page.setViewportSize({ width: 1470, height: 900 });
  await page.goto(`/${lang}${path}`);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  return mock;
}

const T = {
  uz: { aiReply: "AI javob", ask: "Variantlar olish", start: "Savollarni boshlash", answer: "Javob berish", yes: "Ha", summary: "Xulosa", upload: "Yozuv yuklash", savollar: "Savollar", newTpl: "Yangi shablon", render: "Matnni tayyorlash" },
  ru: { aiReply: "Ответ ИИ", ask: "Получить варианты", start: "Начать вопросы", answer: "Ответить", yes: "Да", summary: "Итог", upload: "Загрузить запись", savollar: "Вопросы", newTpl: "Новый шаблон", render: "Подготовить текст" },
  en: { aiReply: "AI reply", ask: "Get drafts", start: "Start the questions", answer: "Answer", yes: "Yes", summary: "Summary", upload: "Upload recording", savollar: "Questions", newTpl: "New template", render: "Prepare the text" },
} as const;

for (const lang of ["uz", "ru", "en"] as const) {
  test(`lawyer AI sweep ${lang}`, async ({ page }) => {
    const t = T[lang];
    const bad: string[] = [];

    // Chat: the AI reply panel with its drafts, then a draft in the composer.
    await start(page, lang, "/portal/advocate/messages?room=r1");
    await page.getByRole("button", { name: t.aiReply }).click();
    await page.getByRole("button", { name: t.ask }).click();
    await expect(page.locator(".lai-sug__card:not(.lai-sug__card--sk)")).toHaveCount(3);
    await sweep(page, "chat-drafts", ".lai-rp, .lai-cbar", bad);
    await page.locator(".lai-sug__card").first().click();
    await expect(page.locator(".lai-cbar__ph")).toBeVisible();
    await sweep(page, "chat-placeholders", ".mxr__foot", bad);

    // Templates: chosen, rendered; the editor.
    await page.goto(`/${lang}/portal/advocate/lawyer-ai`);
    await page.locator(".lai-tpl").first().click();
    await page.getByRole("button", { name: t.render }).click();
    await expect(page.locator(".lai-rend textarea")).toBeVisible();
    await sweep(page, "templates", ".lai-page", bad);
    await page.getByRole("button", { name: t.newTpl }).click();
    await expect(page.locator(".amodal__c").last()).toBeVisible();
    await sweep(page, "template-editor", ".amodal__c", bad);
    await page.keyboard.press("Escape");

    // Intake: a question with the side facts, then the summary.
    await page.goto(`/${lang}/portal/advocate/lawyer-ai?tab=intake`);
    await page.locator(".lai-in textarea").fill("Mijozni ishdan bo'shatishgan, maosh to'lanmagan.");
    await page.getByRole("button", { name: t.start }).click();
    await expect(page.locator(".lai-q__t")).toBeVisible();
    await sweep(page, "intake-question", ".lai-page", bad);
    await page.getByRole("radio", { name: t.yes, exact: true }).click();
    await page.getByRole("button", { name: t.answer }).click();
    await page.locator(".lai-q input").first().fill("01.12.2026");
    await page.getByRole("button", { name: t.answer }).click();
    await page.getByRole("button", { name: t.summary, exact: true }).click();
    await expect(page.locator(".lai-sum__text")).toBeVisible();
    await page.locator(".lai-hist summary").first().click();
    await sweep(page, "intake-summary", ".lai-page", bad);

    // Recordings: list, upload dialog, detail with summary and versions.
    await page.goto(`/${lang}/portal/advocate/lawyer-ai?tab=recordings`);
    await expect(page.locator(".lai-rec").first()).toBeVisible();
    await sweep(page, "recordings", ".lai-page", bad);
    await page.getByRole("button", { name: t.upload }).click();
    const dlg = page.locator(".amodal__c").last();
    await dlg.locator('input[type="file"]').setInputFiles({ name: "Akmal Karimov bilan uzoq davom etgan maslahat qo'ng'irog'i.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("ID3") });
    await sweep(page, "upload", ".amodal__c", bad);
    await page.keyboard.press("Escape");
    await page.goto(`/${lang}/portal/advocate/lawyer-ai?tab=recordings&rec=rec-1`);
    await expect(page.locator(".lai-trans textarea")).toBeVisible();
    await page.locator(".lai-sumbox .btn").click();
    await expect(page.locator(".lai-sumbox li").first()).toBeVisible();
    await page.locator(".lai-hist summary").first().click();
    await sweep(page, "recording-detail", ".amodal__c", bad);

    // Entry points: the client card and the order page.
    await page.goto(`/${lang}/portal/advocate/clients`);
    await page.getByText("Akmal Karimov").first().click();
    await expect(page.locator(".lai-intake-entry")).toBeVisible();
    await sweep(page, "client-entry", ".lai-intake-entry", bad);
    await page.locator(".lai-intake-entry .btn").click();
    await expect(page.locator(".lai-in--compact")).toBeVisible();
    await sweep(page, "intake-modal", ".lai-in--compact", bad);
    await page.goto(`/${lang}/portal/advocate/marketplace-orders/${ORDER_ID}`);
    await expect(page.locator(".lai-intake-entry")).toBeVisible();
    await sweep(page, "order-entry", ".lai-intake-entry", bad);

    expect(bad, bad.join("\n")).toEqual([]);
  });
}
