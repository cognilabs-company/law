import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";
import { ORDER_ID } from "./fixtures";
import { ADMIN_DETAIL_IMP, ADMIN_REVIEW, SECURITY, SELLER_PROPOSALS } from "./fixtures/dec03";
import { ACTIVITY_ROUTES, AI_CHAT_ROUTES, AUTHOR_PROGRESS, FILES_ROUTES, PREVIEW, PRIVILEGE_PREVIEW, REC_BLOB_PATH, V2_ITEMS, V2_ORDER, checklistAnswer, financialsV2, silentWav } from "./fixtures/dec03b";

// The part 2 (2026-12-03) screens at the owner's 15 widths in uz/ru/en: the
// checklist by payout sections with the ledger, the completion warning, the
// activity journal and an object's history, rating an AI answer, the
// recording card and player, the reviewer's privilege picker and the
// author-share progress. No page scroll sideways, nothing past the right
// edge, no text cut, no button or tag broken onto a second line.
// Run on demand: DEC03B_SWEEP=1 npx playwright test tests/e2e/dec03b-sweep
test.skip(!process.env.DEC03B_SWEEP, "set DEC03B_SWEEP=1");
test.setTimeout(1_500_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const DLG = ".amodal__c[role=dialog]";

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const roots = [...document.querySelectorAll(sel)];
    const label = (el: Element) => `${el.tagName}.${String(el.className).split(" ").slice(0, 2).join(".")} "${(el.textContent || "").trim().slice(0, 32)}"`;
    for (const root of roots.length ? roots : [document.body]) {
      for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,em,legend,input,textarea,[role=cell]")) {
        const rc = el.getBoundingClientRect();
        if (rc.width <= 1 || rc.height <= 1) continue;
        // .accdata (account data card) and the admin top bar title are older
        // shared parts this work does not touch.
        if (el.closest("[hidden],[aria-hidden='true'],.sr-only,.cslots,.accdata,.ptop")) continue;
        let p = el.parentElement;
        let inScroller = false;
        while (p && p !== root) {
          const ox = getComputedStyle(p).overflowX;
          if ((ox === "auto" || ox === "scroll") && p.scrollWidth > p.clientWidth + 1) {
            inScroller = true;
            break;
          }
          p = p.parentElement;
        }
        if (inScroller) continue;
        if (rc.right > vw + 1) out.push(`out ${label(el)}`);
        const cs = getComputedStyle(el);
        if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") continue;
        const hidden = cs.overflow !== "visible" || cs.overflowX === "hidden";
        const clipped = hidden && el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
        if (clipped && cs.textOverflow === "ellipsis" && (el.title || el.closest("[title]"))) continue;
        if (clipped && el.children.length === 0) out.push(`clip ${label(el)}`);
        if (hidden && el.children.length === 0 && el.scrollHeight > el.clientHeight + 2 && cs.overflowY !== "auto" && cs.overflowY !== "scroll") out.push(`vclip ${label(el)}`);
      }
      // A row's text column never shrinks to a sliver beside its actions.
      for (const el of root.querySelectorAll<HTMLElement>(".aq-row__m, .creq__m")) {
        const w = el.getBoundingClientRect().width;
        if (w > 0 && w < 120) out.push(`narrow ${label(el)} ${Math.round(w)}px`);
      }
      // Buttons, tabs and tags stay on one line (their own line boxes).
      for (const el of root.querySelectorAll<HTMLElement>(".btn,.aud-tag,.spx-st,.csess__now,.aq-seg button,.atag,.cx-count,.spx-pill,.airate__chip,.sxp__cat,.rcp__badge,.sxa__badge,.cps__badge,.rcp__ts")) {
        if (el.closest(".accdata")) continue;
        const r = document.createRange();
        r.selectNodeContents(el);
        const tops = [...r.getClientRects()].filter((x) => x.width > 0 && x.height > 0).map((x) => Math.round(x.top));
        const lines = new Set(tops.filter((t) => !tops.some((u) => u < t && t - u < 6)));
        if (lines.size > 1) out.push(`wrap ${label(el)}`);
      }
    }
    return [...new Set(out)].slice(0, 8);
  }, scope);
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    // Off any button: the primary button's hover shine overflows on purpose.
    await page.mouse.move(1, 899);
    await page.waitForTimeout(260);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
  await page.waitForTimeout(120);
}

function orderRoutes(items: Record<string, unknown>[], part1: string): Routes {
  return {
    [`/marketplace/me/orders/${ORDER_ID}`]: () => V2_ORDER(),
    [`/marketplace/me/orders/${ORDER_ID}/financials`]: () => financialsV2(part1, "held"),
    [`/marketplace/me/orders/${ORDER_ID}/timeline`]: { items: [] },
    [`/marketplace/me/orders/${ORDER_ID}/completion-preview`]: { ...PREVIEW, amounts: { ...PREVIEW.amounts, held: 120000 } },
    [`/marketplace/orders/${ORDER_ID}/checklist`]: () => checklistAnswer(items),
    "/marketplace/me/orders": { items: [], total: 0 },
  };
}

for (const lang of ["uz", "ru", "en"]) {
  test(`dec03b sweep ${lang}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("lexgo_theme", "light");
      for (const id of ["u-client", "u-adv", "u-admin"]) localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
    });
    const bad: string[] = [];
    await page.setViewportSize({ width: 1470, height: 900 });

    // Seller order: checklist by sections, the ledger, then the warning dialog.
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...orderRoutes(V2_ITEMS(), "released") }));
    await page.goto(`/${lang}/portal/advocate/marketplace-orders/${ORDER_ID}`, { waitUntil: "networkidle" });
    await expect(page.locator('.cps[data-section="part1"]')).toBeVisible({ timeout: 30000 });
    await sweep(page, "order-sections", "#mod-checklist, .pst--ledger", bad);
    await page.context().clearCookies();
    const done = V2_ITEMS().map((i) => ({ ...i, status: "done" }));
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...orderRoutes(done, "released") }));
    await page.goto(`/${lang}/portal/advocate/marketplace-orders/${ORDER_ID}`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id$=".complete"]').first().click();
    await expect(page.locator(`${DLG} .mkc__sums`)).toBeVisible({ timeout: 30000 });
    await sweep(page, "complete-dialog", DLG, bad);
    await page.keyboard.press("Escape");

    // Seller: author share on the proposals tab.
    await page.context().clearCookies();
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...SELLER_PROPOSALS, "/marketplace/me/service-contributions": { author_share_progress: [...AUTHOR_PROGRESS, { ...AUTHOR_PROGRESS[0], service_id: "svc-2", service_title: "Mehnat nizosi bo'yicha da'vo arizasi va sudgacha talabnoma", activated: true, thresholds_met: true }] } }));
    await page.goto(`/${lang}/portal/advocate/services?tab=proposals`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-ai-id="seller.proposals.author-share"]')).toBeVisible({ timeout: 30000 });
    await sweep(page, "author-share", '[data-ai-id="seller.proposals.author-share"]', bad);

    // Lawyer files: the recording card, then its player and transcript.
    await page.context().clearCookies();
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...FILES_ROUTES }));
    await page.route(`**/api/backend${REC_BLOB_PATH}`, (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: silentWav(10) }));
    await page.goto(`/${lang}/portal/advocate/files`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Mijozlarim" }).first().click();
    await page.getByRole("button", { name: "Dilshod Karimov" }).first().click();
    await expect(page.locator(".ffcard--audio")).toBeVisible({ timeout: 30000 });
    await sweep(page, "files-recording", ".fmgr__grid", bad);
    await page.locator(".ffcard--audio .ffcard__hit").click();
    await expect(page.locator(`${DLG} .rcp__segs`)).toBeVisible({ timeout: 30000 });
    await page.locator(`${DLG} .airate__v`).nth(1).click();
    await sweep(page, "recording-player", DLG, bad);
    await page.keyboard.press("Escape");

    // Client: the journal (with an object's history) and an AI answer's rating.
    await page.context().clearCookies();
    await mockBackend(page, await signIn(page, CLIENT, { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone }, ...SECURITY, ...ACTIVITY_ROUTES, ...AI_CHAT_ROUTES }));
    await page.goto(`/${lang}/portal/client/profile?tab=security`, { waitUntil: "networkidle" });
    const journal = page.locator('[data-ai-target="profile:account-audit"]');
    await expect(journal.locator(".ajr-row").first()).toBeVisible({ timeout: 30000 });
    await sweep(page, "journal", '[data-ai-target="profile:account-audit"]', bad);
    await journal.locator(".ajr-histbtn").first().click();
    await expect(page.locator(`${DLG} .ajr-hist`)).toBeVisible({ timeout: 30000 });
    await sweep(page, "object-history", DLG, bad);
    await page.keyboard.press("Escape");
    await page.goto(`/${lang}/portal/client/ai`, { waitUntil: "networkidle" });
    await page.getByText("Ishdan bo'shatish").first().click();
    const rate = page.locator('[data-ai-id="ai.rating.client_chat"]');
    await expect(rate).toBeVisible({ timeout: 30000 });
    await rate.locator(".airate__v").nth(1).click();
    await expect(rate.locator(".airate__chip").first()).toBeVisible();
    await sweep(page, "ai-rating", '[data-ai-id="ai.rating.client_chat"]', bad);

    // Staff: approving an improvement with the privilege picker open.
    await page.context().clearCookies();
    const detail = { ...ADMIN_DETAIL_IMP, proposer_is_service_author: true, proposer_is_service_author_label: "Bu xizmatni ushbu advokat/yuristning o'zi 0 dan yaratgan", privilege_preview: PRIVILEGE_PREVIEW };
    await mockBackend(page, await signIn(page, ADMIN, { ...ADMIN_REVIEW, "/admin/service-proposals/p-imp": detail }));
    await page.goto(`/${lang}/admin/service-proposals`, { waitUntil: "networkidle" });
    await expect(page.locator(".aq-list .aq-row").first()).toBeVisible({ timeout: 30000 });
    await page.locator(".aq-row").nth(1).locator(".aq-row__name").click();
    await expect(page.locator(`${DLG} .spx-diff`)).toBeVisible();
    await page.locator(`${DLG} .spx-decide__btns .btn`).first().click();
    await page.locator(`${DLG} .sxp .cbx__row`).first().click();
    await expect(page.locator(`${DLG} .sxp__user`).first()).toBeVisible();
    await sweep(page, "admin-privilege", DLG, bad);

    const dir = join(process.cwd(), "test-results", "dec03b-sweep");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
