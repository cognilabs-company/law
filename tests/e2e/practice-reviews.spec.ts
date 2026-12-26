import { expect, test } from "@playwright/test";
import { ADMIN, mockBackend, signIn } from "./mock";

// 2026-12-21 web guide §3: staff with lawyers.verify approve or reject each
// practice area a professional chose (GET/PUT /workspace/practice/reviews).
// Ordinary orders and SOS reach a professional only for approved areas, so
// without this page no newly registered advocate receives work.

const pendingOne = () => ({ user_id: "u-a1", name: "Sardor Misolov", role: "advokat", directions: ["criminal", "civil"], approved: [], rejected: [], specialties: ["YTH"], sos: true, on_duty: true, active: false, revision: 2 });
const decided = { user_id: "u-a2", name: "Javlonbek Ergashev", role: "advokat", directions: ["criminal"], approved: ["criminal"], rejected: [], specialties: [], sos: false, on_duty: true, active: true, revision: 9 };

test("staff decide every chosen area; the decision goes with its revision", async ({ page }) => {
  const sent: unknown[] = [];
  let list: Record<string, unknown>[] = [pendingOne(), decided];
  await mockBackend(
    page,
    await signIn(page, ADMIN, {
      "/workspace/practice/reviews": () => list,
      "PUT /workspace/practice/reviews/u-a1": (b: unknown) => {
        sent.push(b);
        const body = b as { approved: string[]; rejected: string[] };
        list = [{ ...pendingOne(), approved: body.approved, rejected: body.rejected, revision: 3 }, decided];
        return list[0];
      },
    }),
  );
  await page.goto("/uz/admin/practice-reviews");
  const cards = page.locator(".wsx-prv");
  // "Waiting for review" first: the fully decided profile is not in it.
  await expect(cards).toHaveCount(1);
  const card = cards.filter({ hasText: "Sardor Misolov" });
  const save = card.getByRole("button", { name: "Qarorni saqlash" });
  await expect(save).toBeDisabled();

  // One area decided is not enough.
  await card.locator('[data-direction="criminal"]').getByRole("radio", { name: "Tasdiqlash" }).click();
  await save.click();
  await expect(card.getByRole("alert")).toContainText("Har bir toifa bo‘yicha qaror bering");
  expect(sent).toHaveLength(0);

  await card.locator('[data-direction="civil"]').getByRole("radio", { name: "Rad etish" }).click();
  await save.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ approved: ["criminal"], rejected: ["civil"], revision: 2 });
  // Decided: it leaves the waiting list.
  await expect(page.locator(".wsx-prv")).toHaveCount(0);
  await page.getByRole("tab", { name: /Hammasi/ }).click();
  await expect(page.locator(".wsx-prv")).toHaveCount(2);
});

test("an unverified licence is said on the card, and stays after the list is read again", async ({ page }) => {
  // The 409 also brings a newer record: the card stays, with what was said.
  let revision = 2;
  await mockBackend(
    page,
    await signIn(page, ADMIN, {
      "/workspace/practice/reviews": () => [{ ...pendingOne(), revision: revision++ }],
      "PUT /workspace/practice/reviews/u-a1": { status: 409, json: { detail: "Avval profil va litsenziyani tekshiring" } },
    }),
  );
  await page.goto("/uz/admin/practice-reviews");
  const card = page.locator(".wsx-prv").first();
  await card.getByRole("button", { name: "Hammasini tasdiqlash" }).click();
  await card.getByRole("button", { name: "Qarorni saqlash" }).click();
  await expect(card.getByRole("alert")).toContainText("Avval profil va litsenziyani tasdiqlang");
  await expect(card.getByRole("button", { name: "Qarorni saqlash" })).toBeDisabled();
  await expect(card.getByRole("alert")).toBeVisible();
});

test("the card names the specialties, the last decision and the licence with its dates", async ({ page }) => {
  const record = { id: "lic-1", status: "approved", version: 1, holder_name: "Ergashev Javlonbek", certificate_number: "AA-1024", license_number: "TK-77", issuing_authority: "Adliya vazirligi", advocate_status_started_at: "2019-05-14", submitted_at: "2026-09-01T08:00:00+00:00", seller_user_id: "u-a2", seller: { id: "u-a2", name: "Javlonbek Ergashev", role: "advokat" } };
  await mockBackend(
    page,
    await signIn(page, ADMIN, {
      "/workspace/practice/reviews": [{ ...decided, specialties: ["Ko‘chmas mulk"], reviewer: "u-someone", reviewed_at: "2026-12-20T09:30:00+00:00" }],
      "/call-center/marketplace/advocate-licenses": { items: [record], total: 1, count: 1, limit: 200, offset: 0, has_more: false },
      "/call-center/marketplace/advocate-licenses/lic-1": {
        record,
        practice: { seller_user_id: "u-a2", verification_status: "approved", verified_at: "2026-09-02T08:00:00+00:00" },
        evidence: { id: "ev-1", file_name: "guvohnoma.pdf", mime_type: "application/pdf", size: 1000, download_url: "/marketplace/advocate-license/evidence/ev-1/download" },
        mismatched_fields: [{ field: "license_number", submitted_value: "TK-77", extracted_value: "TK-71", matches: false }],
        history: [],
        reviews: [],
        diff: [],
      },
    }),
  );
  await page.goto("/ru/admin/practice-reviews");
  await page.getByRole("tab", { name: /Все/ }).click();
  // The tab is in the address: Back and a reload return to it.
  await expect(page).toHaveURL(/tab=all/);
  await page.reload();
  const card = page.locator(".wsx-prv").first();
  await expect(card).toContainText("Недвижимость");
  await expect(card).toContainText("Последнее решение");
  await expect(card).not.toContainText("u-someone");
  await card.getByRole("button", { name: "Лицензия и удостоверение" }).click();
  await expect(card).toContainText("AA-1024");
  await expect(card).toContainText("Действует до");
  await expect(card).toContainText("2027");
  await expect(card.getByRole("button", { name: "Скачать документ" })).toBeVisible();
});
