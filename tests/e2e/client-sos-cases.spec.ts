import { expect, test, type Page } from "@playwright/test";
import { CLIENT, mockBackend, signIn, type Routes } from "./mock";
import { ATTENDANCE_CATALOG, agoMin, clientWorkspaceRoutes } from "./workspaceSosData";

// The client's SOS cases as the backend sends them (sos_record_to_dict,
// attendance.py show, urgent_docs.py item): exact states, the operator's
// payment, the history, and the page of one case. Mocked backend only.

test.use({ colorScheme: "light", locale: "uz-UZ" });
const PAY_URL = "https://pay.example.test/checkout/opaque-2";

const sos = (over: Record<string, unknown> = {}) => ({
  id: "sos-1",
  category: "traffic_accident",
  title: "SOS traffic_accident",
  status: "operator_connected",
  description: "Chorrahada to‘qnashuv bo‘ldi.",
  region: "tashkent",
  client_user_id: CLIENT.id,
  operator_user_id: "u-cc",
  operator_name: "Dilshod Operator",
  assigned_seller_user_id: null,
  chat_room_id: "room-1",
  operator_call_id: "call-1",
  payment_id: null,
  payment_status: "not_created",
  direction: null,
  specialty: null,
  destination: null,
  timeline: [{ status: "operator_connected", at: agoMin(9), actor_user_id: "u-cc" }],
  terminal: false,
  created_at: agoMin(10),
  ...over,
});
const call = (status: string, seat: string) => ({ id: "call-1", room_id: "room-1", call_type: "audio", status, participants: [{ user_id: "u-cc", name: "Dilshod Operator", role: "operator", status: "joined" }, { user_id: CLIENT.id, name: CLIENT.name, role: "client", status: seat }] });

async function open(page: Page, url: string, routes: Routes) {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), CLIENT.id);
  await page.context().route(/pay\.example\.test/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<h1>Provider</h1>" }));
  const mock = await mockBackend(page, await signIn(page, CLIENT, routes));
  await page.goto(url);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  return mock;
}

test("an operator on the case is not an advocate, and only a waiting case says no call is connected", async ({ page }) => {
  await open(page, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({ attendance: [], docs: [{ id: "doc-1", code: "prosecutor", title: "Prokuror nomiga shikoyat", status: "ready_for_assignment", description: "Shikoyat", created_at: agoMin(5), deadline_at: null, result: "", payment_url: null, amount: 300000, revision: 0 }], sos: [sos(), sos({ id: "sos-2", category: "search", title: "SOS search", status: "operator_ringing", operator_name: "", chat_room_id: null, operator_call_id: null, timeline: [] })] }),
    "/sos/sos-1": sos(),
    "/sos/sos-2": sos({ id: "sos-2", category: "search", title: "SOS search", status: "operator_ringing", operator_name: "", chat_room_id: null, operator_call_id: null, timeline: [] }),
    "/secure-chats/room-1/calls/call-1": call("ended", "left"),
  });
  // Beside the page: one line each, a document opens in place.
  const rows = page.locator('[data-ai-id="sos.active"]');
  await expect(rows.locator("li")).toHaveCount(3);
  await expect(rows).not.toContainText("traffic_accident");
  await rows.locator('[data-row="doc-1"]').click();
  // While a document waits for its advocate, the operator is one tap away.
  await expect(page.locator('[data-case="doc-1"] [data-ai-id="sos.doc.call"]')).toHaveAttribute("href", /^tel:/);
  await rows.locator('[data-row="sos-1"]').click();
  await page.waitForURL(/\/sos\/sos-1$/);
  const taken = page.locator('[data-case="sos-1"]');
  await expect(taken).toContainText("Yo‘l-transport hodisasi");
  await expect(taken).toContainText("Operator siz bilan ishlamoqda");
  await expect(taken).toContainText("Operator bilan suhbat tugadi");
  await expect(taken).not.toContainText("Advokat biriktirildi");
  await expect(taken).not.toContainText("ulanmagan");
  await page.goto("/uz/portal/client/sos/sos-2");
  // Nobody has answered yet: said once, with the operators' number to call first.
  const waiting = page.locator('[data-case="sos-2"]');
  await expect(waiting).toContainText("Murojaatingiz operatorga yetdi");
  await expect(waiting.locator('[data-ai-id="sos.op.phone"]')).toHaveAttribute("href", /^tel:/);
  await expect(waiting.locator('a[href^="tel:"]')).toHaveCount(1);
});

test("the operator's payment shows its sum and opens a fresh payment page", async ({ page }) => {
  let status = "operator_connected";
  const mock = await open(page, "/uz/portal/client/sos/sos-1", {
    ...clientWorkspaceRoutes({ attendance: [], docs: [] }),
    "/sos/sos-1": () => sos(status === "payment_pending" ? { status, payment_id: "pay-1", payment_status: "pending" } : { status }),
    "/payments/pay-1": { id: "pay-1", amount: 700000, currency: "UZS", status: "pending", method: "atmos", kind: "sos", description: "sos", created_at: agoMin(1) },
    "POST /payments/pay-1/atmos/checkout": { payment_id: "pay-1", status: "pending", payment_url: PAY_URL },
  });
  const card = page.locator('[data-case="sos-1"]');
  await expect(card).toContainText("Operator siz bilan ishlamoqda");
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 15_000 }).toBeGreaterThan(0);
  status = "payment_pending";
  // The page reads the case again by itself; no reload.
  await mock.push({ event: "notification.created", notification: { kind: "sos.payment_requested", title: "SOS xizmati uchun to‘lov", data: { sos_id: "sos-1" } }, unread_count: 1 });
  await expect(card.locator('[data-ai-id="sos.op.pay"]')).toContainText("700 000 so‘m");
  await expect(card.locator('[data-ai-id="sos.op.cancel"]')).toContainText("To‘lovdan voz kechish");
  await card.locator('[data-ai-id="sos.op.pay"]').click();
  await page.waitForURL(/pay\.example\.test/);
  expect(mock.count("POST", /^\/payments\/pay-1\/atmos\/checkout$/)).toBe(1);
});

test("a call for help is cancelled with a reason, as a note the route keeps", async ({ page }) => {
  let status = "operator_ringing";
  const mock = await open(page, "/uz/portal/client/sos/sos-1", {
    ...clientWorkspaceRoutes({ attendance: [], docs: [] }),
    "/sos/sos-1": () => sos({ status, timeline: [] }),
    "PATCH /sos/sos-1": () => ((status = "cancelled"), { id: "sos-1", status }),
  });
  await page.locator('[data-case="sos-1"] [data-ai-id="sos.op.cancel"]').click();
  await page.locator('[data-ai-id="sos.cancel.changed_mind"]').click();
  await page.locator('[data-ai-id="sos.cancel.submit"]').click();
  await expect(page.locator('[data-case="sos-1"]')).toContainText("Bekor qilindi");
  expect(mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "cancelled", note: "Fikrimdan qaytdim" });
});

test("closed cases stay in the history with what to do next", async ({ page }) => {
  await open(page, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({
      attendance: [{ id: "att-9", status: "expired", created_at: agoMin(300), direction: "criminal", active_call_id: null, description: "Tergov", destination: "", room_id: null, hold_until: null, checkout_url: null, amount: 150000, options: ATTENDANCE_CATALOG[0].options, selected: null }],
      docs: [],
      sos: [sos({ id: "sos-f", status: "false_alarm" }), sos({ id: "att-9", category: "urgent_attendance", title: "Tergov yoki sudda ishtirok", status: "expired" })],
    }),
  });
  const hist = page.locator('[data-ai-id="sos.history"]');
  await expect(hist.locator("li")).toHaveCount(2);
  await expect(hist.locator('[data-case="sos-f"]')).toContainText("Asossiz chaqiruv sifatida yopildi");
  await expect(hist.locator('[data-case="att-9"]')).toContainText("yangi so‘rov yuboring");
  await expect(page.locator('[data-ai-id="sos.active"]')).toHaveCount(0);
});

const visit = (over: Record<string, unknown> = {}) => ({ id: "att-1", status: "attendance_payment", created_at: agoMin(80), direction: "criminal", active_call_id: null, description: "Akamni tergovga chaqirishdi.", destination: "Yunusobod IIB", room_id: "room-5", hold_until: new Date(Date.now() + 600_000).toISOString(), checkout_url: PAY_URL, amount: 900000, options: ATTENDANCE_CATALOG[0].options, selected: 1, ...over });
const visitRecord = (over: Record<string, unknown> = {}) =>
  sos({
    id: "att-1",
    category: "urgent_attendance",
    title: "Tergov yoki sudda ishtirok",
    status: "attendance_payment",
    operator_name: "",
    operator_call_id: null,
    chat_room_id: "room-5",
    direction: "criminal",
    destination: "Yunusobod IIB",
    description: "Akamni tergovga chaqirishdi.",
    payment_id: "pay-9",
    payment_status: "pending",
    timeline: ["payment_pending", "ready_for_assignment", "lawyer_offered", "consulting", "attendance_hold", "attendance_payment"].map((status, i) => ({ status, at: agoMin(80 - i * 10), actor_user_id: null })),
    ...over,
  });

test("one case on its own page: the state, the steps and two separate receipts", async ({ page }) => {
  await open(page, "/uz/portal/client/sos", { ...clientWorkspaceRoutes({ docs: [], attendance: [visit()], sos: [visitRecord()] }), "/sos/att-1": visitRecord() });
  await page.locator('[data-case="att-1"] [data-ai-id="sos.case.details"]').click();
  await page.waitForURL(/\/portal\/client\/sos\/att-1$/);
  await expect(page.locator('[data-case="att-1"]')).toContainText("Tashrif to‘lovi");
  await expect(page.locator('[data-case="att-1"] [data-ai-id="sos.case.details"]')).toHaveCount(0);
  const receipts = page.locator('[data-ai-id="sos.case.receipts"]');
  await expect(receipts.locator('[data-receipt="consultation"]')).toHaveAttribute("data-state", "paid");
  await expect(receipts.locator('[data-receipt="visit"]')).toContainText("900 000 so‘m");
  await expect(receipts.locator('[data-receipt="visit"]')).toHaveAttribute("data-state", "due");
  await expect(page.locator('[data-ai-id="sos.case.steps"] li')).toHaveCount(7);
  await expect(page.locator('[data-ai-id="sos.case.steps"] [aria-current="step"]')).toContainText("Tashrif to‘lovi kutildi");
  await expect(page.locator(".wsx-side")).toContainText("Yunusobod IIB");
});

test("a visit paid with plan minutes may be cancelled while it waits; a paid one may not (§5)", async ({ page }) => {
  let plan = true;
  await open(page, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({ docs: [], attendance: [visit({ status: "ready_for_assignment", selected: null, checkout_url: null, hold_until: null, amount: 0 })] }),
    "/sos/me": () => ({ items: [visitRecord({ status: "ready_for_assignment", payment_status: plan ? "subscription" : "paid", timeline: [...(plan ? [] : [{ status: "payment_pending", at: agoMin(9) }]), { status: "ready_for_assignment", at: agoMin(8) }] })] }),
  });
  await expect(page.locator('[data-case="att-1"] [data-ai-id="sos.att.cancel"]')).toBeVisible();
  plan = false;
  await page.reload();
  await expect(page.locator('[data-case="att-1"]')).toContainText("Advokat qidirilmoqda");
  await expect(page.locator('[data-case="att-1"] [data-ai-id="sos.att.cancel"]')).toHaveCount(0);
});

test("a case that is not the client's says so; a failed read can be tried again", async ({ page }) => {
  let up = false;
  await open(page, "/uz/portal/client/sos/none", { ...clientWorkspaceRoutes(), "/sos/none": { status: 404, json: { detail: { code: "sos_not_found" } } }, "/sos/sos-1": () => (up ? sos() : { status: 503, json: { detail: "down" } }) });
  await expect(page.locator('[data-ai-id="sos.case.gone"]')).toBeVisible();
  await page.goto("/uz/portal/client/sos/sos-1");
  await expect(page.locator('[data-ai-id="sos.case.failed"]')).toBeVisible({ timeout: 20_000 });
  up = true;
  await page.locator('[data-ai-id="sos.case.retry"]').click();
  await expect(page.locator('[data-case="sos-1"]')).toContainText("Operator siz bilan ishlamoqda");
});
