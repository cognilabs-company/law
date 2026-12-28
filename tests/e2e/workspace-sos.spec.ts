import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADVOCATE, CLIENT, mockBackend, signIn } from "./mock";
import {
  ATTENDANCE_CATALOG,
  URGENT_DOC_CATALOG,
  adminSosRoutes,
  advocatePractice,
  advocateUrgentDoc,
  advocateWorkspaceRoutes,
  clientAttendanceHold,
  clientWorkspaceRoutes,
  inMin,
} from "./workspaceSosData";

// The 2026-12-21 web contract against a mocked backend: the client's three
// SOS journeys and their cases, the operator's permission request, the
// advocate's offer, document editor, decision and duty settings, and the
// SOS price editors. No request leaves the browser; payment pages are local.

test.use({ colorScheme: "light", locale: "uz-UZ" });
const hideDev = (page: Page) => page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
const PAY_URL = "https://pay.example.test/checkout/opaque-1";
const noTour = (page: Page, id: string) => page.addInitScript((k) => localStorage.setItem(`lexgo_onboarding_v1:${k}`, "1"), id);

async function paymentPage(page: Page) {
  await page.context().route(/pay\.example\.test/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>Provider</h1>" }));
}

test("client: an urgent document is chosen, described, summarised and paid with the catalog revision", async ({ page }) => {
  await paymentPage(page);
  await noTour(page, CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...clientWorkspaceRoutes({ docs: [], attendance: [] }), "POST /workspace/urgent-documents": { item: { key: "ud-new", status: "payment_pending" }, payment_url: PAY_URL } }));
  await page.goto("/uz/portal/client/sos?tab=document");
  await hideDev(page);
  const flow = page.locator('[data-ai-id="sos.doc"]');
  await expect(flow.locator('[data-code="sentence_appeal"]')).toContainText("Hozircha mavjud emas");
  await flow.locator('[data-ai-id="sos.doc.pay"]').click();
  await expect(flow).toContainText("Hujjat turini tanlang");
  expect(mock.count("POST", /^\/workspace\/urgent-documents$/)).toBe(0);
  await flow.locator('[data-code="prosecutor"]').click();
  await expect(flow.locator('[data-ai-id="sos.doc.summary"]')).toContainText("300 000 so‘m");
  await expect(flow.locator('[data-ai-id="sos.doc.summary"]')).toContainText("1 soat 30 daqiqa");
  await flow.locator('[data-ai-id="sos.doc.pay"]').click();
  await expect(flow).toContainText("Vaziyatni yozing");
  await flow.locator('[data-ai-id="sos.doc.description"]').fill("Tergovchi advokat bilan uchrashishga ruxsat bermayapti.");
  await flow.locator('[data-ai-id="sos.doc.provider.atmos"]').click();
  await flow.locator('[data-ai-id="sos.doc.pay"]').click();
  await page.waitForURL(/pay\.example\.test/);
  const sent = mock.calls.find((c) => c.method === "POST" && c.path === "/workspace/urgent-documents")?.body;
  expect(sent).toEqual({ code: "prosecutor", revision: 4, description: "Tergovchi advokat bilan uchrashishga ruxsat bermayapti.", provider: "atmos" });
});

test("client: a price change during checkout asks again before paying (W09)", async ({ page }) => {
  await paymentPage(page);
  await noTour(page, CLIENT.id);
  let catalog = URGENT_DOC_CATALOG;
  let posts = 0;
  const routes = clientWorkspaceRoutes({ docs: [], attendance: [] });
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...routes,
      "/workspace/urgent-documents": () => ({ role: "client", catalog, items: [] }),
      "POST /workspace/urgent-documents": (b: unknown) => {
        posts += 1;
        const body = b as { revision: number };
        if (body.revision === 4) {
          catalog = URGENT_DOC_CATALOG.map((c) => (c.code === "prosecutor" ? { ...c, price: 320000, revision: 5 } : c));
          return { status: 409, json: { detail: { code: "catalog_revision_changed" } } };
        }
        return { item: { key: "ud-2", status: "payment_pending" }, payment_url: PAY_URL };
      },
    }),
  );
  await page.goto("/uz/portal/client/sos?tab=document");
  await hideDev(page);
  const flow = page.locator('[data-ai-id="sos.doc"]');
  await flow.locator('[data-code="prosecutor"]').click();
  await flow.locator('[data-ai-id="sos.doc.description"]').fill("Shikoyat kerak");
  await flow.locator('[data-ai-id="sos.doc.pay"]').click();
  await expect(flow).toContainText("Narx yoki muddat o‘zgardi");
  await expect(flow.locator('[data-ai-id="sos.doc.summary"]')).toContainText("320 000 so‘m");
  expect(page.url()).not.toContain("pay.example.test");
  await flow.locator('[data-ai-id="sos.doc.pay"]').click();
  await page.waitForURL(/pay\.example\.test/);
  expect(posts).toBe(2);
});

test("client: the visit options are chosen and paid inside the same case; the destination goes along (W11)", async ({ page }) => {
  await paymentPage(page);
  await noTour(page, CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...clientWorkspaceRoutes({ docs: [] }), "POST /workspace/attendance/att-71/checkout": { item: { ...clientAttendanceHold(), status: "attendance_payment", selected: 1 }, checkout_url: PAY_URL } }));
  await page.goto("/uz/portal/client/sos");
  await hideDev(page);
  const card = page.locator('[data-case="att-71"]');
  await expect(card).toContainText("Tashrif variantini tanlang");
  await expect(card).toContainText("Sardor Misolov sizga boradi");
  await expect(card.locator(".wsx-hold")).toContainText("Advokat siz uchun band");
  await card.locator('[data-ai-id="sos.att.option.1"]').click();
  await expect(card.locator('[data-ai-id="sos.att.pay"]')).toContainText("900 000 so‘m");
  await card.locator("input.wsx-input").fill("Toshkent sh., Yunusobod tumani IIB, 3-xona");
  await card.locator('[data-ai-id="sos.att.pay"]').click();
  await page.waitForURL(/pay\.example\.test/);
  expect(mock.calls.find((c) => c.method === "POST" && c.path === "/workspace/attendance/att-71/checkout")?.body).toEqual({ option: 1, provider: "click", destination: "Toshkent sh., Yunusobod tumani IIB, 3-xona" });
});

test("client: an expired reservation closes payment and re-reads the case (W12)", async ({ page }) => {
  await noTour(page, CLIENT.id);
  let reads = 0;
  const routes = clientWorkspaceRoutes({ docs: [] });
  await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...routes,
      "/workspace/attendance": () => {
        reads += 1;
        return { catalog: ATTENDANCE_CATALOG, items: [{ ...clientAttendanceHold(), hold_until: reads === 1 ? new Date(Date.now() + 3000).toISOString() : new Date(Date.now() - 1000).toISOString(), status: reads === 1 ? "attendance_hold" : "expired", reason: "Band qilish vaqti tugadi" }], usage: {} };
      },
    }),
  );
  await page.goto("/uz/portal/client/sos");
  await hideDev(page);
  await expect(page.locator('[data-case="att-71"]')).toContainText("Tashrif variantini tanlang");
  await expect.poll(() => reads, { timeout: 15_000 }).toBeGreaterThan(1);
  // Off the live cases, and in the history with the reason instead of gone.
  await expect(page.locator('[data-ai-id="sos.active"] [data-row="att-71"]')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="sos.history"] [data-case="att-71"]')).toContainText("Band qilish vaqti tugadi");
});

test("client: cancelling with Other needs a written reason; nothing is preselected (W13)", async ({ page }) => {
  await noTour(page, CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...clientWorkspaceRoutes({ docs: [] }), "POST /workspace/attendance/att-71/cancel": { item: { ...clientAttendanceHold(), status: "cancelled" } } }));
  await page.goto("/uz/portal/client/sos");
  await hideDev(page);
  await page.locator('[data-case="att-71"] [data-ai-id="sos.att.cancel"]').click();
  const dlg = page.getByRole("dialog").filter({ has: page.locator('[data-ai-id="sos.cancel.submit"]') });
  await expect(dlg.getByRole("radio", { checked: true })).toHaveCount(0);
  await dlg.locator('[data-ai-id="sos.cancel.submit"]').click();
  await expect(dlg).toContainText("Sababni tanlang");
  await dlg.locator('[data-ai-id="sos.cancel.other"]').click();
  await dlg.locator('[data-ai-id="sos.cancel.submit"]').click();
  await expect(dlg).toContainText("Sababni bir necha so‘z bilan yozing");
  expect(mock.count("POST", /\/cancel$/)).toBe(0);
  await dlg.locator("textarea").fill("Boshqa advokat bilan kelishdim");
  await dlg.locator('[data-ai-id="sos.cancel.submit"]').click();
  await expect(dlg).toHaveCount(0);
  expect(mock.calls.find((c) => c.path === "/workspace/attendance/att-71/cancel")?.body).toEqual({ reason_code: "other", reason: "Boshqa advokat bilan kelishdim" });
});

test("client: the operator's permission request — allow once, and the controls go (W08)", async ({ page }) => {
  await noTour(page, CLIENT.id);
  let decided = false;
  const consent = { key: "cs-1", ticket_id: "t-9", ticket: { work_id: "SUP-120" }, operator: { name: "Dilshod Operator" }, action: "document", scope: "Prokurorga shikoyat so'rovini tayyorlash", status: "pending", expires_at: inMin(5) };
  const mock = await mockBackend(
    page,
    await signIn(page, CLIENT, {
      ...clientWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/consents": () => ({ items: decided ? [{ ...consent, status: "consumed", decision: "once" }] : [consent] }),
      "PATCH /workspace/consents/cs-1": () => ((decided = true), { ...consent, status: "once" }),
    }),
  );
  await page.goto("/uz/portal/client/sos");
  await hideDev(page);
  const card = page.locator('[data-consent="cs-1"]');
  await expect(card).toContainText("Operator ruxsat so‘rayapti");
  await expect(card).toContainText("Hujjat so‘rovini tayyorlash");
  await expect(card).toContainText("Dilshod Operator");
  await expect(card).toContainText("SUP-120");
  await expect(card).toContainText("Ruxsat to‘lov emas");
  await card.locator('[data-ai-id="sos.consent.once"]').click();
  await expect(card).toHaveCount(0);
  expect(mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ decision: "once" });
});

test("client: a consent request reaches any cabinet page through assist.consent", async ({ page }) => {
  await noTour(page, CLIENT.id);
  const consent = { key: "cs-2", ticket_id: "t-9", operator: { name: "Dilshod" }, action: "plan", status: "pending", expires_at: inMin(5) };
  let asked = false;
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/workspace/consents": () => ({ items: asked ? [consent] : [] }), "PATCH /workspace/consents/cs-2": { ...consent, status: "rejected" } }));
  await page.goto("/uz/portal/client/profile");
  await hideDev(page);
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(() => mock.count("GET", /^\/workspace\/consents/)).toBeGreaterThan(0);
  asked = true;
  await mock.push({ event: "assist.consent", consent_id: "cs-2" });
  const card = page.locator('[data-consent="cs-2"]');
  await expect(card).toContainText("Obuna tayyorlash");
  await card.locator('[data-ai-id="sos.consent.reject"]').click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ decision: "reject" });
});

test("client: a consent request is found without any event", async ({ page }) => {
  await noTour(page, CLIENT.id);
  const consent = { key: "cs-4", ticket_id: "t-9", operator: { name: "Dilshod" }, action: "plan", status: "pending", expires_at: inMin(9) };
  let asked = false;
  const mock = await mockBackend(page, await signIn(page, CLIENT, { "/workspace/consents": () => ({ items: asked ? [consent] : [] }) }));
  await page.goto("/uz/portal/client/profile");
  await expect.poll(() => mock.count("GET", /^\/workspace\/consents/), { timeout: 15_000 }).toBeGreaterThan(0);
  asked = true;
  await expect(page.locator('[data-consent="cs-4"]')).toContainText("Dilshod", { timeout: 20_000 });
});

test("client: a granted permission counts down to its end, not to an answer", async ({ page }) => {
  await noTour(page, CLIENT.id);
  const granted = { key: "cs-3", ticket_id: "t-9", operator: { name: "Dilshod Operator" }, action: "plan", status: "session", expires_at: inMin(8) };
  await mockBackend(page, await signIn(page, CLIENT, clientWorkspaceRoutes({ docs: [], attendance: [], consents: [granted] })));
  await page.goto("/uz/portal/client/sos");
  await hideDev(page);
  const card = page.locator('[data-consent="cs-3"]');
  await expect(card).toContainText("Operatorga ruxsat berilgan");
  await expect(card.locator(".wsx-consent__left")).toContainText(/Ruxsat tugashiga: [78]:\d\d/);
  await expect(card).not.toContainText("Javob uchun");
  await expect(card.locator('[data-ai-id="sos.consent.revoke"]')).toBeVisible();
});

test("client: the page offers a document and an advocate's presence, and no operator form", async ({ page }) => {
  await noTour(page, CLIENT.id);
  await mockBackend(page, await signIn(page, CLIENT, clientWorkspaceRoutes({ docs: [], attendance: [] })));
  // The old address of the operator's tab opens the first journey.
  await page.goto("/uz/portal/client/sos?tab=operator");
  await hideDev(page);
  await expect(page.getByRole("tab")).toHaveText(["Shoshilinch hujjat", "Tergov yoki sudda ishtirok"]);
  await expect(page.locator('[data-ai-id="sos.doc"]')).toBeVisible();
  await expect(page.locator(".wsx-hub")).not.toContainText("Operatorga murojaat");
  await expect(page.locator(".wsx-hub")).not.toContainText("bepul suhbat");
  await page.getByRole("tab", { name: "Shoshilinch hujjat" }).press("ArrowRight");
  await expect(page.locator('[data-ai-id="sos.att"]')).toBeVisible();
});

test("client: every SOS call link has the number the administrator set, or the centre's own when it cannot be read", async ({ page }) => {
  await noTour(page, CLIENT.id);
  let options: unknown = { phone: "+998712000001", hours: "24/7" };
  await mockBackend(page, await signIn(page, CLIENT, { ...clientWorkspaceRoutes({}), "/service-options": () => options }));
  await page.goto("/uz/portal/client/sos");
  await hideDev(page);
  const hub = page.locator(".wsx-hub");
  const tels = () => hub.locator('a[href^="tel:"]').evaluateAll((l) => [...new Set(l.map((x) => x.getAttribute("href")))]);
  await expect.poll(tels).toEqual(["tel:+998712000001"]);
  await expect(hub.locator('[data-ai-target="sos:call"]')).toContainText("+998 71 200 00 01");
  options = { status: 503, json: { detail: "down" } };
  await page.reload();
  await expect(hub.locator('[data-ai-target="sos:call"]')).toContainText("+998 55 504 01 11");
  expect(await tels()).toEqual(["tel:+998555040111"]);
  if (process.env.LAW_SHOTS) await page.screenshot({ path: `${process.env.LAW_SHOTS}/sos-raqam.png` });
});

test("client: attendance starts with plan minutes and no GPS; the destination is optional text", async ({ page }) => {
  await noTour(page, CLIENT.id);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...clientWorkspaceRoutes({ docs: [], attendance: [] }), "POST /workspace/attendance": { item: { uid: "att-9", status: "ready_for_assignment" } } }));
  await page.goto("/uz/portal/client/sos?tab=attendance");
  await hideDev(page);
  const flow = page.locator('[data-ai-id="sos.att"]');
  await expect(flow.locator('[data-direction="economic"]')).toContainText("Hozircha mavjud emas");
  await flow.locator('[data-direction="criminal"]').click();
  await flow.locator('[data-ai-id="sos.att.description"]').fill("Akamni tergovga chaqirishdi");
  await expect(flow).toContainText("21 daqiqa qoldi");
  await flow.locator('[data-ai-id="sos.att.start"]').click();
  await expect.poll(() => mock.calls.find((c) => c.method === "POST" && c.path === "/workspace/attendance")?.body).toEqual({ direction: "criminal", revision: 2, description: "Akamni tergovga chaqirishdi", provider: "subscription" });
  // No payment page opens for plan minutes, so the page says the request went.
  await expect(page.locator(".ntf__t", { hasText: "Maslahat so‘rovi yuborildi" })).toBeVisible();
});

test("advocate: an SOS offer opens with a countdown; accept is sent once (§3)", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, { ...advocateWorkspaceRoutes({ docs: [], attendance: [] }), "POST /marketplace/me/sos/sos-5/offer-response": {} }));
  await page.goto("/uz/portal/advocate/urgent");
  await hideDev(page);
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await mock.push({ event: "sos.assignment_offer", sos_id: "sos-5", kind: "urgent_document", direction: "criminal", summary: "Prokurorga shikoyat kerak", deadline_at: inMin(2) });
  const card = page.locator('[data-ai-id="sos.offer"]');
  await expect(card).toContainText("Yangi SOS taklifi");
  await expect(card).toContainText("Shoshilinch hujjat · Jinoyat ishlari");
  await expect(card.locator(".wsx-hold")).toContainText(/Javob uchun: [12]:\d\d/);
  await card.locator('[data-ai-id="sos.offer.accept"]').dblclick();
  await expect(card).toContainText("Ishni ochish");
  expect(mock.count("POST", /offer-response$/)).toBe(1);
  expect(mock.calls.find((c) => c.path.endsWith("offer-response"))?.body).toEqual({ decision: "accept" });
});

test("advocate: an open offer is still there after a reload, with no event at all", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  let open = true;
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/sos": () => ({ items: open ? [{ id: "sos-9", category: "urgent_document", status: "lawyer_offered", title: "Prokuror nomiga shikoyat", direction: "criminal", lawyer_accept_deadline_at: inMin(2) }] : [] }),
    }),
  );
  await page.goto("/uz/portal/advocate/profile");
  const card = page.locator('[data-ai-id="sos.offer"]');
  await expect(card).toContainText("Prokuror nomiga shikoyat", { timeout: 15_000 });
  await expect(card).toContainText("Jinoyat ishlari");
  await page.reload();
  await expect(card).toContainText("Prokuror nomiga shikoyat", { timeout: 15_000 });
  // Passed on to a colleague: the card goes without a word from this page.
  open = false;
  await expect(card).toHaveCount(0, { timeout: 25_000 });
  expect(mock.count("POST", /offer-response$/)).toBe(0);
});

test("advocate: an accepted call for help moves on the way, arrived, done", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  let status = "assigned";
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "/workspace/sos": () => ({ items: [{ id: "sos-12", category: "other", status, title: "IIBga chaqirishdi", description: "Mijoz IIBda kutmoqda", direction: "criminal", created_at: inMin(-5) }] }),
      "PATCH /sos/sos-12": (b: unknown) => ((status = (b as { status: string }).status), { id: "sos-12", status }),
    }),
  );
  await page.goto("/uz/portal/advocate/urgent");
  await hideDev(page);
  const card = page.locator('[data-case="sos-12"]');
  await expect(card).toContainText("Mijoz IIBda kutmoqda", { timeout: 15_000 });
  await card.getByRole("button", { name: "Yo‘ldaman" }).click();
  await card.getByRole("button", { name: "Yetib keldim" }).click();
  await card.getByRole("button", { name: "Ishni yakunlash" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Ishni yakunlash" }).click();
  await expect(card).toHaveCount(0);
  expect(mock.calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ status: "on_the_way" }, { status: "arrived" }, { status: "completed" }]);
});

test("advocate: declining sends a reason; a taken offer just closes (W06)", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      "POST /marketplace/me/sos/sos-6/offer-response": {},
      "POST /marketplace/me/sos/sos-7/offer-response": { status: 409, json: { detail: { code: "offer_not_active" } } },
    }),
  );
  await page.goto("/uz/portal/advocate/urgent");
  await hideDev(page);
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await mock.push({ event: "sos.assignment_offer", sos_id: "sos-6", kind: "attendance", deadline_at: inMin(3) });
  const card = page.locator('[data-sos="sos-6"]');
  await card.locator('[data-ai-id="sos.offer.reject"]').click();
  await expect(card.locator('[data-ai-id="sos.offer.send-reject"]')).toBeDisabled();
  await card.getByRole("radio", { name: "Hozir bandman" }).click();
  await card.locator('[data-ai-id="sos.offer.send-reject"]').click();
  await expect(card).toHaveCount(0);
  expect(mock.calls.find((c) => c.path.endsWith("sos-6/offer-response"))?.body).toEqual({ decision: "reject", reason: "Hozir bandman" });
  await mock.push({ event: "sos.assignment_offer", sos_id: "sos-7", deadline_at: inMin(3) });
  await page.locator('[data-sos="sos-7"] [data-ai-id="sos.offer.accept"]').click();
  await expect(page.locator('[data-sos="sos-7"]')).toHaveCount(0);
  await expect(page.locator(".ntf, [role=status]").filter({ hasText: "Bu taklif endi mavjud emas" }).first()).toBeVisible();
});

test("advocate: the document draft is saved privately with the item revision, then delivered after confirmation", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  let rev = 3;
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ attendance: [] }),
      "PUT /workspace/urgent-documents/ud-31/result": (b: unknown) => {
        const body = b as { deliver: boolean; text: string };
        rev += 1;
        return { ...advocateUrgentDoc(), revision: rev, text: body.text, status: body.deliver ? "completed" : "assigned" };
      },
    }),
  );
  await page.goto("/uz/portal/advocate/urgent");
  await hideDev(page);
  const ed = page.locator('[data-ai-id="sos.work.editor"]');
  await expect(ed).toHaveValue(/Toshkent shahar prokuroriga/);
  await expect(page.locator('[data-ai-id="sos.work.saved"]')).toContainText("Qoralama mijozga ko‘rinmaydi");
  await ed.fill("Toshkent shahar prokuroriga\n\nShikoyat matni");
  await expect(page.locator('[data-ai-id="sos.work.saved"]')).toContainText("Saqlanmagan");
  await page.locator('[data-ai-id="sos.work.save"]').click();
  await expect(page.locator('[data-ai-id="sos.work.saved"]')).toContainText("Saqlandi");
  await page.locator('[data-ai-id="sos.work.deliver"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "Mijozga topshirish" }).click();
  await expect.poll(() => mock.calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([
    { revision: 3, text: "Toshkent shahar prokuroriga\n\nShikoyat matni", deliver: false },
    { revision: 4, text: "Toshkent shahar prokuroriga\n\nShikoyat matni", deliver: true },
  ]);
});

test("advocate: after the consultation the visit is offered with the destination; a refused decision says why (W10)", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  let tries = 0;
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...advocateWorkspaceRoutes({ docs: [] }),
      "POST /workspace/attendance/att-71/decision": () => (++tries === 1 ? { status: 409, json: { detail: { code: "call_not_completed" } } } : { uid: "att-71", status: "attendance_hold" }),
    }),
  );
  await page.goto("/uz/portal/advocate/urgent");
  await hideDev(page);
  const card = page.locator('[data-case="att-71"]');
  await card.locator('[data-ai-id="sos.work.destination"]').fill("Yunusobod tumani IIB");
  await card.locator('[data-ai-id="sos.work.offer"]').click();
  await expect(card).toContainText("Suhbat hali bo‘lmagan yoki tugamagan");
  await card.locator('[data-ai-id="sos.work.offer"]').click();
  await expect.poll(() => mock.calls.filter((c) => c.path.endsWith("/decision")).map((c) => c.body)).toEqual([
    { action: "offer", destination: "Yunusobod tumani IIB" },
    { action: "offer", destination: "Yunusobod tumani IIB" },
  ]);
});

test("advocate: SOS lists that cannot be read say so with a retry instead of loading forever", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  let broken = true;
  const base = advocateWorkspaceRoutes({ attendance: [] });
  const fail = { status: 500, json: { detail: "boom" } };
  await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      ...base,
      "/workspace/urgent-documents": () => (broken ? fail : base["/workspace/urgent-documents"]),
      "/workspace/attendance": () => (broken ? fail : base["/workspace/attendance"]),
    }),
  );
  await page.goto("/uz/portal/advocate/urgent");
  await hideDev(page);
  const panel = page.locator('[data-ai-id="sos.work"]');
  const failed = panel.locator('[data-ai-id="sos.work.failed"]');
  await expect(failed).toContainText("SOS ishlarini yuklab bo‘lmadi", { timeout: 15_000 });
  await expect(panel.locator(".wsx-skel")).toHaveCount(0);
  await expect(panel).not.toContainText("Hozircha SOS ishi yo‘q");
  broken = false;
  await failed.locator('[data-ai-id="sos.work.retry"]').click();
  await expect(failed).toHaveCount(0);
  await expect(panel.locator('[data-ai-id="sos.work.editor"]')).toBeVisible();
});

test("advocate: duty settings re-read before the PUT and keep what the card does not edit (§3)", async ({ page }) => {
  await noTour(page, ADVOCATE.id);
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/lawyers/me": { lawyer_name: "Test Advokat", region: "tashkent", bio: "", languages: ["uz"], specializations: [], experience_years: 8 },
      ...advocateWorkspaceRoutes(),
      "/workspace/practice": () => ({ ...advocatePractice(), notification_channel: "push" }),
      "PUT /workspace/practice": (b: unknown) => ({ ...advocatePractice(), ...(b as object) }),
    }),
  );
  await page.goto("/uz/portal/advocate/profile?tab=work");
  await hideDev(page);
  const card = page.locator('[data-ai-id="profile.duty"]');
  await expect(card).toContainText("Navbatchilik va ish qabul qilish");
  await expect(card.locator('[data-direction="administrative"]')).toContainText("Tekshiruvda");
  await expect(card.locator('[data-ai-id="profile.duty.spec-note"]')).toContainText("barcha ishlar keladi");
  await card.locator('[data-value="YTH"]').click();
  await expect(card.locator('[data-ai-id="profile.duty.spec-note"]')).toContainText("Ixtisosligi belgilanmagan ishlar ham kelmasligi mumkin");
  await card.locator('[data-ai-id="profile.duty.ordinary"]').click();
  await card.locator('[data-ai-id="profile.duty.save"]').click();
  await expect.poll(() => mock.count("PUT", /^\/workspace\/practice$/)).toBe(1);
  const gets = mock.calls.filter((c) => c.path === "/workspace/practice").map((c) => c.method);
  expect(gets.slice(-2)).toEqual(["GET", "PUT"]);
  expect(mock.calls.find((c) => c.method === "PUT")?.body).toEqual({
    notification_channel: "push",
    directions: ["criminal", "civil", "economic", "administrative"],
    specialties: ["YTH"],
    sos: true,
    on_duty: true,
    ordinary_during_sos: true,
    schedule: [{ days: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" }],
  });
});

test("legal specialist: no SOS switches, only civil and economic", async ({ page }) => {
  const LAWYER = { ...ADVOCATE, id: "u-law", role: "lawyer" as const, backendRole: "yurist" };
  await noTour(page, LAWYER.id);
  await mockBackend(page, await signIn(page, LAWYER, { "/lawyers/me": { lawyer_name: "Test Yurist", region: "tashkent", languages: ["uz"], specializations: [] }, "/workspace/practice": { ...advocatePractice(), role: "yurist", directions: ["civil"], sos: false } }));
  await page.goto("/uz/portal/lawyer/profile?tab=work");
  await hideDev(page);
  const card = page.locator('[data-ai-id="profile.duty"]');
  await expect(card.locator('[data-direction="civil"]')).toBeVisible();
  await expect(card.locator('[data-direction="economic"]')).toBeVisible();
  await expect(card.locator('[data-ai-id="profile.duty.sos"]')).toHaveCount(0);
  await expect(card.locator('[data-direction="criminal"]')).toHaveCount(0);
});

test("admin: a document price is edited with its revision; a conflict shows old and new values (§6)", async ({ page }) => {
  let conflict = true;
  const mock = await mockBackend(
    page,
    await signIn(page, ADMIN, {
      ...adminSosRoutes(),
      "/workspace/urgent-documents": () => ({ role: "admin", manage: true, catalog: URGENT_DOC_CATALOG.map((c) => (c.code === "expert" && !conflict ? { ...c, price: 330000, revision: 5 } : c)), items: [], offer_timeout: { seconds: 60, revision: 3 } }),
      "PUT /workspace/urgent-documents/catalog/expert": () => (conflict ? ((conflict = false), { status: 409, json: { detail: { code: "revision_conflict" } } }) : {}),
      "PUT /workspace/urgent-documents/offer-timeout": {},
    }),
  );
  await page.goto("/uz/admin/sos-settings");
  await hideDev(page);
  const row = page.locator('[data-code="expert"]');
  await row.locator('[data-ai-id="admin.sos-prices.edit.expert"]').click();
  const box = page.locator(".amodal__c");
  await box.getByLabel("Narx, so‘m").fill("0");
  await expect(box).toContainText("Narx musbat son bo‘lsin");
  await box.getByLabel("Narx, so‘m").fill("310000");
  await expect(box.getByLabel("Narx, so‘m")).toHaveValue("310 000");
  await box.getByRole("button", { name: "Saqlash" }).click();
  await expect(box).toContainText("Eski: 300 000 so‘m · 2 soat. Yangi: 330 000 so‘m · 2 soat.");
  await expect(box.getByLabel("Narx, so‘m")).toHaveValue("330 000");
  await box.getByRole("button", { name: "Bekor qilish" }).click();
  await expect(row).toContainText("330 000 so‘m");
  expect(mock.calls.find((c) => c.method === "PUT")?.body).toEqual({ revision: 4, price: 310000, minutes: 120, enabled: true });
  const to = page.locator('[data-ai-id="admin.sos-prices.timeout"]');
  await to.fill("4");
  await expect(page.getByText("Soniya 5 dan 3 600 gacha")).toBeVisible();
  await to.fill("45");
  await to.locator("xpath=ancestor::div[contains(@class,'wsx-atimeout')]").getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => mock.calls.find((c) => c.path.endsWith("offer-timeout"))?.body).toEqual({ revision: 3, seconds: 45 });
});
