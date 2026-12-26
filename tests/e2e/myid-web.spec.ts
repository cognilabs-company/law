import { expect, test, type Page } from "@playwright/test";
import ru from "../../messages/ru.json";
import uz from "../../messages/uz.json";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";

// MyID web flow (MyID DEV integration guide, 2026-12-12) against a mocked
// backend and a stubbed MyID page: nothing reaches the real API or MyID.
const m = uz.myid;
const KEY = "tezkor_myid_web_session";
const future = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

// The callback must sit on the page's own origin (the start form refuses
// anything else), so it is built from the configured base URL.
function config(over: Record<string, unknown> = {}) {
  const origin = new URL(String(test.info().project.use.baseURL)).origin;
  return { enabled: true, environment: "dev", web_enabled: true, mobile_enabled: true, consent_version: "2026-12-12", redirect_uri: `${origin}/uz/identity/myid`, ...over };
}
const SESSION = { id: "th-1", provider: "myid", platform: "web", environment: "dev", status: "pending", verified: false, production_verified: false, provider_session_id: "p-1", verified_at: null, error_code: null, full_name: "" };

async function profile(page: Page, routes: Routes) {
  await page.addInitScript((u) => localStorage.setItem(`lexgo_onboarding_v1:${u}`, "1"), CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone }, "/identity/me": [], "/identity/config": config(), ...routes }));
  await page.route("https://web.devmyid.uz/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>MyID stub</title><p>MyID</p>" }));
  await page.goto("/uz/portal/client/profile", { waitUntil: "networkidle" });
  return mock;
}

async function openForm(page: Page) {
  await page.locator('[data-ai-id="profile.identity.myid"]').click();
  await expect(page.locator(".myid-form")).toBeVisible();
}

async function fill(page: Page) {
  await page.getByLabel(m.pinfl).fill("12345678901234");
  await page.getByRole("combobox", { name: m.birthDate }).pressSequentially("01021990");
  await page.keyboard.press("Escape");
  await page.locator(".myid-form .cbx__row").nth(1).click();
}

function bind(page: Page, over: Record<string, unknown> = {}) {
  return page.addInitScript(
    ([key, b]) => sessionStorage.setItem(key as string, JSON.stringify(b)),
    [KEY, { id: "th-1", state: "opaque-state", providerSessionId: "p-1", ownerId: CLIENT.id, expiresAt: future(9), returnPath: "/uz/portal/client/profile", ...over }] as const,
  );
}

async function callback(page: Page, query: string, routes: Routes) {
  await page.addInitScript((u) => localStorage.setItem(`lexgo_onboarding_v1:${u}`, "1"), CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/identity/sessions/th-1": { ...SESSION, expires_at: future(9) }, ...routes }));
  await page.goto(`/uz/identity/myid${query}`, { waitUntil: "networkidle" });
  return mock;
}

test.describe("MyID web start", () => {
  test("another address of the site leads to the one MyID returns to; the mobile switch is not the web's", async ({ page }) => {
    const seen: (string | undefined)[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/identity/config")) seen.push(r.headers()["x-client-platform"]);
    });
    const mock = await profile(page, { "/identity/config": config({ enabled: false, web_enabled: true, redirect_uri: "https://www.tezkorhimoya.uz/uz/identity/myid" }) });
    await openForm(page);
    const go = page.getByRole("link", { name: "www.tezkorhimoya.uz saytiga o‘tish" });
    await expect(go).toHaveAttribute("href", "https://www.tezkorhimoya.uz/uz/portal/client/profile#myid");
    await expect(page.getByLabel(m.pinfl)).toHaveCount(0);
    expect(seen).toContain("web");
    expect(mock.count("POST", /^\/identity\/sessions$/)).toBe(0);
  });

  test("a consent text that changed is read again and agreed to again", async ({ page }) => {
    let version = "2026-12-12";
    const sent: string[] = [];
    await profile(page, {
      "/identity/config": () => config({ consent_version: version, environment: "dev", web_environment: "dev" }),
      "POST /identity/sessions": (b: unknown) => {
        sent.push((b as { consent_version: string }).consent_version);
        version = "2026-12-26";
        return { status: 422, json: { detail: { code: "myid_consent_required" } } };
      },
    });
    await openForm(page);
    await fill(page);
    await page.locator('.myid-form button[type="submit"]').click();
    await expect(page.locator(".myid-err")).toContainText("Rozilik matni yangilandi");
    await expect(page.locator(".myid-consent input")).not.toBeChecked();
    await expect(page.getByLabel(m.pinfl)).toHaveValue("12345678901234");
    await page.locator(".myid-form .cbx__row").nth(1).click();
    await page.locator('.myid-form button[type="submit"]').click();
    await expect.poll(() => sent).toEqual(["2026-12-12", "2026-12-26"]);
  });

  test("disabled config shows unavailable and never starts a session", async ({ page }) => {
    const mock = await profile(page, { "/identity/config": { enabled: false, environment: "dev", web_enabled: false, mobile_enabled: false, consent_version: "x", redirect_uri: "" } });
    await openForm(page);
    await expect(page.getByText(m.unavailable)).toBeVisible();
    expect(mock.count("POST", /^\/identity\/sessions$/)).toBe(0);
  });

  test("consent gates the start; the session is created by POST and the browser goes to MyID with only a binding kept", async ({ page }) => {
    let created: Record<string, unknown> | null = null;
    const mock = await profile(page, {
      "POST /identity/sessions": (body: unknown) => {
        created = body as Record<string, unknown>;
        return { status: 201, json: { ...SESSION, state: "opaque-state", expires_at: future(10), auth_url: "https://web.devmyid.uz/?session_id=p-1" } };
      },
    });
    await openForm(page);
    await expect(page.locator(".myid-note--test")).toContainText(m.sandbox);
    const submit = page.locator(".myid-form button[type=submit]");
    await page.getByLabel(m.pinfl).fill("12345678901234");
    await page.getByRole("combobox", { name: m.birthDate }).pressSequentially("01021990");
    await page.keyboard.press("Escape");
    await submit.click(); // no consent yet: said on the field, nothing sent
    await expect(page.getByText(m.need.consent)).toBeVisible();
    expect(created).toBeNull();
    await page.locator(".myid-form .cbx__row").nth(1).click();
    await expect(submit).toBeEnabled();
    await submit.click();
    await page.waitForURL(/web\.devmyid\.uz/);
    expect(new URL(page.url()).searchParams.get("session_id")).toBe("p-1");
    expect(created).toMatchObject({ platform: "web", consent: true, consent_version: "2026-12-12", locale: "uz", pinfl: "12345678901234", birth_date: "1990-02-01", is_resident: true });
    expect(String((created as unknown as Record<string, unknown>).redirect_uri)).toMatch(/\/uz\/identity\/myid$/);
    expect(created).not.toHaveProperty("pass_data");
    expect(mock.refused).toEqual([]);
  });

  test("missing fields are named, and a birth year is one click away", async ({ page }) => {
    const mock = await profile(page, {});
    await openForm(page);
    await page.locator(".myid-form button[type=submit]").click();
    await expect(page.getByText(m.need.pinfl)).toBeVisible();
    await expect(page.getByText(m.need.birthDate, { exact: true })).toBeVisible();
    await expect(page.getByLabel(m.pinfl)).toBeFocused();
    await page.getByRole("combobox", { name: m.birthDate }).click();
    await page.locator('.dpick__y[data-year="1985"]').click();
    await page.locator(".dpick__d:not(:disabled)").nth(4).click();
    await expect(page.getByRole("combobox", { name: m.birthDate })).toHaveValue(/^05\.\d\d\.1985$/);
    expect(mock.count("POST", /^\/identity\/sessions$/)).toBe(0);
  });

  test("a config that did not load can be asked for again", async ({ page }) => {
    let n = 0;
    await profile(page, { "/identity/config": () => (n++ ? config() : { status: 500, json: { detail: "x" } }) });
    await openForm(page);
    // Another card of the profile may offer its own retry.
    await page.locator(".myid-form").getByRole("button", { name: m.retry }).click();
    await expect(page.getByLabel(m.pinfl)).toBeVisible();
  });

  test("a check started elsewhere (409) is explained and not retried", async ({ page }) => {
    const mock = await profile(page, { "POST /identity/sessions": { status: 409, json: { detail: { code: "myid_session_already_active", message: "active" } } } });
    await openForm(page);
    await fill(page);
    await page.locator(".myid-form button[type=submit]").click();
    await expect(page.locator(".myid-err")).toContainText(m.errors.active);
    expect(mock.count("POST", /^\/identity\/sessions$/)).toBe(1);
  });

  test("the tab's own running check is resumed or cancelled before a new form", async ({ page }) => {
    await bind(page);
    const mock = await profile(page, {
      "POST /identity/sessions/th-1/cancel": { ...SESSION, status: "cancelled", expires_at: future(9) },
    });
    await openForm(page);
    await expect(page.getByLabel(m.pinfl)).toHaveCount(0);
    await expect(page.getByRole("link", { name: m.resume })).toHaveAttribute("href", "/uz/identity/myid");
    await page.getByRole("button", { name: m.cancelActive }).click();
    await expect(page.getByLabel(m.pinfl)).toBeVisible();
    const cancel = mock.calls.find((c) => c.path === "/identity/sessions/th-1/cancel");
    expect(cancel?.body).toEqual({ state: "opaque-state" });
    expect(await page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
  });

  test("the trusted-IP 503 is explained, not retried", async ({ page }) => {
    const mock = await profile(page, { "POST /identity/sessions": { status: 503, json: { detail: { code: "myid_trusted_client_ip_required", message: "x" } } } });
    await openForm(page);
    await fill(page);
    await page.locator(".myid-form button[type=submit]").click();
    await expect(page.locator(".myid-err")).toContainText(m.errors.proxy);
    expect(mock.count("POST", /^\/identity\/sessions$/)).toBe(1);
  });

  test("a DEV verification is labelled as a test, not as the production badge", async ({ page }) => {
    await profile(page, { "/identity/me": [{ provider: "myid", environment: "dev", status: "verified", verified: true, production_verified: false, full_name: "Test Mijoz" }] });
    const card = page.locator('[data-ai-target="profile:identity"]');
    await expect(card.locator(".idv__ok--test")).toContainText(m.sandboxVerified);
    await expect(card.getByText(uz.portal.client.identity.verified, { exact: true })).toHaveCount(0);
  });
});

test.describe("MyID return page", () => {
  test("strips the query, waits for the explicit confirmation, then shows the DEV result", async ({ page }) => {
    await bind(page);
    const mock = await callback(page, "?auth_code=one-time&session_id=p-1", {
      "POST /identity/sessions/th-1/complete": { ...SESSION, status: "verified", verified: true, expires_at: future(9) },
    });
    expect(new URL(page.url()).search).toBe("");
    await expect(page.locator(".myid-page h1")).toHaveText(m.title);
    expect(mock.count("POST", /complete$/)).toBe(0);
    await page.getByRole("button", { name: m.confirm }).click();
    await expect(page.locator(".myid-page h1")).toHaveText(m.sandboxVerified);
    await expect(page.locator(".myid-page__ic--test")).toBeVisible();
    expect(mock.calls.find((c) => c.path.endsWith("/complete"))?.body).toEqual({ state: "opaque-state", code: "one-time" });
    expect(await page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
  });

  test("a substituted session id is rejected without calling the backend", async ({ page }) => {
    await bind(page);
    const mock = await callback(page, "?auth_code=one-time&session_id=other", {});
    await expect(page.locator(".myid-err")).toContainText(m.invalidReturn);
    expect(mock.count("POST", /complete$/)).toBe(0);
    await expect(page.getByRole("button", { name: m.confirm })).toHaveCount(0);
  });

  test("duplicate callback parameters are refused", async ({ page }) => {
    await bind(page);
    const mock = await callback(page, "?auth_code=a&auth_code=b&session_id=p-1", {});
    await expect(page.locator(".myid-err")).toContainText(m.invalidReturn);
    expect(mock.count("POST", /complete$/)).toBe(0);
  });

  test("without a code the user can ask the server to recover the result", async ({ page }) => {
    await bind(page);
    const mock = await callback(page, "", {
      "POST /identity/sessions/th-1/complete": { status: 409, json: { detail: { code: "myid_result_not_ready", message: "x" } } },
    });
    await page.getByRole("button", { name: m.recover }).click();
    await expect(page.locator(".myid-err")).toContainText(m.errors.notReady);
    expect(mock.calls.find((c) => c.path.endsWith("/complete"))?.body).toEqual({ state: "opaque-state", code: "" });
    // Still pending: the button stays for another explicit try.
    await expect(page.getByRole("button", { name: m.recover })).toBeVisible();
  });

  test("a state mismatch drops the binding and offers no second try", async ({ page }) => {
    await bind(page);
    await callback(page, "?auth_code=one-time&session_id=p-1", {
      "POST /identity/sessions/th-1/complete": { status: 403, json: { detail: { code: "myid_state_mismatch", message: "x" } } },
    });
    await page.getByRole("button", { name: m.confirm }).click();
    await expect(page.locator(".myid-err")).toContainText(m.errors.mismatch);
    await expect(page.getByRole("button", { name: m.confirm })).toHaveCount(0);
    expect(await page.evaluate((k) => sessionStorage.getItem(k), KEY)).toBeNull();
  });

  test("a refused result does not offer itself again on the next status read", async ({ page }) => {
    await bind(page);
    await callback(page, "?auth_code=one-time&session_id=p-1", {
      "POST /identity/sessions/th-1/complete": { status: 403, json: { detail: { code: "myid_code_session_mismatch", message: "x" } } },
      "POST /identity/sessions/th-1/cancel": { ...SESSION, status: "cancelled" },
    });
    await page.getByRole("button", { name: m.confirm }).click();
    await expect(page.locator(".myid-page h1")).toHaveText(m.titles.rejected);
    await page.waitForTimeout(5500); // one poll period
    await expect(page.locator(".myid-page button")).toHaveCount(0);
  });

  test("a person linked to another account is told so, and the message stays", async ({ page }) => {
    await bind(page);
    let done = false;
    await callback(page, "?auth_code=one-time&session_id=p-1", {
      "/identity/sessions/th-1": () => ({ ...SESSION, status: done ? "failed" : "pending", expires_at: future(9) }),
      "POST /identity/sessions/th-1/complete": () => ((done = true), { status: 409, json: { detail: { code: "myid_identity_linked_to_other_account", message: "x" } } }),
    });
    await page.getByRole("button", { name: m.confirm }).click();
    await expect(page.locator(".myid-page h1")).toHaveText(m.titles.failed);
    await expect(page.locator(".myid-err")).toContainText(m.errors.identityConflict);
  });

  test("the return continues in the language the check was started in", async ({ page }) => {
    await bind(page, { returnPath: "/ru/portal/client/profile" });
    const mock = await callback(page, "?auth_code=one-time&session_id=p-1", {
      "POST /identity/sessions/th-1/complete": { ...SESSION, status: "verified", verified: true },
    });
    await page.waitForURL(/\/ru\/identity\/myid$/);
    await page.getByRole("button", { name: ru.myid.confirm }).click();
    await expect(page.locator(".myid-page h1")).toHaveText(ru.myid.sandboxVerified);
    expect(mock.calls.find((c) => c.path.endsWith("/complete"))?.body).toEqual({ state: "opaque-state", code: "one-time" });
  });

  test("a check given up in MyID is closed before a new one starts", async ({ page }) => {
    await bind(page);
    const mock = await callback(page, "?reason_code=3&session_id=p-1", {
      "POST /identity/sessions/th-1/cancel": { ...SESSION, status: "cancelled" },
      "/identity/me": [],
      "/identity/config": config(),
      "/clients/me": { id: CLIENT.id, name: CLIENT.name, phone: CLIENT.phone },
    });
    await page.getByRole("button", { name: m.again }).click();
    await page.waitForURL(/portal\/client\/profile/);
    expect(mock.count("POST", /cancel$/)).toBe(1);
    // The binding fixture is written again on every load, so the form shows it as running.
    await expect(page.locator(".myid-form")).toBeVisible();
  });

  test("another account's binding is never used", async ({ page }) => {
    await bind(page, { ownerId: "someone-else" });
    const mock = await callback(page, "?auth_code=one-time&session_id=p-1", {});
    await expect(page.locator(".myid-err")).toContainText(m.invalidReturn);
    expect(mock.calls.some((c) => c.path.startsWith("/identity/sessions/"))).toBe(false);
  });
});
