import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADVOCATE, CLIENT, mockBackend, signIn } from "./mock";
import { adminSosRoutes, advocateWorkspaceRoutes, clientWorkspaceRoutes, inMin, ATTENDANCE_CATALOG } from "./workspaceSosData";

// The 2026-12-21 SOS screens at every width the product promises, in uz, ru
// and en: nothing overflows the page or its own box, nothing is cut, and the
// buttons keep their words on one line.
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const LOCALES = ["uz", "ru", "en"] as const;
const BTN = [".btn"];

test.use({ colorScheme: "light" });
test.setTimeout(300_000);

async function problems(page: Page, scope: string, oneLine: string[]): Promise<string[]> {
  return page.evaluate(
    ({ scope, oneLine }) => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
      const root = document.querySelector(scope);
      if (!root) return [`${scope} missing`];
      const box = root.getBoundingClientRect();
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || el.classList.contains("sr-only")) continue;
        if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} sticks out of ${scope}`);
        if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") out.push(`${el.tagName.toLowerCase()}.${el.className} is cut`);
      }
      // Lines of text actually drawn: the distinct line boxes of its text
      // (a button's min-height is not a second line).
      const lines = (el: HTMLElement): number => {
        const tops: number[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of Array.from(range.getClientRects())) {
            if (!r.width) continue;
            if (!tops.some((t) => Math.abs(t - r.top) < r.height / 2)) tops.push(r.top);
          }
        }
        return tops.length;
      };
      for (const sel of oneLine) {
        for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
          const n = lines(el);
          if (n > 1) out.push(`"${el.textContent?.trim()}" wraps onto ${n} lines (${Math.round(el.getBoundingClientRect().width)}px of ${Math.round(box.width)}px)`);
        }
      }
      return out;
    },
    { scope, oneLine },
  );
}

async function sweep(page: Page, label: string, scope: string, oneLine: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(120);
    await page.locator(scope).first().scrollIntoViewIfNeeded();
    for (const p of await problems(page, scope, oneLine)) found.push(`${label} @${w}: ${p}`);
  }
  return found;
}

const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const noTour = (page: Page, id: string) => page.addInitScript((k) => localStorage.setItem(`lexgo_onboarding_v1:${k}`, "1"), id);
const consent = { key: "cs-1", ticket_id: "t-9", ticket: { work_id: "SUP-120" }, operator: { name: "Dilshod Operator" }, action: "document", scope: "Prokurorga shikoyat so'rovini tayyorlash", status: "pending", expires_at: inMin(5) };

for (const locale of LOCALES) {
  test(`client SOS hub: consent, cases and the three journeys fit every width (${locale})`, async ({ page }) => {
    await noTour(page, CLIENT.id);
    let visits = true;
    const routes = clientWorkspaceRoutes({ consents: [consent] });
    await mockBackend(page, await signIn(page, CLIENT, { ...routes, "/workspace/attendance": () => (visits ? routes["/workspace/attendance"] : { catalog: ATTENDANCE_CATALOG, items: [], usage: {} }) }));
    await page.goto(`/${locale}/portal/client/sos`);
    await hideDev(page);
    await expect(page.locator('[data-consent="cs-1"]')).toBeVisible();
    await expect(page.locator('[data-case="att-71"]')).toBeVisible();
    const found = [
      ...(await sweep(page, `${locale} consents`, '[data-ai-id="sos.consents"]', BTN)),
      ...(await sweep(page, `${locale} active`, '[data-ai-id="sos.active"]', BTN)),
      ...(await sweep(page, `${locale} visit`, '[data-case="att-71"]', BTN)),
    ];
    await page.locator('[data-case="att-71"] [data-ai-id="sos.att.cancel"]').click();
    const dlg = '[role="dialog"]:has([data-ai-id="sos.cancel.submit"])';
    await page.locator(`${dlg} [data-ai-id="sos.cancel.other"]`).click();
    found.push(...(await sweep(page, `${locale} cancel`, dlg, BTN)));
    await page.keyboard.press("Escape");
    await page.goto(`/${locale}/portal/client/sos?tab=document`);
    await hideDev(page);
    await page.locator('[data-ai-id="sos.doc"] [data-code="prosecutor"]').click();
    found.push(...(await sweep(page, `${locale} document`, '[data-ai-id="sos.doc"]', BTN)));
    await page.locator('[data-row="ud-31"]').click();
    await expect(page.locator('[data-case="ud-31"] [data-ai-id="sos.contact"]')).toBeVisible();
    found.push(...(await sweep(page, `${locale} doc case`, '[data-case="ud-31"]', BTN)));
    visits = false;
    await page.goto(`/${locale}/portal/client/sos?tab=attendance`);
    await hideDev(page);
    await page.locator('[data-ai-id="sos.att"] [data-direction="criminal"]').click();
    found.push(...(await sweep(page, `${locale} attendance`, '[data-ai-id="sos.att"]', BTN)));
    expect(found).toEqual([]);
  });

  test(`advocate: offer card, work panel and duty card fit every width (${locale})`, async ({ page }) => {
    await noTour(page, ADVOCATE.id);
    const mock = await mockBackend(
      page,
      await signIn(page, ADVOCATE, { "/lawyers/me": { lawyer_name: "Test Advokat", region: "tashkent", bio: "", languages: ["uz"], specializations: [], experience_years: 8 }, ...advocateWorkspaceRoutes() }),
    );
    await page.goto(`/${locale}/portal/advocate/urgent`);
    await hideDev(page);
    // The client who waits for a decision comes first, then the document.
    await expect(page.locator('[data-ai-id="sos.work.finish"]')).toBeVisible();
    const found = await sweep(page, `${locale} decision`, '[data-ai-id="sos.work"]', BTN);
    await page.locator(".swk-row").nth(1).click();
    await expect(page.locator('[data-ai-id="sos.work.editor"]')).toBeVisible();
    found.push(...(await sweep(page, `${locale} work`, '[data-ai-id="sos.work"]', BTN)));
    await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 15_000 }).toBeGreaterThan(0);
    await mock.push({ event: "sos.assignment_offer", sos_id: "sos-5", kind: "urgent_document", direction: "administrative", summary: "Prokurorga shikoyat kerak, tergovchi uchrashuvga ruxsat bermayapti", deadline_at: inMin(4) });
    await expect(page.locator('[data-ai-id="sos.offer"]')).toBeVisible();
    found.push(...(await sweep(page, `${locale} offer`, '[data-ai-id="sos.offer"]', BTN)));
    await page.locator('[data-ai-id="sos.offer.reject"]').click();
    found.push(...(await sweep(page, `${locale} offer reject`, '[data-ai-id="sos.offer"]', BTN)));
    await page.goto(`/${locale}/portal/advocate/profile?tab=work`);
    await hideDev(page);
    await expect(page.locator('[data-ai-id="profile.duty"]')).toBeVisible();
    found.push(...(await sweep(page, `${locale} duty`, '[data-ai-id="profile.duty"]', BTN)));
    expect(found).toEqual([]);
  });

  test(`admin: SOS prices fit every width (${locale})`, async ({ page }) => {
    await mockBackend(page, await signIn(page, ADMIN, adminSosRoutes()));
    await page.goto(`/${locale}/admin/sos-settings`);
    await hideDev(page);
    await expect(page.locator('[data-code="expert"]')).toBeVisible();
    const found = await sweep(page, `${locale} prices`, '[data-ai-id="admin.sos-prices"]', BTN);
    await page.locator('[data-ai-id="admin.sos-prices.edit.expert"]').click();
    found.push(...(await sweep(page, `${locale} price edit`, ".amodal__c", BTN)));
    expect(found).toEqual([]);
  });
}
