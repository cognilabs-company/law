import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Routes } from "./mock";

// The 2026-11-27 contract's new UI (account closure, client situation, 24/7
// and response deadlines) at every width the product promises, in uz, ru and
// en: nothing overflows the page or its own box, nothing is cut, and the
// buttons keep their words on one line.
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const LOCALES = ["uz", "ru", "en"] as const;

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
      if (box.right > window.innerWidth + 1 || box.left < -1) out.push(`${scope} is wider than the window`);
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        // Screen-reader text, and tab rows that scroll sideways by design.
        if (!r.width || !r.height || el.closest(".sr-only, .scue-x")) continue;
        if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} sticks out of ${scope}`);
        if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") out.push(`${el.tagName.toLowerCase()}.${el.className} is cut`);
      }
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
          if (n > 1) out.push(`"${el.textContent?.trim()}" wraps onto ${n} lines (${Math.round(el.getBoundingClientRect().width)}px)`);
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
    await page.waitForTimeout(150);
    await page.locator(scope).first().scrollIntoViewIfNeeded();
    for (const p of await problems(page, scope, oneLine)) found.push(`${label} @${w}: ${p}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return found;
}

const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const REQ = { id: "req-1", status: "processing", requested_at: "2026-11-27T10:00:00Z", scheduled_for: "2026-12-27T10:00:00+00:00", blockers: [{ kind: "financial_obligation", id: "f1", title: "To'lanmagan qaytarish bo'yicha hisob-kitob" }] };
const BLOCKERS = [
  { kind: "active_document_request", id: "d1", title: "Mehnat nizosi bo'yicha da'vo arizasi tayyorlanmoqda" },
  { kind: "active_subscription", id: "s1", title: "Pro obuna", ends_at: "2026-12-20T10:00:00+00:00", auto_renew: true },
  { kind: "open_payment", id: "p1", title: "Click to'lovi" },
];
const AVAIL = { availability: { timezone: "Asia/Tashkent", always_available: false, weekly: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, enabled: day < 5, start: "09:00", end: "18:00" })), exceptions: [{ date: "2026-12-08", enabled: false, start: "", end: "" }], response_deadlines_minutes: { manual: 30, auto: 30, sos: 5 } }, source: "custom" };
const DETAIL = { type: "manual", client: { id: "mc-1", name: "Aziz Rahimov", phone: "+998901234567", notes: "Keyingi hafta qo'ng'iroq qilish.", situation: "2026-yil oktyabrda ish beruvchi oylikni to'lamay ishdan bo'shatdi. Ishga tiklanish va qarzni undirish bo'yicha yordam kerak.", created_at: "2026-11-20T10:00:00Z" }, cases: [], orders: [], chats: [], payments: [], documents: [], timeline: [] };

for (const locale of LOCALES) {
  test(`closing the account fits every width (${locale})`, async ({ page }) => {
    let n = 0;
    const routes: Routes = {
      "/clients/me": { id: "u-client", name: CLIENT.name, phone: CLIENT.phone },
      "POST /users/me/deletion-request/otp": { status: 202, json: { verification_id: "ver-del-1", expires_in_seconds: 120, delivery_method: "sms", consent_required: true, cancellation_window_hours: 72 } },
      "POST /users/me/deletion-request": () => (++n === 1 ? { status: 409, json: { detail: { code: "account_deletion_blocked", blockers: BLOCKERS } } } : { status: 201, json: { ...REQ, status: "pending" } }),
    };
    await mockBackend(page, await signIn(page, CLIENT, routes));
    await page.goto(`/${locale}/portal/client/profile?tab=security`);
    await hideDev(page);
    const found: string[] = [];
    await page.locator(".accdata").waitFor();
    found.push(...(await sweep(page, "card", ".accdata", [".accdata__i--del .btn"])));
    await page.locator('[data-ai-id="profile.account-data.delete"]').click();
    const dlg = '[data-ai-id="profile.account-closure"]';
    await page.locator(dlg).waitFor();
    found.push(...(await sweep(page, "dialog", dlg, [".aclose__mfoot .btn"])));
    await page.locator('[data-ai-id="profile.account-closure.send-code"]').click();
    await page.locator(".cslots__input").fill("123456");
    await page.locator(".aclose__agree label").click();
    // The code step itself is swept per width in account-settings-widths.spec.ts.
    await page.locator('[data-ai-id="profile.account-closure.submit"]').click();
    await page.locator(".aclose__list").waitFor();
    found.push(...(await sweep(page, "blocked", dlg, [".aclose__mfoot .btn", ".aclose__renew"])));
    await page.locator(".aclose__mfoot .btn").last().click();
    await page.locator(".cslots__input").fill("123456");
    await page.locator('[data-ai-id="profile.account-closure.submit"]').click();
    await page.locator(".aclose__card").waitFor();
    found.push(...(await sweep(page, "done", ".aclose__card", [".aclose__acts .btn"])));
    expect(found).toEqual([]);
  });

  test(`the closure-only screen fits every width (${locale})`, async ({ page }) => {
    const routes = await signIn(page, CLIENT, { "/users/me/deletion-request": REQ });
    await page.addInitScript(() => {
      const raw = localStorage.getItem("lexgo_session");
      if (raw) localStorage.setItem("lexgo_session", JSON.stringify({ ...JSON.parse(raw), accountStatus: "deletion_pending" }));
    });
    await mockBackend(page, routes);
    await page.goto(`/${locale}/portal/client`);
    await hideDev(page);
    await page.locator(".aclose__list").waitFor();
    expect(await sweep(page, "pending", ".aclose__card", [".aclose__acts .btn", ".aclose__st"])).toEqual([]);
  });

  test(`24/7 and deadlines, situation and note fit every width (${locale})`, async ({ page }) => {
    await mockBackend(page, await signIn(page, ADVOCATE, {
      "/lawyers/me": { user_id: "u-adv", name: "Test Advokat", seller_type: "advokat", region: "tashkent" },
      "/lawyers/me/availability": AVAIL,
      "/lawyers/me/clients": { items: [{ id: "mc-1", name: "Aziz Rahimov", phone: "+998901234567" }] },
      "/lawyers/me/clients/mc-1": DETAIL,
    }));
    await page.goto(`/${locale}/portal/advocate/profile?tab=work`);
    await hideDev(page);
    const found: string[] = [];
    const panel = '[data-ai-target="profile:work-hours"]';
    await page.locator(panel).locator(".ppanel__h .btn").click();
    await page.locator("#spe-dl-manual").fill("45");
    await page.locator(panel).locator(".pverify__acts .btn--grad").click();
    await page.locator("#spe-dl-manual-e").waitFor();
    found.push(...(await sweep(page, "hours", panel, [".pverify__acts .btn", ".ppanel__h .btn"])));
    await page.locator('[data-ai-id="profile.work-hours.always"]').click();
    found.push(...(await sweep(page, "hours-24/7", panel, [".pverify__acts .btn", '[data-ai-id="profile.work-hours.always"]'])));

    await page.goto(`/${locale}/portal/advocate/clients`);
    await hideDev(page);
    await page.locator('[data-ai-id="advocate.clients.add"]').click();
    const add = '[data-ai-id="advocate.clients.add-modal"]';
    await page.locator(add).waitFor();
    found.push(...(await sweep(page, "add-client", add, [])));
    await page.keyboard.press("Escape");
    await page.getByText("Aziz Rahimov").first().click();
    const det = '[data-ai-id="advocate.clients.detail-modal"]';
    await page.locator(det).waitFor();
    found.push(...(await sweep(page, "client-card", det, [".cdet__editbtn"])));
    await page.locator('[data-ai-id="advocate.clients.detail-modal.edit-texts"]').click();
    found.push(...(await sweep(page, "client-edit", det, [".cdet__acts .btn"])));
    expect(found).toEqual([]);
  });
}
