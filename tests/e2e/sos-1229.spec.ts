import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn } from "./mock";
import { ATTENDANCE_CATALOG, URGENT_DOC_CATALOG, advocateDocWindow, advocateUrgentDoc, advocateWorkspaceRoutes, agoMin, clientWorkspaceRoutes, inMin } from "./workspaceSosData";

// SOS 2 and 3 as the web guides of 2026-12-28 describe them, against a mocked
// backend: a trial charges nothing and opens no payment page; the server rings
// the advocate and the client joins; a document is written from the sample,
// the assistant's draft or Word, and leaves only on a confirmation.

test.use({ colorScheme: "light", locale: "uz-UZ" });

const trialDocs = URGENT_DOC_CATALOG.map((c) => ({ ...c, title: `Sinov · ${c.title}`, trial: true, enabled: true, revision: 12280001, template_url: `/workspace/urgent-documents/templates/${c.code}.docx` }));
const trialVisits = ATTENDANCE_CATALOG.map((c) => ({ ...c, trial: true, fee: 50000, minutes: 15, hold_minutes: 10, revision: 12280001 }));

async function open(page: Page, who: typeof CLIENT, url: string, routes: Record<string, unknown>) {
  await page.addInitScript((k) => localStorage.setItem(`lexgo_onboarding_v1:${k}`, "1"), who.id);
  const mock = await mockBackend(page, await signIn(page, who, routes));
  await page.goto(url);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  return mock;
}
/** The microphone answers yes or no without a device. */
const microphone = (page: Page, yes: boolean) =>
  page.addInitScript((ok) => {
    navigator.mediaDevices.getUserMedia = async () => {
      if (!ok) throw new DOMException("no", "NotAllowedError");
      return new AudioContext().createMediaStreamDestination().stream;
    };
  }, yes);
const socketUp = (mock: Awaited<ReturnType<typeof open>>) => expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 15_000 }).toBeGreaterThan(0);

test("client: a trial document goes to an advocate without a price or a payment page, and its files are fetched when ready", async ({ page }) => {
  const item = { id: "ud-9", code: "evidence", title: "Sinov · Dalillarni talab qilib olish haqida iltimosnoma", trial: true, amount: 0, description: "Kamera yozuvi kerak", created_at: agoMin(1), deadline_at: inMin(110), revision: 0, result: "", room_id: null as string | null };
  let status = "";
  const files = { docx: "/workspace/urgent-documents/ud-9/file/docx", pdf: "/workspace/urgent-documents/ud-9/file/pdf" };
  const now = () => ({ ...item, status, room_id: status === "assigned" ? "room-9" : null, ...(status === "completed" ? { result: "ILTIMOSNOMA", files } : {}) });
  const mock = await open(page, CLIENT, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({ docs: [], attendance: [] }),
    "/workspace/urgent-documents": () => ({ role: "client", trial: true, catalog: trialDocs, items: status ? [now()] : [] }),
    "POST /workspace/urgent-documents": () => ((status = "ready_for_assignment"), { item: now(), payment_url: null }),
    "/workspace/urgent-documents/ud-9/workspace": () => now(),
    "/secure-chats/room-9/messages": { items: [] },
    "/workspace/urgent-documents/ud-9/file/docx": "DOCX",
    "/workspace/urgent-documents/templates/evidence.docx": "DOCX",
  });
  const flow = page.locator('[data-ai-id="sos.doc"]');
  await flow.locator('[data-code="evidence"]').click();
  await expect(flow).not.toContainText("so‘m");
  await expect(flow.locator('[data-ai-id="sos.trial"]')).toContainText("pul yechilmaydi");
  await expect(flow.locator('[data-ai-id^="sos.doc.provider"]')).toHaveCount(0);
  const sample = page.waitForEvent("download");
  await flow.locator('[data-ai-id="sos.doc.sample"]').click();
  await sample;
  await flow.locator('[data-ai-id="sos.doc.description"]').fill("Kamera yozuvi kerak");
  await flow.locator('[data-ai-id="sos.doc.pay"]').click();
  const card = page.locator('[data-case="ud-9"]');
  await expect(card).toContainText("Advokat qidirilmoqda");
  await expect(card).not.toContainText("To‘lov");
  await expect(card).not.toContainText("Sinov · Dalillarni");
  expect(mock.calls.find((c) => c.method === "POST" && c.path === "/workspace/urgent-documents")?.body).toEqual({ code: "evidence", revision: 12280001, description: "Kamera yozuvi kerak", provider: "click" });
  await socketUp(mock);
  status = "assigned";
  await mock.push({ event: "sos.updated", sos_id: "ud-9" });
  await expect(card.locator('[data-ai-id="sos.contact.call"]')).toBeVisible();
  await expect(card.locator('[data-ai-id="sos.contact.voice"]')).toBeVisible();
  status = "completed";
  await mock.push({ event: "notification.created", notification: { kind: "sos.document_ready", data: { sos_id: "ud-9" } } });
  await expect(card.locator('[data-ai-id="sos.doc.pdf"]')).toBeVisible();
  const saved = page.waitForEvent("download");
  await card.locator('[data-ai-id="sos.doc.docx"]').click();
  expect((await saved).suggestedFilename()).toMatch(/^Dalillarni .*\.docx$/);
  await expect(card.locator('[data-ai-id="sos.contact"]')).toHaveCount(0);
});

const calling = (over: Record<string, unknown> = {}) => ({ id: "att-5", status: "calling", trial: true, created_at: agoMin(0), ring_until: inMin(1), operator_help: false, answered_at: null, active_call_id: "call-5", direction: "criminal", description: "Tergovga chaqirishdi", destination: "", room_id: "room-5", hold_until: null, checkout_url: null, amount: 0, options: trialVisits[0].options, selected: null, ...over });

test("client: the call is made by one press, joined in the room the server opened, and follows the next advocate", async ({ page }) => {
  await microphone(page, true);
  let items: unknown[] = [];
  const mock = await open(page, CLIENT, "/uz/portal/client/sos?tab=attendance", {
    ...clientWorkspaceRoutes({ docs: [] }),
    "/workspace/attendance": () => ({ trial: true, catalog: trialVisits, items, usage: {} }),
    "POST /workspace/attendance": () => ((items = [calling()]), { item: calling(), payment_url: null }),
    "/secure-chats/room-5/calls/call-5": { id: "call-5", room_id: "room-5", call_type: "audio", status: "active", participants: [] },
    "/secure-chats/room-6/calls/call-6": { id: "call-6", room_id: "room-6", call_type: "audio", status: "active", participants: [] },
  });
  const flow = page.locator('[data-ai-id="sos.att"]');
  await flow.locator('[data-direction="criminal"]').click();
  await expect(flow).not.toContainText("so‘m");
  await flow.locator('[data-ai-id="sos.att.description"]').fill("Tergovga chaqirishdi");
  await flow.locator('[data-ai-id="sos.att.start"]').click();
  await expect(page.locator(".mtg")).toBeVisible();
  expect(mock.calls.filter((c) => c.method === "POST" && c.path === "/workspace/attendance").map((c) => c.body)).toEqual([{ direction: "criminal", revision: 12280001, description: "Tergovga chaqirishdi", provider: "subscription" }]);
  await expect.poll(() => mock.count("POST", /^\/secure-chats\/room-5\/calls\/call-5\/join$/)).toBeGreaterThan(0);
  // The web never opens a call of its own here.
  expect(mock.count("POST", /^\/secure-chats\/room-5\/calls$/)).toBe(0);
  await socketUp(mock);
  items = [calling({ room_id: "room-6", active_call_id: "call-6" })];
  await mock.push({ event: "sos.calling", sos_id: "att-5", room_id: "room-6", call_id: "call-6", call: { id: "call-6", room_id: "room-6" } });
  await expect.poll(() => mock.count("POST", /^\/secure-chats\/room-6\/calls\/call-6\/join$/)).toBeGreaterThan(0);
  await expect(page.locator(".mtg")).toHaveCount(1);
});

test("client: no microphone, no case; opening the page during a ring dials nothing", async ({ page }) => {
  await microphone(page, false);
  let items: unknown[] = [];
  const mock = await open(page, CLIENT, "/uz/portal/client/sos?tab=attendance", {
    ...clientWorkspaceRoutes({ docs: [] }),
    "/workspace/attendance": () => ({ trial: true, catalog: trialVisits, items, usage: {} }),
    "POST /secure-chats/room-5/calls/call-5/end": () => ((items = [calling({ status: "cancelled", active_call_id: null })]), {}),
  });
  const flow = page.locator('[data-ai-id="sos.att"]');
  await flow.locator('[data-direction="criminal"]').click();
  await flow.locator('[data-ai-id="sos.att.description"]').fill("Tergovga chaqirishdi");
  await flow.locator('[data-ai-id="sos.att.start"]').click();
  await expect(flow).toContainText("Mikrofonga ruxsat bering");
  expect(mock.count("POST", /^\/workspace\/attendance$/)).toBe(0);
  items = [calling()];
  await page.goto("/uz/portal/client/sos");
  const card = page.locator('[data-case="att-5"]');
  await expect(card).toContainText("Advokat bilan bog‘lanmoqda");
  await expect(card.locator('[data-ai-id="sos.att.join"]')).toBeVisible();
  await expect(page.locator(".mtg")).toHaveCount(0);
  await card.locator('[data-ai-id="sos.att.hangup"]').click();
  await expect(page.locator('[data-ai-id="sos.active"]')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="sos.history"] [data-case="att-5"]')).toContainText("Bekor qilindi");
  expect(mock.count("POST", /\/calls\/call-5\/end$/)).toBe(1);
});

test("client: nobody answered — the same call may be made again, or an operator called; a busy advocate is said so", async ({ page }) => {
  await microphone(page, true);
  const mock = await open(page, CLIENT, "/uz/portal/client/sos?tab=attendance", {
    ...clientWorkspaceRoutes({ docs: [] }),
    "/workspace/attendance": { trial: true, catalog: trialVisits, items: [calling({ status: "expired", operator_help: true, active_call_id: null, created_at: agoMin(3) })], usage: {} },
    "POST /workspace/attendance": { status: 423, json: { detail: "busy" } },
  });
  const missed = page.locator('[data-ai-id="sos.att.missed"]');
  await expect(missed).toContainText("Hozir bo‘sh advokat topilmadi");
  await expect(missed.locator('a[href^="tel:"]')).toBeVisible();
  await missed.locator('[data-ai-id="sos.att.again"]').click();
  await expect(page.locator('[data-ai-id="sos.att"]')).toContainText("Advokat hozir band");
  expect(mock.calls.find((c) => c.method === "POST" && c.path === "/workspace/attendance")?.body).toEqual({ direction: "criminal", revision: 12280001, description: "Tergovga chaqirishdi", provider: "subscription" });
});

test("client: a consultation whose call never opened is called again by a press", async ({ page }) => {
  await microphone(page, true);
  let item = calling({ status: "consulting", active_call_id: null });
  const mock = await open(page, CLIENT, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({ docs: [] }),
    "/workspace/attendance": () => ({ trial: true, catalog: trialVisits, items: [item], usage: {} }),
    "POST /workspace/attendance": () => ({ item: (item = calling({ active_call_id: "call-8" })), payment_url: null }),
  });
  const again = page.locator('[data-ai-id="sos.att.redial"]');
  await expect(again).toBeVisible();
  expect(mock.count("POST", /^\/workspace\/attendance$/)).toBe(0);
  await again.click();
  await expect.poll(() => mock.count("POST", /^\/secure-chats\/room-5\/calls\/call-8\/join$/)).toBeGreaterThan(0);
});

test("client: a trial visit is confirmed without a payment page", async ({ page }) => {
  let status = "attendance_hold";
  const mock = await open(page, CLIENT, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({ docs: [] }),
    "/workspace/attendance": () => ({ trial: true, catalog: trialVisits, items: [calling({ status, active_call_id: null, answered_at: agoMin(4), hold_until: status === "attendance_hold" ? inMin(9) : null, selected: status === "assigned" ? 0 : null })], usage: {} }),
    "POST /workspace/attendance/att-5/checkout": () => ((status = "assigned"), { item: calling({ status }), checkout_url: null }),
  });
  const card = page.locator('[data-case="att-5"]');
  await card.locator('[data-ai-id="sos.att.option.0"]').click();
  await expect(card.locator('[data-ai-id="sos.att.pay"]')).toHaveText("Tashrifni tasdiqlash");
  await card.locator('[data-ai-id="sos.att.pay"]').click();
  await expect(card).toContainText("Tashrif tasdiqlandi");
  expect(mock.calls.find((c) => c.path.endsWith("/checkout"))?.body).toEqual({ option: 0, provider: "click" });
});

test("advocate: the SOS call rings as SOS and is answered or refused by name", async ({ page }) => {
  const mock = await open(page, ADVOCATE, "/uz/portal/advocate/profile", {
    ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
    "PATCH /secure-chats/room-5/calls/call-5/participants/*": {},
    [`PATCH /secure-chats/room-5/calls/call-5/participants/${ADVOCATE.id}`]: {},
    "/secure-chats/room-7/calls/call-7": { id: "call-7", room_id: "room-7", call_type: "audio", status: "active", participants: [] },
  });
  await socketUp(mock);
  const ring = (n: number) => mock.push({ event: "call.incoming", source: "sos", sos_id: `att-${n}`, room_id: `room-${n}`, caller_user_id: "u-c", call: { id: `call-${n}`, room_id: `room-${n}`, call_type: "audio", status: "active", title: "Sinov · SOS maslahat" }, caller: { name: "Malika Namunova" } });
  await ring(5);
  const card = page.locator(".incall--sos");
  await expect(card).toContainText("SOS audioqo‘ng‘irog‘i");
  await card.getByRole("button", { name: "Rad etish" }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "declined" });
  await ring(7);
  await card.getByRole("button", { name: "Javob berish" }).click();
  await expect(page.locator(".mtg")).toBeVisible();
  await expect.poll(() => mock.count("POST", /^\/secure-chats\/room-7\/calls\/call-7\/join$/)).toBeGreaterThan(0);
});

test("advocate: the sample is there at once, the assistant's draft is taken by a press, and open places hold the document back", async ({ page }) => {
  let agent = "running";
  const puts: unknown[] = [];
  await open(page, ADVOCATE, "/uz/portal/advocate/urgent", {
    ...advocateWorkspaceRoutes({ attendance: [], docs: [{ ...advocateUrgentDoc(), trial: true, text: "", result: "" }] }),
    "/workspace/urgent-documents/ud-31/workspace": () => advocateDocWindow({ text: "", result: "", agent_state: agent, ...(agent === "ready" ? {} : { agent_text: "" }) }),
    "PUT /workspace/urgent-documents/ud-31/result": (b: unknown) => (puts.push(b), { ...advocateUrgentDoc(), revision: 4, text: (b as { text: string }).text, status: "completed" }),
  });
  const desk = page.locator('[data-ai-id="sos.desk"]');
  await expect(desk).toContainText("[Arizachining F.I.O.]");
  await desk.getByRole("tab", { name: "TH AI taklifi" }).click();
  await expect(desk.locator('[data-ai-id="sos.desk.agent-state"]')).toContainText("tayyorlamoqda");
  await desk.getByRole("tab", { name: "Namuna" }).click();
  await desk.locator('[data-ai-id="sos.desk.use"]').click();
  const ed = page.locator('[data-ai-id="sos.work.editor"]');
  await ed.fill("Prokuror nomiga SHIKOYAT\n\nAliyev tomonidan\n\nHolat bayoni: [voqea bayoni]");
  await expect(desk.locator('[data-ai-id="sos.desk.places"]')).toContainText("voqea bayoni");
  await page.locator('[data-ai-id="sos.work.deliver"]').click();
  await expect(desk.getByRole("alert")).toContainText("To‘ldirilmagan joylar");
  // The draft arrives while the advocate writes: the text is not touched.
  agent = "ready";
  await desk.getByRole("tab", { name: "TH AI taklifi" }).click();
  await expect(desk).toContainText("uchrashuv rad etilgan", { timeout: 15_000 });
  await desk.getByRole("tab", { name: "Mening tahririm" }).click();
  await expect(ed).toHaveValue(/Aliyev tomonidan/);
  await desk.getByRole("tab", { name: "TH AI taklifi" }).click();
  await desk.locator('[data-ai-id="sos.desk.use"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "Almashtirish" }).click();
  await expect(ed).toHaveValue(/uchrashuv rad etilgan/);
  expect(puts).toEqual([]);
  await page.locator('[data-ai-id="sos.work.deliver"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "Mijozga topshirish" }).click();
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0]).toMatchObject({ revision: 3, deliver: true });
});

test("advocate: Word is saved and closed before the document can go; giving up its changes is asked first", async ({ page }) => {
  await page.context().route(/office\.example\.test/, (r) => r.fulfill({ contentType: "text/javascript", body: `window.DocsAPI={DocEditor:function(id,c){window.__cfg=c;document.getElementById(id).textContent="WORD";setTimeout(()=>c.events.onAppReady(),50);this.destroyEditor=()=>{window.__closed=true}}}` }));
  let session: string | null = null;
  let docx = false;
  let rev = 3;
  const text = "Tayyor shikoyat matni";
  const mock = await open(page, ADVOCATE, "/uz/portal/advocate/urgent", {
    ...advocateWorkspaceRoutes({ attendance: [] }),
    "/workspace/urgent-documents/ud-31/workspace": () => advocateDocWindow({ editor_session: session, has_saved_docx: docx, revision: rev, ...(docx ? { text, result: text } : {}) }),
    "POST /workspace/urgent-documents/ud-31/editor": () => ((session = "ses-1"), { config: { document: {} }, document_server_url: "https://office.example.test", session_id: "ses-1", expires_at: inMin(60) }),
    "POST /workspace/urgent-documents/ud-31/editor/release": () => ((session = null), { revision: rev }),
    "PUT /workspace/urgent-documents/ud-31/result": (b: unknown) => ({ ...advocateUrgentDoc(), revision: ++rev, text: (b as { text: string }).text, status: "completed" }),
  });
  await page.locator('[data-ai-id="sos.desk.word"]').click();
  const word = page.locator('[data-ai-id="sos.desk.word-window"]');
  await expect(word).toContainText("WORD");
  expect(mock.calls.find((c) => c.path.endsWith("/editor"))?.body).toEqual({ revision: 3 });
  await word.getByRole("button", { name: "Yopish" }).click();
  await expect(page.locator('[data-ai-id="sos.work.saved"]')).toContainText("saqlanmoqda");
  await expect(page.locator('[data-ai-id="sos.work.deliver"]')).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as { __closed?: boolean }).__closed)).toBe(true);
  // Word's save has come back: a new revision, no session.
  session = null;
  docx = true;
  rev = 4;
  await expect(page.locator('[data-ai-id="sos.desk.docx"]')).toBeVisible({ timeout: 15_000 });
  const ed = page.locator('[data-ai-id="sos.work.editor"]');
  await expect(ed).toHaveValue(text);
  await expect(ed).not.toBeEditable();
  await page.locator('[data-ai-id="sos.work.deliver"]').click();
  await page.getByRole("dialog").getByRole("button", { name: "Mijozga topshirish" }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PUT")?.body).toEqual({ revision: 4, text, deliver: true });
  expect(mock.count("POST", /release$/)).toBe(0);
});

test("advocate: a text changed on another device is shown beside mine, and neither is lost", async ({ page }) => {
  let rev = 3;
  let theirs = advocateUrgentDoc().text;
  const mock = await open(page, ADVOCATE, "/uz/portal/advocate/urgent", {
    ...advocateWorkspaceRoutes({ attendance: [] }),
    "/workspace/urgent-documents/ud-31/workspace": () => advocateDocWindow({ revision: rev, text: theirs, result: theirs }),
    "PUT /workspace/urgent-documents/ud-31/result": (b: unknown) => ((b as { revision: number }).revision === rev ? { ...advocateUrgentDoc(), revision: ++rev, text: (theirs = (b as { text: string }).text) } : { status: 409, json: { detail: "stale" } }),
  });
  const ed = page.locator('[data-ai-id="sos.work.editor"]');
  await expect(ed).toHaveValue(/prokuroriga/);
  await expect(page.locator('[data-ai-id="sos.desk.word"]')).toBeVisible();
  rev = 5;
  theirs = "Telefonda yozilgan matn";
  await ed.fill("Kompyuterda yozilgan matn");
  await page.locator('[data-ai-id="sos.work.save"]').click();
  const diff = page.locator('[data-ai-id="sos.desk.conflict"]');
  await expect(diff).toContainText("Telefonda yozilgan matn");
  await expect(diff).toContainText("Kompyuterda yozilgan matn");
  await diff.getByRole("button", { name: "O‘zimnikini qoldirish" }).click();
  await expect(ed).toHaveValue("Kompyuterda yozilgan matn");
  await page.locator('[data-ai-id="sos.work.save"]').click();
  await expect.poll(() => mock.calls.filter((c) => c.method === "PUT").map((c) => (c.body as { revision: number }).revision)).toEqual([3, 5]);
});

// After the talk (2026-12-29): the red button must leave the advocate with the
// decision in front of them, not with an empty page.
const talked = (over: Record<string, unknown> = {}): Record<string, unknown> => calling({ status: "consulting", ring_until: null, answered_at: agoMin(3), active_call_id: null, ...over });
const ringAdvocate = (mock: Awaited<ReturnType<typeof open>>) =>
  mock.push({ event: "call.incoming", source: "sos", sos_id: "att-5", room_id: "room-5", caller_user_id: "u-c", call: { id: "call-5", room_id: "room-5", call_type: "audio", status: "active", title: "Sinov · SOS maslahat" }, caller: { name: "Malika Namunova" } });
const theCall = { "/secure-chats/room-5/calls/call-5": { id: "call-5", room_id: "room-5", call_type: "audio", status: "active", participants: [] } };

for (const from of ["/uz/portal/advocate/profile", "/uz/portal/advocate/urgent"]) {
  test(`advocate: hanging up on ${from.split("/").pop()} opens the decision, and the case closes with it`, async ({ page }) => {
    let item = talked({ active_call_id: "call-5" });
    let left = false;
    let seen = 0; // the server closes the call a read later than the press
    const mock = await open(page, ADVOCATE, from, {
      ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
      ...theCall,
      "/workspace/attendance": () => ({ role: "advokat", trial: true, catalog: [], items: [left && ++seen > 1 ? (item = { ...item, active_call_id: null }) : item] }),
      "POST /secure-chats/room-5/calls/call-5/leave": () => ((left = true), {}),
      "POST /workspace/attendance/att-5/decision": () => (item = { ...item, status: "completed" }),
    });
    await socketUp(mock);
    await ringAdvocate(mock);
    await page.locator(".incall--sos").getByRole("button", { name: "Javob berish" }).click();
    const room = page.locator(".mtg");
    await expect(room).toBeVisible();
    await room.getByRole("button", { name: "Tugatish" }).first().click();
    await expect(room).toHaveCount(0);
    const dialog = page.locator('[data-ai-id="sos.decision"]');
    await expect(dialog).toContainText("Suhbatdan keyingi qaror");
    await expect(dialog).toContainText("Tergovga chaqirishdi");
    await expect(dialog).not.toContainText("so‘m");
    await dialog.locator('[data-ai-id="sos.work.finish"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-ai-id="sos.due"]')).toHaveCount(0);
    expect(mock.calls.find((c) => c.path.endsWith("/att-5/decision"))?.body).toMatchObject({ action: "finish" });
  });
}

test("advocate: an undecided case waits in the corner after a reload, and is decided from there", async ({ page }) => {
  let item = talked();
  const mock = await open(page, ADVOCATE, "/uz/portal/advocate/profile", {
    ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
    "/workspace/attendance": () => ({ role: "advokat", trial: true, catalog: [], items: [item] }),
    "POST /workspace/attendance/att-5/decision": () => (item = { ...item, status: "attendance_hold", hold_until: inMin(10) }),
  });
  const card = page.locator('[data-ai-id="sos.due"]');
  await expect(card).toContainText("Suhbat tugadi, qaroringiz kerak");
  await card.locator('[data-ai-id="sos.due.open"]').click();
  const dialog = page.getByRole("dialog", { name: "Suhbatdan keyingi qaror" });
  // Closed without a decision: the case is still there.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeVisible();
  await card.locator('[data-ai-id="sos.due.open"]').click();
  await dialog.locator('[data-ai-id="sos.work.destination"]').fill("Chilonzor tuman sudi");
  await dialog.locator('[data-ai-id="sos.work.offer"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toHaveCount(0);
  expect(mock.calls.find((c) => c.path.endsWith("/att-5/decision"))?.body).toEqual({ action: "offer", destination: "Chilonzor tuman sudi" });
});

test("advocate: a call that never became a talk asks for no decision", async ({ page }) => {
  let left = false;
  const mock = await open(page, ADVOCATE, "/uz/portal/advocate/profile", {
    ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
    ...theCall,
    "/workspace/attendance": () => ({ role: "advokat", trial: true, catalog: [], items: [calling(left ? { status: "cancelled", active_call_id: null } : {})] }),
    "POST /secure-chats/room-5/calls/call-5/leave": () => ((left = true), {}),
  });
  await socketUp(mock);
  await ringAdvocate(mock);
  await page.locator(".incall--sos").getByRole("button", { name: "Javob berish" }).click();
  await page.locator(".mtg").getByRole("button", { name: "Tugatish" }).first().click();
  await expect(page.locator(".mtg")).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(page.locator('[data-ai-id="sos.decision"]')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="sos.due"]')).toHaveCount(0);
});

test("advocate: in the desktop view the decision opens over the windows too", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_desk_mode", "desktop");
    localStorage.setItem("lexgo_desk_os", "win");
  });
  await open(page, ADVOCATE, "/uz/portal/advocate", {
    ...advocateWorkspaceRoutes({ docs: [], attendance: [] }),
    "/workspace/attendance": { role: "advokat", trial: true, catalog: [], items: [talked()] },
  });
  await expect(page.locator(".wd")).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-ai-id="sos.due.open"]').click();
  await page.locator('[data-ai-id="sos.decision"] [data-ai-id="sos.work.destination"]').fill("Sud");
  await expect(page.locator('[data-ai-id="sos.decision"] [data-ai-id="sos.work.offer"]')).toBeEnabled();
});

test("client: the advocate's decision is read where it was waited for, and the case stays in view", async ({ page }) => {
  let item = talked();
  const mock = await open(page, CLIENT, "/uz/portal/client/sos", {
    ...clientWorkspaceRoutes({ docs: [] }),
    "/workspace/attendance": () => ({ trial: true, catalog: trialVisits, items: [item], usage: {} }),
  });
  const card = page.locator('[data-case="att-5"]');
  await expect(card).toContainText("Suhbat tugadi. Advokat qarorini shu yerda ko‘rasiz.");
  await socketUp(mock);
  await page.mouse.wheel(0, 3000);
  item = { ...item, status: "completed" };
  await mock.push({ event: "sos.updated", sos_id: "att-5" });
  const over = page.locator('[data-ai-id="sos.att.over"]');
  await expect(over).toContainText("Advokat maslahatni yakunladi");
  await expect(over).toBeInViewport({ ratio: 0.6 });
  await over.locator('[data-ai-id="sos.att.new"]').click();
  await expect(page.locator('[data-ai-id="sos.att.start"]')).toBeVisible();
  // A case that was over before the page opened is history, not news.
  await page.reload();
  await expect(page.locator('[data-ai-id="sos.history"] [data-case="att-5"]')).toBeVisible();
  await expect(over).toHaveCount(0);
});
