import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CLIENT, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";
import { ADMIN_REVIEW, SECURITY, SELLER_PROPOSALS } from "./fixtures/dec03";

// The 2026-12-03 screens (devices, security log, password change, seller
// proposals, staff review) at the owner's 15 widths in uz/ru/en: no page
// scroll sideways, nothing past the right edge, no text cut, and no button
// or tag broken onto a second line.
// Run on demand: DEC03_SWEEP=1 npx playwright test tests/e2e/dec03-sweep
test.skip(!process.env.DEC03_SWEEP, "set DEC03_SWEEP=1");
test.setTimeout(1_200_000);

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
      for (const el of root.querySelectorAll<HTMLElement>(".btn,.aud-tag,.spx-st,.csess__now,.aq-seg button,.atag,.cx-count,.spx-pill")) {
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

for (const lang of ["uz", "ru", "en"]) {
  test(`dec03 sweep ${lang}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("lexgo_theme", "light");
      for (const id of ["u-client", "u-adv", "u-admin"]) localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
    });
    const bad: string[] = [];
    await page.setViewportSize({ width: 1470, height: 900 });

    // Client security tab: devices (with the rename form open) and the log.
    await mockBackend(
      page,
      await signIn(page, CLIENT, {
        "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone },
        ...SECURITY,
        "POST /auth/password/change": { status: 428, json: { detail: { code: "step_up_required" } } },
        "POST /auth/step-up/start": { verification_id: "su", method: "sms", delivery_method: "telegram_bot", expires_in_seconds: 120 },
      }),
    );
    await page.goto(`/${lang}/portal/client/profile?tab=security`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-device="d-ios"]')).toBeVisible({ timeout: 30000 });
    await page.locator('[data-ai-id="profile.sessions"] .secx-devs__all').click();
    await expect(page.locator('[data-device="d-tab"]')).toBeVisible();
    await page.locator('[data-device="d-ios"] .pf-row__end button').last().click();
    await page.getByRole("menuitem").first().click();
    await expect(page.locator(".secx-ren input")).toBeVisible();
    await sweep(page, "client-security", ".pbody", bad);

    await page.locator('[data-ai-id="profile.password.open"]').click();
    await expect(page.locator(DLG)).toBeVisible();
    await page.locator(`${DLG} input[autocomplete=current-password]`).fill("old-password");
    await page.locator(`${DLG} input[autocomplete=new-password]`).nth(0).fill("NewPass-2026");
    await page.locator(`${DLG} input[autocomplete=new-password]`).nth(1).fill("Other-2026");
    await page.locator(`${DLG} [data-ai-id="profile.password.submit"]`).click();
    await sweep(page, "password-form", DLG, bad);
    await page.locator(`${DLG} input[autocomplete=new-password]`).nth(1).fill("NewPass-2026");
    await page.locator(`${DLG} [data-ai-id="profile.password.submit"]`).click();
    await expect(page.locator(`${DLG} .cslots`)).toBeVisible();
    await sweep(page, "password-code", DLG, bad);
    await page.keyboard.press("Escape");

    // Seller: proposals tab, both editors and a detail.
    await page.context().clearCookies();
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), ...SELLER_PROPOSALS }));
    await page.goto(`/${lang}/portal/advocate/services?tab=proposals`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-ai-id="seller.proposals.list"] .aq-row').first()).toBeVisible({ timeout: 30000 });
    await sweep(page, "seller-proposals", ".pbody", bad);

    await page.locator('[data-ai-id="seller.proposals.new"]').click();
    await expect(page.locator(DLG)).toBeVisible();
    await page.locator(`${DLG} .spx-pb__row`).nth(1).locator("input").nth(1).fill("10");
    await page.locator(`${DLG} [data-ai-id="seller.proposals.save"]`).click();
    await sweep(page, "editor-new", DLG, bad);
    await page.goto(`/${lang}/portal/advocate/services?tab=proposals`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id="seller.proposals.improve"]').click();
    await expect(page.locator(DLG)).toBeVisible();
    for (const i of [0, 1, 2]) await page.locator(`${DLG} .spx-chg > .cbx`).nth(i).locator(".cbx__row").click();
    await sweep(page, "editor-improve", DLG, bad);
    await page.goto(`/${lang}/portal/advocate/services?tab=proposals`, { waitUntil: "networkidle" });
    await page.locator('[data-st="changes_requested"] .aq-row__name').click();
    await expect(page.locator(`${DLG} .spx-view`)).toBeVisible();
    await sweep(page, "seller-detail", DLG, bad);

    // Staff review queue and an improvement with its diff and the note form.
    await page.context().clearCookies();
    await mockBackend(page, await signIn(page, ADMIN, ADMIN_REVIEW));
    await page.goto(`/${lang}/admin/service-proposals`, { waitUntil: "networkidle" });
    await expect(page.locator(".aq-list .aq-row").first()).toBeVisible({ timeout: 30000 });
    await sweep(page, "admin-queue", "main", bad);
    await page.locator(".aq-row").nth(1).locator(".aq-row__name").click();
    await expect(page.locator(`${DLG} .spx-diff`)).toBeVisible();
    await page.locator(`${DLG} .spx-decide__btns .btn`).nth(1).click();
    await sweep(page, "admin-detail", DLG, bad);

    const dir = join(process.cwd(), "test-results", "dec03-sweep");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
