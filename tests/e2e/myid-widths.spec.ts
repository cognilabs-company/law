import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";

// The MyID screens at the owner's 15 widths in uz/ru/en: the start form (with
// its error), the return page (waiting and DEV result) and the DEV-verified
// card on the advocate profile. No page-level sideways scroll, nothing past
// the right edge, no text cut.
// Run on demand: MYID_SWEEP=1 npx playwright test tests/e2e/myid-widths
test.skip(!process.env.MYID_SWEEP, "set MYID_SWEEP=1");
test.setTimeout(600_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const future = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const SESSION = { id: "3f2a9c1e-7d4b-4e8a-9b61-0c5d2e7f8a90", provider: "myid", platform: "web", environment: "dev", status: "pending", verified: false, production_verified: false, provider_session_id: "p-1", full_name: "" };
const DEV_ROW = [{ provider: "myid", environment: "dev", status: "verified", verified: true, production_verified: false, full_name: "Sardor Misolovich Namunaliyev" }];

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
    const root = document.querySelector(sel);
    if (!root) return [`missing ${sel}`];
    for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,p,label,small,code,input")) {
      const rc = el.getBoundingClientRect();
      if (rc.width <= 1 || rc.height <= 1) continue;
      if (el.closest("[hidden],[aria-hidden='true'],.sr-only,.cbx__in")) continue;
      if (rc.right > vw + 1 || rc.left < -1) out.push(`out ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      const cs = getComputedStyle(el);
      const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
      if (clipped && el.tagName !== "INPUT") out.push(`clip ${el.tagName}.${el.className} "${(el.textContent || "").trim().slice(0, 30)}"`);
      if (cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) out.push(`ellipsis ${el.tagName}.${el.className}`);
      // A box narrower than its parent's text column squeezes words letter by letter.
      if (el.tagName === "P" && rc.width < 120) out.push(`narrow ${el.className} ${Math.round(rc.width)}`);
    }
    return [...new Set(out)].slice(0, 6);
  }, scope);
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(120);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

async function client(page: Page, routes: Routes) {
  await page.addInitScript((u) => localStorage.setItem(`lexgo_onboarding_v1:${u}`, "1"), CLIENT.id);
  const origin = new URL(String(test.info().project.use.baseURL)).origin;
  return mockBackend(page, await signIn(page, CLIENT, { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone }, "/identity/me": [], "/identity/config": { enabled: true, environment: "dev", web_enabled: true, mobile_enabled: true, consent_version: "2026-12-12", redirect_uri: `${origin}/uz/identity/myid` }, ...routes }));
}

for (const lang of ["uz", "ru", "en"]) {
  test(`MyID widths ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 900 });
    const bad: string[] = [];

    await client(page, { "POST /identity/sessions": { status: 409, json: { detail: { code: "myid_session_already_active", message: "x" } } } });
    await page.goto(`/${lang}/portal/client/profile`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id="profile.identity.myid"]').click();
    await expect(page.locator(".myid-form .seg").first()).toBeVisible();
    await sweep(page, "form", ".myid-form", bad);
    await page.locator(".myid-form .seg").nth(1).click();
    await page.locator(".myid-form input.myid-input").fill("AA1234567");
    await page.locator(".myid-form .mpick__val").pressSequentially("01021990");
    await page.keyboard.press("Escape");
    await page.locator(".myid-form .cbx__row").nth(1).click();
    await page.locator(".myid-form button[type=submit]").click();
    await expect(page.locator(".myid-err")).toBeVisible();
    await sweep(page, "form-409", ".myid-form", bad);

    await page.addInitScript((b) => sessionStorage.setItem("tezkor_myid_web_session", JSON.stringify(b)), { id: SESSION.id, state: "s", providerSessionId: "p-1", ownerId: CLIENT.id, expiresAt: future(9), returnPath: `/${lang}/portal/client/profile` });
    await page.goto(`/${lang}/portal/client/profile`, { waitUntil: "networkidle" });
    await page.locator('[data-ai-id="profile.identity.myid"]').click();
    await sweep(page, "form-resume", ".myid-form", bad);

    await page.goto(`/${lang}/identity/myid?auth_code=x&session_id=p-1`, { waitUntil: "networkidle" });
    await page.route(/\/api\/backend\/identity\/sessions\/[^/]+$/, (r) => r.fulfill({ json: { ...SESSION, expires_at: future(9) } }));
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator(".myid-page .btn--pri").first()).toBeVisible();
    await sweep(page, "return-pending", ".myid-page", bad);
    await page.route(/\/complete$/, (r) => r.fulfill({ status: 503, json: { detail: { code: "myid_exchange_review_required", message: "x" } } }));
    await page.route(/\/api\/backend\/identity\/sessions\/[^/]+$/, (r) => r.fulfill({ json: { ...SESSION, status: "review_required", expires_at: future(9) } }));
    await page.locator(".myid-page .btn--pri").first().click();
    await expect(page.locator(".myid-page__ref")).toBeVisible();
    await sweep(page, "return-review", ".myid-page", bad);

    await page.context().clearCookies();
    await page.addInitScript((u) => localStorage.setItem(`lexgo_onboarding_v1:${u}`, "1"), ADVOCATE_S.id);
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), "/lawyers/me": { lawyer_name: ADVOCATE_S.name, region: "tashkent", languages: ["uz"], specializations: [] }, "/identity/me": DEV_ROW }));
    await page.goto(`/${lang}/portal/advocate/profile?tab=personal`, { waitUntil: "networkidle" });
    await expect(page.locator(".idv__ok--test")).toBeVisible();
    await sweep(page, "advocate-dev", '[data-ai-target="profile:identity"]', bad);

    // The verified badge, its details and the required step (2026-12-29).
    const ok = { identity_verified: true, identity_provider: "myid", identity_verified_at: "2026-12-28T09:30:00Z", myid_action: "none" };
    const name = { name: "NAMUNALIYEVA DILNOZA ANVARJON QIZI", first_name: "DILNOZA", last_name: "NAMUNALIYEVA", middle_name: "ANVARJON QIZI" };
    const mine = (x: object) => ({ id: ADVOCATE_S.id, name: name.name, phone: ADVOCATE_S.phone, role: "advokat", roles: ["advokat"], permissions: ["orders.manage"], account_status: "active", ...x });
    const base = { ...mocksFor("advocate"), "/lawyers/me": { lawyer_name: ADVOCATE_S.name, region: "tashkent", languages: ["uz"], specializations: [] }, "/clients/me": { ...name, ...ok }, "/identity/me": [] };
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...base, "/auth/me": mine(ok), "/identity/profile": { ...ok, profile: { ...name, birth_date: "1990-01-01", citizenship: "O‘ZBEKISTON RESPUBLIKASI", gender: "female", pinfl_masked: "4**********123", document: { pass_data_masked: "AB*****67", issued_by: "TOSHKENT SHAHAR YUNUSOBOD TUMANI IIB", issued_date: "2020-02-01" }, registration: { region: "TOSHKENT SHAHRI", address: "NAVOIY KO‘CHASI, 12-UY, 45-XONADON" } } } }));
    await page.goto(`/${lang}/portal/advocate/profile`, { waitUntil: "networkidle" });
    await sweep(page, "badge", ".cprof", bad);
    await page.locator(".cprof .idb").click();
    await expect(page.locator(".idd__part").nth(2)).toBeVisible();
    await sweep(page, "details", ".idd", bad);
    await mockBackend(page, await signIn(page, ADVOCATE_S, { ...base, "/auth/me": mine({ identity_verified: false, myid_action: "required" }) }));
    await page.goto(`/${lang}/portal/advocate/profile`, { waitUntil: "networkidle" });
    await sweep(page, "gate", ".idg", bad);

    expect(bad, bad.join("\n")).toEqual([]);
  });
}
