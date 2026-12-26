import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ADVOCATE, mockBackend, signIn, type Mock, type Routes } from "./mock";
import { ORDER_ID, order } from "./fixtures";
import { mocksFor } from "./design1920/data";
import { intakeStep, lawyerAiRoutes, notInPilotRoutes, RECORDINGS, TRANSCRIPT } from "./lawyerAiMocks";

// LexGo Lawyer AI web guide (backend c585ce8): reply drafts into the chat
// composer (never sent), templates, intake questions to a saved summary,
// call recordings with mandatory consent and realtime status, and the pilot
// 404 that hides all of it. Mocked backend only.

const ME = { user_id: "u-adv", name: "Test Advokat", role: "advokat" };
const CL = { user_id: "u-client", name: "Akmal Karimov", role: "client" };
const ROOM = { id: "r1", status: "active", order_id: ORDER_ID, client_user_id: "u-client", seller_user_id: "u-adv", participants: [ME, CL], unread_count: 0 };

async function open(page: Page, path: string, extra: Routes = {}, pilot = true): Promise<Mock> {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_theme", "light");
    localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
  });
  const base: Routes = {
    ...mocksFor("advocate"),
    ...lawyerAiRoutes(),
    ...(pilot ? {} : notInPilotRoutes()),
    "/secure-chats": { rooms: [ROOM] },
    "/secure-chats/r1": ROOM,
    "/secure-chats/r1/messages": { messages: [{ id: "m1", sender_user_id: "u-client", message_type: "text", filtered_content: "To'lovni qachon qilaman?", created_at: new Date().toISOString() }] },
    "/secure-chats/r1/calls": { items: [] },
    [`/marketplace/me/orders/${ORDER_ID}`]: order(),
  };
  // The first matching key answers: a test's own routes go first.
  const routes: Routes = { ...extra, ...Object.fromEntries(Object.entries(base).filter(([k]) => !(k in extra))) };
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, routes));
  await page.goto(path);
  return mock;
}

async function axe(page: Page, selector: string) {
  const res = await new AxeBuilder({ page }).include(selector).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("AI javob: three drafts, a tap fills the composer, nothing is sent", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/messages?room=r1");
  await page.getByRole("button", { name: "AI javob" }).click();
  await page.getByRole("radio", { name: "Samimiy" }).click();
  await page.getByRole("button", { name: "Variantlar olish" }).click();
  const cards = page.locator(".lai-sug__card:not(.lai-sug__card--sk)");
  await expect(cards).toHaveCount(3);
  await expect(page.locator(".lai-risk").first()).toHaveText(/Muddatni aniqlang/);
  await expect(page.locator(".lai-rp .lai-note")).toContainText("AI qoralamasi, yuridik xulosa emas");
  await axe(page, ".lai-rp");
  const sent = mock.calls.find((c) => c.method === "POST" && c.path === "/lawyer/ai/reply-suggestions");
  expect(sent?.body).toMatchObject({ context: { chat_room_id: "r1" }, intent: "payment_reminder", tone: "friendly", language: "uz" });

  await cards.first().click();
  const box = page.getByRole("textbox", { name: "Xabar yozing…" });
  await expect(box).toHaveValue(/350 000 so'm to'lovni \{\{due_date\}\} gacha/);
  // The unresolved placeholder is offered for filling and selected on tap.
  await page.locator(".lai-cbar__ph").getByRole("button", { name: "Muddat" }).click();
  const sel = await box.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));
  expect(sel).toBe("{{due_date}}");
  expect(mock.count("POST", /^\/secure-chats\/r1\/messages/)).toBe(0);
});

test("AI javob: a rate limit says when to try again", async ({ page }) => {
  await open(page, "/uz/portal/advocate/messages?room=r1", { "POST /lawyer/ai/reply-suggestions": { status: 429, json: { detail: { code: "rate_limit_exceeded", retry_after_seconds: 20 } } } });
  await page.getByRole("button", { name: "AI javob" }).click();
  await page.getByRole("button", { name: "Variantlar olish" }).click();
  await expect(page.locator(".lai-rp .lai-err")).toHaveText(/20 soniyadan keyin/);
});

test("templates: filter, render with variables, create an own one", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/lawyer-ai");
  await expect(page.getByRole("link", { name: "TH AI advokat uchun" })).toBeVisible();
  await page.getByRole("button", { name: /To'lov eslatmasi \(rasmiy\)/ }).click();
  await page.getByRole("textbox", { name: "Mijoz ismi" }).fill("Akmal");
  await page.getByRole("textbox", { name: "Summa" }).fill("350 000");
  await page.getByRole("button", { name: "Matnni tayyorlash" }).click();
  await expect(page.getByRole("textbox", { name: "Tayyor matn" })).toHaveValue("Hurmatli Akmal, xizmat uchun 350 000 so'm to'lov {{due_date}} gacha kutilmoqda.");
  await expect(page.locator(".lai-rend .lai-missing .lai-ph")).toHaveText("Muddat");
  // The mark goes away as the lawyer fills the place in by hand.
  const ready = page.getByRole("textbox", { name: "Tayyor matn" });
  const text = await ready.inputValue();
  await ready.fill(text.replace("{{due_date}}", "5-yanvar"));
  await expect(page.locator(".lai-rend .lai-missing")).toHaveCount(0);
  expect(mock.calls.find((c) => c.path === "/lawyer/ai/templates/render")?.body).toEqual({ template_key: "payment_reminder_uz_1", language: "uz", variables: { client_name: "Akmal", amount: "350 000" } });
  await axe(page, ".lai-page");

  // Filters go to the server.
  await page.locator(".lai-bar").getByRole("button", { name: /^Til/ }).click();
  await page.getByRole("option", { name: "Ruscha" }).click();
  await expect.poll(() => mock.calls.some((c) => c.path === "/lawyer/ai/templates" && c.method === "GET")).toBe(true);

  await page.getByRole("button", { name: "Yangi shablon" }).click();
  const dlg = page.getByRole("dialog", { name: "Yangi shablon" });
  await dlg.getByRole("textbox", { name: "Nomi" }).fill("Eslatma");
  await dlg.getByRole("textbox", { name: "Matn" }).fill("Salom ");
  await dlg.getByRole("button", { name: "Mijoz ismi" }).click();
  await dlg.getByRole("textbox", { name: "Matn" }).press("End");
  await dlg.getByRole("textbox", { name: "Matn" }).pressSequentially(" {{secret}}");
  await expect(dlg.getByRole("alert")).toContainText("{{secret}}");
  await dlg.getByRole("button", { name: "Saqlash" }).click();
  expect(mock.count("POST", /^\/lawyer\/ai\/templates\/custom$/)).toBe(0);
  await dlg.getByRole("textbox", { name: "Matn" }).fill("Salom {{client_name}}");
  await dlg.getByRole("button", { name: "Saqlash" }).click();
  await expect(dlg).toBeHidden();
  expect(mock.calls.find((c) => c.method === "POST" && c.path === "/lawyer/ai/templates/custom")?.body).toEqual({ title: "Eslatma", category: "payment", language: "uz", body: "Salom {{client_name}}" });
});

test("intake from a client card: questions one by one, then a summary saved to the folder", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/clients");
  await page.getByText("Akmal Karimov").first().click();
  await page.getByRole("button", { name: "Savollar" }).click();
  const dlg = page.getByRole("dialog", { name: "Savollar: Akmal Karimov" });
  await dlg.getByRole("button", { name: "Savollarni olish" }).click();
  await expect(dlg.locator(".lai-q__t")).toHaveText("Ishdan bo'shatish buyrug'i yozma berilganmi?");
  await expect(dlg.locator(".lai-q__why")).toContainText("noqonuniy");
  await expect(dlg.locator(".lai-sec--red")).toContainText("Sudga murojaat muddati");
  await expect(dlg.locator(".lai-conf").first()).toHaveText("90% ishonch");
  await axe(page, ".lai-in");
  await dlg.getByRole("radio", { name: "Ha" }).click();
  await dlg.getByRole("button", { name: "Keyingi savol" }).click();
  await expect(dlg.locator(".lai-q__t")).toHaveText("Buyruq qaysi sanada berilgan?");
  // The date question uses the date picker; typing a date answers it.
  await dlg.locator(".lai-q input").first().fill("01.12.2026");
  await dlg.getByRole("button", { name: "Keyingi savol" }).click();
  await expect(dlg.getByRole("button", { name: "Xulosa tayyorlash" })).toBeVisible();

  const steps = mock.calls.filter((c) => c.path === "/lawyer/ai/intake/next-questions");
  expect(steps[0].body).toMatchObject({ context: { client_id: "u-client" }, language: "uz", answers_so_far: [] });
  expect(steps[1].body).toMatchObject({ session_id: "is-1", answers_so_far: [{ question_id: "q1", answer: "yes" }] });
  expect(steps[2].body).toMatchObject({ answers_so_far: [{ question_id: "q1", answer: "yes" }, { question_id: "q2", answer: "2026-12-01" }] });

  await dlg.getByRole("button", { name: "Xulosa tayyorlash" }).click();
  await expect(dlg.locator(".lai-sum__text")).toContainText("Sudga murojaat muddati tekshirilsin");
  await expect(dlg.locator(".lai-ok")).toHaveText("Mijoz papkasiga saqlandi");
  expect(mock.calls.find((c) => c.path === "/lawyer/ai/intake/sessions/is-1/summary")?.body).toEqual({ save: true });
});

test("recordings: upload needs the consent tick", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/lawyer-ai?tab=recordings");
  await page.getByRole("button", { name: "Yozuv yuklash" }).click();
  const dlg = page.getByRole("dialog", { name: "Qo‘ng‘iroq yozuvini yuklash" });
  await dlg.locator('input[type="file"]').setInputFiles({ name: "call.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("ID3fake-audio") });
  await expect(dlg.getByText("call.mp3")).toBeVisible();
  await dlg.getByRole("button", { name: /^Kimga tegishli/ }).click();
  await page.getByRole("option", { name: "Akmal Karimov" }).click();
  await dlg.getByRole("button", { name: "Yuklash" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("Rozilik belgilanmasa, yozuv yuklanmaydi.");
  expect(mock.count("POST", /^\/lawyer\/recordings$/)).toBe(0);
  await axe(page, ".amodal, [role=dialog]");

  await dlg.getByText("Mijozning roziligi olingan").click();
  await dlg.getByRole("button", { name: "Yuklash" }).click();
  await expect(dlg).toBeHidden();
  expect(mock.count("POST", /^\/lawyer\/recordings$/)).toBe(1);
  const req = mock.calls.find((c) => c.method === "POST" && c.path === "/lawyer/recordings");
  const raw = String(req?.body ?? "");
  expect(raw).toContain('name="consent"\r\n\r\ntrue');
  expect(raw).toContain('name="client_id"\r\n\r\nu-client');
  expect(raw).toContain('name="language"\r\n\r\nuz');
});

test("recordings: status follows the realtime event; an offered call is accepted", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/lawyer-ai?tab=recordings");
  const row = page.locator(".lai-rec-row").filter({ hasText: "Mehnat nizosi bo'yicha maslahat" });
  await expect(row.locator(".lai-st")).toHaveText("Matnga aylantirilmoqda");
  await axe(page, ".lai-page");
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me"))).toBe(true);
  await page.route(/\/api\/backend\/lawyer\/recordings(\?.*)?$/, (r) =>
    r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: RECORDINGS.map((x) => (x.id === "rec-2" ? { ...x, status: "done" } : x)) }) }) : r.fallback(),
  );
  await mock.push({ event: "lawyer_recording.updated", recording_id: "rec-2", status: "done" });
  await expect(row.locator(".lai-st")).toHaveText("Tayyor");

  const offered = page.locator(".lai-rec-row").filter({ hasText: "Qo'ng'iroq yozuvi" });
  await expect(offered).toContainText("Matnga aylantirilsinmi?");
  await offered.getByRole("button", { name: "Matnga aylantirish" }).click();
  await expect.poll(() => mock.count("POST", /^\/lawyer\/recordings\/rec-3\/accept$/)).toBe(1);
});

test("recordings: transcript edits save with the version; a conflict asks to reload", async ({ page }) => {
  let conflict = false;
  const mock = await open(page, "/uz/portal/advocate/lawyer-ai?tab=recordings&rec=rec-1", {
    "PATCH /lawyer/recordings/rec-1/transcript": (b: unknown) => (conflict ? { status: 409, json: { detail: { code: "transcript_version_conflict" } } } : { text: (b as { text: string }).text, version: 3 }),
  });
  const dlg = page.getByRole("dialog", { name: "Akmal bilan qo'ng'iroq" });
  const box = dlg.getByRole("textbox", { name: "Matn" });
  await expect(box).toHaveValue(TRANSCRIPT.text);
  await expect(dlg.locator(".lai-trans__h small")).toHaveText("2-versiya");
  await box.fill(`${TRANSCRIPT.text}\nMijoz: 1-dekabr.`);
  await dlg.getByRole("button", { name: "Matnni saqlash" }).click();
  await expect(dlg.locator(".lai-trans__h small")).toHaveText("3-versiya");
  expect(mock.calls.find((c) => c.method === "PATCH" && c.path === "/lawyer/recordings/rec-1/transcript")?.body).toMatchObject({ expected_version: 2 });

  conflict = true;
  await box.fill("Boshqa tahrir");
  await dlg.getByRole("button", { name: "Matnni saqlash" }).click();
  await expect(dlg.getByRole("alert")).toContainText("boshqa joyda o‘zgartirilgan");
  await dlg.getByRole("button", { name: "Qayta yuklash" }).click();
  await expect(box).toHaveValue(TRANSCRIPT.text);
  await expect(dlg.getByText("Tahriringiz saqlanmadi")).toBeVisible();

  await dlg.getByRole("button", { name: "Xulosa tayyorlash" }).click();
  await expect(dlg.locator(".lai-sumbox")).toContainText("Bo'shatish buyrug'i nusxasini so'rash");
  await expect(dlg.locator(".lai-sumbox .lai-note")).toBeVisible();
  await axe(page, "[role=dialog]");
});

test("not in the pilot: every lawyer AI entry is hidden, the page sends back to the dashboard", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/messages?room=r1", {}, false);
  await expect(page.getByRole("textbox", { name: "Xabar yozing…" })).toBeVisible();
  await expect.poll(() => mock.count("GET", /^\/lawyer\/ai\/options$/)).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "AI javob" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "TH AI advokat uchun" })).toHaveCount(0);
  // The pilot answer stops the probe: intake and recordings are not asked.
  expect(mock.count("GET", /^\/lawyer\/ai\/intake\/options$/)).toBe(0);
  await expect(page.locator(".ntf--error, [role=alert]").filter({ hasText: /pilot|xato/i })).toHaveCount(0);

  await page.goto("/uz/portal/advocate/clients");
  await page.getByText("Akmal Karimov").first().click();
  await expect(page.locator(".cdet")).toContainText("Maxfiy chatni ochish");
  await expect(page.getByRole("button", { name: "Savollar" })).toHaveCount(0);

  await page.goto("/uz/portal/advocate/lawyer-ai");
  await expect(page).toHaveURL(/\/uz\/portal\/advocate$/);
});

test("a recording notification opens that recording", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate");
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me"))).toBe(true);
  await mock.push({ event: "notification.created", notification: { id: "n9", kind: "lawyer_recording.offered", title: "Qo'ng'iroq yozildi", data: { recording_id: "rec-3" } } });
  const toast = page.locator(".ntf").filter({ hasText: "Matnga aylantirilsinmi?" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Matnga aylantirish" }).click();
  await expect.poll(() => mock.count("POST", /^\/lawyer\/recordings\/rec-3\/accept$/)).toBe(1);
});

test("a check that failed offers a retry instead of loading forever", async ({ page }) => {
  let down = true;
  const flaky = (path: string) => () => (down ? { status: 500, json: { detail: "Internal Server Error" } } : (lawyerAiRoutes() as Record<string, unknown>)[path]);
  await open(page, "/uz/portal/advocate/lawyer-ai", Object.fromEntries(["/lawyer/ai/options", "/lawyer/ai/intake/options", "/lawyer/recordings"].map((p) => [p, flaky(p)])) as Routes);
  await expect(page.locator(".lai-page")).toContainText("Sahifani yuklab bo‘lmadi");
  down = false;
  await page.locator(".lai-page").getByRole("button").first().click();
  await expect(page.locator(".lai-tpl").first()).toBeVisible();
});

test("intake: an answer that did not go through is kept", async ({ page }) => {
  let n = 0;
  await open(page, "/uz/portal/advocate/lawyer-ai?tab=intake", {
    "POST /lawyer/ai/intake/next-questions": (b: unknown) => (((b as { answers_so_far?: unknown[] }).answers_so_far?.length ?? 0) > 0 && !n++ ? { status: 502, json: { detail: "upstream timeout" } } : intakeStep(0)),
  });
  await page.getByRole("textbox", { name: "Vaziyat" }).fill("Mijoz ishdan bo'shatilgan");
  await page.getByRole("button", { name: "Savollarni olish" }).click();
  await page.locator(".lai-q").getByRole("radio", { name: "Ha" }).click();
  await page.getByRole("button", { name: "Keyingi savol" }).click();
  await expect(page.locator(".lai-in [role=alert]")).toContainText("AI xizmati hozir javob bermayapti");
  await expect(page.locator(".lai-in")).not.toContainText("upstream");
  await expect(page.locator(".lai-q").getByRole("radio", { name: "Ha" })).toBeChecked();
});

test("AI javob: a typed message replaced by a draft can be brought back; the phone chat keeps one full pane", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/uz/portal/advocate/messages?room=r1");
  const box = page.getByRole("textbox", { name: "Xabar yozing…" });
  await box.fill("Mening matnim");
  const room = await page.locator(".mx__room").boundingBox();
  expect(room?.width ?? 0).toBeGreaterThan(330);
  await page.getByRole("button", { name: "AI javob" }).click();
  await page.getByRole("button", { name: "Variantlar olish" }).click();
  await page.locator(".lai-sug__card:not(.lai-sug__card--sk)").first().click();
  await expect(box).not.toHaveValue("Mening matnim");
  await page.getByRole("button", { name: "Qaytarish" }).click();
  await expect(box).toHaveValue("Mening matnim");
});

test("case window: asking for questions does not save the case around it", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/cases", {
    "/lawyers/me/cases": { cases: [{ id: "c1", title: "Mehnat nizosi", case_type: "labor", status: "active", stage: "preparation", client_user_id: "u-client" }] },
  });
  await page.locator(".pl-row").first().click();
  await page.locator(".lai-intake-entry").getByRole("button", { name: "Savollar" }).click();
  await page.getByRole("button", { name: "Savollarni olish" }).click();
  await page.locator(".lai-q").getByRole("radio", { name: "Ha" }).click();
  await page.getByRole("button", { name: "Keyingi savol" }).click();
  await expect.poll(() => mock.count("POST", /^\/lawyer\/ai\/intake\/next-questions$/)).toBe(2);
  expect(mock.calls.filter((c) => c.method !== "GET" && /cases/.test(c.path))).toEqual([]);
});
