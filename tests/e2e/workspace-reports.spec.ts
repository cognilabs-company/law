import { expect, test } from "@playwright/test";
import { ADMIN, CALL_CENTER, mockBackend, signIn, type Who } from "./mock";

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
  await expect(card("entry_funnel")).toContainText("Oldingi bosqichdan o‘tdi: 46%");
  // Most people and the largest share were lost at the same stage here.
  await expect(card("entry_funnel").locator("em")).toHaveText(["Eng katta yo‘qotish"]);
  await expect(card("cancellations")).toContainText("66,7%");
  await expect(card("cancellations").locator(".ws-card__d")).toBeHidden();
  await card("cancellations").getByRole("button", { name: "Bekor qilish sabablari: qanday hisoblanadi" }).click();
  await expect(card("cancellations").locator(".ws-card__d")).toContainText("bekor qilish sababi bo‘yicha");
  await expect(card("order_source")).toContainText("Call-markaz");
  await expect(page.locator(".ws")).not.toContainText("call_center");
  await expect(card("geography")).toContainText("Toshkent shahri");
  await card("geography").getByRole("button", { name: "Yana 1 ta" }).click();
  await expect(card("geography")).toContainText("Navoiy");
  // A finished request is new to its owner until they say so.
  await page.getByRole("button", { name: "Ko‘rdim" }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "seen", metric_key: "" });
  await page.getByRole("radio", { name: "CRM" }).click();
  await expect(card("leads")).toContainText("TH AI");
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

test("a card opens its details with a link to its records; Back brings the same report again", async ({ page }) => {
  const asked: URLSearchParams[] = [];
  await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin", "crm"] },
    "/services": [{ id: "svc-9", title: "Da’vo arizasi" }],
    "/workspace/overview": (_b: unknown, url: URL) => {
      asked.push(url.searchParams);
      return overview();
    },
  }));
  await page.goto("/uz/admin/reports?period=d7&region=tashkent&status=completed&platform=windows");
  const card = page.locator('[data-metric="orders"]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  const p = asked.at(-1)!;
  expect([p.get("region"), p.get("status"), p.get("platform")]).toEqual(["tashkent", "completed", null]);
  expect((Date.parse(p.get("date_to")!) - Date.parse(p.get("date_from")!)) / 86_400_000).toBe(6);
  // What a figure does not follow is said on it.
  await expect(page.locator('[data-metric="cancellations"]')).toContainText("Bu filtr ta’sir qilmaydi: Buyurtma holati");
  await card.getByRole("button", { name: "Buyurtmalar", exact: true }).click();
  const drawer = page.locator('[data-drawer="orders"]');
  await expect(drawer).toContainText("Toshkent shahri");
  await expect(drawer).toContainText("Yakunlangan");
  await expect(drawer.getByRole("row", { name: /Jami/ })).toContainText("96");
  await expect(drawer).not.toContainText("completed");
  await page.getByRole("link", { name: "Yozuvlarini ochish" }).click();
  await expect(page).toHaveURL(/\/admin\/marketplace/);
  await page.goBack();
  await expect(page).toHaveURL(/region=tashkent/);
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  expect(asked.at(-1)!.get("region")).toBe("tashkent");
  // Back in place once it has taken the focus; only then does Escape reach it.
  await expect(page.getByRole("dialog").filter({ has: drawer }).locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(page).not.toHaveURL(/card=/);
});

test("a report is put together, seen on the page, kept under a name and opened again", async ({ page }) => {
  let revision = 1;
  let config: Record<string, unknown> = { hidden: ["paid"] };
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin"] },
    "/workspace/overview": () => overview({ layout: { revision, config } }),
    "PUT /workspace/layout/admin": (b: unknown) => {
      config = (b as { config: Record<string, unknown> }).config;
      revision += 1;
      return { revision, config };
    },
  }));
  await page.goto("/uz/admin/reports?period=week&region=tashkent");
  await page.getByRole("button", { name: "Hisobot tuzish" }).click({ timeout: 30_000 });
  await expect(page.getByText("Ko‘rsatkich tanlanmagan")).toBeVisible();
  await page.getByRole("button", { name: "Ko‘rsatkich tanlash" }).click();
  const pick = page.locator(".amodal__c");
  await pick.locator("label", { hasText: "Bekor qilish sabablari" }).click();
  await pick.locator("label", { hasText: "Mijozlardan tushgan to‘lovlar" }).click();
  await pick.getByRole("button", { name: "Tayyor: 2" }).click();
  const result = page.locator(".ws-result");
  await expect(result.locator("tbody tr").nth(1)).toContainText("Bekor qilish sabablari");
  await page.getByRole("button", { name: "Mijozlardan tushgan to‘lovlar: oldinga surish" }).click();
  await page.getByRole("radio", { name: "Tarkibi bilan" }).click();
  await page.locator(".ws-checks label", { hasText: "Ulushi" }).click();
  await expect(result.locator("tbody tr").first()).toContainText("Mijozlardan tushgan to‘lovlar");
  await expect(result.getByRole("row", { name: /Narx qimmatlik qildi/ })).toContainText("66,7%");
  await page.getByRole("button", { name: "Nom bilan saqlash" }).click();
  await page.getByRole("textbox", { name: "Hisobot nomi" }).fill("Haftalik savdo");
  await page.locator(".amodal__c").getByRole("button", { name: "Saqlash", exact: true }).click();
  await expect(page.getByRole("button", { name: "Haftalik savdo", exact: true })).toBeVisible();
  const put = mock.calls.find((c) => c.method === "PUT")?.body as { revision: number; config: { hidden: string[]; presets: unknown[] } };
  expect(put.revision).toBe(1);
  expect(put.config.hidden).toEqual(["paid"]);
  expect(put.config.presets).toEqual([{ name: "Haftalik savdo", keys: ["paid", "cancellations"], group: "rows", view: "table", columns: ["now", "before", "diff", "pct", "share"], order: "own", period: "week", filters: { region: "tashkent" } }]);
  // From a clean page the name alone brings all of it back.
  await page.goto("/uz/admin/reports?view=build");
  await page.getByRole("button", { name: "Haftalik savdo", exact: true }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/keys=paid%2Ccancellations/);
  await expect(page).toHaveURL(/region=tashkent/);
  await page.getByRole("radio", { name: "Tik ustunlar" }).click();
  await expect(page.locator('[data-block="cancellations"] .ws-cols li')).toHaveCount(2);
});

test("chart type, opening period and a picture behind the cards are previewed and saved", async ({ page }) => {
  let config: Record<string, unknown> = {};
  const asked: string[] = [];
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin"] },
    "/workspace/overview": (_b: unknown, url: URL) => {
      asked.push(url.searchParams.get("date_from") ?? "");
      return overview({ layout: { revision: 0, config } });
    },
    "PUT /workspace/layout/admin": (b: unknown) => {
      config = (b as { config: Record<string, unknown> }).config;
      return { revision: 1, config };
    },
  }));
  await page.goto("/uz/admin/reports");
  await page.getByRole("button", { name: "Sozlash" }).click({ timeout: 30_000 });
  await page.getByRole("group", { name: "Buyurtmalar: grafik turi", exact: true }).getByRole("button", { name: "Jadval" }).click();
  await page.getByRole("group", { name: "Sahifa foni" }).getByRole("button", { name: "Kutubxona" }).click();
  await page.getByRole("button", { name: "Hisobot ochiladigan davr" }).click();
  await page.getByRole("option", { name: "Ochilganda: Bugun" }).click();
  await page.getByRole("button", { name: "Ko‘rib chiqish" }).click();
  await expect(page.locator(".ws-card__edit")).toHaveCount(0);
  await expect(page.locator('[data-metric="orders"] table')).toBeVisible();
  await page.getByRole("button", { name: "Saqlash", exact: true }).click();
  await expect(page.locator(".ws-edit")).toHaveCount(0);
  expect((mock.calls.find((c) => c.method === "PUT")?.body as { config: unknown }).config).toMatchObject({ charts: { orders: "table" }, backdrop: "law-library", period: "today" });
  asked.length = 0;
  await page.reload();
  await expect(page.locator(".ws-sections")).toHaveAttribute("data-backdrop", "law-library", { timeout: 30_000 });
  // The kept period is known only once the layout is read: then it is asked for.
  await expect.poll(() => new Set(asked).size).toBe(2);
  await expect(page.locator(".ws-span span").first()).not.toContainText("–");
});

test("an operator finds the reports in the account menu and sees only the CRM", async ({ page }) => {
  const operator: Who = { ...CALL_CENTER, permissions: ["callcenter.access", "leads.manage", "crm.leads.view", "crm.analytics.self"] };
  await mockBackend(page, await signIn(page, operator, {
    "/workspace/spaces": { spaces: ["crm"] },
    "/workspace/overview": overview({ metrics: [metric("leads", "Yangi murojaatlar", "Marketing", 12, 10, [row("web", 12, 10)])], requests: [] }),
  }));
  await page.addInitScript((id) => sessionStorage.setItem("lexgo_ccx_intro", id), operator.id);
  await page.goto("/uz/admin/call-center?view=profile");
  await page.locator(".opx-me__btn").click({ timeout: 30_000 });
  // One department: nothing to switch.
  await expect(page.locator("[data-space-switcher]")).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Hisobotlar" }).click();
  await expect(page).toHaveURL(/\/crm\/reports/);
  await expect(page.locator('[data-metric="leads"]')).toContainText("12");
});

test("someone with several departments moves between them; a delivered metric is chosen from the asking one", async ({ page }) => {
  const overviews: string[] = [];
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin", "legal", "developer"] },
    "/workspace/documents": [],
    "/workspace/overview": (_b: unknown, url: URL) => {
      const space = url.searchParams.get("space")!;
      overviews.push(space);
      return space === "developer"
        ? overview({ developer: true, metrics: [metric("suggestion", "Dasturchiga yuborilgan so‘rovlar", "Dasturchi", 2, 0)], requests: [
            { id: "rq-1", space: "admin", title: "O‘rtacha chek", description: "", status: "doing", unseen: false, metric_key: "" },
            { id: "rq-2", space: "hrm", title: "Oyliklar", description: "", status: "doing", unseen: false, metric_key: "" },
          ] })
        : overview({ layout: { revision: 0, config: { hidden: ["orders"] } }, requests: [] });
    },
    "PATCH /workspace/requests/rq-1": {},
  }));
  await page.goto("/uz/admin/reports");
  const at = page.locator("[data-space-switcher]").locator('[aria-haspopup="listbox"]');
  await at.click({ timeout: 30_000 });
  await page.getByRole("option", { name: "Yuridik bo‘lim" }).click();
  await expect(page).toHaveURL(/\/legal-team/);
  await at.click();
  await page.getByRole("option", { name: "Dasturchi" }).click();
  await expect(page).toHaveURL(/\/uz\/developer$/);
  await expect(page.locator('[data-metric="registered"]')).toHaveCount(0);
  const asks = page.locator(".ws-req li");
  await expect(asks.first()).toContainText("Bo‘lim: Rahbariyat");
  await asks.first().locator('[aria-haspopup="listbox"]').click();
  await page.getByRole("option", { name: "Buyurtma manbalari" }).click();
  await asks.first().getByRole("button", { name: "Tayyor deb belgilash" }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "done", metric_key: "order_source" });
  // A department this developer cannot read: its known figures are offered.
  await asks.nth(1).locator('[aria-haspopup="listbox"]').click();
  await expect(page.getByRole("option", { name: "Yangi xodimlar" })).toBeVisible();
  expect(overviews).not.toContain("hrm");
});

test("a delivered metric that is hidden is put back only when its owner asks", async ({ page }) => {
  let config: Record<string, unknown> = { hidden: ["orders", "paid"] };
  let revision = 3;
  let unseen = true;
  const mock = await mockBackend(page, await signIn(page, ADMIN, {
    "/workspace/spaces": { spaces: ["admin"] },
    "/workspace/overview": () => overview({ layout: { revision, config }, requests: [{ id: "rq-1", space: "admin", title: "Buyurtmalar soni", description: "", status: "done", unseen, metric_key: "orders" }] }),
    "PUT /workspace/layout/admin": (b: unknown) => {
      config = (b as { config: Record<string, unknown> }).config;
      revision += 1;
      return { revision, config };
    },
    "PATCH /workspace/requests/rq-1": () => {
      unseen = false;
      return {};
    },
  }));
  await page.goto("/uz/admin/reports");
  await expect(page.locator(".ws-req")).toContainText("Tayyor karta: Buyurtmalar", { timeout: 30_000 });
  await expect(page.locator('[data-metric="orders"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Kartani qo‘shish" }).click();
  await expect(page.locator('[data-metric="orders"]')).toBeVisible();
  expect((mock.calls.find((c) => c.method === "PUT")?.body as { config: unknown }).config).toEqual({ hidden: ["paid"] });
  await expect.poll(() => mock.calls.some((c) => c.method === "PATCH" && (c.body as { status: string }).status === "seen")).toBe(true);
  await expect(page.getByRole("button", { name: "Kartani ko‘rish" })).toBeVisible();
});
