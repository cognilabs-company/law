import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ACTIVITY, CATALOG, LOGIN_HISTORY, SESSIONS, activityPage } from "./fixtures/accountSettings";
import { LOCALES, WIDTHS, problems, sweep } from "./widthSweep";

// The 2026-11-28 contract's UI at all 15 widths in uz, ru and en: the
// Standart / Premium cards, active devices, login history, the activity
// journal with its Before/After list open, the deletion code step and the
// closure screen after its deadline. Nothing overflows, nothing is cut, and
// buttons and badges keep their words on one line.

test.use({ colorScheme: "light" });
test.setTimeout(300_000);

const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const ME = { "/clients/me": { id: "u-client", name: CLIENT.name, phone: CLIENT.phone } };
// Long values, so a narrow card has something to wrap.
const LONG = [
  ...ACTIVITY,
  {
    ...ACTIVITY[0],
    id: "act-long",
    section: "Xizmat ko'rsatish imkoniyatlari va hududlar",
    changes: [{ field: "service_regions", label: "Xizmat ko'rsatiladigan hududlar", before: ["Toshkent shahri", "Toshkent viloyati"], after: ["Toshkent shahri", "Samarqand viloyati", "Qoraqalpog'iston Respublikasi"] }],
  },
];
const SETTINGS: Routes = {
  ...ME,
  "/subscription-plans": CATALOG,
  "/auth/sessions": SESSIONS,
  "/auth/login-history": LOGIN_HISTORY,
  "/users/me/activity": activityPage(LONG, true),
  "POST /users/me/deletion-request/otp": { status: 202, json: { verification_id: "ver-del-1", expires_in_seconds: 120, delivery_method: "telegram_gateway", consent_required: true, cancellation_window_hours: 72 } },
};

for (const locale of LOCALES) {
  test(`plans, devices, login history and the journal fit every width (${locale})`, async ({ page }) => {
    await mockBackend(page, await signIn(page, CLIENT, SETTINGS));
    const found: string[] = [];
    await page.goto(`/${locale}/portal/client/subscription`);
    await hideDev(page);
    await page.locator('[data-ai-id="pricing.ai-plans"]').waitFor();
    found.push(...(await sweep(page, "plans", '[data-ai-id="pricing.ai-plans"]', [".splan .btn", ".plx-plan__ribbon, .splan__ribbon"])));

    await page.goto(`/${locale}/portal/client/profile?tab=security`);
    await hideDev(page);
    const devices = '[data-ai-target="profile:sessions"]';
    await page.locator(`${devices} .acs-dev`).first().waitFor();
    found.push(...(await sweep(page, "devices", devices, [".acs-dev .btn", ".csess__now"])));
    const logins = '[data-ai-target="profile:security-events"]';
    await page.locator(`${logins} .acs-login`).first().waitFor();
    found.push(...(await sweep(page, "logins", logins, [".acs-st"])));
    const journal = '[data-ai-target="profile:account-audit"]';
    await page.locator(`${journal} .ajr__item`).first().waitFor();
    for (const b of await page.locator(`${journal} .ajr__more`).all()) await b.click();
    found.push(...(await sweep(page, "journal", journal, [".ajr__more", ".ajr__foot .btn", ".ajr__time"])));
    expect(found).toEqual([]);
  });

  test(`the deletion notice and code step fit every width (${locale})`, async ({ page }) => {
    await mockBackend(page, await signIn(page, CLIENT, SETTINGS));
    const dlg = '[role="dialog"][data-ai-id="profile.account-closure"]';
    const found: string[] = [];
    // The code row places its caret once, as a phone does: each width is
    // opened fresh rather than resized under a typed code, and without the
    // digit animation, so a box is measured at rest.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`/${locale}/portal/client/profile?tab=security`);
      await hideDev(page);
      await page.locator('[data-ai-id="profile.account-data.delete"]').click();
      await page.locator(dlg).waitFor();
      for (const p of await problems(page, dlg, [".aclose__mfoot .btn"])) found.push(`notice @${w}: ${p}`);
      await page.locator('[data-ai-id="profile.account-closure.send-code"]').click();
      await page.locator(".cslots__input").fill("123456");
      await page.locator(".aclose__agree label").click();
      await page.waitForTimeout(400);
      for (const p of await problems(page, dlg, [".aclose__mfoot .btn", ".rf__link"])) found.push(`code @${w}: ${p}`);
    }
    expect(found).toEqual([]);
  });

  test(`the closure screen after its deadline fits every width (${locale})`, async ({ page }) => {
    const routes = await signIn(page, CLIENT, { "/users/me/deletion-request": { id: "req-1", status: "pending", requested_at: "2026-11-20T10:00:00Z", scheduled_for: "2026-11-23T10:00:00+00:00", blockers: [] } });
    await page.addInitScript(() => {
      const raw = localStorage.getItem("lexgo_session");
      if (raw) localStorage.setItem("lexgo_session", JSON.stringify({ ...JSON.parse(raw), accountStatus: "deletion_pending" }));
    });
    await mockBackend(page, routes);
    await page.goto(`/${locale}/portal/client`);
    await hideDev(page);
    await page.locator(".aclose__st").waitFor();
    expect(await sweep(page, "late", ".aclose__card", [".aclose__acts .btn", ".aclose__st"])).toEqual([]);
  });
}
