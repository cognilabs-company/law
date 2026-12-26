import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CALL_CENTER, CLIENT, mockBackend, signIn, openDirectory } from "../mock";
import { financials } from "../fixtures";
import { AGREEMENT_ID, COMPLAINT, HASH, ORDER_ID, REGIONS, SELLER, SERVICE, SERVICE_CONFIG, agreementRoutes, delivered, shopRoutes, withAgreement } from "./fixture";

// The specialist directory, kept behind the backend's switch (guide 2026-12-26).
test.beforeEach(({ page }) => openDirectory(page));

// Service workflow contract 2026-12-15 against a mocked backend.
test.setTimeout(180_000);
test.use({ locale: "uz-UZ", viewport: { width: 1280, height: 900 } });

async function draw(page: Page) {
  await page.locator(".swf-pad__canvas").scrollIntoViewIfNeeded();
  const box = (await page.locator(".swf-pad__canvas").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.6);
  await page.mouse.down();
  for (const [x, y] of [[0.2, 0.3], [0.3, 0.7], [0.45, 0.25], [0.6, 0.7], [0.8, 0.4]]) await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 3 });
  await page.mouse.up();
}

test("client signs the agreement by hand: normalised strokes, the context hash, consent", async ({ page }) => {
  const state = { order: withAgreement(["u-adv"]), signed: ["u-adv"] };
  const sent = { sign: [] as unknown[], create: [] as unknown[] };
  const mock = await mockBackend(page, await signIn(page, CLIENT, agreementRoutes(state, sent)));
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  const panel = page.locator(".swf-agr");
  await expect(panel.getByText("Imzolar: 1/2")).toBeVisible({ timeout: 60_000 });
  const submit = panel.getByRole("button", { name: "Imzolash" });
  await expect(submit).toBeDisabled();
  await draw(page);
  await expect(panel.getByText("Imzo tayyor.")).toBeVisible();
  await expect(submit).toBeDisabled();
  await panel.getByText("Men shartnoma matnini o'qidim").click();
  // Consent and a drawing are not enough: the text is opened first.
  await expect(submit).toBeDisabled();
  await panel.getByRole("button", { name: "Shartnomani yuklab olish" }).click();
  await expect(panel.getByRole("button", { name: "Qayta yuklab olish" })).toBeVisible();
  await submit.click();
  await expect(panel.getByText("Ikkala tomon imzoladi")).toBeVisible();
  const body = sent.sign[0] as { content_hash: string; consent: boolean; platform: string; strokes: number[][][] };
  expect(body).toMatchObject({ content_hash: HASH, consent: true, platform: "web" });
  for (const p of body.strokes.flat()) expect(p.every((n) => n >= 0 && n <= 1)).toBe(true);
  expect(JSON.stringify(body)).not.toMatch(/data:|<svg/);
  // Both signed: the stamped file comes through an authorised fetch.
  await expect(panel.getByRole("button", { name: "Imzolangan faylni yuklab olish" })).toBeVisible();
  expect(mock.refused).toEqual([]);
});

test("a changed document discards the drawing and asks again", async ({ page }) => {
  const state = { order: withAgreement(["u-adv"]), signed: ["u-adv"] };
  const routes = await signIn(page, CLIENT, {
    ...agreementRoutes(state),
    [`POST /private-agreements/${AGREEMENT_ID}/sign`]: { status: 409, json: { detail: { code: "agreement_content_changed" } } },
  });
  await mockBackend(page, routes);
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  const panel = page.locator(".swf-agr");
  await expect(panel.getByRole("button", { name: "Imzolash" })).toBeVisible({ timeout: 60_000 });
  await panel.getByRole("button", { name: "Shartnomani yuklab olish" }).click();
  await draw(page);
  await panel.getByText("Men shartnoma matnini o'qidim").click();
  await panel.getByRole("button", { name: "Imzolash" }).click();
  await expect(panel.getByText("Shartnoma matni o‘zgardi")).toBeVisible();
  // A fresh preview, a fresh consent and a new drawing are asked for.
  await expect(panel.getByText("Uchala qadamni bajaring", { exact: false })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Shartnomani yuklab olish" })).toBeVisible();
  await expect(panel.getByRole("checkbox")).not.toBeChecked();
  await expect(panel.getByRole("button", { name: "Imzolash" })).toBeDisabled();
});

test("a text replaced while the page is open drops the drawing; a failed re-read does not", async ({ page }) => {
  const state = { order: withAgreement(["u-adv"]), signed: ["u-adv"] };
  let hash = HASH;
  let listDown = false;
  const base = agreementRoutes(state);
  const list = base[`/marketplace/me/orders/${ORDER_ID}/agreements`] as () => unknown;
  const routes = await signIn(page, CLIENT, {
    ...base,
    [`/marketplace/me/orders/${ORDER_ID}/agreements`]: () => (listDown ? { status: 500, json: { detail: "x" } } : list()),
    [`/private-agreements/${AGREEMENT_ID}/signing-context`]: () => ({ content_hash: hash, consent_text: "Roziman", signed_user_ids: ["u-adv"], source_url: `/private-agreements/${AGREEMENT_ID}/source` }),
  });
  await mockBackend(page, routes);
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  const panel = page.locator(".swf-agr");
  await panel.getByRole("button", { name: "Shartnomani yuklab olish" }).click({ timeout: 60_000 });
  await draw(page);
  await panel.getByText("Roziman").click();
  const submit = panel.getByRole("button", { name: "Imzolash" });
  await expect(submit).toBeEnabled();
  const reread = async () => {
    const done = page.waitForResponse((r) => r.url().endsWith(`/orders/${ORDER_ID}/agreements`));
    await page.locator('[data-ai-id$=".refresh"]').first().click();
    await done;
  };
  listDown = true;
  await reread();
  await expect(submit).toBeEnabled();
  listDown = false;
  hash = "b".repeat(64);
  await reread();
  await expect(panel.getByText("Shartnoma matni o‘zgardi", { exact: false })).toBeVisible();
  await expect(submit).toBeDisabled();
});

test("a signed agreement is changed by a new version that names the one it replaces", async ({ page }) => {
  const both = ["u-adv", "u-client"];
  const state = { order: withAgreement(both, { start_url: `/marketplace/orders/${ORDER_ID}/start` }), signed: both };
  const sent = { sign: [] as unknown[], create: [] as unknown[] };
  await mockBackend(page, await signIn(page, ADVOCATE, agreementRoutes(state, sent)));
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  const panel = page.locator(".swf-agr");
  await panel.getByRole("button", { name: "Yangi versiya tuzish" }).click({ timeout: 60_000 });
  await panel.getByRole("button", { name: /Ilovada to‘ldirish/ }).click();
  await panel.locator(".swf-f--scope textarea").fill("Da’vo arizasi va sudda vakillik");
  await panel.locator(".swf-f--terms textarea").fill("To‘lov platforma orqali, maxfiylik saqlanadi, javobgarlik qonun bo‘yicha.");
  await panel.getByRole("button", { name: "Yangi versiyani yaratish" }).dblclick();
  await expect.poll(() => sent.create.length).toBe(1);
  expect(sent.create[0]).toMatchObject({ replaces_agreement_id: AGREEMENT_ID });
});

test("an unsent agreement survives a reload and is gone once sent", async ({ page }) => {
  const order = withAgreement([], { agreement: { required: true, status: "none" } });
  const sent = { sign: [] as unknown[], create: [] as unknown[] };
  const base = agreementRoutes({ order, signed: [] }, sent);
  const created = base[`/marketplace/me/orders/${ORDER_ID}/agreements`] as () => unknown;
  await mockBackend(page, await signIn(page, ADVOCATE, { ...base, [`/marketplace/me/orders/${ORDER_ID}/agreements`]: () => (sent.create.length ? created() : { items: [] }) }));
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  const panel = page.locator(".swf-agr");
  const terms = "To‘lov platforma orqali, maxfiylik saqlanadi, javobgarlik qonun bo‘yicha.";
  await panel.getByRole("button", { name: /Ilovada to‘ldirish/ }).click({ timeout: 60_000 });
  await panel.locator(".swf-f--scope textarea").fill("Da’vo arizasi va sudda vakillik");
  await panel.locator(".swf-f--terms textarea").fill(terms);
  await page.reload();
  await expect(panel.locator(".swf-f--terms textarea")).toHaveValue(terms, { timeout: 60_000 });
  await panel.getByRole("button", { name: "Shartnomani yaratish" }).click();
  await expect(panel.getByText("Imzolar: 0/2")).toBeVisible();
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("lexgo_agreement_draft:")))).toEqual([]);
});

test("Start stays shut while the agreement list cannot be read", async ({ page }) => {
  const state = { order: withAgreement(["u-adv"], { start_url: `/marketplace/orders/${ORDER_ID}/start` }), signed: ["u-adv"] };
  await mockBackend(page, await signIn(page, ADVOCATE, { ...agreementRoutes(state), [`/marketplace/me/orders/${ORDER_ID}/agreements`]: { status: 500, json: { detail: "x" } } }));
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  await expect(page.getByText("Shartnomani yuklab bo‘lmadi")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".mod-start").getByRole("button", { name: "Ishni boshlash" })).toBeDisabled();
});

test("the seller is told both signatures come before Start, and Start waits", async ({ page }) => {
  const state = { order: withAgreement([], { start_url: `/marketplace/orders/${ORDER_ID}/start` }), signed: [] as string[] };
  await mockBackend(page, await signIn(page, ADVOCATE, agreementRoutes(state)));
  await page.goto(`/uz/portal/advocate/marketplace-orders/${ORDER_ID}`);
  await expect(page.getByText("Ishni boshlashdan oldin shartnomada ikkala imzo bo‘lishi shart.")).toBeVisible({ timeout: 60_000 });
  const start = page.locator(".mod-start");
  await expect(start.getByText("Avval shartnoma imzolansin")).toBeVisible();
  await expect(start.getByRole("button", { name: "Ishni boshlash" })).toBeDisabled();
  await start.getByRole("button", { name: "Shartnomaga o‘tish" }).click();
  await expect(page.locator("#mod-agreement")).toBeFocused();
});

test("the rating carries the acceptance version; a changed version re-reads the order", async ({ page }) => {
  const bodies: unknown[] = [];
  let reads = 0;
  const routes = await signIn(page, CLIENT, {
    "/legal/compliance/capabilities": { capabilities: { result_acceptance: true } },
    [`/marketplace/me/orders/${ORDER_ID}`]: () => (reads++, delivered()),
    [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([{ stage: "full_payment", status: "paid", amount: 110000 }]),
    [`POST /marketplace/me/orders/${ORDER_ID}/rating`]: (b: unknown) => (bodies.push(b), { status: 409, json: { detail: { code: "result_acceptance_version_changed" } } }),
  });
  await mockBackend(page, routes);
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await expect(page.getByText("Natijani tekshiring")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Yakuniy to‘lov mutaxassisga hali o‘tkazilmagan.")).toBeVisible();
  const before = reads;
  await page.locator(".mko__stars button").nth(3).click();
  await page.locator(".mko__rate button.btn--grad").click();
  await expect(page.getByText("Natija yangilangan. Yangi holat bo‘yicha qayta baholang.")).toBeVisible();
  expect(bodies).toEqual([{ rating: 4, comment: "", version: 1 }]);
  await expect.poll(() => reads).toBeGreaterThan(before);
});

test("at the deadline the order is re-read, never approved locally", async ({ page }) => {
  let reads = 0;
  const routes = await signIn(page, CLIENT, {
    [`/marketplace/me/orders/${ORDER_ID}`]: () => (reads++, delivered({ result_acceptance: { status: "pending", deadline_at: new Date(Date.now() - 1000).toISOString(), remaining_seconds: 0, window_minutes: 120, version: 1 } })),
    [`/marketplace/me/orders/${ORDER_ID}/financials`]: financials([]),
  });
  await mockBackend(page, routes);
  await page.goto(`/uz/portal/client/marketplace-orders/${ORDER_ID}`);
  await expect(page.getByText("Muddat tugadi")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Natija qabul qilindi")).toHaveCount(0);
  const n = reads;
  await expect.poll(() => reads, { timeout: 30_000 }).toBeGreaterThan(n);
});

test("operator assigns corrective work with a zoned deadline and real instructions", async ({ page }) => {
  let ruled: Record<string, unknown> | null = null;
  const routes = await signIn(page, CALL_CENTER, {
    "/call-center/marketplace/complaints": { items: [COMPLAINT], total: 1, has_more: false },
    "/call-center/queue": { items: [] },
    "/call-center/calls": { items: [] },
    "POST /call-center/marketplace/complaints/mc-1/resolve": (b: unknown) => ((ruled = b as Record<string, unknown>), { status: "rework" }),
  });
  await mockBackend(page, routes);
  await page.goto("/uz/admin/call-center?view=queues");
  await page.getByRole("button", { name: "Eng eski ishni ochish" }).click({ timeout: 60_000 });
  const sheet = page.locator(".opx-sheet");
  await sheet.getByText("Asosli — qayta bajarilsin").click();
  await expect(sheet.getByText("Qayta ishlash muddati")).toBeVisible();
  await sheet.getByRole("textbox", { name: "Xulosa" }).fill("... !!! ...");
  await sheet.getByRole("button", { name: /qayta/i }).last().click();
  await expect(sheet.getByText("Sana va vaqtni tanlang.")).toBeVisible();
  await expect(sheet.getByText(/kamida 10/)).toBeVisible();
  // The first field in error (the deadline, above the note) takes the focus.
  await expect(sheet.locator(".crm-dt input.mpick__val")).toBeFocused();
  expect(ruled).toBeNull();
});

test("the admin console offers rework too, and asks for its deadline", async ({ page }) => {
  let ruled: Record<string, unknown> | null = null;
  const admin = { ...CALL_CENTER, id: "u-ccadm", name: "Test Admin", backendRole: "admin", roles: ["admin", "call_center"], permissions: ["callcenter.access", "leads.manage", "marketplace.experience.review", "users.manage"] };
  const routes = await signIn(page, admin, {
    "/call-center/marketplace/complaints": { items: [COMPLAINT], total: 1, has_more: false },
    "/call-center/queue": { items: [] },
    "/call-center/calls": { items: [] },
    "POST /call-center/marketplace/complaints/mc-1/resolve": (b: unknown) => ((ruled = b as Record<string, unknown>), { status: "rework" }),
  });
  await mockBackend(page, routes);
  await page.goto("/uz/admin/call-center?tab=mpComplaints");
  await page.locator(".esc__row").first().click({ timeout: 60_000 });
  await page.locator('[data-ai-id="call_center.mp_complaints.open"]').click();
  const dialog = page.locator("[role=dialog]").filter({ has: page.locator('[data-ai-id="call_center.mp_complaints.submit"]') }).last();
  // Once left out of this dialog: corrective work is a ruling here too.
  await dialog.getByText("Asosli — qayta bajarilsin").click();
  await expect(dialog.getByText("Qayta ishlash muddati")).toBeVisible();
  await dialog.getByRole("textbox").last().fill("Yetishmayotgan ikki bo‘limni qo‘shib, natijani qayta topshiring");
  await dialog.locator('[data-ai-id="call_center.mp_complaints.submit"]').click();
  await expect(dialog.getByText("Sana va vaqtni tanlang.")).toBeVisible();
  // The field in error comes into view with the focus in its date box.
  await expect(dialog.locator(".esc__dt input.mpick__val")).toBeFocused();
  expect(ruled).toBeNull();
});

test("the seller's service saves travel consent with region keys", async ({ page }) => {
  const saved: Record<string, unknown>[] = [];
  const routes = await signIn(page, ADVOCATE, {
    "/legal/compliance/capabilities": { capabilities: { travel: true } },
    "/regions": REGIONS,
    "/lawyers/me": { lawyer_name: "Test Advokat", region: "tashkent" },
    "/lawyers/me/services/manage": { items: [{ ...SERVICE, travel: { consent: false, regions: [] } }], profile: { region: "tashkent", verification_status: "approved" } },
    "/marketplace/me/services/s1/configuration": SERVICE_CONFIG,
    "PATCH /lawyers/me/services/s1": (b: unknown) => (saved.push(b as Record<string, unknown>), { ...SERVICE, ...(b as object) }),
    "PATCH /marketplace/me/services/s1/configuration": SERVICE_CONFIG,
  });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/advocate/services");
  await page.getByRole("article", { name: SERVICE.title }).getByRole("button", { name: "Tahrirlash" }).click();
  const travel = page.locator(".svtravel");
  await travel.getByText("Bu xizmat uchun boshqa viloyatga borishga roziman").click();
  await travel.getByRole("button", { name: "Samarqand viloyati" }).click();
  const policy = page.locator(".svform__policy");
  if (await policy.count()) await policy.click();
  await page.getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => saved.length).toBeGreaterThan(0);
  expect(saved[0]).toMatchObject({ travel_consent: true, travel_regions: ["samarkand"] });
});

test("a travel order needs a region and the cost acknowledgement", async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  await mockBackend(page, await signIn(page, CLIENT, shopRoutes((b) => (bodies.push(b), { status: 409, json: { detail: { code: "seller_travel_not_consented" } } }))));
  await page.goto(`/uz/lawyers/${SELLER}`);
  await page.getByRole("button", { name: "Sotib olish" }).last().click();
  const dialog = page.locator("[role=dialog]").filter({ hasText: "Xizmatni sotib olish" }).last();
  await dialog.getByRole("textbox").first().fill("Ajrashish bo'yicha maslahat kerak, bolalar masalasi bor");
  await dialog.getByRole("button", { name: "Ha, borishi kerak" }).click();
  // The exact sentence of contract §4.
  await expect(dialog.getByText("Komandirovka xarajatlari xizmat narxiga kirmaydi. Xarajatlar mijoz va advokat o‘rtasida alohida kelishiladi.")).toBeVisible();
  await dialog.locator(".mk-buy__send").click();
  // Each missing answer is said under its own field; the region gets the focus.
  await expect(dialog.getByText("Viloyatni tanlang.")).toBeVisible();
  await expect(dialog.getByText("Davom etish uchun xarajatlar haqidagi shartni tasdiqlang.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Qaysi viloyatga/ })).toBeFocused();
  expect(bodies).toEqual([]);
  await dialog.getByRole("button", { name: /Qaysi viloyatga/ }).click();
  await page.getByRole("option", { name: "Samarqand viloyati" }).click();
  await dialog.getByText("Tushundim, xarajatlar alohida kelishiladi").click();
  await dialog.locator(".mk-buy__send").click();
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]).toMatchObject({ travel_required: true, travel_region: "samarkand", travel_costs_acknowledged: true });
  await expect(dialog.getByText("Bu advokat ushbu viloyatga borishga rozilik bermagan.", { exact: false })).toBeVisible();
});
