import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { mocksFor } from "./design1920/data";
import { registrationDocs, toMethod } from "./registration-docs";
import uz from "../../messages/uz.json";

// The six design tasks of 29 December 2026. Mocked backend only.
test.use({ colorScheme: "light", locale: "uz-UZ" });

const go = (page: Page) => page.getByRole("button", { name: "Davom etish", exact: true });
const back = (page: Page) => page.getByRole("button", { name: "Orqaga" });

test.describe("sign-up, one question at a time", () => {
  const starts: Record<string, unknown>[] = [];
  test.beforeEach(async ({ page }) => {
    starts.length = 0;
    await mockBackend(page, {
      "/auth/register/consents": registrationDocs,
      "POST /auth/register/start": (b: unknown) => (starts.push(b as Record<string, unknown>), { verification_id: "v-1", expires_at: new Date(Date.now() + 300_000).toISOString(), delivery_method: (b as { otp_delivery_method: string }).otp_delivery_method }),
    });
    await page.goto("/uz/register");
  });
  async function form(page: Page) {
    await page.getByRole("button", { name: /Mijoz/ }).first().click();
    const f = page.locator(".rf__step input:visible");
    await f.nth(0).fill("Dilnoza");
    await f.nth(1).fill("Karimova");
    await page.locator(".rf__step .dsel__btn").first().click();
    await page.getByRole("option").nth(1).click();
    await page.locator('input[type="password"]').fill("Parol12345");
    for (const i of [0, 1]) await page.locator(".rcons .cbx__row").nth(i).click();
  }

  test("role, form, phone, way, code; Back keeps every answer", async ({ page }) => {
    // Nothing but the role is asked first.
    await expect(page.locator(".rf__step input:visible")).toHaveCount(0);
    await expect(page.locator(".rfx-track li")).toHaveCount(5);
    await form(page);
    await go(page).click();
    // The phone step waits for its number: one press opens it and no more.
    const phone = page.locator('input[type="tel"]');
    await expect(phone).toBeVisible();
    await expect(phone).toHaveValue("");
    await expect(page.locator(".rf__missing")).toHaveCount(0);
    await phone.fill("901112233");
    await go(page).click();
    await expect(page.locator(".rfx-ways")).toBeVisible();
    await back(page).click();
    await expect(phone).toHaveValue(/90 ?111 ?22 ?33/);
    await back(page).click();
    await expect(page.locator('input[type="password"]')).toHaveValue("Parol12345");
    for (const i of [0, 1]) await expect(page.locator(".rcons").getByRole("checkbox").nth(i)).toBeChecked();
    await toMethod(page);
    await page.locator(".rfx-ways label", { hasText: "Telegram" }).click();
    expect(starts).toHaveLength(0);
    await page.getByRole("button", { name: "Kod olish" }).click();
    await expect(page.locator(".otp__box").first()).toBeVisible();
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ role: "client", phone: "+998901112233", consent_accepted: true });
    expect(starts[0].otp_delivery_method).not.toBe("sms");
  });

  test("a reload opens the step that was left, without the password", async ({ page }) => {
    await form(page);
    await go(page).click();
    await page.locator('input[type="tel"]').fill("901112233");
    await page.reload();
    await expect(page.locator(".rfx-track")).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("Parol12345");
    // The password and the ticks are asked again; the rest is still there.
    await expect(page.locator('input[type="password"]')).toHaveValue("");
    await expect(page.locator(".rf__step input:visible").first()).toHaveValue("Dilnoza");
  });
});

// Three small pages; pdf.js rebuilds the table of a file that has none.
const PDF = (() => {
  const page = (n: number) => `${3 + n} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 420]/Contents ${6 + n} 0 R/Resources<</Font<</F 10 0 R>>>>>>endobj\n`;
  const text = (n: number) => { const s = `BT /F 24 Tf 60 300 Td (Sahifa ${n + 1}) Tj ET`; return `${6 + n} 0 obj<</Length ${s.length}>>stream\n${s}\nendstream endobj\n`; };
  return Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R 5 0 R]/Count 3>>endobj\n${[0, 1, 2].map(page).join("")}${[0, 1, 2].map(text).join("")}10 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 11>>\n%%EOF`);
})();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");

test("files of a request: what is taken is said, a wrong kind is refused, and Ko'rish opens the viewer", async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), CLIENT.id);
  await mockBackend(page, await signIn(page, CLIENT, {} as Routes));
  await page.goto("/uz/portal/client/services/documents");
  await page.locator('[data-ai-id="documents.create.open"]').click();
  await page.locator('[data-ai-id="documents.create.option.scratch"]').click();
  const rules = page.locator(".frules");
  await expect(rules).toContainText("25 MB");
  await expect(rules).toContainText("PDF");
  const input = page.locator('.docpick__row--vp input[type="file"]');
  await expect(input).toHaveAttribute("accept", /\.pdf.*\.docx.*\.jpg.*\.zip/);
  // The two buttons are a pair: one height.
  const [a, b] = [await page.locator(".docpick__add").boundingBox(), await page.locator(".docpick__row--vp .vpill__btn").boundingBox().catch(() => null)];
  if (b) expect(Math.abs(a!.height - b.height)).toBeLessThanOrEqual(1);
  await input.setInputFiles({ name: "dastur.exe", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(page.getByText("«dastur.exe» turidagi fayl qabul qilinmaydi", { exact: false })).toBeVisible();
  await expect(page.locator(".dprev")).toHaveCount(0);
  await input.setInputFiles([{ name: "shartnoma.pdf", mimeType: "application/pdf", buffer: PDF }, { name: "rasm.png", mimeType: "image/png", buffer: PNG }, { name: "arxiv.zip", mimeType: "application/zip", buffer: Buffer.from("PK") }]);
  const see = (n: number) => page.locator(".doclist__i").nth(n).getByRole("button", { name: new RegExp(uz.portal.client.newDoc.previewShow) });
  const v = page.locator(".fv__c");
  await see(0).click();
  await expect(v).toHaveAttribute("data-kind", "pdf", { timeout: 20_000 });
  await expect(v.locator("[data-page]")).toHaveCount(3);
  await expect(v).toContainText("Sahifa 1");
  const w = async () => (await v.locator("[data-page]").first().boundingBox())!.width;
  const w0 = await w();
  await v.getByRole("button", { name: uz.fileView.in }).click();
  await expect.poll(w).toBeGreaterThan(w0);
  await v.getByRole("button", { name: uz.fileView.out }).click();
  await v.getByRole("button", { name: uz.fileView.next }).click();
  await expect(v.locator(".fv__rail [aria-current]")).toHaveAttribute("aria-label", /2/);
  const dl = page.waitForEvent("download");
  await v.locator(".fv__b--save").click();
  expect((await dl).suggestedFilename()).toBe("shartnoma.pdf");
  await page.keyboard.press("Escape");
  await expect(v).toHaveCount(0);
  await expect(see(0)).toBeFocused();
  await see(1).click();
  await expect(v).toHaveAttribute("data-kind", "image");
  await page.keyboard.press("Escape");
  await see(2).click();
  await expect(v).toContainText(uz.fileView.none);
  // Back closes the viewer, not the page under it.
  await page.goBack();
  await expect(v).toHaveCount(0);
  await expect(rules).toBeVisible();
});

test("profile: the sections stand beside the page and answer to the arrow keys; on a phone they are above it", async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), CLIENT_M.id);
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBackend(page, await signIn(page, CLIENT_M, { ...mocksFor("client"), "/clients/me": { id: CLIENT_M.id, name: CLIENT_M.name, phone: CLIENT_M.phone } }));
  await page.goto("/uz/portal/client/profile");
  const list = page.getByRole("tablist", { name: uz.portal.client.profile.tabsLabel });
  const panel = page.locator(".utabs__panel:not([hidden])");
  await expect(list.getByRole("tab")).toHaveCount(5);
  let [l, p] = [(await list.boundingBox())!, (await panel.boundingBox())!];
  expect(l.x + l.width).toBeLessThan(p.x);
  await list.getByRole("tab").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/tab=payments/);
  await page.setViewportSize({ width: 360, height: 780 });
  await expect.poll(async () => ((l = (await list.boundingBox())!), (p = (await panel.boundingBox())!), l.y + l.height <= p.y)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

for (const [who, path] of [[ADVOCATE_S, "advocate/notifications"], [CLIENT_M, "client/notifications"], [CLIENT_M, "client/works"], [CLIENT_M, "client/documents"], [ADVOCATE_S, "advocate/support"]] as const) {
  test(`filters are one height: ${path}`, async ({ page }) => {
    await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockBackend(page, await signIn(page, who, mocksFor(who === CLIENT_M ? "client" : "advocate")));
    await page.goto(`/uz/portal/${path}`);
    const search = page.locator(".uf-card .uf-search input").first();
    await expect(search).toBeVisible({ timeout: 20_000 });
    const hs = await page.locator(".uf").first().evaluate((uf) =>
      [...uf.querySelectorAll<HTMLElement>(".uf-card .uf-search input,.uf-card .uf-fld:not(.uf-fld--search)")].map((e) => {
        // A field with its own frame, or the button that is the field.
        const own = parseFloat(getComputedStyle(e).borderTopWidth) > 0 || e.tagName === "INPUT";
        return Math.round((own ? e : e.querySelector<HTMLElement>(".dsel__btn,.mpick__btn") ?? e).getBoundingClientRect().height);
      }),
    );
    expect(new Set(hs.map((h) => (h >= 45 && h <= 47 ? 46 : h)))).toEqual(new Set([46]));
  });
}
