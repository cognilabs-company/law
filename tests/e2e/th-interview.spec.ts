import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Mock, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { agentProfile, agentIntake, agentRoutes, AGENT_ORDER, AGENT_ORDER_2, clientRinging, interviewInbox, proRequested, proReview } from "./fixtures/thAgent";

// TH AI Agent interview follow-up (web guide 2026-12-21) against a mocked
// backend: the professional's inbox, private review decisions and call
// actions; the client's text-first interview and the in-app ring. No real
// media server: LiveKit never connects here.
test.use({ timezoneId: "Asia/Tashkent" });

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string, size = { width: 1470, height: 900 }) {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize(size);
  const mock = await mockBackend(page, await signIn(page, who, { "POST /analytics/product/events": {}, ...routes } as never));
  await page.goto(path);
  return mock;
}
const pro = (extra: Record<string, unknown> = {}) => ({
  ...mocksFor("advocate"),
  ...agentRoutes(),
  "/agent/assistant/interviews": interviewInbox(),
  [`/agent/assistant/intake/${AGENT_ORDER}`]: proReview(),
  [`/agent/assistant/intake/${AGENT_ORDER_2}`]: proRequested(),
  ...extra,
});
const posted = (mock: Mock, re: RegExp) => mock.calls.filter((c) => c.method === "POST" && re.test(c.path)).map((c) => c.body);

// A silent stand-in microphone (headless getUserMedia hangs here), or one
// that refuses, as a person can.
async function mic(page: Page, allow: boolean) {
  await page.addInitScript((ok) => {
    const w = window as unknown as { __micAsks: number };
    w.__micAsks = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      w.__micAsks++;
      if (!ok) throw new DOMException("denied", "NotAllowedError");
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.001;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      return dest.stream;
    };
  }, allow);
}

test("professional: inbox badge, decisions first, Escape closes without any decision", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro(), "/uz/portal/advocate/agent");
  const btn = page.locator(".tha-inbox-btn");
  await expect(btn).toContainText("2", { timeout: 30000 });
  await btn.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Savolnomalar" });
  await expect(sheet).toBeVisible();
  // Focus moved into the drawer; the review (a decision) is listed first.
  await expect(sheet.getByRole("button", { name: "Yopish" })).toBeFocused();
  const rows = sheet.locator(".tha-inbox__i");
  await expect(rows.first()).toContainText("MP-10427");
  await expect(rows.first()).toContainText("Huquqiy savol");
  await expect(rows.nth(1)).toContainText("MP-10431");
  const before = mock.calls.filter((c) => c.method === "POST").length;
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(btn).toBeFocused();
  expect(mock.calls.filter((c) => c.method === "POST").length).toBe(before);
  expect(mock.refused).toEqual([]);
});

test("professional: a review shows question and draft side by side; edit and send goes once with the revision", async ({ page }) => {
  let state = proReview() as Record<string, unknown>;
  const mock = await open(page, ADVOCATE_S, pro({
    [`/agent/assistant/intake/${AGENT_ORDER}`]: () => state,
    [`POST /agent/assistant/cases/${AGENT_ORDER}/interview`]: (b: Record<string, unknown>) => {
      state = proReview(AGENT_ORDER, { state: "active", revision: 7, draft: "" });
      return { ...state, _b: b };
    },
  }), "/uz/portal/advocate/agent");
  await page.locator(".tha-inbox-btn").click();
  await page.locator(".tha-inbox__i").first().click();
  // Opened in Tasdiqlar, scoped to that order.
  await expect(page.getByRole("tab", { name: "Tasdiqlar" })).toHaveAttribute("aria-selected", "true");
  const box = page.locator(".thai-rev");
  await expect(box).toContainText("sudga berishim mumkinmi", { timeout: 15000 });
  await expect(box).toContainText("yozma talabnoma yuborasiz");
  // Side by side at 1470 px.
  const [q, d] = await box.locator(".thai-rev__cols > *").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  expect(Math.abs(q - d)).toBeLessThan(2);
  await expect(box).toContainText("aynan qoralamadagi matnni bir marta");
  await box.getByRole("button", { name: "Tahrirlash" }).click();
  const area = box.getByRole("textbox");
  await area.fill("Hujjatlaringizni ko'rib chiqdim. Oxirgi to'lov sanasini tasdiqlang.");
  // The original question stays as it was.
  await expect(box.locator("blockquote")).toContainText("sudga berishim mumkinmi");
  await box.getByRole("button", { name: "Tahrirlangan matnni yuborish" }).click();
  await expect.poll(() => posted(mock, /\/interview$/).length).toBe(1);
  expect(posted(mock, /\/interview$/)[0]).toEqual({ action: "edit_send", revision: 6, text: "Hujjatlaringizni ko'rib chiqdim. Oxirgi to'lov sanasini tasdiqlang." });
  // The private draft never lands in browser storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain("yozma talabnoma");
  expect(mock.refused).toEqual([]);
});

test("professional: a stale review is refused, re-read and needs a new decision", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({
    [`POST /agent/assistant/cases/${AGENT_ORDER}/interview`]: { status: 409, json: { detail: "revision_conflict" } },
  }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  const box = page.locator(".thai-rev");
  await expect(box).toContainText("yozma talabnoma", { timeout: 15000 });
  const reads = mock.count("GET", new RegExp(`/intake/${AGENT_ORDER}$`));
  await box.getByRole("button", { name: "Yozilganidek yuborish" }).click();
  await expect(page.locator(".tha-ivr")).toContainText("Ma'lumot o'zgargan");
  await expect.poll(() => mock.count("GET", new RegExp(`/intake/${AGENT_ORDER}$`))).toBeGreaterThan(reads);
  // Exactly one attempt; nothing is retried on its own.
  expect(posted(mock, /\/interview$/)).toEqual([{ action: "approve", revision: 6 }]);
});

test("professional: delegate is one send of this draft, confirmed with the keyboard", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ [`POST /agent/assistant/cases/${AGENT_ORDER}/interview`]: proReview(AGENT_ORDER, { state: "active", revision: 7 }) }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  const box = page.locator(".thai-rev");
  await expect(box).toContainText("yozma talabnoma", { timeout: 15000 });
  await box.getByRole("button", { name: "Agentga bir martalik ruxsat" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".amodal__c")).toContainText("keyingi huquqiy javoblar uchun ruxsat emas");
  await page.locator(".amodal__c").getByRole("button", { name: "Agentga bir martalik ruxsat" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => posted(mock, /\/interview$/)).toEqual([{ action: "delegate", revision: 6 }]);
});

test("professional: a private request is invited or refused only after a decision", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ [`POST /agent/assistant/cases/${AGENT_ORDER_2}/interview`]: agentIntake(AGENT_ORDER_2, { state: "pending", revision: 2, question: "", answers: [] }) }), "/uz/portal/advocate/agent");
  await page.locator(".tha-inbox-btn").click();
  await page.locator(".tha-inbox__i").nth(1).click();
  await expect(page.getByRole("tab", { name: "Ish kartasi" })).toHaveAttribute("aria-selected", "true");
  const panel = page.locator(".tha-case .thai-intake");
  await expect(panel).toContainText("Siz ruxsat bermaguningizcha", { timeout: 15000 });
  // Ish kartasi links to the same order's page.
  await expect(page.locator(".tha-case").getByRole("link", { name: "Buyurtmani ochish" })).toHaveAttribute("href", new RegExp(`/portal/advocate/marketplace-orders/${AGENT_ORDER_2}$`));
  await panel.getByRole("button", { name: "Rad etish" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Bekor qilish" }).click();
  expect(posted(mock, /\/interview$/)).toEqual([]);
  await panel.getByRole("button", { name: "Mijozni taklif qilish" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Mijozni taklif qilish" }).click();
  await expect(panel).toContainText("Mijoz roziligi kutilmoqda");
  expect(posted(mock, /\/interview$/)).toEqual([{ action: "invite", revision: 1 }]);
  // Never the old telephone path or the direct invitation on its own.
  expect(mock.count("POST", /\/call$/)).toBe(0);
  expect(mock.count("POST", /\/intake$/)).toBe(0);
});

test("professional: call now omits retry_at; a picked time sends it", async ({ page }) => {
  const active = proReview(AGENT_ORDER, { state: "active", revision: 8, draft: "", answers: [] });
  const mock = await open(page, ADVOCATE_S, pro({
    // Calls to clients are off until the professional turns them on.
    "/agent/assistant/profile": agentProfile({ permissions: { ...agentProfile().permissions, client_calls: true } }),
    [`/agent/assistant/intake/${AGENT_ORDER}`]: active,
    [`POST /agent/assistant/cases/${AGENT_ORDER}/interview`]: active,
  }), "/uz/portal/advocate/agent");
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  const panel = page.locator(".tha-case .thai-intake");
  await expect(panel).toContainText("Mijoz savollarga javob bermoqda", { timeout: 15000 });
  await panel.getByRole("button", { name: "Mijozga qo'ng'iroq" }).click();
  await expect(page.locator(".amodal__c")).toContainText("45 soniya");
  await page.locator(".amodal__c").getByRole("button", { name: "Mijozga qo'ng'iroq" }).click();
  await expect.poll(() => posted(mock, /\/interview$/).length).toBe(1);
  expect(posted(mock, /\/interview$/)[0]).toEqual({ action: "call", revision: 8 });
  await panel.getByRole("button", { name: "Vaqtni tanlash" }).click();
  // Tomorrow with the handmade date picker; no time picked means 09:00.
  await panel.locator(".dpick input").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".dpick__d:focus")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const day = new Date(Date.now() + 5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
  const at = new Date(`${day}T09:00:00+05:00`);
  await panel.getByRole("button", { name: "Shu vaqtga belgilash" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Mijozga qo'ng'iroq" }).click();
  await expect.poll(() => posted(mock, /\/interview$/).length).toBe(2);
  const second = posted(mock, /\/interview$/)[1] as { retry_at?: string };
  expect(second).toMatchObject({ action: "call", revision: 8 });
  expect(Math.abs(Date.parse(second.retry_at!) - at.getTime())).toBeLessThan(61_000);
});

test("client: a ring on any page asks consent first; decline keeps the text interview and dismisses other tabs", async ({ page, context }) => {
  const routes = {
    ...mocksFor("client"),
    "/orders": { orders: CLIENT_ORDERS },
    "/agent/assistant/intake/o-1": clientRinging(),
    "POST /agent/assistant/intake/o-1/app-call": { ok: true },
  };
  const mock = await open(page, CLIENT_M, routes, "/uz/portal/client/cases");
  const card = page.locator(".thc-ring").first();
  await expect(card).toContainText("TH AI Agent qo'ng'iroq qilmoqda", { timeout: 30000 });
  // The text interview shows the agent's last reply and the question.
  await expect(page.locator(".thai-intake")).toContainText("Hujjatlarni keyinroq ham yuborishingiz mumkin");
  await expect(card.getByRole("button", { name: "Javob berish" })).toBeDisabled();
  // A second tab of the same browser rings too…
  const other = await context.newPage();
  await mockBackend(other, await signIn(other, CLIENT_M, routes as never));
  await other.goto("/uz/portal/client/cases");
  await expect(other.locator(".thc-ring").first()).toBeVisible({ timeout: 30000 });
  // …and stops when this one declines.
  await card.getByRole("button", { name: "Rad etish" }).click();
  await expect(page.locator(".thc-ring")).toHaveCount(0);
  await expect(other.locator(".thc-ring")).toHaveCount(0, { timeout: 10000 });
  expect(posted(mock, /\/app-call$/)).toEqual([{ action: "decline", call_id: "call-1", revision: 9 }]);
  await expect(page.locator(".thai-intake").getByRole("textbox")).toBeVisible();
  expect(mock.count("POST", /\/call$/)).toBe(0);
});

test("client: a refused microphone sends nothing and says what to do", async ({ page }) => {
  await mic(page, false);
  const mock = await open(page, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, "/agent/assistant/intake/o-1": clientRinging() }, "/uz/portal/client/cases");
  const card = page.locator(".thc-ring").first();
  await expect(card).toBeVisible({ timeout: 30000 });
  await card.getByText("AI bilan suhbatga").click();
  await card.getByRole("button", { name: "Javob berish" }).click();
  await expect(card).toContainText("Mikrofonga ruxsat berilmadi");
  expect(mock.count("POST", /\/app-call$/)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __micAsks: number }).__micAsks)).toBe(1);
});

test("client: accept sends consent once; a failed room leaves no call open", async ({ page }) => {
  await mic(page, true);
  const mock = await open(page, CLIENT_M, {
    ...mocksFor("client"),
    "/orders": { orders: CLIENT_ORDERS },
    "/agent/assistant/intake/o-1": clientRinging(),
    // A media server that is not there: the connection fails at once.
    "POST /agent/assistant/intake/o-1/app-call": { media: { url: "ws://127.0.0.1:9", room: "r", token: "t", expires_at: 0 } },
  }, "/uz/portal/client/cases");
  const card = page.locator(".thc-ring").first();
  await expect(card).toBeVisible({ timeout: 30000 });
  await card.getByText("AI bilan suhbatga").click();
  await card.getByRole("button", { name: "Javob berish" }).click();
  await expect.poll(() => posted(mock, /\/app-call$/)).toEqual([{ action: "accept", call_id: "call-1", revision: 9, consent: true }]);
  await expect(page.locator(".thc-bar")).toContainText(/Qo'ng'iroq uzildi|Qo'ng'iroqqa ulanib bo'lmadi/, { timeout: 30000 });
  // The answered ring never comes back, even though the mock still says "ringing".
  await page.waitForTimeout(7000);
  await expect(page.locator(".thc-ring")).toHaveCount(0);
  expect(posted(mock, /\/app-call$/).length).toBe(1);
  expect(await page.evaluate(() => document.querySelectorAll("audio[data-th-interview]").length)).toBe(0);
});

test("client: a ring event outside the case is verified against the order first", async ({ page }) => {
  let ringing = false;
  const mock = await open(page, CLIENT_M, {
    ...mocksFor("client"),
    "/agent/assistant/intake/o-1": () => (ringing ? clientRinging() : clientRinging("o-1", { app_call: null })),
  }, "/uz/portal/client");
  await expect(page.locator("h1").first()).toBeVisible({ timeout: 30000 });
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length).toBeGreaterThan(0);
  const sock = () => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).at(-1)!.ws;
  const exp = Math.floor(Date.now() / 1000) + 40;
  // Not confirmed by the order state: nothing rings.
  sock().send(JSON.stringify({ event: "agent.interview.ring", order_id: "o-1", call_id: "call-1", expires_at: exp, revision: 9 }));
  await page.waitForTimeout(1500);
  await expect(page.locator(".thc-ring")).toHaveCount(0);
  ringing = true;
  sock().send(JSON.stringify({ event: "agent.interview.ring", order_id: "o-1", call_id: "call-1", expires_at: exp, revision: 9 }));
  await expect(page.locator(".thc-ring")).toContainText("TH AI Agent qo'ng'iroq qilmoqda");
  // A duplicate of the same ring adds nothing.
  sock().send(JSON.stringify({ event: "agent.interview.ring", order_id: "o-1", call_id: "call-1", expires_at: exp, revision: 9 }));
  await page.waitForTimeout(800);
  await expect(page.locator(".thc-ring")).toHaveCount(1);
});

test("professional: text being edited survives a newer draft and a failed refresh", async ({ page }) => {
  let state: unknown = proReview();
  await open(page, ADVOCATE_S, pro({ [`/agent/assistant/intake/${AGENT_ORDER}`]: () => state }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  const box = page.locator(".thai-rev");
  await expect(box).toContainText("yozma talabnoma", { timeout: 15000 });
  await box.getByRole("button", { name: "Tahrirlash" }).click();
  await box.getByRole("textbox").fill("Mening matnim.");
  const again = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  state = proReview(AGENT_ORDER, { revision: 9, draft: "Yangi qoralama." });
  await again();
  await expect(box).toContainText("Agent qoralamasi yangilandi");
  await expect(box).toContainText("Yangi qoralama.");
  await expect(box.getByRole("textbox")).toHaveValue("Mening matnim.");
  state = { status: 502, json: { detail: "x" } };
  await again();
  await expect(page.locator(".tha-ivr")).toContainText("Oxirgi ma'lumot ko'rsatilmoqda");
  await expect(box.getByRole("textbox")).toHaveValue("Mening matnim.");
});
