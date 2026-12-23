import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Mock, type Routes, type Who } from "./mock";
import { mocksFor } from "./design1920/data";
import { ADVOCATE_S, LAWYER } from "./design1920/shots";
import { statsRoute } from "./design1920/sellerStats";

// «Natijalarim» on the advocate's and the lawyer's dashboard
// (SELLER_STATS_NATIJALARIM_2026-12-02.md, GET /marketplace/me/stats).
// The backend is mocked; nothing is written.

async function open(page: Page, who: Who, role: "advocate" | "lawyer", extra: Routes): Promise<Mock> {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  const routes = await signIn(page, who, { ...mocksFor(role), ...extra });
  const mock = await mockBackend(page, routes);
  await page.goto(`/uz/portal/${role}`);
  await expect(page.locator(".lxs-grid--money")).toBeVisible();
  return mock;
}

const statsCalls = (mock: Mock) => mock.calls.filter((c) => c.method === "GET" && c.path === "/marketplace/me/stats");

test("the advocate sees six results with weekly bars, and can widen the period", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, "advocate", { "/marketplace/me/stats": statsRoute("busy") });
  const box = page.locator(".lxs-res");
  await expect(box.getByRole("heading", { name: "Natijalarim" })).toBeVisible();
  await expect(box.locator(".lxs-res__tile")).toHaveCount(6);
  await expect(box.locator(".lxs-res__tile--clients .lxs-res__v")).toHaveText("94");
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__v")).toHaveText("131");
  await expect(box.locator(".lxs-res__tile--completed .lxs-res__v")).toHaveText("104");
  // Net income, after commission and the provider fee, as the backend sent it.
  await expect(box.locator(".lxs-res__tile--income .lxs-res__v")).toHaveText("29,5 mln so'm");
  await expect(box.locator(".lxs-res__tile--income")).toHaveAttribute("title", /29\s484\s000 so'm.*36\s400\s000 so'm/);
  await expect(box.locator(".lxs-res__tile--response .lxs-res__v")).toHaveText("9 daq");
  await expect(box.locator(".lxs-res__tile--views .lxs-res__v")).toHaveText("46");
  // The period's own sums come from the weeks: 8 weeks of the mock.
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__note")).toHaveText("8 haftada: +48");
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__bar")).toHaveCount(8);
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__bar").last()).toHaveClass(/is-now/);
  // A week with no answers is a gap in the response bars, not a zero.
  await expect(box.locator(".lxs-res__tile--response .lxs-res__bar.is-gap")).toHaveCount(1);
  expect(statsCalls(mock).length).toBeGreaterThan(0);

  await box.getByRole("button", { name: "26 hafta" }).click();
  await expect(box.getByRole("button", { name: "26 hafta" })).toHaveAttribute("aria-pressed", "true");
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__bar")).toHaveCount(26);
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__note")).toHaveText("26 haftada: +113");
  expect(mock.refused).toEqual([]);
});

test("the request carries the chosen weeks", async ({ page }) => {
  const asked: string[] = [];
  await open(page, ADVOCATE_S, "advocate", {
    "/marketplace/me/stats": (body: unknown, url: URL) => {
      asked.push(url.searchParams.get("weeks") ?? "");
      return (statsRoute("busy") as (b: unknown, u: URL) => unknown)(body, url);
    },
  });
  await expect(page.locator(".lxs-res__tile")).toHaveCount(6);
  await page.locator(".lxs-res").getByRole("button", { name: "12 hafta" }).click();
  await expect(page.locator(".lxs-res__tile--orders .lxs-res__bar")).toHaveCount(12);
  expect(asked).toContain("8");
  expect(asked).toContain("12");
});

test("a new lawyer sees real zeros, a dash for response time and the reason", async ({ page }) => {
  await open(page, LAWYER, "lawyer", { "/marketplace/me/stats": statsRoute("new") });
  const box = page.locator(".lxs-res");
  await expect(box.locator(".lxs-res__empty")).toContainText("Hali natija yo'q");
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__v")).toHaveText("0");
  await expect(box.locator(".lxs-res__tile--orders .lxs-res__note")).toHaveText("8 haftada: 0");
  await expect(box.locator(".lxs-res__tile--response .lxs-res__v")).toHaveText("—");
  await expect(box.locator(".lxs-res__tile--response .lxs-res__note")).toHaveText("Shu hafta javob bo'lmagan");
  await expect(box.locator(".lxs-res__tile--response .lxs-res__bar.is-gap")).toHaveCount(8);
  await expect(box.locator(".lxs-res__tile--views .lxs-res__v")).toHaveText("3");
  await expect(box.locator(".lxs-res__foot")).toContainText("2-dekabrdan");
});

test("an older backend without the route: no block, the rest of the dashboard stays", async ({ page }) => {
  // No /marketplace/me/stats route: the mock answers 404 Not Found.
  await open(page, ADVOCATE_S, "advocate", {});
  await expect(page.locator(".lxs-payouts")).toBeVisible();
  await expect(page.locator(".lxs-res")).toHaveCount(0);
});

test("a failed load offers a retry that brings the results", async ({ page }) => {
  let fail = true;
  await open(page, ADVOCATE_S, "advocate", {
    "/marketplace/me/stats": (body: unknown, url: URL) =>
      fail ? { status: 500, json: { detail: "boom" } } : (statsRoute("busy") as (b: unknown, u: URL) => unknown)(body, url),
  });
  const box = page.locator(".lxs-res");
  await expect(box.getByText("Natijalarni yuklab bo'lmadi")).toBeVisible();
  fail = false;
  await box.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(box.locator(".lxs-res__tile")).toHaveCount(6);
});

test("an account the backend has not verified yet is told why", async ({ page }) => {
  await open(page, ADVOCATE_S, "advocate", { "/marketplace/me/stats": { status: 403, json: { detail: { code: "seller_limited_access" } } } });
  const box = page.locator(".lxs-res");
  await expect(box.getByText("Natijalar hisobingiz tasdiqlangandan keyin ko'rinadi.")).toBeVisible();
  await expect(box.locator(".lxs-res__seg")).toHaveCount(0);
});

test("ru and en read in their own words", async ({ page }) => {
  await open(page, ADVOCATE_S, "advocate", { "/marketplace/me/stats": statsRoute("busy") });
  await page.goto("/ru/portal/advocate");
  await expect(page.locator(".lxs-res").getByRole("heading", { name: "Мои результаты" })).toBeVisible();
  await expect(page.locator(".lxs-res__tile--income .lxs-res__v")).toHaveText("29,5 млн сум");
  await expect(page.locator(".lxs-res__tile--orders .lxs-res__note")).toHaveText("За 8 нед.: +48");
  await page.goto("/en/portal/advocate");
  await expect(page.locator(".lxs-res").getByRole("heading", { name: "My results" })).toBeVisible();
  await expect(page.locator(".lxs-res__tile--income .lxs-res__v")).toHaveText("29.5 mln UZS");
  await expect(page.locator(".lxs-res__tile--orders .lxs-res__note")).toHaveText("Last 8 weeks: +48");
});
