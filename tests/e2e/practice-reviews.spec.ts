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

test("a changed profile or an unverified licence is said in the backend's words", async ({ page }) => {
  await mockBackend(
    page,
    await signIn(page, ADMIN, {
      "/workspace/practice/reviews": [pendingOne()],
      "PUT /workspace/practice/reviews/u-a1": { status: 409, json: { detail: "Avval profil va litsenziyani tekshiring" } },
    }),
  );
  await page.goto("/uz/admin/practice-reviews");
  const card = page.locator(".wsx-prv").first();
  await card.getByRole("button", { name: "Hammasini tasdiqlash" }).click();
  await card.getByRole("button", { name: "Qarorni saqlash" }).click();
  await expect(card.getByRole("alert")).toContainText("Avval profil va litsenziyani tekshiring");
});
