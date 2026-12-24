import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn } from "./mock";

// Filling a document: the part of it an answer goes into stays in view while
// the client types, at every width, above a phone's keyboard too.
const names = Array.from({ length: 24 }, (_, i) => `answer_${i + 1}`);
const fields = names.map((name, i) => ({ name, label: `Savol ${i + 1}`, type: i === 20 ? "textarea" : "text", required: true }));
const text = names.map((n, i) => `${i + 1}-band. Shartnoma taraflari quyidagi shartni kelishib oldilar va uni bajarishni o'z zimmasiga oladilar: {{${n}}}.\n\n`).join("");
const req = { id: "dr-1", template_id: "t-1", title: "Ijara shartnomasi", document_type: "contract", status: "draft", price: 0, currency: "UZS", questionnaire: fields, answers: {} };

async function openForm(page: Page) {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), CLIENT.id);
  await mockBackend(page, await signIn(page, CLIENT, {
    "/services/svc-9/document-template": { id: "t-1", title: req.title, template_text: text, price: 0, fields },
    "/services/svc-9/document-fields": { service_id: "svc-9", template_id: "t-1", title: req.title, fields, field_count: fields.length },
    "/document-requests": { items: [] },
    "POST /services/svc-9/document-requests": req,
    "/document-requests/dr-1": req,
  }));
  await page.goto("/uz/portal/client/services/document/svc-9");
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.getByRole("button", { name: "Davom etish" }).click();
  await expect(page.locator(".dfrow").first()).toBeVisible();
}
const input = (page: Page, i: number) => page.locator(".dfrow").nth(i).locator("input,textarea").first();
// Both the words in the document and the box they are typed into are seen.
async function seen(page: Page, i: number, words: string) {
  const spot = page.locator(".docpaper__sheet").getByText(words, { exact: true }).first();
  await expect(async () => {
    const [s, box, f] = await Promise.all([spot.boundingBox(), page.locator(".docpaper__scroll").boundingBox(), input(page, i).boundingBox()]);
    const floor = await page.evaluate(() => (window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : innerHeight));
    expect(s && box && f).toBeTruthy();
    if (!s || !box || !f) return;
    expect(s.y).toBeGreaterThanOrEqual(box.y);
    expect(s.y + s.height).toBeLessThanOrEqual(box.y + box.height + 1);
    expect(s.y + s.height).toBeLessThanOrEqual(floor);
    expect(f.y + f.height).toBeLessThanOrEqual(floor);
    expect(f.y).toBeGreaterThanOrEqual(0);
  }).toPass({ timeout: 15_000 });
}

for (const [width, height] of [[1470, 745], [1147, 534], [1024, 700], [820, 1100], [844, 390], [390, 780], [320, 568]])
  test(`the part being filled is in view at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openForm(page);
    for (const i of [2, 11, 23]) {
      await input(page, i).click();
      await input(page, i).fill(`Javob raqami ${i}`);
      await seen(page, i, `Javob raqami ${i}`);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

test("above a phone's keyboard the line and its question are seen together", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  // No browser under test opens a keyboard: its effect on the visual viewport is played.
  await page.addInitScript(() => {
    const vv = new EventTarget() as EventTarget & Record<string, number>;
    Object.assign(vv, { height: 780, width: 390, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: vv });
    (window as unknown as { keyboard: (px: number) => void }).keyboard = (px) => {
      vv.height = 780 - px;
      vv.dispatchEvent(new Event("resize"));
    };
  });
  await openForm(page);
  await input(page, 15).click();
  await page.evaluate(() => (window as unknown as { keyboard: (px: number) => void }).keyboard(336));
  await input(page, 15).fill("Klaviatura ustida");
  await seen(page, 15, "Klaviatura ustida");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.evaluate(() => (window as unknown as { keyboard: (px: number) => void }).keyboard(0));
  await expect(page.getByRole("tab", { name: "Hujjat", exact: true })).toBeVisible();
  // The whole page is still one tap away.
  await page.getByRole("tab", { name: "Hujjat", exact: true }).click();
  await expect(page.locator(".docfill__list")).toBeHidden();
  await expect(page.locator(".docpaper__scroll")).toBeInViewport({ ratio: 0.9 });
});
