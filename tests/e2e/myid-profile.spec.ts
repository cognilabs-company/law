import { expect, test, type Page } from "@playwright/test";
import uz from "../../messages/uz.json";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { atLastStep, registrationDocs, toMethod } from "./registration-docs";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S } from "./design1920/shots";

// The MyID badge, the official name and the required step (backend guides
// 0256685 and 9b3a5bd), against a mocked backend. No real MyID is reached.
const b = uz.myid.badge;
const g = uz.myid.gate;
const AT = "2026-12-28T20:30:00Z";
const OK = { identity_verified: true, identity_provider: "myid", identity_verified_at: AT, myid_action: "none" };
const NO = { identity_verified: false, identity_provider: null, identity_verified_at: null };
const NAME = { name: "KARIMOVA DILNOZA ANVAROVNA", first_name: "DILNOZA", last_name: "KARIMOVA", middle_name: "ANVAROVNA" };
const DETAILS = {
  ...OK,
  profile: {
    ...NAME,
    birth_date: "1990-01-01",
    birth_country: "O‘ZBEKISTON",
    gender: "2",
    pinfl_masked: "4**********123",
    document: { pass_data_masked: "AB*****67", issued_by: "TOSHKENT SH. IIB", issued_date: "2020-02-01", expiry_date: "2030-01-31" },
    registration: { country: "O‘ZBEKISTON", region: "TOSHKENT SHAHRI", address: "NAVOIY KO‘CHASI, 12", registration_date: "2015-05-05" },
  },
};
const me = (who: typeof CLIENT, extra: object) => ({ id: who.id, name: who.name, phone: who.phone, role: who.backendRole, roles: [who.backendRole], permissions: [], account_status: "active", ...extra });
const badge = (page: Page) => page.locator(".cprof").getByRole("button", { name: b.label });
const dialog = (page: Page) => page.getByRole("dialog", { name: b.title });
const CONFIG = { enabled: true, environment: "production", web_enabled: true, mobile_enabled: true, consent_version: "1", redirect_uri: "" };

async function client(page: Page, routes: Routes) {
  await page.addInitScript((u) => localStorage.setItem(`lexgo_onboarding_v1:${u}`, "1"), CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/auth/me": me(CLIENT, { ...OK, name: NAME.name }), "/clients/me": { id: CLIENT.id, phone: CLIENT.phone, email: "d@example.uz", ...NAME, ...OK }, "/identity/me": [], "/identity/config": CONFIG, "/identity/profile": DETAILS, ...routes }));
  await page.goto("/uz/portal/client/profile", { waitUntil: "networkidle" });
  return mock;
}
async function advocate(page: Page, path: string, routes: Routes) {
  await page.addInitScript((u) => localStorage.setItem(`lexgo_onboarding_v1:${u}`, "1"), ADVOCATE_S.id);
  const mock = await mockBackend(page, await signIn(page, ADVOCATE_S, { ...mocksFor("advocate"), "/lawyers/me": { lawyer_name: "Test Advokat", region: "tashkent", bio: "", languages: ["uz"], specializations: [], experience_years: 8 }, "/identity/me": [], "/identity/config": CONFIG, ...routes }));
  await page.goto(path, { waitUntil: "networkidle" });
  return mock;
}
const advMe = (extra: object) => ({ id: ADVOCATE_S.id, name: ADVOCATE_S.name, phone: ADVOCATE_S.phone, role: "advokat", roles: ["advokat"], permissions: ["orders.manage"], account_status: "active", ...extra });

test.describe("verified client", () => {
  test("the badge opens the details, read only then, and never starts MyID; focus comes back", async ({ page }) => {
    const mock = await client(page, {});
    await expect(page.locator(".cprof h2")).toHaveText(NAME.name);
    expect(mock.count("GET", /^\/identity\/profile$/)).toBe(0);
    await badge(page).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toContainText(b.text);
    await expect(dialog(page)).toContainText("29.12.2026, 01:30");
    await expect(dialog(page)).toContainText("4**********123");
    await expect(dialog(page)).toContainText("01.01.1990");
    // A code without words is not shown and not guessed.
    await expect(dialog(page).getByText(b.f.gender, { exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(badge(page)).toBeFocused();
    expect(mock.count("POST", /^\/identity/)).toBe(0);
    expect(page.url()).not.toContain("myid");
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    for (const x of ["4**********123", "AB*****67", "NAVOIY", "identity_verified", "1990-01-01"]) expect(kept).not.toContain(x);
  });

  test("the name is locked; an avatar or e-mail change goes without it", async ({ page }) => {
    const sent: unknown[] = [];
    await client(page, { "PUT /clients/me": (x: unknown) => (sent.push(x), { ...NAME, ...OK, email: "new@example.uz" }) });
    await page.locator('[data-ai-id="profile.personal.edit"]').click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.locator(".idl")).toContainText("ANVAROVNA");
    await expect(dlg.locator('[data-ai-id="profile.personal.full_name"]')).toHaveCount(0);
    await dlg.locator('input[type="email"]').fill("new@example.uz");
    await dlg.locator('button[type="submit"]').click();
    await expect.poll(() => sent).toEqual([{ email: "new@example.uz" }]);
  });

  test("a name locked meanwhile (409): what was typed stays and can be saved without the name", async ({ page }) => {
    const sent: Record<string, unknown>[] = [];
    let locked = false;
    await client(page, {
      "/auth/me": () => me(CLIENT, locked ? { ...OK, name: NAME.name } : { ...NO, myid_action: "optional" }),
      "/clients/me": () => ({ id: CLIENT.id, phone: CLIENT.phone, email: "d@example.uz", ...(locked ? { ...NAME, ...OK } : { name: CLIENT.name, ...NO }) }),
      "PUT /clients/me": (x: unknown) => {
        sent.push(x as Record<string, unknown>);
        if ("name" in (x as object)) return ((locked = true), { status: 409, json: { detail: { code: "myid_name_locked", message: "x" } } });
        return { ...NAME, ...OK };
      },
    });
    await page.locator('[data-ai-id="profile.personal.edit"]').click();
    const dlg = page.getByRole("dialog");
    await dlg.locator('input[type="email"]').fill("new@example.uz");
    await dlg.locator('button[type="submit"]').click();
    await expect(dlg.locator(".idl")).toContainText("KARIMOVA");
    await expect(dlg.locator('input[type="email"]')).toHaveValue("new@example.uz");
    await dlg.locator('button[type="submit"]').click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toEqual({ email: "new@example.uz" });
  });

  test("details that did not load can be asked for again and say nothing false", async ({ page }) => {
    let n = 0;
    await client(page, { "/identity/profile": () => (n++ ? DETAILS : { status: 500, json: {} }) });
    await badge(page).click();
    await expect(dialog(page)).toContainText(b.loadError);
    await expect(dialog(page)).not.toContainText("AB*****67");
    await dialog(page).getByRole("button", { name: uz.common.notify.retry }).click();
    await expect(dialog(page)).toContainText("AB*****67");
  });

  test("a check that is gone takes the badge with it", async ({ page }) => {
    let gone = false;
    await client(page, {
      "/auth/me": () => me(CLIENT, gone ? { ...NO, myid_action: "optional" } : OK),
      "/identity/profile": () => ((gone = true), { ...NO, myid_action: "optional", profile: null }),
    });
    await badge(page).click();
    await expect(dialog(page)).toBeHidden();
    await expect(badge(page)).toHaveCount(0);
    await expect(page.locator('[data-ai-id="profile.identity.ask"]')).toBeVisible();
  });

  test("another account signed in while the details load: they are dropped", async ({ page }) => {
    await client(page, {});
    let release = () => {};
    const held = new Promise<void>((ok) => (release = ok));
    await page.route("**/identity/profile", async (r) => (await held, r.fallback()));
    await badge(page).click();
    await expect(dialog(page)).toBeVisible();
    await page.evaluate(() => {
      const old = localStorage.getItem("lexgo_session")!;
      const next = JSON.stringify({ ...JSON.parse(old), id: "u-other", name: "Boshqa Odam", token: "t2" });
      localStorage.setItem("lexgo_session", next);
      window.dispatchEvent(new StorageEvent("storage", { key: "lexgo_session", oldValue: old, newValue: next }));
    });
    await expect(dialog(page)).toBeHidden();
    release();
    await page.waitForTimeout(500);
    await expect(page.getByText("AB*****67")).toHaveCount(0);
    await expect(badge(page)).toHaveCount(0);
  });

  test("an old session row or an unreadable status is not a verification", async ({ page }) => {
    await client(page, {
      "/auth/me": me(CLIENT, { ...NO, myid_action: "optional" }),
      "/identity/me": [{ provider: "myid", environment: "production", status: "verified", verified: true, production_verified: true }],
    });
    await expect(page.locator(".cprof h2")).toBeVisible();
    await expect(badge(page)).toHaveCount(0);
    await expect(page.locator(".idv__ok")).toHaveCount(0);
    await page.locator('[data-ai-id="profile.identity.ask"]').click();
    await expect(page.locator(".myid-form")).toBeVisible();
  });

  test("/auth/me down: a way to ask again, no badge", async ({ page }) => {
    let up = false;
    await client(page, { "/auth/me": () => (up ? me(CLIENT, OK) : { status: 503, json: {} }) });
    await expect(badge(page)).toHaveCount(0);
    up = true;
    await page.locator(".cprof").getByRole("button", { name: b.retry }).click();
    await expect(badge(page)).toBeVisible();
  });
});

test.describe("advocate and lawyer", () => {
  const required = { ...NO, myid_action: "required" };

  test("the profile editor waits for MyID; sign-in settings, work, support and sign-out stay", async ({ page }) => {
    const mock = await advocate(page, "/uz/portal/advocate/profile?tab=professional", { "/auth/me": advMe(required) });
    const gate = page.locator(".idg");
    await expect(gate).toContainText(g.text);
    await expect(page.locator(".advprofile")).toHaveCount(0);
    expect(mock.count("GET", /^\/lawyers\/me$/)).toBeLessThanOrEqual(1);
    await expect(gate.getByRole("link", { name: g.support })).toHaveAttribute("href", /advocate\/support/);
    await expect(gate.getByRole("link", { name: g.work })).toHaveAttribute("href", /portal\/advocate$/);
    await expect(gate.getByRole("button", { name: g.logout })).toBeVisible();
    await expect(page.getByRole("tab", { name: uz.portal.advocate.profile.tabs.security })).toBeVisible();
    // Nothing starts by itself; the form opens on a tap.
    expect(mock.count("POST", /^\/identity/)).toBe(0);
    await gate.getByRole("button", { name: g.start }).click();
    await expect(page.locator(".myid-form")).toBeVisible();
    expect(mock.count("POST", /^\/identity/)).toBe(0);
  });

  test("services wait too, and open once the account is verified", async ({ page }) => {
    let ok = false;
    await advocate(page, "/uz/portal/advocate/services", { "/auth/me": () => advMe(ok ? OK : required) });
    await expect(page.locator(".idg")).toBeVisible();
    await expect(page.locator(".spk-tabs")).toHaveCount(0);
    await page.getByRole("button", { name: g.refresh }).click();
    await expect(page.locator(".idg__still")).toHaveText(g.still);
    ok = true;
    await page.getByRole("button", { name: g.refresh }).click();
    await expect(page.locator(".spk-tabs")).toBeVisible();
  });

  test("verified: the editor with the badge and the official name; an account without the field is not blocked", async ({ page }) => {
    const sent: unknown[] = [];
    await advocate(page, "/uz/portal/advocate/profile", { "/auth/me": advMe({ ...OK, name: NAME.name }), "/clients/me": { ...NAME, ...OK, email: "a@example.uz" }, "PUT /lawyers/me": {}, "PUT /clients/me": (x: unknown) => (sent.push(x), {}) });
    await expect(badge(page)).toBeVisible();
    await expect(page.locator(".cprof h2")).toHaveText(NAME.name);
    await page.locator('[data-ai-target="seller:profile-edit"] .ppanel__h button').click();
    await expect(page.locator(".idl")).toContainText("ANVAROVNA");
    await page.locator('.cform input[type="email"]').fill("b@example.uz");
    await page.locator('[data-ai-target="seller:profile-edit"] .btn--grad').click();
    await expect.poll(() => sent).toEqual([{ email: "b@example.uz" }]);
  });

  test("an older server without the field blocks nobody", async ({ page }) => {
    await advocate(page, "/uz/portal/advocate/profile", { "/auth/me": advMe({}) });
    await expect(page.locator(".advprofile")).toBeVisible();
    await expect(page.locator(".idg")).toHaveCount(0);
  });

  test("a save refused for MyID: said over the form, the draft stays, nothing is sent again", async ({ page }) => {
    let must = false;
    const mock = await advocate(page, "/uz/portal/advocate/profile", {
      "/auth/me": () => advMe(must ? required : {}),
      "PUT /lawyers/me": () => ((must = true), { status: 403, json: { detail: { code: "myid_verification_required", message: "x" } } }),
    });
    await page.locator('[data-ai-target="seller:profile-edit"] .ppanel__h button').click();
    const mail = page.locator('.cform input[type="email"]');
    await mail.fill("draft@example.uz");
    await page.locator('[data-ai-target="seller:profile-edit"] .btn--grad').click();
    const dlg = page.getByRole("dialog", { name: g.title });
    await expect(dlg).toContainText(g.draftKept);
    await expect(dlg.getByRole("link", { name: g.start })).toHaveAttribute("href", "/uz/portal/advocate/profile#myid");
    await expect(dlg.getByRole("link", { name: g.start })).toHaveAttribute("target", "_blank");
    await dlg.getByRole("button", { name: g.later }).click();
    await expect(mail).toHaveValue("draft@example.uz");
    await page.waitForTimeout(800);
    expect(mock.count("PUT", /^\/lawyers\/me$/)).toBe(1);
  });
});

test.describe("after registration", () => {
  const started = { verification_id: "v-1", expires_at: new Date(Date.now() + 300_000).toISOString(), delivery_method: "sms" };
  async function finish(page: Page, type: "client" | "lawyer", user: object) {
    const role = type === "client" ? "client" : "yurist";
    const u = { id: "u-new", name: "Dilnoza Karimova", phone: "+998901112233", role, account_status: type === "client" ? "active" : "pending", ...user };
    const mock = await mockBackend(page, {
      "/auth/register/consents": registrationDocs,
      "POST /auth/register/start": started,
      "POST /auth/register/verify": { access_token: "t", refresh_token: "r", user: u },
      "/auth/me": u,
      "/clients/me": { name: "Dilnoza Karimova" },
      "/identity/me": [],
      "/identity/config": CONFIG,
    });
    await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-new", "1"));
    await atLastStep(page, type);
    await page.goto("/uz/register");
    const boxes = page.locator(".rcons");
    await expect(boxes.getByRole("checkbox")).toHaveCount(type === "client" ? 2 : 1, { timeout: 30_000 });
    await page.locator('input[type="password"]').fill("Parol12345");
    for (let i = 0; i < (type === "client" ? 2 : 1); i++) await boxes.locator(".cbx__row").nth(i).click();
    await toMethod(page);
    await page.getByRole("button", { name: "Kod olish" }).click();
    await page.locator(".otp__box").first().fill("123456");
    await page.getByRole("button", { name: uz.register.verify.submit }).click();
    return mock;
  }

  test("a client is asked once and may skip; no session starts", async ({ page }) => {
    const mock = await finish(page, "client", { ...NO, myid_action: "optional" });
    const dlg = page.getByRole("dialog", { name: uz.myid.offer.title });
    await expect(dlg).toContainText(uz.myid.offer.text);
    await dlg.getByRole("button", { name: uz.myid.offer.later }).click();
    await expect(dlg).toBeHidden();
    await page.getByRole("button", { name: uz.register.done.toPortal }).click();
    await page.waitForURL(/portal\/client$/);
    await expect(page.getByRole("dialog", { name: uz.myid.offer.title })).toHaveCount(0);
    expect(mock.count("POST", /^\/identity/)).toBe(0);
  });

  test("a client who agrees lands on the form in the profile", async ({ page }) => {
    await finish(page, "client", { ...NO, myid_action: "optional" });
    await page.getByRole("dialog").getByRole("button", { name: uz.myid.offer.yes }).click();
    await page.waitForURL(/portal\/client\/profile/);
    await expect(page.locator(".myid-form")).toBeVisible();
  });

  test("a lawyer is led to the required check", async ({ page }) => {
    await finish(page, "lawyer", { ...NO, myid_action: "required" });
    await expect(page.locator(".rf__card")).toContainText(g.text);
    await expect(page.getByRole("dialog", { name: uz.myid.offer.title })).toHaveCount(0);
    await page.locator('[data-ai-id="register.myid"]').click();
    await page.waitForURL(/portal\/lawyer\/profile/);
    await expect(page.locator(".idg .myid-form")).toBeVisible();
  });
});

test.describe("return from MyID", () => {
  const S = { id: "th-1", provider: "myid", platform: "web", environment: "production", status: "pending", provider_session_id: "p-1" };
  async function back(page: Page, routes: Routes) {
    const future = new Date(Date.now() + 9 * 60_000).toISOString();
    await page.addInitScript((x) => sessionStorage.setItem("tezkor_myid_web_session", JSON.stringify(x)), { id: "th-1", state: "s", providerSessionId: "p-1", ownerId: CLIENT.id, expiresAt: future, returnPath: "/uz/portal/client/profile" });
    await mockBackend(page, await signIn(page, CLIENT, { "/identity/sessions/th-1": { ...S, expires_at: future }, "POST /identity/sessions/th-1/complete": { ...S, status: "verified", verified: true, production_verified: true }, "/identity/profile": DETAILS, ...routes }));
    await page.goto("/uz/identity/myid?auth_code=c&session_id=p-1", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: uz.myid.confirm }).click();
  }
  test("success is shown only after the account says so", async ({ page }) => {
    let ok = false;
    await back(page, { "/auth/me": () => me(CLIENT, ok ? OK : { ...NO, myid_action: "optional" }) });
    await expect(page.locator(".myid-page")).toContainText(uz.myid.syncFailed);
    await expect(page.locator(".myid-page__ic--ok")).toHaveCount(0);
    ok = true;
    await page.getByRole("button", { name: uz.myid.refresh }).click();
    await expect(page.locator(".myid-page h1")).toHaveText(uz.myid.verifiedTitle);
  });
  test("a production session that is not production-verified is no success", async ({ page }) => {
    await back(page, { "/auth/me": me(CLIENT, OK), "POST /identity/sessions/th-1/complete": { ...S, status: "verified", verified: true, production_verified: false } });
    await expect(page.locator(".myid-page__ic--ok")).toHaveCount(0);
    await expect(page.locator(".myid-page h1")).not.toHaveText(uz.myid.verifiedTitle);
  });
});
