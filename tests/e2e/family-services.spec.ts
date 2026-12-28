import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CALL_CENTER, CLIENT, mockBackend, signIn, type Routes, type Who } from "./mock";

// Services, family plans, payment hand-off and the help centre (guide
// 2026-12-26) against a mocked backend: no order, payment or file is real.
// LAW_SHOTS=<folder> also saves each new screen in light, dark and on a phone.

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: "light", locale: "uz-UZ" });

const SHOTS = process.env.LAW_SHOTS;
// A cabinet scrolls inside itself: the window is made as tall as its content.
async function tall(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(300);
  const need = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll("*")].map((e) => (/(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.clientHeight > 300 ? e.scrollHeight - e.clientHeight : 0))));
  await page.setViewportSize({ width, height: Math.min(900 + need, 2400) });
  await page.evaluate(() => document.querySelectorAll("*").forEach((e) => (e.scrollTop = 0)));
  await page.waitForTimeout(400);
}
async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  const themed = async (v: string) => {
    await page.evaluate((x) => (document.documentElement.dataset.theme = x), v);
    await page.waitForTimeout(250);
  };
  await tall(page, 1440);
  for (const theme of ["light", "dark"]) {
    await themed(theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
  await themed("light");
  await tall(page, 390);
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 900 });
}
// Nothing may push the page sideways, on a phone least of all.
async function fits(page: Page) {
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, `sideways at ${width}`).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

const now = "2026-12-26T08:00:00Z";
const svc = (id: string, title: string, price: number, cat: string) => ({ id, slug: id, title, description: "", base_price: price, currency: "UZS", is_active: true, category_id: `c-${cat}`, category_title: cat });
const SERVICES = [
  svc("s-ajrim", "Nikohdan ajratish bo‘yicha da’vo arizasi", 250000, "Oila huquqi"),
  svc("s-ish", "Ish haqini undirish", 180000, "Mehnat huquqi"),
  svc("s-shart", "Shartnomani tekshirish", 120000, "Fuqarolik huquqi"),
];
const OPTIONS = {
  phone: "+998555040111", contact_speeds: { asap: "Iloji boricha tez", today: "Kun davomida" }, contact_channels: ["chat", "audio", "video"],
  max_mb: { image: 10, audio: 20, document: 20, video: 50 }, show_specialist_catalog: false, show_urgent_catalog: false,
  priorities: ["experience", "results", "rating", "speed", "nearby"], max_priorities: 2,
};
const PREFS = {
  ...OPTIONS, practice_direction: "civil", practice_direction_required: false, experience: ["any", "up_to_5", "over_5"],
  specialist_tiers: [
    { code: "trusted", price: 180000, currency: "UZS", available: true },
    { code: "experienced", price: 270000, currency: "UZS", available: true },
    { code: "expert", price: 360000, currency: "UZS", available: false },
  ],
};
const shop: Routes = {
  "/service-options": OPTIONS,
  "/services": { services: SERVICES },
  "/services/s-ish/passport": { service: SERVICES[1], passport: {} },
  "/services/s-ish/preferences": PREFS,
  "/marketplace/me/orders": { items: [] },
  "/clients/me/family": { members: [], invitations: [], allowed_relations: [], cooldown_days: 30 },
};
const open = async (page: Page, who: Who, routes: Routes, path: string) => {
  const mock = await mockBackend(page, await signIn(page, who, routes));
  await page.goto(path);
  return mock;
};

test("services: search by words, the backend's price, and a visitor signs in on the way", async ({ page }) => {
  await mockBackend(page, shop);
  await page.goto("/uz/services");
  const list = page.locator(".svclist");
  await expect(list.locator(".svcat__card")).toHaveCount(3);
  await expect(list.locator('[data-service="s-ish"]')).toContainText(/180\s000 so‘m/);
  await fits(page);
  await shoot(page, "01-xizmatlar");
  await list.getByRole("searchbox").fill("ish haqi");
  await expect(list.locator(".svcat__card")).toHaveCount(1);
  await expect(page).toHaveURL(/q=ish/);
  await list.getByRole("searchbox").fill("qwerty");
  await expect(list).toContainText("Mos xizmat topilmadi");
  await list.getByRole("button", { name: "Filtrlarni tozalash" }).click();
  await list.getByRole("button", { name: /Tanlash: Ish haqini undirish/ }).click();
  await expect(page).toHaveURL(/\/uz\/login/);
  await expect(page.locator(".plogin__help a")).toHaveAttribute("href", "tel:+998555040111");
});

test("an old address of the specialist list leads to the services", async ({ page }) => {
  await mockBackend(page, shop);
  await page.goto("/uz/lawyers?q=ish&region=Toshkent");
  await expect(page).toHaveURL(/\/uz\/services\?q=ish$/);
  await page.goto("/uz/lawyers/u-1");
  await expect(page).toHaveURL(/\/uz\/services$/);
});

const fill = async (page: Page) => {
  await page.locator('[data-ai-id="services.checkout.note"]').fill("Ikki oydan beri ish haqim to‘lanmagan.");
  await page.getByRole("radio", { name: /Ishonchli/ }).check({ force: true });
  await page.getByRole("checkbox", { name: /Chat/ }).check({ force: true });
};

test("an order: level, review of the price, a changed answer, a moved price, then the order", async ({ page }) => {
  let total = 180000;
  let refuse = true;
  const mock = await open(page, CLIENT, {
    ...shop,
    "POST /service-selection/quote": () => ({ quote: { base_price: 180000, total_price: total, tier_fee: total - 180000, currency: "UZS", breakdown: total > 180000 ? [{ id: "specialist_tier", label: "specialist_tier", amount: total - 180000 }] : [] } }),
    "POST /service-selection/checkout": () => {
      if (refuse) {
        refuse = false;
        total = 200000;
        return { status: 409, json: { detail: { code: "price_confirmation_required" } } };
      }
      return { status: 201, json: { order_id: "11111111-2222-4333-8444-555555555555", status: "awaiting_payment", payment: {} } };
    },
  }, "/uz/portal/client/services/order/s-ish");
  const sum = page.locator(".svck__sum");
  await expect(page.getByRole("heading", { level: 1, name: "Ish haqini undirish" })).toBeVisible();
  // An unfinished form asks for nothing from the backend.
  await sum.getByRole("button").first().click();
  await expect(page.locator(".svck")).toContainText("Vaziyatni qisqacha yozing");
  expect(mock.count("POST", /service-selection/)).toBe(0);
  await expect(page.getByRole("radio", { name: /Ekspert/ })).toBeDisabled();
  await fill(page);
  await sum.locator('[data-ai-id="services.checkout.review"]').click();
  await expect(sum.locator(".svck__tot")).toContainText(/180\s000/);
  await fits(page);
  await shoot(page, "02-buyurtma");
  // Another answer: the reviewed price no longer stands.
  await page.getByRole("radio", { name: /Iloji boricha tez/ }).check({ force: true });
  await expect(sum).toContainText("Javoblar o‘zgardi");
  await expect(sum.locator('[data-ai-id="services.checkout.order"]')).toHaveCount(0);
  await sum.locator('[data-ai-id="services.checkout.review"]').click();
  await sum.locator('[data-ai-id="services.checkout.order"]').click();
  await expect(sum).toContainText("Narx o‘zgardi");
  await expect(sum.locator(".svck__tot")).toContainText(/200\s000/);
  await sum.locator('[data-ai-id="services.checkout.order"]').click();
  await expect(page).toHaveURL(/marketplace-orders\/11111111-2222-4333-8444-555555555555/);
  const sent = mock.calls.filter((c) => c.path === "/service-selection/checkout").map((c) => c.body as Record<string, unknown>);
  expect(sent.map((b) => b.confirmed_total)).toEqual([180000, 200000]);
  expect(sent[1]).toMatchObject({ service_id: "s-ish", contact_channels: ["chat"], contact_speed: "asap", preferences: { specialist_tier: "trusted" }, confirmed_tier_fee: 20000 });
  // No person was ever named, and nothing was paid here.
  expect(JSON.stringify(sent)).not.toMatch(/lawyer|seller/);
});

test("the plan's discount is a row of its own, and the server's total is confirmed as it is", async ({ page }) => {
  const mock = await open(page, CLIENT, {
    ...shop,
    "POST /service-selection/quote": { quote: { base_price: 180000, total_price: 160000, tier_fee: 20000, currency: "UZS", breakdown: [{ id: "specialist_tier", label: "specialist_tier", amount: 20000 }, { id: "subscription_discount", label: "Obuna chegirmasi", amount: -40000 }], plan_discount: { subscription_id: "sub-1", discount_percent: 20, discount_amount: 40000, subtotal: 200000 } } },
    "POST /service-selection/checkout": { status: 201, json: { order_id: "11111111-2222-4333-8444-555555555555", status: "awaiting_payment", payment: {} } },
  }, "/uz/portal/client/services/order/s-ish");
  const sum = page.locator(".svck__sum");
  await fill(page);
  await sum.locator('[data-ai-id="services.checkout.review"]').click();
  await expect(sum).toContainText("Obuna chegirmasi, 20%");
  await expect(sum).toContainText(/−40\s000/);
  await expect(sum).toContainText(/\+20\s000/);
  await expect(sum.locator(".svck__tot")).toContainText(/160\s000/);
  await sum.locator('[data-ai-id="services.checkout.order"]').click();
  await expect.poll(() => mock.count("POST", /checkout$/)).toBe(1);
  expect(mock.calls.find((c) => c.path === "/service-selection/checkout")!.body).toMatchObject({ confirmed_total: 160000, confirmed_tier_fee: 20000 });
});

test("no answer to the order: it is looked for before anything is sent again", async ({ page }) => {
  let made = false;
  const order = { id: "99999999-2222-4333-8444-555555555555", service_id: "s-ish", status: "awaiting_payment", created_at: new Date().toISOString() };
  const mock = await open(page, CLIENT, {
    ...shop,
    "/marketplace/me/orders": () => ({ items: made ? [order] : [], total: made ? 1 : 0 }),
    "POST /service-selection/quote": { quote: { base_price: 180000, total_price: 180000, currency: "UZS" } },
    "POST /service-selection/checkout": () => ((made = true), { status: 504, json: { detail: "Gateway Timeout" } }),
  }, "/uz/portal/client/services/order/s-ish");
  await fill(page);
  await page.locator('[data-ai-id="services.checkout.review"]').click();
  await page.locator('[data-ai-id="services.checkout.order"]').click();
  await expect(page).toHaveURL(/marketplace-orders\/99999999/);
  expect(mock.count("POST", /checkout$/)).toBe(1);
});

test("nobody free at any level: said plainly, with an operator to ask", async ({ page }) => {
  await open(page, CLIENT, { ...shop, "/services/s-ish/preferences": { ...PREFS, specialist_tiers: PREFS.specialist_tiers.map((x) => ({ ...x, available: false })) } }, "/uz/portal/client/services/order/s-ish");
  await expect(page.locator(".svck")).toContainText("navbatchi mutaxassis yo‘q");
  await expect(page.locator('[data-ai-id="services.checkout.review"]')).toBeDisabled();
});

const member = (o: Record<string, unknown>) => ({ id: "m", first_name: "Aziza", last_name: "Karimova", middle_name: "", birth_date: "1995-03-02", relation: "spouse", phone: "+998901112233", status: "invited", covered: false, reason: "", ...o });

test("family: an invitation, a relative with a proof, every state apart, and leaving", async ({ page }) => {
  let members = [
    member({ id: "m1", status: "approved", covered: true }),
    member({ id: "m2", first_name: "Olim", last_name: "Karimov", relation: "father", status: "review" }),
    member({ id: "m3", first_name: "Vali", last_name: "Karimov", relation: "child", status: "rejected", reason: "Hujjat o‘qilmaydi" }),
  ];
  let invitations = [{ id: "i1", owner: "Bobur Aliyev", relation: "spouse", status: "invited", covered: false }];
  const mock = await open(page, CLIENT, {
    "/service-options": OPTIONS,
    "/clients/me/family": () => ({ members, invitations, allowed_relations: ["father", "mother", "spouse", "child"], cooldown_days: 30 }),
    "POST /service-files/family": { status: 201, json: { file_id: "0b6d7f0e-7d86-4a11-9c11-1f2a3b4c5d6e", kind: "document", size: 900 } },
    "POST /clients/me/family": (b: unknown) => {
      const x = b as Record<string, string>;
      members = [...members, member({ ...x, id: "m4", status: "review" })];
      return { status: 201, json: members[members.length - 1] };
    },
    "POST /family/i1/decision": () => ((invitations = [{ ...invitations[0], status: "review" }]), {}),
    "POST /family/m1/decision": () => ((members = members.map((m) => (m.id === "m1" ? { ...m, status: "removed", covered: false } : m))), {}),
  }, "/uz/portal/client/subscription?tab=family");
  const fam = page.locator('[data-ai-id="profile.family"]');
  await expect(fam).toContainText("Tasdiqlandi");
  await expect(fam).toContainText("Tekshirilmoqda");
  await fits(page);
  await shoot(page, "03-oila");
  await fam.getByRole("button", { name: "Qabul qilish" }).click();
  await expect(fam.getByRole("button", { name: "Qabul qilish" })).toHaveCount(0);

  await page.locator('[data-ai-id="profile.family.add"]').click();
  const form = page.locator('[data-ai-id="profile.family.add-modal"]');
  await form.locator("label", { hasText: "Farzand" }).click();
  await form.getByLabel("Familiya").fill("Karimova");
  await form.getByLabel("Ism", { exact: true }).fill("Malika");
  await form.getByLabel("Otasining ismi").fill("Boburovna");
  await page.getByRole("button", { name: "Yuborish" }).click();
  await expect(form).toContainText("Hujjatni yuklang");
  expect(mock.count("POST", /clients\/me\/family/)).toBe(0);
  await form.locator('input[type="file"]').setInputFiles({ name: "guvohnoma.exe", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(form).toContainText("qabul qilinmaydi");
  await form.locator('input[type="file"]').setInputFiles({ name: "guvohnoma.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(form).toContainText("guvohnoma.pdf");
  await shoot(page, "04-oila-qoshish");
  await form.locator(".mpick__val").fill("05.06.2018");
  await form.locator(".mpick__val").press("Tab");
  await page.getByRole("button", { name: "Yuborish" }).click();
  await expect.poll(() => mock.count("POST", /clients\/me\/family$/)).toBe(1);
  const sent = mock.calls.find((c) => c.method === "POST" && c.path === "/clients/me/family")?.body as Record<string, string>;
  expect(sent).toMatchObject({ first_name: "Malika", last_name: "Karimova", relation: "child", phone: "", proof_id: "0b6d7f0e-7d86-4a11-9c11-1f2a3b4c5d6e" });
  expect(sent.birth_date).toBe("2018-06-05");

  await fam.locator("li", { hasText: "Aziza" }).getByRole("button", { name: /Chiqarish/ }).click();
  await expect(page.locator(".amodal__c")).toContainText("30 kundan keyin");
  await page.locator(".amodal__c").getByRole("button", { name: "Chiqarish" }).click();
  await expect.poll(() => mock.calls.filter((c) => c.path === "/family/m1/decision").map((c) => (c.body as { action: string }).action)).toEqual(["remove"]);
});

const ticket = (o: Record<string, unknown> = {}) => ({ id: "aaaaaaaa-0000-4000-8000-000000000001", work_id: "SUP-1", title: "To‘lov", description: "Pul yechildi", status: "ai_handling", priority: "normal", category: "general", client_user_id: CLIENT.id, client_name: "Test Mijoz", last_message: "Pul yechildi", created_at: now, updated_at: now, ...o });

test("help centre: TH AI answers first, the operator is one press away, the number is on screen", async ({ page }) => {
  let list: Record<string, unknown>[] = [];
  const mock = await open(page, CLIENT, {
    "/service-options": OPTIONS,
    "/support/tickets/me": (_b: unknown, url: URL) => ({ items: url.searchParams.get("status") === "closed" ? [] : list, total: list.length }),
    "/support/tickets/[^/]+": () => list[0],
    "/support/tickets/[^/]+/messages": () => ({ items: [{ id: "x1", sender_role: "client", sender_user_id: CLIENT.id, content: "Pul yechildi", created_at: now }, { id: "x2", sender_role: "ai", content: "Buyurtma raqamini yozing.", created_at: now }], total: 2 }),
    "POST /support/chat": (b: unknown) => ((list = [ticket(/operator/i.test(JSON.stringify(b)) ? { status: "waiting_operator", handoff_reason: "requested" } : {})]), list[0]),
  }, "/uz/portal/client/support");
  const help = page.locator('[data-ai-id="support.channels"]');
  await expect(help.locator('a[href="tel:+998555040111"]')).toBeVisible();
  await fits(page);
  await shoot(page, "05-yordam-markazi");
  await page.locator('[data-ai-id="support.new-ticket.message"]').fill("Pul yechildi, buyurtma ko‘rinmayapti");
  await help.getByRole("button", { name: "Yuborish" }).click();
  await expect(page.getByText("Buyurtma raqamini yozing.").first()).toBeVisible();
  expect(mock.calls.find((c) => c.path === "/support/chat")?.body).toMatchObject({ message: "Pul yechildi, buyurtma ko‘rinmayapti" });
  await shoot(page, "06-yordam-suhbat");
  // The header keeps the same number on every page of the cabinet.
  await page.locator(".psup > button, .psup__btn").first().click();
  await expect(page.locator('[data-ai-id="support.menu.call"]')).toHaveAttribute("href", "tel:+998555040111");
});

const PROOF = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#f3efe2"/><rect x="18" y="18" width="604" height="384" fill="none" stroke="#9a8f6a" stroke-width="3"/><text x="320" y="90" font-family="sans-serif" font-size="30" text-anchor="middle" fill="#4a4530">NAMUNA HUJJAT</text><g fill="#c9c1a3"><rect x="90" y="150" width="460" height="14"/><rect x="90" y="190" width="380" height="14"/><rect x="90" y="230" width="430" height="14"/><rect x="90" y="270" width="300" height="14"/></g></svg>`;
const review = { ...member({ id: "r1", first_name: "Malika", relation: "child", birth_date: "2015-05-01", phone: "", status: "review" }), proof_id: "0b6d7f0e-7d86-4a11-9c11-1f2a3b4c5d6e", owner_name: "Test Mijoz" };

test("the assigned reviewer: private document, a reason to refuse, an exception, and a lost right", async ({ page }) => {
  let rows: unknown[] = [review];
  let step = 0;
  let allowed = true;
  const mock = await mockBackend(page, await signIn(page, CALL_CENTER, {
    "/call-center/family": () => (allowed ? rows : { status: 403, json: { detail: { code: "assigned_reviewer_required" } } }),
    "POST /family/r1/decision": () => {
      if (!allowed) return { status: 403, json: { detail: { code: "assigned_reviewer_required" } } };
      if (step++ === 0) return { status: 409, json: { detail: { code: "replacement_cooldown", until: "2027-01-10T09:00:00+00:00" } } };
      rows = [];
      return {};
    },
  }));
  await page.route("**/service-files/**", (r) => r.fulfill({ contentType: "image/svg+xml", body: PROOF }));
  await page.goto("/uz/admin/call-center/family");
  const q = page.locator('[data-ai-id="crm.family-reviews"]');
  await expect(q).toContainText("Karimova Malika");
  await expect(page.getByRole("link", { name: /^Oila$/ }).first()).toBeVisible();
  await q.getByRole("button", { name: /Ko‘rib chiqish/ }).click();
  const box = page.locator(".amodal__c");
  await expect(box.getByRole("img", { name: "Tasdiqlovchi hujjat" })).toHaveAttribute("src", /^blob:/);
  await shoot(page, "07-oila-arizasi");
  await box.getByRole("button", { name: "Rad etish" }).click();
  await expect(box).toContainText("Sababini yozing");
  expect(mock.count("POST", /decision/)).toBe(0);
  await box.getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(box).toContainText("Almashtirish");
  await expect(box.getByRole("button", { name: "Istisno bilan tasdiqlash" })).toBeDisabled();
  await box.getByRole("checkbox").check({ force: true });
  await box.getByLabel("Izoh").fill("Ajrim bo‘lgan, hujjat bor");
  await box.getByRole("button", { name: "Istisno bilan tasdiqlash" }).click();
  await expect(box).toHaveCount(0);
  await expect(q).toContainText("Kutayotgan ariza yo‘q");
  expect(mock.calls.filter((c) => c.path === "/family/r1/decision").at(-1)?.body).toEqual({ action: "approve", reason: "Ajrim bo‘lgan, hujjat bor", exception: true });
  // Taken away while the document is open: everything leaves the screen.
  rows = [review];
  await q.getByRole("button", { name: "Yangilash" }).click();
  await q.getByRole("button", { name: /Ko‘rib chiqish/ }).click();
  await expect(box.getByRole("img", { name: "Tasdiqlovchi hujjat" })).toBeVisible();
  allowed = false;
  await box.getByRole("button", { name: "Tasdiqlash" }).click();
  await expect(box).toHaveCount(0);
  await expect(q).toContainText("Bu arizalar sizga ochilmagan");
  await expect(q).not.toContainText("Malika");
  await expect(page.getByRole("link", { name: /^Oila$/ })).toHaveCount(0);
});

test("an operator who is not the reviewer has no such menu item", async ({ page }) => {
  const mock = await open(page, CALL_CENTER, { "/call-center/family": { status: 403, json: { detail: { code: "assigned_reviewer_required" } } } }, "/uz/admin/call-center");
  await expect.poll(() => mock.count("GET", /call-center\/family/)).toBeGreaterThan(0);
  await expect(page.getByRole("link", { name: "Murojaat" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^Oila$/ })).toHaveCount(0);
});

test("administration: nobody is chosen for them, the voice switch waits for the server", async ({ page }) => {
  let s = { phone: "+998555040111", reviewer_id: "", cooldown_days: 30, asap_minutes: 15, day_minutes: 720, voice_enabled: false };
  const mock = await open(page, ADMIN, {
    "/admin/service-options": () => s,
    "PUT /admin/service-options": (b: unknown) => ((s = { ...s, ...(b as object) }), s),
    "PUT /admin/service-options/voice": { status: 409, json: { detail: { code: "voice_not_configured" } } },
    "/admin/users": [{ id: "u-op", role: "call_center", name: "Madina Operatorova", phone: "+998901110022", account_status: "active" }, { id: "u-x", role: "client", name: "Oddiy Mijoz", phone: "+998901110033", account_status: "active" }],
    "/admin/support/overview": { tickets: 42, handoffs: 9, statuses: { ai_handling: 30, waiting_operator: 3, closed: 9 }, reasons: { requested: 6, sos: 1, brand_new_code: 2 } },
  }, "/uz/admin/service-access");
  const box = page.locator('[data-ai-id="admin.service-access"]');
  await expect(box).toContainText("Tekshiruvchi tayinlanmagan");
  await expect(box).toContainText("42");
  await expect(box).not.toContainText("brand_new_code");
  await fits(page);
  await shoot(page, "08-xizmat-sozlamalari");
  await box.getByRole("switch").click();
  await expect(box).toContainText("sozlanmagan");
  await expect(box.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await box.getByRole("button", { name: /Tekshiruvchi/ }).click();
  await expect(page.getByRole("option", { name: /Oddiy Mijoz/ })).toHaveCount(0);
  await page.getByRole("option", { name: /Madina Operatorova/ }).click();
  await box.getByLabel(/Almashtirish/).fill("400");
  await expect(box.getByRole("button", { name: "Saqlash" })).toBeDisabled();
  await box.getByLabel(/Almashtirish/).fill("45");
  await box.getByRole("button", { name: "Saqlash" }).click();
  await expect(box).not.toContainText("Tekshiruvchi tayinlanmagan");
  expect(mock.calls.find((c) => c.method === "PUT" && c.path === "/admin/service-options")?.body).toEqual({ reviewer_id: "u-op", phone: "+998555040111", cooldown_days: 45, asap_minutes: 15, day_minutes: 720 });
});

test("administration: level prices of a service and who a plan covers", async ({ page }) => {
  const mock = await open(page, ADMIN, {
    "/admin/services": { services: SERVICES },
    "/services/categories": { categories: [] },
    "/admin/services/s-ish/tiers": { trusted: 1, experienced: 1.5, expert: 2 },
    "PUT /admin/services/s-ish/tiers": (b: unknown) => b,
    "/admin/subscription-plans": { plans: [{ id: "p1", slug: "shaxsiy-advokat-standard", title: "Shaxsiy advokat", monthly_price: 99000, currency: "UZS", is_active: true }] },
    "/admin/subscription-plans/p1/versions": { items: [], versions: [] },
    "PUT /admin/family/plans/p1": (_b: unknown, url: URL) => ({ scope: url.searchParams.get("coverage"), relations: [] }),
  }, "/uz/admin/services");
  await page.locator(".aitem", { hasText: "Ish haqini undirish" }).getByRole("button", { name: "Mutaxassis darajasi narxi" }).click();
  const box = page.locator(".amodal__c");
  await expect(box.getByLabel(/Tajribali/)).toHaveValue("1.5");
  await shoot(page, "09-daraja-narxi");
  await box.getByLabel(/Tajribali/).fill("3");
  await expect(box).toContainText("qimmatroq");
  await expect(box.getByRole("button", { name: "Saqlash" })).toBeDisabled();
  await box.getByLabel(/Tajribali/).fill("1.75");
  await box.getByRole("button", { name: "Saqlash" }).click();
  await expect(box).toHaveCount(0);
  expect(mock.calls.find((c) => c.method === "PUT")?.body).toEqual({ trusted: 1, experienced: 1.75, expert: 2 });

  await page.goto("/uz/admin/tariffs");
  const cov = page.locator(".pcov");
  await expect(cov).toContainText("Hozirgi tanlov ko‘rinmaydi");
  await expect(cov.getByRole("radio", { checked: true })).toHaveCount(0);
  await cov.getByRole("radio", { name: "Turmush o‘rtoq", exact: true }).click();
  await cov.getByRole("button", { name: "Saqlash" }).click();
  await expect(cov.getByRole("radio", { checked: true })).toContainText("Hozirgi");
  await expect(cov.getByRole("button", { name: "Saqlash" })).toHaveCount(0);
  await shoot(page, "10-tarif-oila");
});

test("administration: an expert in one service, by approved work records and a reason", async ({ page }) => {
  let state: Record<string, unknown> = { status: "unassigned", evidence_valid: false };
  const rec = (id: string, workplace: string, from: string, to: string | null) => ({ id, status: "approved", experience_kind: "category_experience", workplace, positions: [{ title: "Advokat", started_at: from, ended_at: to, is_current: !to }], evidence: [{ id: `f-${id}`, file_name: "mehnat-daftarchasi.pdf", mime_type: "application/pdf", size: 1000, download_url: `/marketplace/experience/evidence/f-${id}` }], seller: { id: "u-adv", name: "Dilnoza Karimova" } });
  let short = true;
  const mock = await open(page, ADMIN, {
    "/admin/services": { services: SERVICES },
    "/services/categories": { categories: [] },
    "/marketplace/lawyers": { items: [{ user_id: "u-adv", name: "Dilnoza Karimova", region: "Toshkent shahri", rating: 4.8 }, { user_id: "u-2", name: "Akmal Yusupov", region: "Buxoro viloyati", rating: 0 }], total: 2 },
    "/admin/services/s-ish/experts/u-adv": () => state,
    "/call-center/marketplace/experience": { items: [rec("e1", "Mehnat huquqi markazi", "2017-03-01", null), rec("e2", "Adolat firmasi", "2015-01-10", "2017-02-01")], total: 2 },
    "PUT /admin/services/s-ish/experts/u-adv": (b: unknown) => {
      const d = b as { action: string; experience_ids: string[]; reason: string };
      if (d.action === "approve" && short) return ((short = false), { status: 422, json: { detail: { code: "seven_years_documented_experience_required" } } });
      return (state = { status: d.action === "approve" ? "approved" : "revoked", evidence_valid: true, experience_ids: ["e1", "e2"], reason: d.reason, reviewed_at: now });
    },
  }, "/uz/admin/services");
  await page.locator(".aitem", { hasText: "Ish haqini undirish" }).getByRole("button", { name: "Ekspert darajasi" }).click();
  const box = page.locator(".amodal__c");
  await expect(box).toContainText("Akmal Yusupov");
  await box.getByRole("button", { name: /Dilnoza Karimova/ }).click();
  await expect(box).toContainText("Ekspert darajasi berilmagan");
  await box.getByRole("button", { name: "Ekspert darajasini berish" }).click();
  await expect(box.getByRole("alert")).toHaveText("Kamida bitta tajriba yozuvini belgilang.");
  await box.locator(".cbx__row").nth(0).click();
  await box.getByRole("button", { name: "Ekspert darajasini berish" }).click();
  await expect(box.getByRole("alert")).toHaveText("Qaror asosini yozing.");
  await box.getByLabel("Qaror asosi").fill("Mehnat nizolari bo‘yicha 9 yil.");
  await shoot(page, "15-ekspert");
  await box.getByRole("button", { name: "Ekspert darajasini berish" }).click();
  await expect(box.getByRole("alert")).toHaveText("Belgilangan yozuvlar 7 yillik tajribani tasdiqlamaydi.");
  await box.locator(".cbx__row").nth(1).click();
  await box.getByRole("button", { name: "Ekspert darajasini berish" }).click();
  await expect(box).toContainText("Ekspert darajasi berilgan");
  await expect(box).toContainText("7 yillik talabga javob beradi");
  expect(mock.calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({ action: "approve", experience_ids: ["e1", "e2"], reason: "Mehnat nizolari bo‘yicha 9 yil." });
  await fits(page);
  await box.getByLabel("Qaror asosi").fill("Hujjat eskirgan.");
  await box.getByRole("button", { name: "Darajani olib qo‘yish" }).click();
  await expect(box).toContainText("Ekspert darajasi olib qo‘yilgan");
  expect(mock.calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({ action: "revoke", experience_ids: [], reason: "Hujjat eskirgan." });
  await expect(box).not.toContainText(/seven_years|u-adv|unassigned/);
});

test("a package is ordered without choosing who does it", async ({ page }) => {
  const seller = (id: string) => ({ user_id: id, first_name: "Yashirin", last_name: "Ism", role: "advokat", package_purchase_url: `/marketplace/packages/pk-1/purchase?seller=${id}`, package_eligibility: { eligible: true } });
  const pkg = { id: "pk-1", package_code: "BIZ_STANDARD", title: "Biznes start STANDARD", tariff: "STANDARD", price: 900000, category_title: "Biznes", duration: "1 oy", included: ["Shartnoma"], is_active: true };
  const mock = await open(page, CLIENT, { ...shop, "/service-packages": [pkg], "/service-packages/pk-1/eligible-sellers": { items: [seller("u-1"), seller("u-2")], package: pkg } }, "/uz/portal/client/packages");
  await page.locator('[data-ai-id="packages.order.pk-1"]').click();
  await expect(page.getByText("Mutaxassisni biz tanlaymiz").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Yashirin");
  expect(mock.count("POST", /purchase/)).toBe(0);
  await shoot(page, "12-paket");
});
