import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Routes, type Who } from "./mock";
import { URGENT_CATALOG } from "./design1920/data";

// TezkorHimoya_Web_SOS_Tariflar_2026-12-28.md, the tariff half: four plans by
// role, five terms, every amount the backend's, limits and refusals in words.
const TERMS = ["monthly", "three_month", "six_month", "yearly", "prepaid_yearly"] as const;
const IDS = { monthly: "monthly", three_month: "three-month", six_month: "six-month", yearly: "yearly", prepaid_yearly: "prepaid-yearly" };
const plan = (slug: string, name: string, order: number, roles: string[], p: number[], gift: boolean, contract: Record<string, unknown>[] = []) => ({
  id: `id-${slug}`, slug, title: name, name: { uz: name, ru: name, en: name }, features: { uz: [`${name} imkoniyati`] }, sort_order: order, target_roles: roles, is_active: true, billing_type: "subscription",
  monthly_price: p[0], three_month_price: p[1], six_month_price: p[2], yearly_price: p[3], prepaid_yearly_price: p[4],
  allowed_billing_periods: TERMS, is_giftable: gift, allowed_gift_durations: gift ? [1, 3, 6, 12] : [], entitlement_contract: contract,
});
const limited = (key: string, limit: number, unit: string) => ({ feature_key: key, mode: "limited", limit, reset_period: "rolling_30_days", unit });
// The premium plans first and out of order: the page must not go by place.
const PLANS = [
  plan("shaxsiy-advokat-premium", "Shaxsiy advokat — Premium", 2, ["client"], [350000, 1000000, 2000000, 3780000, 3360000], true, [limited("ai_documents", 5, "use"), { feature_key: "ai_consultation", mode: "unlimited", limit: null, reset_period: "rolling_30_days", unit: "use" }]),
  plan("tezkor-himoya-ai-pro", "YuridikAI Agent", 4, ["advokat", "yurist"], [99000, 294000, 576180, 1069200, 950400], false),
  plan("shaxsiy-advokat-standard", "Shaxsiy advokat — Standard", 1, ["client"], [200000, 590000, 1160000, 2160000, 1920000], true, [limited("ai_consultation", 5, "use"), limited("service_discount_percent", 20, "percent")]),
  plan("tezkor-himoya-ai-lite", "YuridikAI", 3, ["advokat", "yurist"], [49000, 145000, 285180, 529200, 470400], false),
];
const MONTHS = [1, 3, 6, 12, 12];
const quote = (_b: unknown, url: URL) => {
  const p = PLANS.find((x) => url.pathname.includes(`/${x.id}/`))!;
  const term = (url.searchParams.get("billing_period") ?? "monthly") as (typeof TERMS)[number];
  const amount = p[`${term}_price`];
  return { plan_id: p.id, billing_period: term, months: MONTHS[TERMS.indexOf(term)], base_amount: amount, discount_amount: 0, amount, currency: "UZS", campaign: null };
};
const LAWYER: Who = { ...ADVOCATE, id: "u-law", name: "Test Yurist", role: "lawyer", backendRole: "yurist" };
const base: Routes = { "/subscription-plans": PLANS, "/subscription-plans/[^/]+/quote": quote };
const open = async (page: Page, who: Who, routes: Routes, path: string) => {
  const mock = await mockBackend(page, await signIn(page, who, { ...base, ...routes }));
  await page.goto(path);
  return mock;
};
const digits = (s: string) => s.replace(/[^\d]/g, "");
const card = (page: Page, slug: string) => page.locator(`[data-ai-id="pricing.plan.${slug}"]`);
const term = (page: Page, t: (typeof TERMS)[number]) => page.locator(`[data-ai-id="pricing.billing.${IDS[t]}"]`);

for (const [who, path, mine] of [
  [CLIENT, "/uz/portal/client/subscription", ["shaxsiy-advokat-standard", "shaxsiy-advokat-premium"]],
  [ADVOCATE, "/uz/portal/advocate/subscription", ["tezkor-himoya-ai-lite", "tezkor-himoya-ai-pro"]],
  [LAWYER, "/uz/portal/lawyer/subscription", ["tezkor-himoya-ai-lite", "tezkor-himoya-ai-pro"]],
] as const) {
  test(`${who.role}: its own two plans, each at the backend's price in all five terms`, async ({ page }) => {
    await open(page, who, {}, path);
    const grid = page.locator('[data-ai-id="pricing.ai-plans"]');
    await expect(grid.locator(".splan")).toHaveCount(2, { timeout: 30_000 });
    await expect(page.locator('[data-ai-id="pricing.billing"]').getByRole("button")).toHaveCount(5);
    for (const t of TERMS) {
      await term(page, t).click();
      await expect(term(page, t)).toHaveAttribute("aria-pressed", "true");
      for (const slug of mine) {
        const want = String(PLANS.find((p) => p.slug === slug)![`${t}_price`]);
        await expect.poll(async () => digits(await card(page, slug).locator(".splan__price b").innerText())).toBe(want);
      }
    }
  });
}

test("three months: the quote's amount is what is confirmed, and no price or months are sent", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  const mock = await open(page, CLIENT, {
    "/payments/providers": { items: [{ provider: "click", enabled: true }] },
    "POST /subscription-plans/[^/]+/purchase": (b: unknown) => (bodies.push(b as Record<string, unknown>), { status: 403, json: { detail: "Bu paket rolingiz uchun ochilmagan" } }),
  }, "/uz/portal/client/subscription");
  await term(page, "three_month").click();
  await card(page, "shaxsiy-advokat-standard").getByRole("button").last().click();
  await expect(page.locator(".pterms__now")).toContainText(/590\s000/);
  await expect(page.locator(".pterms__sum")).toContainText("3 oy");
  await page.locator('[data-ai-id="pricing.checkout-review.pay"]').click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toEqual({ billing_period: "three_month", provider: "click", currency: "UZS", auto_renew: false });
  // Refused for the role: said in words, back at the plans.
  await expect(page.getByText("Bu tarif sizning rolingiz uchun emas", { exact: false }).first()).toBeVisible();
  expect(mock.count("POST", /^\/payments$/)).toBe(0);
});

test("a lost answer reads the payments and never buys twice", async ({ page }) => {
  let bought = 0;
  await open(page, CLIENT, {
    "/payments": () => ({ items: bought ? [{ id: "pay-new", kind: "subscription_plan", status: "pending", amount: 200000, currency: "UZS", created_at: new Date().toISOString() }] : [] }),
    "POST /subscription-plans/[^/]+/purchase": () => (bought++, { status: 504, json: { detail: "Gateway Timeout" } }),
  }, "/uz/portal/client/subscription");
  await card(page, "shaxsiy-advokat-standard").getByRole("button").last().click();
  await page.locator('[data-ai-id="pricing.checkout-review.pay"]').click();
  await expect(page.getByText("to'lov yaratilgan va kutilmoqda", { exact: false }).first()).toBeVisible();
  expect(bought).toBe(1);
});

test("360 px: the fifth term is a full tap target inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, CLIENT, {}, "/uz/portal/client/subscription");
  const last = term(page, "prepaid_yearly");
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await last.click();
  await expect.poll(async () => digits(await card(page, "shaxsiy-advokat-standard").locator(".splan__price b").innerText())).toBe("1920000");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("my plan: the end date, unlimited is not zero, a spent limit shows its renewal", async ({ page }) => {
  await open(page, CLIENT, {
    "/clients/me": { id: "u-client", name: "Test Mijoz", subscription: { id: "sub-1", plan_id: "id-shaxsiy-advokat-premium", plan_name: "Premium", status: "active", ends_at: "2027-03-29T00:00:00Z", renews_at: "2027-03-29T00:00:00Z" } },
    "/subscriptions/me/features": { subscription_id: "sub-1", plan_id: "id-shaxsiy-advokat-premium", plan_version: 1, items: [
      { feature_key: "ai_consultation", mode: "unlimited", allowed: true, limit: null, used: null, remaining: null },
      { feature_key: "ai_documents", mode: "limited", allowed: false, limit: 5, used: 5, remaining: 0, resets_at: "2027-01-20T00:00:00Z" },
      { feature_key: "service_discount_percent", mode: "limited", allowed: true, limit: 20, used: 0, remaining: 20 },
    ] },
  }, "/uz/portal/client/subscription");
  const my = page.locator(".myplan");
  await expect(my).toContainText("gacha amal qiladi", { timeout: 30_000 });
  const rows = my.locator(".myplan__list li");
  await expect(rows.filter({ hasText: "AI savol-javob" })).toContainText("Cheksiz");
  await expect(rows.filter({ hasText: "AI hujjat tayyorlash va tahlili" })).toContainText("5 / 5 ishlatildi");
  await expect(rows.filter({ hasText: "AI hujjat tayyorlash va tahlili" })).toContainText("2027");
  await expect(rows.filter({ hasText: "Yuridik xizmatlarga chegirma" })).toContainText("20%");
  await expect(my).not.toContainText(/ai_documents|rolling_30_days|Mavjud emas/);
});

test("document requests spent: the renewal date, and the chat instead of a purchase", async ({ page }) => {
  await open(page, CLIENT, {
    "/document-service-settings/runtime": { settings: { allowed_formats: ["pdf"], max_file_mb: 25, included_pages: 10, modes: ["analysis"] }, version: 1 },
    "POST /ai/document-analysis/quote": { page_count: 1, total_amount: 0, base_amount: 0, included_pages: 10 },
    "POST /ai/document-analysis": { status: 402, json: { detail: { code: "feature_limit_exhausted", feature_key: "ai_documents", mode: "limited", limit: 5, used: 5, remaining: 0, unit: "request", resets_at: "2027-01-20T00:00:00Z" } } },
  }, "/uz/portal/client/doc-analysis");
  await page.locator("textarea").first().fill("Ijara shartnomasi: ijarachi har oy 5 000 000 so'm to'laydi, shartnoma 12 oyga tuziladi.");
  await page.getByRole("button", { name: "Tahlil qilish" }).first().click();
  const gate = page.locator(".pgate.lxpg");
  await expect(gate.locator(".lxpg__renews")).toContainText("2027");
  await expect(gate).toContainText("AI chat avvalgidek ochiq");
  await expect(gate.getByRole("link", { name: "AI chatni ochish" })).toHaveAttribute("href", /\/portal\/client\/ai$/);
});

test("the plan's own consultation is free, carries one request id, and a 402 never turns into a payment", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  let left = 1;
  await open(page, CLIENT, {
    "/urgent-advokat/catalog": URGENT_CATALOG,
    "/urgent-advokat/directions": { version: "1", nodes: [{ key: "mehnat", title: "Mehnat huquqi", children: [] }], required: true },
    "/urgent-advokat/requests/me": { items: [] },
    "/subscriptions/me/features": () => ({ subscription_id: "sub-1", plan_id: "id-shaxsiy-advokat-standard", items: [{ feature_key: "regular_consultation", mode: "limited", allowed: left > 0, limit: 3, used: 3 - left, remaining: left, resets_at: "2027-01-20T00:00:00Z" }] }),
    "POST /urgent-advokat/requests": (b: unknown) => {
      bodies.push(b as Record<string, unknown>);
      if (bodies.length === 1) return { status: 500, json: { detail: "x" } };
      left = 0;
      return { status: 402, json: { detail: { code: "feature_limit_exhausted", feature_key: "regular_consultation", limit: 3, used: 3, remaining: 0, resets_at: "2027-01-20T00:00:00Z" } } };
    },
  }, "/uz/portal/client/urgent?service=video_consultation");
  const total = page.locator('[data-ai-id="urgent_advokat.request.total"] b');
  await expect.poll(async () => digits(await total.innerText()), { timeout: 30_000 }).toBe("0");
  await page.locator("#ua-need").fill("Ish beruvchi oylikni ikki oydan beri bermayapti.");
  const send = page.locator('[data-ai-id="urgent_advokat.request.submit"]');
  await page.locator("#ua-dirs").getByText("Mehnat nizolari").click();
  await send.click();
  await expect.poll(() => bodies.length).toBe(1);
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[0]).toMatchObject({ service_kind: "video_consultation", channel: "video", use_subscription: true });
  expect(bodies[0].request_id).toMatch(/^consult-/);
  expect(bodies[1].request_id).toBe(bodies[0].request_id);
  await expect(page.locator(".planuse__no")).toContainText("Pullik xizmatni o'zingiz tanlashingiz mumkin");
  await expect.poll(async () => digits(await total.innerText())).toBe("200000");
  // Nothing was ordered or paid by itself.
  expect(bodies).toHaveLength(2);
});
