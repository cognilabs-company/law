import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { ADMIN, mockBackend, signIn } from "./mock";

// Internal legal documents (§12) and document routing (§6) of the 2026-12-21
// web guide, against a mocked backend.
const ver = (revision: number, body: string, over: Record<string, unknown> = {}) => ({ revision, title: "Hamkorlik shartnomasi", body, author: "Dilshod Karimov", author_id: "u-77", created_at: `2026-12-${10 + revision}T09:00:00Z`, status: "draft", ...over });
const LINES = Array.from({ length: 12 }, (_, i) => `${i + 1}-band. Tomonlar majburiyati.`);
const V1 = ver(1, LINES.join("\n"));
const V2 = ver(2, LINES.map((l, i) => (i === 5 ? "6-band. To‘lov 10 kunda amalga oshiriladi." : l)).join("\n"));
const doc = (over: Record<string, unknown> = {}) => ({ ...V2, id: "d-1", kind: "contract", updated_at: "2026-12-12T09:00:00Z", versions: [V2, V1], ...over });
const OFFER = { ...ver(4, "Oferta matni", { title: "Ommaviy oferta", status: "published" }), id: "d-2", kind: "offer", updated_at: "2026-12-01T09:00:00Z", versions: [ver(4, "Oferta matni", { title: "Ommaviy oferta", status: "published" })] };
const ROUTING = {
  items: [
    { id: "r-1", title: "Ariza tayyorlash", kind: "Da’vo arizasi", need: "Qarzni undirish uchun ariza kerak.\nTilxat bor.", created_at: "2026-12-25T07:00:00Z", revision: 0 },
    { id: "r-2", title: "Shikoyat", kind: "", need: "", created_at: "2026-12-25T08:00:00Z", revision: 0 },
  ],
  specialties: ["YTH", "Meros"],
};
const open = async (page: Page, over: Record<string, unknown> = {}) => {
  const mock = await mockBackend(page, await signIn(page, ADMIN, { "/workspace/documents": [doc(), OFFER], ...over }));
  await page.goto("/uz/admin/internal-documents");
  await expect(page.locator('[data-doc="d-1"]')).toBeVisible({ timeout: 30_000 });
  return mock;
};
const puts = (m: Awaited<ReturnType<typeof open>>) => m.calls.filter((c) => c.method === "PUT").map((c) => c.body as Record<string, unknown>);

test("a draft is edited, compared with an older version and sent for review", async ({ page }) => {
  let now = doc();
  const mock = await open(page, {
    "PUT /workspace/documents/d-1": (b: unknown) => {
      const p = b as { title: string; body: string; status: string };
      const v = ver(now.revision + 1, p.body, { title: p.title, status: p.status });
      now = { ...now, ...v, versions: [v, ...now.versions] } as typeof now;
      return now;
    },
  });
  await page.locator('[data-doc="d-1"]').click();
  await page.getByRole("radio", { name: "Solishtirish" }).click();
  await expect(page.locator(".ws-diff ins")).toHaveText("6-band. To‘lov 10 kunda amalga oshiriladi.");
  await expect(page.locator(".ws-diff del")).toHaveText("6-band. Tomonlar majburiyati.");
  await expect(page.locator(".ws-diff__more").first()).toContainText("O‘zgarmagan qatorlar");
  await page.getByRole("radio", { name: "Matn" }).click();
  await page.getByRole("textbox", { name: "Matn", exact: true }).fill("Yangi matn");
  // The draft as readers will see it, before anything is saved.
  await page.getByRole("radio", { name: "Ko‘rib chiqish" }).click();
  await expect(page.locator(".ws-paper")).toContainText("Yangi matn");
  await expect(page.locator(".ws-paper h3")).toHaveText("Hamkorlik shartnomasi");
  await page.getByRole("button", { name: "Tekshiruvga yuborish" }).click();
  await expect(page.locator(".ws-paper")).toHaveText("Yangi matn");
  expect(puts(mock)).toEqual([{ revision: 2, title: "Hamkorlik shartnomasi", body: "Yangi matn", status: "review" }]);
  await page.getByRole("button", { name: "Tasdiqlash", exact: true }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Tasdiqlash", exact: true }).click();
  await expect.poll(() => puts(mock)[1]).toEqual({ revision: 3, title: "Hamkorlik shartnomasi", body: "Yangi matn", status: "published" });
  await expect(page.locator(".ws")).not.toContainText("u-77");
});

test("two people's edits: the newer one is shown beside mine and nothing is lost", async ({ page }) => {
  let list = [doc(), OFFER];
  const newer = ver(3, "Boshqa odam matni", { author: "Nodira" });
  const mock = await open(page, {
    "/workspace/documents": () => list,
    "PUT /workspace/documents/d-1": (b: unknown) => {
      if ((b as { revision: number }).revision === 2) {
        list = [doc({ ...newer, versions: [newer, V2, V1] }), OFFER];
        return { status: 409, json: { detail: "Yangi tahrir mavjud" } };
      }
      return doc({ ...ver(4, (b as { body: string }).body), versions: [] });
    },
  });
  await page.locator('[data-doc="d-1"]').click();
  await page.getByRole("textbox", { name: "Matn", exact: true }).fill("Mening matnim");
  await page.getByRole("button", { name: "Qoralamani saqlash" }).click();
  await expect(page.locator(".wsx-warn")).toContainText("Nodira");
  await expect(page.locator(".ws-diff")).toContainText("Boshqa odam matni");
  await expect(page.locator(".ws-diff")).toContainText("Mening matnim");
  await page.getByRole("button", { name: "O‘z matnim bilan davom etish" }).click();
  await expect(page.getByRole("textbox", { name: "Matn", exact: true })).toHaveValue("Mening matnim");
  // Leaving with unsaved text asks first.
  await page.locator('[data-doc="d-2"]').click();
  await page.getByRole("button", { name: "Qolish" }).click();
  await page.getByRole("button", { name: "Qoralamani saqlash" }).click();
  await expect.poll(() => puts(mock).map((p) => p.revision)).toEqual([2, 3]);
});

test("an old version comes back as a new draft; a published text is read-only", async ({ page }) => {
  const mock = await open(page, { "PUT /workspace/documents/d-1": doc({ ...ver(3, V1.body, { restored_from: 1 }), versions: [ver(3, V1.body, { restored_from: 1 }), V2, V1] }) });
  await page.locator('[data-doc="d-1"]').click();
  await page.getByRole("radio", { name: "Versiyalar: 2" }).click();
  await page.locator(".ws-vers").getByRole("button", { name: "Tiklash" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Tiklash" }).click();
  await expect.poll(() => puts(mock)[0]).toEqual({ revision: 2, title: V1.title, body: V1.body, status: "draft", restore_revision: 1 });
  await page.locator('[data-doc="d-2"]').click();
  await expect(page.locator(".ws-paper")).toHaveText("Oferta matni");
  await expect(page.getByRole("textbox", { name: "Matn", exact: true })).toHaveCount(0);
});

test("a request with no practice area is routed; criminal work goes to advocates only", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/document-routing": ROUTING,
    "PUT /workspace/document-routing/r-1": { id: "r-1", eligible: 4, routing: { procedural: true } },
    "PUT /workspace/document-routing/r-2": { status: 409, json: { detail: "Ariza o‘zgargan" } },
  }));
  await page.goto("/uz/admin/document-routing");
  const one = page.locator('[data-request="r-1"]');
  await expect(one).toContainText("Tilxat bor", { timeout: 30_000 });
  await expect(one.getByRole("button", { name: "Yo‘naltirish" })).toBeDisabled();
  await one.locator("[aria-haspopup=listbox]").first().click();
  await page.getByRole("option", { name: "Jinoyat ishlari" }).click();
  await expect(one.getByRole("checkbox")).toBeChecked();
  await expect(one.getByRole("checkbox")).toBeDisabled();
  await one.getByRole("button", { name: "Yo‘naltirish" }).click();
  await expect(one).toHaveCount(0);
  await expect(page.locator(".ntf__t").filter({ hasText: "Mos advokatlar: 4" })).toBeVisible();
  expect(puts(mock)[0]).toEqual({ direction: "criminal", specialty: "", procedural: true, revision: 0 });
  const two = page.locator('[data-request="r-2"]');
  await two.locator("[aria-haspopup=listbox]").first().click();
  await page.getByRole("option", { name: "Fuqarolik ishlari" }).click();
  await two.getByRole("button", { name: "Yo‘naltirish" }).click();
  await expect(two.getByRole("alert")).toContainText("boshqa xodim");
});

test("a text is copied, downloaded, printed and taken from a file; nothing is saved by itself", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Every frame counts its own print calls here: a real dialog would stop the page.
  await page.addInitScript(() => { window.print = () => { (window.top as unknown as { printed?: string }).printed = document.body.innerText; }; });
  const mock = await open(page);
  await page.locator('[data-doc="d-1"]').click();
  const desk = page.locator(".ws-desk__doc");
  await desk.getByRole("button", { name: "Nusxalash" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(V2.body);
  const saving = page.waitForEvent("download");
  await desk.getByRole("button", { name: "Yuklab olish" }).click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe("hamkorlik-shartnomasi.txt");
  expect(await readFile(await file.path(), "utf8")).toBe(`Hamkorlik shartnomasi\n\n${V2.body}\n`);
  await desk.getByRole("button", { name: "Chop etish" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: string }).printed ?? "")).toContain("6-band. To‘lov 10 kunda");
  const field = page.getByRole("textbox", { name: "Matn", exact: true });
  const pick = desk.locator('input[type="file"]');
  await pick.setInputFiles({ name: "rasm.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(page.locator(".ntf__t", { hasText: "Faqat .txt yoki .md fayl tanlang." })).toBeVisible();
  await pick.setInputFiles({ name: "yangi.txt", mimeType: "text/plain", buffer: Buffer.from("\uFEFFBirinchi qator\r\nIkkinchi qator\r\n") });
  await page.locator(".amodal__c, [role=alertdialog]").getByRole("button", { name: "Almashtirish" }).click();
  await expect(field).toHaveValue("Birinchi qator\nIkkinchi qator");
  if (process.env.LAW_SHOTS) await page.screenshot({ path: `${process.env.LAW_SHOTS}/hujjat-asboblari.png` });
  expect(puts(mock)).toEqual([]);
  // A published text can be taken away but not replaced.
  await page.locator('[data-doc="d-2"]').click();
  await page.getByRole("button", { name: "Saqlamay chiqish" }).click();
  await expect(desk.getByRole("button", { name: "Nusxalash" })).toBeVisible();
  await expect(desk.getByRole("button", { name: "Fayldan olish" })).toHaveCount(0);
});
