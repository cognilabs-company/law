import { expect, test } from "@playwright/test";
import { ADMIN, mockBackend, signIn } from "./mock";

// Reports by department (2026-12-21 web guide §10–11) against a mocked
// backend: figures of two periods, the Excel file, the personal view.
const metric = (key: string, label: string, section: string, value: number | null, previous: number | null, rows: unknown[] = [], unit = "ta") => ({ key, label, section, value, previous, rows, unit });
const row = (label: string, value: number | null, previous: number | null) => ({ label, value, previous });
const overview = (over: Record<string, unknown> = {}) => ({
  layout: { revision: 0, config: {} },
  spaces: ["admin", "crm", "hrm"],
  developer: false,
  requests: [{ id: "rq-1", space: "admin", title: "Viloyatlar bo‘yicha chek", description: "", status: "done", unseen: true, metric_key: "average" }],
  metrics: [
    metric("registered", "Yangi akkauntlar", "O‘sish", 184, 150, [row("Mijoz", 160, 131), row("Advokat", 24, 19)]),
    metric("geography", "Hududlar bo‘yicha yangi akkauntlar", "O‘sish", 184, 150, [row("tashkent", 90, 70), row("samarkand", 40, 44), row("fergana", 20, 12), row("bukhara", 14, 10), row("navoi", 12, 8), row("Noma’lum", 8, 6)]),
    metric("installs", "Do‘kondan yuklashlar", "Ilovalar", null, null),
    metric("entry_funnel", "Kirishdan xizmatgacha · aniqlangan mijozlar, joriy holat", "Konversiya", 400, 380, [row("1. Kirgan mijozlar", 400, 380), row("2. Kirgach ro‘yxatdan o‘tgan", 184, 150), row("3. Xizmatni ko‘rgan", 120, 90), row("4. Buyurtma bergan", 60, 41), row("5. To‘lagan", 48, 30), row("6. Xizmat olgan", 31, 22)], "kishi"),
    metric("retention", "Oldingi teng davrda faol bo‘lganlardan qaytganlar", "Faollik", 15, 12, [], "%"),
    metric("orders", "Buyurtmalar", "Buyurtmalar", 96, 80, [row("Yangi", 40, 30), row("Bajarilgan", 56, 50)]),
    metric("order_source", "Buyurtma manbalari", "Buyurtmalar", 96, 80, [row("web", 66, 60), row("call_center", 30, 20)]),
    metric("cancellations", "Bekor qilish sabablari", "Buyurtmalar", 6, 9, [row("Narx qimmatlik qildi", 4, 6), row("Boshqa sabab", 2, 3)]),
    metric("paid", "Mijozlardan tushgan to‘lovlar", "Moliya", 48_250_000, 0, [row("click", 30_000_000, 0), row("atmos", 18_250_000, 0)], "so‘m"),
  ],
  ...over,
});

test("figures of a department stand against the period before; a missing one is not zero", async ({ page }) => {
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin", "crm", "hrm", "web"] },
    "/workspace/overview": (_b: unknown, url: URL) => (url.searchParams.get("space") === "crm" ? overview({ metrics: [metric("leads", "Yangi murojaatlar", "Marketing", 12, 10, [row("ai_platform_instructor", 12, 10)])], requests: [] }) : overview()),
    "PATCH /workspace/requests/rq-1": {},
  }));
  await page.goto("/uz/admin/reports");
  const card = (k: string) => page.locator(`[data-metric="${k}"]`);
  await expect(card("registered")).toContainText("+34 (+22,7%)", { timeout: 30_000 });
  await expect(card("registered")).toContainText("oldin 150");
  await expect(card("installs")).toContainText("Ma’lumot yo‘q");
  await expect(card("retention")).toContainText("+3 foiz punkti");
  // Nothing to divide by: the difference alone.
  await expect(card("paid")).toContainText("+48");
  await expect(card("paid").locator(".ws-card__c")).not.toContainText("%");
  await expect(card("cancellations").locator(".ws-card__c")).toHaveClass(/is-good/);
  await expect(card("entry_funnel")).toContainText("Oldingi bosqichdan yo‘qotildi: 216 (54%)");
  await expect(card("order_source")).toContainText("Call-markaz");
  await expect(page.locator(".ws")).not.toContainText("call_center");
  await expect(card("geography")).toContainText("Toshkent shahri");
  await card("geography").getByRole("button", { name: "Yana 1 ta" }).click();
  await expect(card("geography")).toContainText("Navoiy");
  // A finished request is new to its owner until they say so.
  await page.getByRole("button", { name: "Ko‘rdim" }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "seen", metric_key: "" });
  await page.getByRole("radio", { name: "CRM" }).click();
  await expect(card("leads")).toContainText("AI yordamchi");
  await expect(card("registered")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "web" })).toHaveCount(0);
});

test("the Excel file holds the chosen figures of the same period", async ({ page }) => {
  let asked = "";
  await mockBackend(page, await signIn(page, ADMIN, { "/workspace/spaces": { spaces: ["admin"] }, "/workspace/overview": overview() }));
  await page.route(/\/workspace\/export\?/, (r) => {
    asked = new URL(r.request().url()).search;
    return r.fulfill({ status: 200, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers: { "content-disposition": 'attachment; filename="Hisobot-2026.xlsx"' }, body: "PK" });
  });
  await page.goto("/uz/admin/reports");
  await page.locator('[data-metric="orders"] .ws-card__pick label').click({ timeout: 30_000 });
  await page.locator('[data-metric="paid"] .ws-card__pick label').click();
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel: 2 ta tanlangan" }).click();
  expect((await file).suggestedFilename()).toBe("Hisobot-2026.xlsx");
  const p = new URLSearchParams(asked);
  expect(p.get("metrics")).toBe("orders,paid");
  expect(p.get("space")).toBe("admin");
  expect(p.get("date_from")).toMatch(/^\d{4}-\d\d-\d\d$/);
});

test("the personal view is saved with its revision; another window's change is not lost silently", async ({ page }) => {
  let revision = 4;
  let config: Record<string, unknown> = { hidden: ["orders"], theme: "kept" };
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin"] },
    "/workspace/overview": () => overview({ layout: { revision, config } }),
    "PUT /workspace/layout/admin": (b: unknown) => {
      const body = b as { revision: number; config: Record<string, unknown> };
      if (body.revision !== revision) return { status: 409, json: { detail: "Boshqa oynadagi tahrirni tekshiring" } };
      revision += 1;
      config = body.config;
      return { revision, config };
    },
  }));
  await page.goto("/uz/admin/reports");
  const card = (k: string) => page.locator(`[data-metric="${k}"]`);
  await expect(card("registered")).toBeVisible({ timeout: 30_000 });
  await expect(card("orders")).toHaveCount(0);
  await page.getByRole("button", { name: "Sozlash" }).click();
  await page.getByRole("button", { name: "Buyurtmalar: ko‘rsatish" }).click();
  await page.getByRole("button", { name: "Yangi akkauntlar: keyinga surish", exact: true }).click();
  // A colour for one card, a backdrop for the page; the usual blue is no colour.
  await page.getByRole("group", { name: "Yangi akkauntlar: karta rangi", exact: true }).getByRole("button", { name: "Binafsha" }).click();
  await page.getByRole("group", { name: "Buyurtmalar: karta rangi", exact: true }).getByRole("button", { name: "Sariq" }).click();
  await page.getByRole("group", { name: "Buyurtmalar: karta rangi", exact: true }).getByRole("button", { name: "Ko‘k", exact: true }).click();
  await page.getByRole("group", { name: "Sahifa foni" }).getByRole("button", { name: "Nuqtalar" }).click();
  revision = 5;
  await page.getByRole("button", { name: "Saqlash", exact: true }).click();
  await expect(page.locator(".ntf, [role=status], [role=alert]").filter({ hasText: "boshqa oynada o‘zgargan" }).first()).toBeVisible();
  // The draft is still there; the second press is made against the newer one.
  await page.getByRole("button", { name: "Saqlash", exact: true }).click();
  await expect(page.locator(".ws-edit")).toHaveCount(0);
  await expect(card("orders")).toBeVisible();
  const puts = mock.calls.filter((c) => c.method === "PUT").map((c) => c.body as { revision: number; config: { hidden: string[]; order: string[]; theme: string } });
  expect(puts.map((p) => p.revision)).toEqual([4, 5]);
  expect(puts[1].config).toMatchObject({ hidden: [], theme: "kept", tones: { registered: "violet" }, backdrop: "dots" });
  await expect(card("registered")).toHaveAttribute("data-tone", "violet");
  await expect(page.locator(".ws-sections")).toHaveAttribute("data-backdrop", "dots");
  expect(puts[1].config.order.slice(0, 2)).toEqual(["geography", "registered"]);
});
