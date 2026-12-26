import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Who } from "./mock";
import { CLIENT_ORDERS, mocksFor } from "./design1920/data";
import { ADVOCATE_S, CLIENT_M } from "./design1920/shots";
import { agendaOf, agentIntake, agentProfile, plannerEvent, plannerPermission, plannerRoutes, proStrategy, tkAt, tkDay } from "./fixtures/thAgent";

// TH AI Agent web planner (contract 2026-12-22) against a mocked backend.
// The browser sits in New York: every time on the page must still be
// Tashkent's.
test.use({ timezoneId: "America/New_York" });
// A cold dev server on a busy machine needs its time; the checks do not.
test.setTimeout(240_000);

async function open(page: Page, who: Who, routes: Record<string, unknown>, path: string, size = { width: 1470, height: 900 }) {
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await page.setViewportSize(size);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const mock = await mockBackend(page, await signIn(page, who, { "POST /analytics/product/events": {}, ...routes } as never));
  await page.goto(path, { waitUntil: "networkidle" });
  return mock;
}
const AGENT = "/uz/portal/advocate/agent";
const pro = (extra: Record<string, unknown> = {}) => ({ ...mocksFor("advocate"), ...plannerRoutes(), ...extra });
const box = (page: Page) => page.getByRole("textbox", { name: "Agentga savol" });
const focusBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const waiting = (approvals: unknown[], reply = "Taklif tayyor.") => ({ reply, run_id: "run-1", conversation_id: "conv-1", status: "waiting_lawyer", approvals });

async function fakeMic(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.001;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      return dest.stream;
    };
  });
}

test("overview: the Tashkent day, conflicts, estimates and grouped alerts; days change without the URL", async ({ page }) => {
  const asked: string[] = [];
  await open(page, ADVOCATE_S, pro({ "/agent/assistant/agenda": (_b: unknown, url: URL) => (asked.push(url.searchParams.get("day_offset") || ""), agendaOf(Number(url.searchParams.get("day_offset")))) }), AGENT);
  const plan = page.locator(".tha-plan");
  await expect(plan).toContainText("To'qnashgan uchrashuvlar: 2");
  await expect(plan.locator(".tha-line li").first()).toContainText("10:00");
  await expect(plan.locator(".tha-line li").nth(1)).toContainText("Taxminiy davomiylik");
  await expect(plan).toContainText("Bo'sh 30 daqiqa: 11:00 (taklif)");
  await expect(plan.locator(".tha-due").first()).toContainText("Muddati o'tgan");
  await expect(plan.locator(".tha-due").nth(1)).not.toContainText("Muddati o'tgan");
  await expect(plan.locator(".tha-alert")).toHaveCount(3);
  await plan.getByRole("button", { name: "Yana 2 ta" }).click();
  await expect(plan.locator(".tha-alert")).toHaveCount(5);
  // The idle case is only something to check, never among the urgent ones.
  await expect(plan.locator(".tha-queue__g--check")).toContainText("Uch kundan beri yangilanmagan");
  await expect(plan.locator(".tha-queue__g--now")).not.toContainText("Uch kundan beri");
  await plan.getByRole("radio", { name: "Bugun" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(plan).toContainText("Sud majlisiga tayyorgarlik");
  await expect(plan).toContainText("To'qnashuv yo'q");
  expect(asked).toContain("1");
  expect(new URL(page.url()).search).toBe("");
});

test("alerts open their own record; the chat draft survives", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro(), AGENT);
  await box(page).fill("Yozib tugatilmagan savol");
  await page.getByRole("button", { name: "Yana 2 ta" }).click();
  const alert = (name: string) => page.locator(".tha-alert").filter({ hasText: name });
  await alert("Vazifa kechikkan").click();
  await expect(page.getByRole("tab", { name: "Vazifalar" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-aim="task:t-1"]')).toBeFocused();
  await alert("Huquqiy muddat").click();
  await expect(page.locator(".tha-case")).toBeVisible();
  await expect(page.locator('[data-aim="deadlines"]')).toBeFocused();
  await alert("Uchrashuvlar ustma-ust").click();
  await expect(page.locator('[data-aim="event:ev-1"]')).toBeFocused();
  await alert("Uch kundan beri").click();
  await expect(page.locator(".tha-case")).toContainText("Ijara shartnomasidagi garov");
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "Umumiy" }).click();
  await page.getByRole("tab", { name: "Suhbat" }).click();
  await expect(box(page)).toHaveValue("Yozib tugatilmagan savol");
  await expect(page.locator(".amodal__c")).toHaveCount(0);
  expect(new URL(page.url()).search).toBe("");
  expect(mock.refused).toEqual([]);
});

test("a live voice session stays open behind other tabs, and a dropped one re-reads the change", async ({ page }) => {
  await fakeMic(page);
  let status = "pending";
  await open(page, ADVOCATE_S, pro({ "/agent/approvals/ap-pl-1": () => plannerEvent({ status }) }), AGENT);
  const starts: Record<string, unknown>[] = [];
  let voice: { send: (m: string) => void; close: (o: { code: number }) => Promise<void> } | undefined;
  await page.routeWebSocket(/\/ws\/agent\/voice/, (ws) => {
    voice = ws;
    ws.onMessage((m) => {
      if (typeof m !== "string") return;
      const e = JSON.parse(m);
      if (e.type === "start") {
        starts.push(e);
        ws.send(JSON.stringify({ type: "ready", conversation_id: "conv-v" }));
      }
    });
  });
  await page.getByRole("button", { name: "Ovozli suhbat" }).click();
  await expect(page.locator(".tha-voice")).toContainText("Tinglayapman");
  // Spoken approvals are never switched on by themselves.
  expect(starts[0]).toMatchObject({ important_voice_approvals: false });
  voice!.send(JSON.stringify({ type: "approval_request", approval_id: "ap-pl-1", summary: "Uchrashuv", voice_allowed: false }));
  voice!.send(JSON.stringify({ type: "app_confirmation_required", approval_id: "ap-pl-1", reason: "voice_unclear" }));
  await expect(page.locator(".tha-change")).toHaveCount(1);
  await expect(page.locator(".tha-change")).toContainText("Malika Namunova bilan uchrashuv");
  await page.getByRole("tab", { name: "Vazifalar" }).click();
  await expect(page.locator(".tha-voice--away")).toContainText("Ovozli suhbat davom etmoqda");
  await page.getByRole("button", { name: "Suhbatga qaytish" }).click();
  await expect(page.locator(".tha-voice")).toContainText("Tinglayapman");
  expect(starts).toHaveLength(1);
  // The line drops while the change was settled elsewhere: the outcome is read, no button is offered.
  status = "executed";
  await voice!.close({ code: 1011 });
  await expect(page.locator(".tha-log")).toContainText("Ovozli aloqa uzildi");
  await expect(page.locator(".tha-change")).toContainText("Bajarildi");
  await expect(page.locator(".tha-change").getByRole("button", { name: "Tasdiqlash" })).toHaveCount(0);
});

test("a clarification keeps the conversation, then one approval books and only executed counts", async ({ page }) => {
  let status = "pending";
  let reads = 0;
  const sent: Record<string, unknown>[] = [];
  const decisions: unknown[] = [];
  const mock = await open(page, ADVOCATE_S, pro({
    "POST /agent/chat": (b: Record<string, unknown>) => (sent.push(b), sent.length === 1 ? { reply: "Soat nechada?", run_id: "r1", conversation_id: "conv-1" } : waiting([{ id: "ap-pl-1", action_type: "agent.planner.change" }])),
    "/agent/approvals/ap-pl-1": () => {
      // Approved first, carried out a moment later.
      if (status === "approved" && ++reads > 1) status = "executed";
      return plannerEvent({ status });
    },
    "POST /agent/approvals/ap-pl-1/decision": (b: unknown) => (decisions.push(b), (status = "approved"), { status: "approved" }),
  }), AGENT);
  await box(page).fill("Ertaga uchrashuv belgilang");
  await box(page).press("Enter");
  await expect(page.locator(".tha-log")).toContainText("Soat nechada?");
  await box(page).fill("Soat o'n besh");
  await box(page).press("Enter");
  const card = page.locator(".tha-change");
  await expect(card).toContainText("15:00");
  await expect(card).toContainText("60 daqiqa");
  await expect(card).toContainText("MP-10427");
  await expect(card).toBeFocused();
  expect(sent[1]).toMatchObject({ message: "Soat o'n besh", conversation_id: "conv-1" });
  expect(decisions).toEqual([]);
  const yes = card.getByRole("button", { name: "Tasdiqlash", exact: true });
  const no = card.getByRole("button", { name: "Rad etish" });
  const [a, b] = [await yes.boundingBox(), await no.boundingBox()];
  expect(Math.abs(a!.width - b!.width)).toBeLessThan(2);
  expect(Math.abs(a!.height - b!.height)).toBeLessThan(2);
  await yes.focus();
  await page.keyboard.press("Enter");
  await expect(card).toContainText("Bajarildi. O'zgarish kuchga kirdi.");
  await expect(box(page)).toBeFocused();
  expect(decisions).toEqual([{ decision: "approve", channel: "in_app", payload_hash: "hash-pl-1" }]);
  expect(mock.refused).toEqual([]);
});

test("a conflict found on approval stops the booking and says the time is taken", async ({ page }) => {
  const failed = { status: "approved", execution_state: "failed", result: { error: "calendar_busy" } };
  let taken = false;
  const mock = await open(page, ADVOCATE_S, pro({
    "POST /agent/chat": waiting(["ap-pl-1"]),
    "/agent/approvals/ap-pl-1": () => plannerEvent(taken ? failed : {}),
    "POST /agent/approvals/ap-pl-1/decision": () => ((taken = true), plannerEvent(failed)),
  }), AGENT);
  await box(page).fill("Ertaga 15:00 ga uchrashuv");
  await box(page).press("Enter");
  const card = page.locator(".tha-change");
  await card.getByRole("button", { name: "Tasdiqlash", exact: true }).click();
  await expect(card).toContainText("Bajarilmadi: bu vaqt band. Boshqa vaqt ayting.");
  await expect(card.getByRole("button", { name: "Tasdiqlash", exact: true })).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(mock.count("POST", /decision$/)).toBe(1);
});

test("two tabs: what one settles leaves the other after a refresh, without a second booking", async ({ page, context }) => {
  let status = "pending";
  let applied = 0;
  const routes = pro({
    "/agent/approvals": () => ({ items: status === "pending" ? [plannerEvent()] : [] }),
    "/agent/approvals/ap-pl-1": () => plannerEvent({ status }),
    "POST /agent/approvals/ap-pl-1/decision": () => {
      if (status !== "pending") return { status: 409, json: { detail: "resolved" } };
      status = "executed";
      applied++;
      return { status };
    },
  });
  await open(page, ADVOCATE_S, routes, AGENT);
  const second = await context.newPage();
  await open(second, ADVOCATE_S, routes, AGENT);
  for (const p of [page, second]) {
    await p.getByRole("tab", { name: "Tasdiqlar" }).click();
    await p.locator(".tha-appr__open").first().click();
    await expect(p.locator(".tha-change")).toContainText("Malika Namunova bilan uchrashuv");
  }
  await page.locator(".tha-change").getByRole("button", { name: "Tasdiqlash", exact: true }).click();
  await expect(page.locator(".tha-approvals")).toContainText("Tasdiq kutayotgan amal yo'q");
  // The second tab still shows it: pressing there books nothing more.
  await second.locator(".tha-change").getByRole("button", { name: "Tasdiqlash", exact: true }).click();
  await expect(second.locator(".tha-approvals")).toContainText("Tasdiq kutayotgan amal yo'q");
  expect(applied).toBe(1);
  await second.reload();
  await second.getByRole("tab", { name: "Tasdiqlar" }).click();
  await expect(second.locator(".tha-approvals")).toContainText("Tasdiq kutayotgan amal yo'q");
});

test("a permission change names the global switch even inside an order, and can be rejected", async ({ page }) => {
  let status = "pending";
  const decisions: unknown[] = [];
  await open(page, ADVOCATE_S, pro({
    "POST /agent/chat": waiting([{ id: "ap-pl-2", action_type: "agent.planner.change" }]),
    "/agent/approvals/ap-pl-2": () => plannerPermission({ status }),
    "POST /agent/approvals/ap-pl-2/decision": (b: unknown) => (decisions.push(b), (status = "rejected"), { status }),
  }), AGENT);
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
  await box(page).fill("Avtomatik xotirani yoq");
  await box(page).press("Enter");
  const card = page.locator(".tha-change");
  await expect(card).toContainText("Ish uslubimni eslab qolish");
  await expect(card).toContainText("Yoqiladi");
  await expect(card).toContainText("barcha ishlaringizga ta'sir qiladi");
  await card.getByRole("button", { name: "Rad etish" }).click();
  await expect(card).toContainText("Hech narsa o'zgarmadi");
  expect(decisions).toEqual([{ decision: "reject", channel: "in_app", payload_hash: "hash-pl-2" }]);
});

test("a lost answer is looked up, never sent again", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "POST /agent/chat": { status: 502, json: { detail: "gateway" } }, "/agent/approvals": { items: [plannerEvent({ requested_at: new Date().toISOString() }), plannerEvent({ id: "ap-old", requested_at: new Date(Date.now() - 3600_000).toISOString() })] } }), AGENT);
  await box(page).fill("Ertaga 15:00 ga uchrashuv");
  await box(page).press("Enter");
  await expect(page.locator(".tha-change")).toContainText("Malika Namunova bilan uchrashuv");
  await expect(page.locator(".tha-log")).toContainText("tasdiq kutayotgan so'rov bor");
  await expect(page.locator(".tha-change")).toHaveCount(1);
  await expect(box(page)).toHaveValue("Ertaga 15:00 ga uchrashuv");
  expect(mock.count("POST", /\/agent\/chat$/)).toBe(1);
});

test("Retry-After keeps the send button off", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro(), AGENT);
  await page.route(/\/agent\/chat$/, (r) => r.fulfill({ status: 429, headers: { "retry-after": "40" }, contentType: "application/json", body: "{}" }));
  await box(page).fill("Bugungi reja");
  await box(page).press("Enter");
  await expect(page.locator(".tha-log")).toContainText("40 soniyadan keyin");
  await expect(page.getByRole("button", { name: "Yuborish" })).toBeDisabled();
  expect(mock.refused).toEqual([]);
});

test("strategy stands beside the client's words for the professional; the client's page never holds it", async ({ page, browser }) => {
  await open(page, ADVOCATE_S, pro(), AGENT);
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
  await page.getByRole("tab", { name: "Ish kartasi" }).click();
  await expect(page.locator(".thai-pro__said")).toContainText("Ipak yo'li");
  await expect(page.locator(".thai-pro__plan li")).toHaveCount(3);
  await expect(page.locator(".thai-pro__said")).not.toContainText(proStrategy()[0]);

  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  // A leak on the server side must still not reach the client's screen.
  const mock = await open(client, CLIENT_M, { ...mocksFor("client"), "/orders": { orders: CLIENT_ORDERS }, "/agent/assistant/intake/o-1": agentIntake("o-1", { strategy: proStrategy(), draft: "MAXFIY LOYIHA", summary: "MAXFIY XULOSA" }) }, "/uz/portal/client/cases");
  await expect(client.locator(".thai-intake")).toContainText("qachon va qanday shaklda");
  expect(await client.content()).not.toContain("Bo'shatish buyrug'i nusxasini ish beruvchidan");
  expect(await client.content()).not.toContain("MAXFIY");
  expect(mock.count("GET", /\/agent\/assistant\/(agenda|watch|profile)$/)).toBe(0);
  // The professional's page is not mounted for a client.
  await client.goto("/uz/portal/advocate/agent");
  await client.waitForTimeout(2500);
  await expect(client.locator(".tha-plan")).toHaveCount(0);
  expect(mock.count("GET", /\/agent\/assistant\/(agenda|watch)$/)).toBe(0);
  await ctx.close();
});

test("a note is shared only after a clear yes, and taking it back is explicit", async ({ page }) => {
  let shared = false;
  let revision = 1;
  const patches: unknown[] = [];
  const mock = await open(page, ADVOCATE_S, pro({
    "/agent/assistant/memory": (_b: unknown, url: URL) => ({ items: url.searchParams.get("order_id") ? [{ id: "n-1", text: "Kechqurun gaplashadi.", source: "manual", updated_at: tkAt(-1, "10:00"), revision, share_with_client_orders: shared }] : [] }),
    "PATCH /agent/assistant/memory/n-1": (b: { share_with_client_orders: boolean }) => (patches.push(b), (shared = b.share_with_client_orders), revision++, { id: "n-1", revision }),
  }), AGENT);
  await page.getByRole("tab", { name: "Xotira" }).click();
  await expect(page.locator(".tha-styles")).toBeVisible();
  // No order, no switch: a personal note has no client to share with.
  await expect(page.getByText("Shu mijozning boshqa ishlarimda ham ko'rinsin")).toHaveCount(0);
  await page.locator(".tha-orders .dsel__btn").click();
  await page.getByRole("option").filter({ hasText: "MP-10427" }).click();
  await expect(page.locator(".tha-styles")).toHaveCount(0);
  await expect(page.locator(".tha-related")).toContainText("Qayerdan: Ijara shartnomasini tekshirish · MP-10431");
  const item = page.locator('[data-aim="note:n-1"]');
  await item.getByText("Shu mijozning boshqa ishlarimda ham ko'rinsin").click();
  await expect(page.locator(".amodal__c")).toContainText("ulashish to'xtaydi");
  await page.locator(".amodal__c").getByRole("button", { name: "Bekor qilish" }).click();
  await expect(item.getByRole("checkbox")).not.toBeChecked();
  expect(patches).toEqual([]);
  await item.getByText("Shu mijozning boshqa ishlarimda ham ko'rinsin").click();
  await page.getByRole("button", { name: "Ha, ko'rinsin" }).click();
  await item.getByRole("button", { name: "Saqlash" }).click();
  await expect(item.getByRole("checkbox")).toBeChecked();
  await expect(item.getByRole("button", { name: "Saqlash" })).toHaveCount(0);
  await item.getByText("Shu mijozning boshqa ishlarimda ham ko'rinsin").click();
  await item.getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches).toEqual([
    { text: "Kechqurun gaplashadi.", revision: 1, share_with_client_orders: true },
    { text: "Kechqurun gaplashadi.", revision: 2, share_with_client_orders: false },
  ]);
  // A shared note from another matter opens in the matter it belongs to.
  await page.getByRole("button", { name: "Asl qaydni ochish" }).click();
  await expect(page.locator(".tha-bar__scope")).toContainText("Ijara shartnomasini tekshirish");
  expect(mock.refused).toEqual([]);
});

test("a one-day report changes only that day and shows what comes next", async ({ page }) => {
  const base = (plannerRoutes()["/agent/outreach/settings"] as { settings: Record<string, unknown> }).settings;
  const all = { ...base, work_days: [1, 2, 3, 4, 5, 6, 7] };
  let state: Record<string, unknown> = { ...all, overrides: {}, override_times: {} };
  const puts: { override: Record<string, unknown> }[] = [];
  await open(page, ADVOCATE_S, pro({
    "/agent/outreach/settings": () => ({ settings: state }),
    "PUT /agent/outreach/settings": (b: { override: { date: string; slot: string; channels: string[]; time?: string; reset?: boolean } }) => {
      puts.push(b);
      const key = `${b.override.date}:${b.override.slot}`;
      state = b.override.reset ? { ...all, overrides: {}, override_times: {} } : { ...all, overrides: { [key]: b.override.channels }, override_times: b.override.time ? { [key]: b.override.time } : {} };
      return { settings: state };
    },
  }), AGENT);
  await page.getByRole("tab", { name: "Hisobot va vaqt" }).click();
  await expect(page.locator(".tha-next")).toContainText("08:30");
  const once = page.locator(".tha-once");
  const [y, m, d] = tkDay(1).split("-");
  await once.getByRole("combobox", { name: "Sana" }).fill(`${d}.${m}.${y}`);
  await once.getByText("Push", { exact: true }).click();
  await expect(once).toContainText("Odatda: 08:30");
  await once.getByRole("button", { name: "Shu kunga qo'llash" }).click();
  await expect.poll(() => puts.length).toBe(1);
  // Nothing of the regular timetable travels with it.
  expect(puts[0]).toEqual({ override: { date: tkDay(1), slot: "morning", channels: ["push"] } });
  await expect(once).toContainText("Kiritilgan bir kunlik o'zgarishlar");
  await expect(page.locator(".tha-sched")).toContainText("08:30");
  await once.getByRole("button", { name: "Olib tashlash" }).click();
  await expect.poll(() => puts.length).toBe(2);
  expect(puts[1]).toEqual({ override: { date: tkDay(1), slot: "morning", reset: true } });
  await expect(once).not.toContainText("Kiritilgan bir kunlik o'zgarishlar");
});

test("the Telegram link opens only from a click on it, and coming back refreshes the status", async ({ page }) => {
  let linked = false;
  const mock = await open(page, ADVOCATE_S, pro({
    "/agent/assistant/profile": () => agentProfile({ telegram_linked: linked }),
    "POST /agent/assistant/telegram/link": { url: "https://t.me/test_bot?start=SECRETLINK", expires_at: new Date(Date.now() + 300_000).toISOString() },
  }), AGENT);
  await page.evaluate(() => {
    (window as unknown as { __opened: number }).__opened = 0;
    window.open = () => ((window as unknown as { __opened: number }).__opened++, null);
  });
  await page.getByRole("tab", { name: "Sozlamalar" }).click();
  await page.getByRole("textbox", { name: "Agent sizni qanday chaqirsin" }).fill("Sardor aka");
  await page.getByRole("button", { name: "Havola olish" }).click();
  const link = page.locator(".tha-tg a");
  await expect(link).toHaveText("Botni ochish");
  await expect(link).toHaveAttribute("rel", /noreferrer/);
  expect(await page.evaluate(() => (window as unknown as { __opened: number }).__opened)).toBe(0);
  linked = true;
  await focusBack(page);
  await expect(page.locator(".tha-tg")).toContainText("Telegram ulangan");
  await expect(page.locator(".tha-tg")).toContainText("/agent nazorat");
  // Unsaved settings above are not lost by the refresh.
  await expect(page.getByRole("textbox", { name: "Agent sizni qanday chaqirsin" })).toHaveValue("Sardor aka");
  // The one-time link is in no request (analytics included) and no storage.
  expect(JSON.stringify(mock.calls)).not.toContain("SECRETLINK");
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("SECRETLINK");
});

test("losing access removes private data from the page, and none of it is stored", async ({ page }) => {
  let gone = false;
  const gate = (json: unknown) => () => (gone ? { status: 403, json: { detail: "revoked" } } : json);
  await open(page, ADVOCATE_S, pro({ "/agent/assistant/agenda": gate(agendaOf(0)), "/agent/assistant/watch": gate({ items: [] }) }), AGENT);
  await expect(page.locator(".tha-plan")).toContainText("Mehnat inspeksiyasiga tashrif");
  gone = true;
  await focusBack(page);
  await expect(page.locator(".tha-plan")).not.toContainText("Mehnat inspeksiyasiga tashrif");
  await expect(page.locator(".tha-plan")).toContainText("ruxsat yo'q");
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain("inspeksiyasiga");
});

test("logging out takes the plan, the draft and the notes off the page", async ({ page }) => {
  await open(page, ADVOCATE_S, pro({ "POST /auth/logout": {} }), AGENT);
  await expect(page.locator(".tha-plan")).toContainText("Mehnat inspeksiyasiga tashrif");
  await box(page).fill("Maxfiy qoralama");
  await page.getByRole("button", { name: "Chiqish" }).first().click();
  const sure = page.locator(".amodal__c").getByRole("button", { name: /Chiqish|Ha/ });
  if (await sure.count()) await sure.first().click();
  await expect(page.locator(".tha-plan")).toHaveCount(0, { timeout: 60_000 });
  expect(await page.content()).not.toContain("Maxfiy qoralama");
  expect(await page.content()).not.toContain("Mehnat inspeksiyasiga tashrif");
});

test("outside the pilot nothing of the planner is requested, the cabinet stays", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, pro({ "/agent/assistant/profile": { status: 403, json: { detail: "pilot" } } }), AGENT);
  await expect(page.getByText("TH AI Agent hozircha sizga ochilmagan")).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".tha-plan")).toHaveCount(0);
  expect(mock.count("GET", /\/agent\/assistant\/(agenda|watch)$/)).toBe(0);
  await expect(page.getByRole("navigation").getByRole("link", { name: "Mening ishlarim" })).toBeVisible();
});

test("the daily notice carries no case title and opens the overview", async ({ page }) => {
  const mock = await open(page, ADVOCATE_S, { ...pro() }, "/uz/portal/advocate");
  await expect.poll(() => mock.sockets.filter((s) => s.url.includes("/ws/users/me")).length).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await mock.push({ event: "agent.watch", title: "Malika Namunova ishi", body: "MAXFIY" });
  const toast = page.locator(".ntf");
  await expect(toast).toContainText("ishlaringizda e'tibor talab qiladigan narsa bor");
  // Neither the notice nor its screen-reader copy says whose case it is.
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("MAXFIY");
  expect(text).not.toContain("Malika Namunova ishi");
  // The notice closes itself after a few seconds: a fresh one for the click.
  await mock.push({ event: "agent.watch" });
  await toast.getByRole("link", { name: "Ko'rish" }).click();
  await expect(page.locator(".tha-plan")).toBeVisible();
});

test("spoken approval: the exact text and the person it goes to stand before the number", async ({ page }) => {
  await fakeMic(page);
  await open(page, ADVOCATE_S, pro({ "/agent/assistant/profile": agentProfile({ permissions: { ...agentProfile().permissions, voice_approvals: true } }) }), AGENT);
  let voice: { send: (m: string) => void } | undefined;
  const starts: Record<string, unknown>[] = [];
  await page.routeWebSocket(/\/ws\/agent\/voice/, (ws) => {
    voice = ws;
    ws.onMessage((m) => {
      if (typeof m !== "string") return;
      const e = JSON.parse(m);
      if (e.type !== "start") return;
      starts.push(e);
      ws.send(JSON.stringify({ type: "ready", conversation_id: "conv-v" }));
    });
  });
  await page.getByText("muhim amallarni ovozli kod bilan tasdiqlash").click();
  await page.getByRole("button", { name: "Ovozli suhbat" }).click();
  await expect(page.locator(".tha-voice")).toContainText("Tinglayapman");
  expect(starts[0]).toMatchObject({ important_voice_approvals: true });
  // The server's own shape (voice_agent/approvals.py): preview and number together.
  voice!.send(JSON.stringify({
    type: "approval_request", challenge: "407", approval_id: "ap-1", action_type: "agent.client_message.send", summary: "Mijozga xabar yuborish", risk: "medium", voice_allowed: true, payload_hash: "hash-1", expires_at: tkAt(0, "23:59"),
    preview: { body_text: "Assalomu alaykum, Malika opa! Shartnoma nusxasini yuboring.", client_id: "u-client", client_name: "Malika Namunova", edited: false, order_id: "ord-1" },
  }));
  const asked = page.locator(".tha-spoken");
  await expect(asked).toContainText("Kimga: Malika Namunova");
  await expect(asked).toContainText("Shartnoma nusxasini yuboring");
  await expect(asked).toContainText("tasdiqlayman 4 0 7");
  await expect(asked).toContainText("60 soniya ichida");
  await expect(page.locator(".tha-log")).not.toContainText("u-client");
  const [text, code] = [await asked.locator(".tha-quote").boundingBox(), await asked.locator(".tha-spoken__code").boundingBox()];
  expect(text!.y).toBeLessThan(code!.y);
});

test("a learned style is edited only after the page says it becomes the person's own note", async ({ page }) => {
  const patches: unknown[] = [];
  await open(page, ADVOCATE_S, pro({ "PATCH /agent/assistant/memory/n-style-1": (b: unknown) => (patches.push(b), { id: "n-style-1", revision: 2 }) }), AGENT);
  await page.getByRole("tab", { name: "Xotira" }).click();
  const item = page.locator('[data-aim="note:n-style-1"]');
  await item.getByRole("textbox").fill("Batafsil javoblarni afzal ko'radi.");
  await item.getByRole("button", { name: "Saqlash" }).click();
  await expect(page.locator(".amodal__c")).toContainText("agent uni o'zi yangilamaydi");
  await page.locator(".amodal__c").getByRole("button", { name: "Bekor qilish" }).click();
  expect(patches).toEqual([]);
  await item.getByRole("button", { name: "Saqlash" }).click();
  await page.locator(".amodal__c").getByRole("button", { name: "Saqlash" }).click();
  await expect.poll(() => patches).toEqual([{ text: "Batafsil javoblarni afzal ko'radi.", revision: 1 }]);
});

test("alerts speak the page's language, not the server's", async ({ page }) => {
  await open(page, ADVOCATE_S, pro(), "/ru/portal/advocate/agent");
  const alert = page.locator(".tha-alert").filter({ hasText: "Проверьте просроченную задачу" });
  await expect(alert).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".tha-queue")).not.toContainText("Kechikkan vazifani");
});
