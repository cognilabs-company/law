import { expect, test, type Page } from "@playwright/test";
import { ADMIN, mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { agentApproval, agentIntake, agentProfile, agentRoutes, AGENT_ORDER, AGENT_ORDER_2 } from "./fixtures/thAgent";

// TH AI Agent (contract 2026-12-21) against a mocked backend: the
// professional page, the client's interview and the executive report.

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string) {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize({ width: 1470, height: 900 });
  const mock = await mockBackend(page, await signIn(page, who, { "POST /analytics/product/events": {}, ...routes } as never));
  await page.goto(path);
  return mock;
}
const pro = (extra: Record<string, unknown> = {}) => ({ ...mocksFor("advocate"), ...agentRoutes(), ...extra });

async function pickOrder(page: Page, work: string) {
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: work }).click();
}

test("professional: case card follows the order, invites the client, keeps case scope", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ [`POST /agent/assistant/cases/${AGENT_ORDER_2}/intake`]: agentIntake(AGENT_ORDER_2, { state: "pending", revision: 1, answers: [], question: "" }) }), "/uz/portal/advocate/agent");
  await expect(page.locator(".tha-bar")).toContainText("TH AI Agent", { timeout: 30000 });
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  await expect(page.locator(".tha-work")).toContainText("Ishni tanlang");
  await pickOrder(page, "MP-10427");
  await expect(page.locator(".tha-case")).toContainText("Da'vo muddati");
  await expect(page.locator(".tha-case .thai-intake")).toContainText("Mijoz savollarga javob bermoqda");
  // No telephone callback anywhere in this integration.
  await expect(page.getByRole("button", { name: /Telefon orqali/ })).toHaveCount(0);
  await pickOrder(page, "MP-10431");
  await expect(page.locator(".tha-case")).toContainText("Ijara shartnomasidagi garov");
  await page.getByRole("button", { name: "Mijozni taklif qilish" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Mijozni taklif qilish" }).click();
  await expect(page.locator(".tha-case .thai-intake")).toContainText("Mijoz roziligi kutilmoqda");
  expect(mock.count("POST", new RegExp(`/agent/assistant/cases/${AGENT_ORDER_2}/intake$`))).toBe(1);
  expect(mock.refused).toEqual([]);
});

test("professional: chat sends the selected order and continues the conversation", async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  const mock = await open(page, ADVOCATE_S, pro({ "POST /agent/chat": (b: Record<string, unknown>) => (sent.push(b), { reply: `Javob ${sent.length}`, run_id: `run-${sent.length}`, conversation_id: "conv-1" }) }), "/uz/portal/advocate/agent");
  await pickOrder(page, "MP-10427");
  const box = page.getByRole("textbox", { name: "Agentga savol" });
  await box.fill("Muddatlar qanday?");
  await box.press("Enter");
  await expect(page.locator(".tha-log:visible")).toContainText("Javob 1");
  await box.fill("Yana?");
  await page.getByRole("button", { name: "Yuborish" }).click();
  await expect(page.locator(".tha-log:visible")).toContainText("Javob 2");
  expect(sent[0]).toMatchObject({ message: "Muddatlar qanday?", order_id: AGENT_ORDER });
  expect(sent[0].conversation_id).toBeUndefined();
  expect(sent[1]).toMatchObject({ order_id: AGENT_ORDER, conversation_id: "conv-1" });
  // Another order starts clean: no carried-over conversation.
  await pickOrder(page, "MP-10431");
  await expect(page.locator(".tha-log:visible")).not.toContainText("Javob 1");
  expect(mock.refused).toEqual([]);
});

test("professional: guidance off means no screen contract and no preview", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({
    "/agent/assistant/profile": agentProfile({ permissions: { ...agentProfile().permissions, screen_guidance: false } }),
    // The app-wide assistant reads the contract for itself; keep it out.
    "/agent/voice/info": { status: 404, json: { detail: { code: "agent_voice_disabled" } } },
    "POST /agent/chat": { reply: "Mijozlar sahifasi", run_id: "run-1", conversation_id: "c", ui_render: { web: [{ type: "navigate", href: "/portal/advocate/clients", text: "Mijozlar" }] } },
  }), "/uz/portal/advocate/agent");
  await expect(page.locator(".tha-chat")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Kerakli sahifani ekranda ko'rsatish")).toHaveCount(0);
  await page.getByRole("button", { name: "Mijozlar sahifasini ko'rsat" }).click();
  await expect(page.locator(".tha-log:visible")).toContainText("Mijozlar sahifasi");
  await expect(page.locator(".tha-demo iframe")).toHaveCount(0);
  expect(mock.count("GET", /\/agent\/ui\/contract$/)).toBe(0);
});

test("professional: an edited client message is saved, re-reviewed, then approved with the new hash", async ({ page }) => {
  let hash = "hash-1";
  let body = agentApproval().client_message.body_text;
  const decisions: Record<string, unknown>[] = [];
  const edits: Record<string, unknown>[] = [];
  const mock = await open(page, ADVOCATE_S, pro({
    "/agent/approvals/ap-1": () => agentApproval({ payload_hash: hash, client_message: { ...agentApproval().client_message, body_text: body } }),
    "PATCH /agent/approvals/ap-1/message": (b: Record<string, unknown>) => {
      edits.push(b);
      hash = "hash-2";
      body = String(b.body_text);
      return agentApproval({ payload_hash: hash });
    },
    "POST /agent/approvals/ap-1/decision": (b: Record<string, unknown>) => {
      decisions.push(b);
      if (b.payload_hash !== hash) return { status: 409, json: { detail: "stale" } };
      return agentApproval({ status: "executed", execution_state: "done", result: {} });
    },
  }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  await page.locator(".tha-appr__open").first().click();
  const text = page.locator(".tha-review textarea");
  await expect(text).toHaveValue(/Malika opa/);
  await text.fill("Assalomu alaykum! Mehnat shartnomasi nusxasini yuboring, iltimos.");
  // While edited, only saving is possible: nothing can be sent unreviewed.
  await expect(page.getByRole("button", { name: "Tasdiqlash va yuborish" })).toHaveCount(0);
  await page.getByRole("button", { name: "Tahrirni saqlash" }).click();
  await expect(page.getByRole("button", { name: "Tasdiqlash va yuborish" })).toBeVisible();
  await expect(text).toHaveValue(/iltimos/);
  await page.getByRole("button", { name: "Tasdiqlash va yuborish" }).click();
  await expect.poll(() => decisions.length).toBe(1);
  await expect(page.locator(".ntf")).toContainText("Tasdiqlandi");
  expect(edits[0]).toMatchObject({ payload_hash: "hash-1" });
  expect(decisions[0]).toMatchObject({ decision: "approve", channel: "in_app", payload_hash: "hash-2" });
  expect(mock.refused).toEqual([]);
});

// The server answers 200 and "approved" also when it could not carry the
// decision out; only execution_state and result.error say so.
test("professional: an approval that was not carried out never reads as done", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({
    "POST /agent/approvals/ap-1/decision": () => agentApproval({ status: "approved", execution_state: "failed", result: { error: "payload_changed" } }),
  }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  await page.locator(".tha-appr__open").first().click();
  await page.getByRole("button", { name: "Tasdiqlash va yuborish" }).click();
  await expect(page.locator(".ntf")).toContainText("Bajarilmadi: ma'lumot o'zgargan.");
});

test("professional: an agent switched off on the server says so, with no retry", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ "/agent/assistant/profile": { status: 409, json: { detail: { code: "agent_core_required" } } } }), "/uz/portal/advocate/agent");
  await expect(page.getByText("TH AI Agent vaqtincha o'chirilgan")).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".tha").getByRole("button", { name: "Qayta urinish" })).toHaveCount(0);
});

test("professional: a stale approval is refused and the latest version is shown", async ({ page }) => {
  let hash = "hash-1";
  const mock = await open(page, ADVOCATE_S, pro({
    "/agent/approvals/ap-1": () => agentApproval({ payload_hash: hash, client_message: { ...agentApproval().client_message, body_text: hash === "hash-1" ? "Eski matn, tekshirilgan." : "Yangi matn, boshqa qurilmada o'zgartirilgan." } }),
    "POST /agent/approvals/ap-1/decision": () => {
      hash = "hash-3";
      return { status: 409, json: { detail: "payload changed" } };
    },
  }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  await page.locator(".tha-appr__open").first().click();
  await page.getByRole("button", { name: "Tasdiqlash va yuborish" }).click();
  await expect(page.locator(".tha-review textarea")).toHaveValue(/Yangi matn/);
  expect(mock.count("POST", /decision$/)).toBe(1);
});

test("professional: notes stay scoped and unsaved text is protected when the order changes", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "POST /agent/assistant/memory": { id: "n-new" } }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Xotira" }).click();
  await expect(page.locator(".tha-memory")).toContainText("Javoblarni qisqa");
  await pickOrder(page, "MP-10427");
  await expect(page.locator(".tha-memory")).toContainText("18:00 dan keyin");
  await expect(page.locator(".tha-memory")).not.toContainText("Javoblarni qisqa");
  await page.getByRole("textbox", { name: "Yangi qayd" }).fill("Sud majlisi dushanba kuni");
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "Umumiy" }).click();
  await expect(page.locator(".amodal__c")).toContainText("Saqlanmagan o'zgarishlar bor");
  await page.getByRole("button", { name: "Qolish" }).click();
  await expect(page.getByRole("textbox", { name: "Yangi qayd" })).toHaveValue("Sud majlisi dushanba kuni");
  await page.getByRole("button", { name: "Qo'shish" }).click();
  await expect.poll(() => mock.calls.filter((c) => c.method === "POST" && c.path === "/agent/assistant/memory").length).toBe(1);
  expect(mock.calls.find((c) => c.method === "POST" && c.path === "/agent/assistant/memory")?.body).toEqual({ text: "Sud majlisi dushanba kuni", order_id: AGENT_ORDER });
  expect(mock.calls.some((c) => c.method === "GET" && c.path === "/agent/assistant/memory")).toBe(true);
});

test("professional: settings send only the writable fields with the revision", async ({ page }) => {
  const puts: Record<string, unknown>[] = [];
  await open(page, ADVOCATE_S, pro({ "PUT /agent/assistant/profile": (b: Record<string, unknown>) => (puts.push(b), agentProfile({ revision: 4 })) }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Sozlamalar" }).click();
  await page.getByRole("textbox", { name: "Agent sizni qanday chaqirsin" }).fill("Sardor aka");
  await page.getByText("Rozilik bilan mijozga qo'ng'iroq").click();
  await page.locator(".tha-settings").getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => puts.length).toBe(1);
  expect(Object.keys(puts[0]).sort()).toEqual(["display_name", "enabled", "permissions", "revision"]);
  expect(puts[0]).toMatchObject({ revision: 3, display_name: "Sardor aka", permissions: { client_calls: true, intake: true, reminders: true } });
});

test("professional: the pilot gate closes only the agent", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ "/agent/assistant/profile": { status: 403, json: { detail: "pilot" } } }), "/uz/portal/advocate/agent");
  await expect(page.getByText("TH AI Agent hozircha sizga ochilmagan")).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("navigation").getByRole("link", { name: "Mening ishlarim" })).toBeVisible();
});

test("client: consents and answers in text; there is no telephone callback", async ({ page }) => {
  let state = agentIntake("o-1", { state: "pending", revision: 1, answers: [], question: "" }) as Record<string, unknown>;
  const posts: Record<string, unknown>[] = [];
  const mock = await open(page, CLIENT_M, {
    ...mocksFor("client"),
    "/orders": { orders: CLIENT_ORDERS },
    "/agent/assistant/intake/o-1": () => state,
    "POST /agent/assistant/intake/o-1": (b: Record<string, unknown>) => {
      posts.push(b);
      state = b.action === "consent" ? agentIntake("o-1", { revision: 2, answers: [] }) : agentIntake("o-1", { revision: 3, state: "processing", question: "" });
      return state;
    },
  }, "/uz/portal/client/cases");
  const panel = page.locator(".thai-intake");
  await expect(panel).toContainText("Bu TH AI Agent", { timeout: 30000 });
  await expect(panel).toContainText("matn bilan javob berasiz");
  // The second order is awaiting payment: no interview there.
  await expect(panel).toHaveCount(1);
  await panel.getByRole("button", { name: "Roziman, boshlash" }).click();
  await expect(panel).toContainText("qachon va qanday shaklda");
  await expect(panel.getByRole("button", { name: /Telefon/ })).toHaveCount(0);
  await panel.getByRole("textbox").fill("Noyabr oxirida, og'zaki aytishdi.");
  await panel.getByRole("button", { name: "Javobni yuborish" }).click();
  // Processing: no new automated answer, the human option stays.
  await expect(panel).toContainText("Keyingi savol tayyorlanmoqda");
  await expect(panel.getByRole("textbox")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Mutaxassis bilan gaplashish" })).toBeVisible();
  expect(posts).toEqual([{ action: "consent", revision: 1 }, { action: "reply", revision: 2, text: "Noyabr oxirida, og'zaki aytishdi." }]);
  // Processing is re-read after ~6 s, never posted again; no /call ever.
  const reads = mock.count("GET", /\/agent\/assistant\/intake\/o-1$/);
  await expect.poll(() => mock.count("GET", /\/agent\/assistant\/intake\/o-1$/), { timeout: 15000 }).toBeGreaterThan(reads);
  expect(mock.count("POST", /\/call$/)).toBe(0);
});

test("admin: the usage report shows minutes per professional-day and keeps unknown baselines apart", async ({ page }) => {
  const mock = await open(page, ADMIN, agentRoutes(), "/uz/admin/ceo/agent");
  const sheet = page.locator(".ceo-sheet");
  await expect(sheet).toContainText("Hozir faol", { timeout: 30000 });
  await expect(sheet).toContainText("18,5 daq");
  await expect(sheet).toContainText("21,25 daq");
  await expect(sheet).toContainText("Dastlabki nusxa yo'q");
  await expect(sheet).toContainText("Matnlarning 62% o'zgartirilmagan");
  await page.getByRole("radio", { name: "7 kun" }).or(page.getByRole("tab", { name: "7 kun" })).or(page.getByRole("button", { name: "7 kun" })).first().click();
  await expect.poll(() => mock.calls.some((c) => c.path === "/agent/assistant/usage" && c.method === "GET")).toBe(true);
  await expect(page.locator(".ex-tabs")).toContainText("TH AI Agent");
});

test("admin: without analytics rights nothing is requested", async ({ page }) => {
  const mock = await open(page, { ...ADMIN, id: "u-adm2", primary: false, permissions: ["users.manage"] }, agentRoutes(), "/uz/admin/ceo/agent");
  await expect(page.getByText("Hisobot sizga ochiq emas")).toBeVisible({ timeout: 30000 });
  expect(mock.count("GET", /\/agent\/assistant\/usage/)).toBe(0);
});

test("professional: a package shows every document before it is approved, and no server code", async ({ page }) => {
  await open(page, ADVOCATE_S, pro(), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Tasdiqlar" }).click();
  await page.locator(".tha-appr__open").nth(1).click();
  const review = page.locator(".tha-review");
  await expect(review).toContainText("Ishonchnoma");
  await expect(review).toContainText("Hujjatlar to'plami");
  await expect(review).not.toContainText(/\border\b|package/i);
  await pickOrder(page, "MP-10427");
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  await expect(page.locator(".tha-brief__s--tasks")).toContainText("Ochiq");
  await expect(page.locator(".tha-brief__s--tasks")).not.toContainText("open");
});

test("professional: a notice opens its case while the page is already open; a case of someone else's never", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro(), "/uz/portal/advocate/agent");
  await expect(page.locator(".tha-bar")).toBeVisible({ timeout: 30000 });
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length).toBeGreaterThan(0);
  const say = (order_id: string) => mock.push({ event: "agent.interview_alert", order_id, approval_kind: "contact", revision: 1 });
  await say(AGENT_ORDER);
  await page.locator(".ntf__card:not(.is-out)").getByRole("link", { name: "Ishni ochish" }).click();
  await expect(page.getByRole("tab", { name: "Ish kartasi" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".tha-bar__scope")).toContainText("Mehnat nizosi");
  await expect.poll(() => new URL(page.url()).search).toBe("");
  // The same notice works again.
  await page.getByRole("tab", { name: "Vazifalar" }).click();
  await say(AGENT_ORDER);
  await page.locator(".ntf__card:not(.is-out)").getByRole("link", { name: "Ishni ochish" }).click();
  await expect(page.getByRole("tab", { name: "Ish kartasi" })).toHaveAttribute("aria-selected", "true");
  await page.goto("/uz/portal/advocate/agent?order=nope&tab=case");
  await expect(page.locator(".tha-bar")).toContainText("Bildirishnomadagi ish sizning ro'yxatingizda yo'q");
  await expect(page.locator(".tha-bar__scope")).toHaveCount(0);
});

test("professional: an agent call is announced on other pages and answered only in the chat", async ({ page }) => {
  let ringing = false;
  const mock = await open(page, ADVOCATE_S, pro({ "/agent/outreach/calls": () => ({ items: ringing ? [{ id: "c-1", state: "ringing", ring_expires_at: new Date(Date.now() + 60_000).toISOString() }] : [] }) }), "/uz/portal/advocate");
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 30000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  ringing = true;
  await mock.push({ event: "agent.call.incoming" });
  await page.locator(".ntf").getByRole("link", { name: "Qo'ng'iroqni ochish" }).click();
  await expect(page.locator(".tha-ring")).toContainText("TH AI Agent qo'ng'iroq qilmoqda", { timeout: 30000 });
  // On the open chat the ring itself is the notice.
  await mock.push({ event: "agent.call.incoming" });
  await page.waitForTimeout(800);
  await expect(page.locator(".ntf").getByText("TH AI Agent sizga qo'ng'iroq qilmoqda")).toHaveCount(0);
  expect(mock.count("POST", /calls/)).toBe(0);
});

test("professional: a failed case list is said, retried and never called someone else's case", async ({ page }) => {
  let down = true;
  await open(page, ADVOCATE_S, pro({ "/orders": () => (down ? { status: 500, json: { detail: "x" } } : agentRoutes()["/orders"]) }), "/uz/portal/advocate/agent");
  const bar = page.locator(".tha-bar");
  await expect(bar).toContainText("Ishlar ro'yxatini yuklab bo'lmadi", { timeout: 30000 });
  await expect(bar.locator(".dsel__btn")).toContainText("Umumiy");
  down = false;
  await bar.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(bar).not.toContainText("yuklab bo'lmadi");
  await pickOrder(page, "MP-10427");
});

test("professional: a half-set report is explained and not saved", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro(), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Hisobot va vaqt" }).click();
  const evening = page.locator(".tha-slot").nth(1);
  await evening.getByText("Hisobot olish").click();
  await evening.getByText("Kabinet", { exact: true }).click();
  await expect(evening).toContainText("Kamida bitta kanal tanlang");
  const save = page.getByRole("button", { name: "Jadvalni saqlash" });
  await expect(save).toBeDisabled();
  await evening.getByText("Push", { exact: true }).click();
  await expect(save).toBeEnabled();
  expect(mock.count("PUT", /outreach/)).toBe(0);
});

test("client: a failed send or read keeps the question and the typed answer on screen", async ({ page }) => {
  let fail = true;
  let reads = 0;
  const mock = await open(page, CLIENT_M, {
    ...mocksFor("client"),
    "/orders": { orders: CLIENT_ORDERS },
    "/agent/assistant/intake/o-1": () => (reads++, agentIntake("o-1")),
    "POST /agent/assistant/intake/o-1": () => (fail ? { status: 502, json: { detail: "x" } } : agentIntake("o-1", { revision: 3, state: "processing", question: "" })),
  }, "/uz/portal/client/cases");
  const panel = page.locator(".thai-intake");
  await panel.getByRole("textbox").fill("Yozma, 5-dekabrda.");
  const before = reads;
  await panel.getByRole("button", { name: "Javobni yuborish" }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByRole("textbox")).toHaveValue("Yozma, 5-dekabrda.");
  // The state was read before the button came back; nothing went twice.
  await expect(panel.getByRole("button", { name: "Javobni yuborish" })).toBeEnabled();
  expect(reads).toBeGreaterThan(before);
  expect(mock.count("POST", /intake\/o-1$/)).toBe(1);
  fail = false;
  await panel.getByRole("button", { name: "Javobni yuborish" }).click();
  await expect(panel).toContainText("Keyingi savol tayyorlanmoqda");
});

test("professional: on the cabinet desktop a notice opens the agent's window, styled and at its case", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("lexgo_desk_mode", "desktop"); localStorage.setItem("lexgo_desk_os", "win"); });
  const mock = await open(page, ADVOCATE_S, pro(), "/uz/portal/advocate");
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length, { timeout: 60000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await mock.push({ event: "agent.interview_alert", order_id: AGENT_ORDER, approval_kind: "contact", revision: 1 });
  await page.locator(".ntf").getByRole("button", { name: "Ishni ochish" }).click();
  const win = page.frameLocator('iframe[title="TH AI Agent"]');
  await expect(win.locator(".tha-bar__scope")).toContainText("Mehnat nizosi", { timeout: 60000 });
  await expect(win.getByRole("tab", { name: "Ish kartasi" })).toHaveAttribute("aria-selected", "true");
  // The window gives the cards a surface of their own.
  expect(await win.locator(".tha-bar").evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
});

test("professional: on a phone every section tab is on screen without scrolling sideways", async ({ page }) => {
  for (const lang of ["uz", "ru", "en"]) {
    await open(page, ADVOCATE_S, pro(), `/${lang}/portal/advocate/agent`);
    await page.setViewportSize({ width: 320, height: 640 });
    const tabs = page.locator(".tha-bar [role=tab]");
    await expect(tabs).toHaveCount(7);
    const hidden = await tabs.evaluateAll((els) =>
      els.filter((el) => {
        const r = el.getBoundingClientRect(), box = el.parentElement!.getBoundingClientRect();
        return r.left < box.left || r.right > box.right + 1 || el.scrollWidth > el.clientWidth + 1;
      }).map((el) => el.textContent));
    expect(hidden, lang).toEqual([]);
  }
});

test("cabinet desktop: the taskbar search text is shown whole", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("lexgo_desk_mode", "desktop"); localStorage.setItem("lexgo_desk_os", "win"); });
  for (const lang of ["uz", "ru", "en"]) {
    await open(page, ADVOCATE_S, pro(), `/${lang}/portal/advocate`);
    const text = page.locator(".wd-bar__search span");
    await expect(text).toBeVisible({ timeout: 60000 });
    expect(await text.evaluate((el) => el.scrollWidth - el.clientWidth), lang).toBeLessThanOrEqual(0);
  }
});

test("professional: the menu row is for pilot accounts only, and stays when the connection is lost", async ({ page }) => {
  const row = page.locator('.portal a[href$="/portal/advocate/agent"]');
  let answer: unknown = { status: 404, json: { detail: { code: "agent_not_in_pilot" } } };
  const mock = await open(page, ADVOCATE_S, pro({ "/agent/assistant/profile": () => answer }), "/uz/portal/advocate/profile");
  await expect.poll(() => mock.count("GET", /assistant\/profile$/), { timeout: 20000 }).toBeGreaterThan(0);
  await expect(page.locator('.portal a[href$="/portal/advocate/assistant"]').first()).toBeVisible();
  await expect(row).toHaveCount(0);
  answer = agentRoutes()["/agent/assistant/profile"];
  await page.reload();
  await expect(row.first()).toBeVisible({ timeout: 20000 });
  answer = { status: 503, json: { detail: "down" } };
  const before = mock.count("GET", /assistant\/profile$/);
  await page.reload();
  await expect.poll(() => mock.count("GET", /assistant\/profile$/), { timeout: 20000 }).toBeGreaterThan(before);
  await expect(row.first()).toBeVisible();
});

test("professional: no microphone while voice is switched off", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "/agent/voice/info": { status: 404, json: { detail: { code: "agent_voice_disabled" } } } }), "/uz/portal/advocate/agent");
  await expect.poll(() => mock.count("GET", /voice\/info$/), { timeout: 20000 }).toBeGreaterThan(0);
  await expect(page.locator(".tha-compose textarea")).toBeVisible();
  await expect(page.getByRole("button", { name: "Ovozli suhbat" })).toHaveCount(0);
});

test("professional: a task is edited in place and only the change is sent", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({
    "/agent/tasks": { items: [{ id: "t-9", title: "Talabnoma", due_at: "2031-05-20T06:00:00+00:00", status: "open", reminder_minutes_before: 60 }] },
    "PATCH /agent/tasks/t-9": (b: unknown) => ({ id: "t-9", status: "open", ...(b as object) }),
  }), "/uz/portal/advocate/agent");
  await page.getByRole("tab", { name: "Vazifalar" }).click();
  await page.getByRole("button", { name: "Tahrirlash: Talabnoma" }).click();
  const form = page.getByRole("form", { name: "Tahrirlash" });
  await expect(form.getByText("60 daqiqa oldin eslatish")).toBeVisible();
  await expect(form.getByRole("button", { name: "Saqlash" })).toBeDisabled();
  await form.getByLabel("Vazifa").fill("Talabnomani yuborish");
  await form.getByText("60 daqiqa oldin eslatish").click();
  await form.getByRole("button", { name: "Saqlash" }).click();
  await expect(form).toHaveCount(0);
  expect(mock.calls.filter((c) => c.method === "PATCH").map((c) => c.body)).toEqual([{ title: "Talabnomani yuborish", reminder_minutes_before: null }]);
});

const AGENT = "/uz/portal/advocate/agent";
const guided = (href: string) => ({ reply: "Mana sahifa", run_id: "run-9", conversation_id: "c", ui_render: { web: [{ type: "navigate", href, text: "Mijozlar", payload: { action_ids: ["act-1"] } }] } });
const results = (mock: { calls: { method: string; path: string; body: unknown }[] }) => mock.calls.filter((c) => c.method === "POST" && c.path === "/agent/ui/results").map((c) => c.body);

test("professional: a shown page opens alone in its frame and is reported in the page's language", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "POST /agent/chat": guided("/portal/advocate/clients"), "POST /agent/ui/results": { ok: true } }), "/ru/portal/advocate/agent");
  await page.locator(".tha-compose textarea").fill("Клиенты");
  await page.locator(".tha-compose textarea").press("Enter");
  const frame = page.locator(".tha-demo iframe");
  // The name keeps the cabinet's desktop from opening inside the frame.
  await expect(frame).toHaveAttribute("name", /^lexgo-desk:(win|mac):preview$/, { timeout: 30000 });
  await expect(page.locator(".tha-pointer")).toBeVisible({ timeout: 60000 });
  expect(results(mock)).toEqual([{ run_id: "run-9", action_id: "act-1", status: "ok", locale: "ru" }]);
  await expect(page.frameLocator(".tha-demo iframe").locator("html")).toHaveAttribute("data-desk-embed", "1");
});

test("professional: a page outside the cabinet is never opened, and both sides hear it", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "POST /agent/chat": guided("https://example.org/portal/advocate"), "POST /agent/ui/results": { ok: true } }), AGENT);
  await page.locator(".tha-compose textarea").fill("Mijozlar");
  await page.locator(".tha-compose textarea").press("Enter");
  await expect(page.locator(".tha-preview")).toContainText("bu yerda ochib bo'lmaydi", { timeout: 30000 });
  await expect(page.locator(".tha-demo iframe")).toHaveCount(0);
  await expect.poll(() => results(mock)).toEqual([{ run_id: "run-9", action_id: "act-1", status: "failed", code: "unsupported_route", locale: "uz" }]);
});

test("professional: with screen help switched off on the server there is no switch for it", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "/agent/ui/contract": { status: 404, json: { detail: { code: "agent_ui_disabled" } } } }), AGENT);
  await expect.poll(() => mock.count("GET", /\/agent\/ui\/contract$/), { timeout: 30000 }).toBeGreaterThan(0);
  await expect(page.locator(".tha-compose textarea")).toBeVisible();
  await expect(page.getByText("Kerakli sahifani ekranda ko'rsatish")).toHaveCount(0);
});

test("professional: reports switched off close only their tab, with nothing to retry", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ "/agent/outreach/settings": { status: 404, json: { detail: { code: "agent_outreach_disabled" } } } }), AGENT);
  await page.getByRole("tab", { name: "Hisobot va vaqt" }).click({ timeout: 30000 });
  const work = page.locator(".tha-work");
  await expect(work).toContainText("Hisobotlar hozircha o'chirilgan");
  await expect(work.getByRole("button", { name: "Qayta urinish" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Sozlamalar" }).click();
  await expect(page.locator(".tha-settings")).toBeVisible();
});

test("professional: today's report that is not turned on says how to get it", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ "/agent/outreach/briefing/today": { status: 409, json: { detail: { code: "briefing_opt_in_required" } } } }), AGENT);
  await page.getByRole("tab", { name: "Hisobot va vaqt" }).click({ timeout: 30000 });
  const evening = page.locator(".tha-slot").nth(1);
  await evening.getByRole("button", { name: "Bugungi hisobotni ko'rish" }).click();
  await expect(evening.getByRole("alert")).toContainText("Avval shu hisobotni yoqing");
});

test("professional: calls are offered only where the account has them; a pause can be taken back", async ({ page }) => {
  const settings = (over: Record<string, unknown> = {}) => ({ settings: { ...(agentRoutes()["/agent/outreach/settings"] as { settings: object }).settings, ...over } });
  let state = settings({ calls_paused_until: new Date(Date.now() + 3600_000).toISOString() });
  const puts: unknown[] = [];
  let callout = false;
  await open(page, ADVOCATE_S, pro({
    "/agent/voice/info": () => ({ ws_path: "/ws/agent/voice", callout, briefing: callout }),
    "/agent/outreach/settings": () => state,
    "PUT /agent/outreach/settings": (b: unknown) => (puts.push(b), (state = settings())),
  }), AGENT);
  await page.getByRole("tab", { name: "Hisobot va vaqt" }).click({ timeout: 30000 });
  const slot = page.locator(".tha-slot").first();
  await expect(slot).toContainText("Telegram");
  await expect(slot).not.toContainText("Ilovada qo'ng'iroq");
  await expect(slot).not.toContainText("Telefon");
  await expect(page.getByText("telefonimga qo'ng'iroq qilishga roziman")).toHaveCount(0);
  await expect(page.locator(".tha-paused")).toContainText("gacha qo'ng'iroq qilmaydi");
  await page.locator(".tha-paused").getByRole("button").click();
  await expect(page.locator(".tha-paused")).toHaveCount(0);
  expect(puts).toEqual([{ calls_paused_until: "" }]);
  callout = true;
  await page.reload();
  await page.getByRole("tab", { name: "Hisobot va vaqt" }).click({ timeout: 30000 });
  await expect(page.locator(".tha-slot").first()).toContainText("Ilovada qo'ng'iroq");
});

test("professional: a note with a password says exactly that; an empty name shows the person's own", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ "POST /agent/assistant/memory": { status: 422, json: { detail: "sensitive_memory" } } }), AGENT);
  await page.getByRole("tab", { name: "Xotira" }).click({ timeout: 30000 });
  await page.getByRole("textbox", { name: "Yangi qayd" }).fill("Kabinet paroli 12345");
  await page.getByRole("button", { name: "Qo'shish" }).click();
  await expect(page.locator(".ntf")).toContainText("parol, PIN-kod yoki karta raqamiga");
  await page.getByRole("textbox", { name: "Yangi qayd" }).fill("");
  await page.getByRole("tab", { name: "Sozlamalar" }).click();
  await expect(page.getByRole("textbox", { name: "Agent sizni qanday chaqirsin" })).toHaveAttribute("placeholder", ADVOCATE_S.name);
});

test("professional: a case without a brief says so beside its deadlines", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ [`/agent/assistant/cases/${AGENT_ORDER}`]: { ...(agentRoutes()[`/agent/assistant/cases/${AGENT_ORDER}`] as object), brief_ready: false, summary: "", facts: [], risks: [], missing: [], advice: [] } }), AGENT);
  await pickOrder(page, "MP-10427");
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  await expect(page.locator(".tha-case")).toContainText("xulosa hali tayyor emas");
  await expect(page.locator(".tha-brief__s--deadlines")).toBeVisible();
});

test("the guide's workspace addresses open the pages they stand for", async ({ page }) => {
  await open(page, ADVOCATE_S, pro(), "/uz/workspace/pro/agent?tab=tasks");
  await page.waitForURL(/\/uz\/portal\/advocate\/agent/, { timeout: 30000 });
  await expect(page.getByRole("tab", { name: "Vazifalar" })).toHaveAttribute("aria-selected", "true", { timeout: 30000 });
  const admin = await page.request.get("/uz/workspace/admin/agent", { maxRedirects: 0 });
  expect(admin.status()).toBe(307);
  expect(admin.headers().location).toMatch(/\/uz\/admin\/ceo\/agent$/);
});
