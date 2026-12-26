import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADVOCATE, mockBackend, signIn, type Mock, type Who } from "./mock";
import { OPERATOR, ROP, ROP_PERMS, crmServer } from "./crmServer";
import { CALL_ID, audioLog, fakeAudio, phoneServer } from "./phoneServer";

// The call-center phone (contract 2026-12-17 §3) in the operator's workspace
// and the supervisor's CRM, against a mocked backend and a stand-in for
// LiveKit: no call is made and no real microphone is used.

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
test.describe.configure({ timeout: 120_000 });

const PERMS = [...(OPERATOR.permissions ?? []), "crm.calls.start", "crm.calls.recordings.view"];
const CARD = "/uz/admin/call-center?view=crm&s=leads&lead=m1";

async function setup(page: Page, who: Who = OPERATOR, perms = PERMS, opts: Parameters<typeof phoneServer>[0] = {}) {
  const crm = crmServer(perms);
  crm.st.mine[0].allowed_actions = [...(crm.st.mine[0].allowed_actions as string[]), "start_call"];
  const meta = crm.routes["/crm/meta"] as () => Record<string, unknown>;
  crm.routes["/crm/meta"] = () => ({ ...meta(), telephony: { provider: "livekit_sip", enabled: true, recording_consent_required: true, live_transcription: false, recording_access: true } });
  const p = phoneServer(opts);
  await page.addInitScript((id) => localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1"), who.id);
  await fakeAudio(page);
  const missing: string[] = [];
  page.on("console", (m) => {
    if (/MISSING_MESSAGE|INVALID_KEY|FORMATTING_ERROR/.test(m.text())) missing.push(m.text().slice(0, 200));
    // Numbers, tokens and recordings never reach the console (§3).
    if (/998901|phone\.test|"token"/.test(m.text())) missing.push(`leaked: ${m.text().slice(0, 200)}`);
  });
  const mock: Mock = await mockBackend(page, await signIn(page, { ...who, permissions: perms }, { ...crm.routes, ...p.routes } as never));
  return { crm: crm.st, p: p.st, mock, missing };
}
const phoneBox = (page: Page) => page.locator(".thp");
async function openCalls(page: Page) {
  await page.goto(CARD);
  await page.locator(".opx-jr-more").last().click();
  await page.getByRole("menuitemradio", { name: /Qo'ng'iroq/ }).click();
  await expect(page.locator(".thp-launch")).toBeVisible();
}

test("telephony off: no phone anywhere, and presence is asked once", async ({ page }) => {
  const { p } = await setup(page);
  p.enabled = false;
  await page.goto(CARD);
  await expect.poll(() => p.presence.length).toBeGreaterThan(0);
  await page.waitForTimeout(5000);
  await expect(phoneBox(page)).toHaveCount(0);
  // React's development double mount may ask twice; it is never a poll.
  expect(p.presence.length).toBeLessThanOrEqual(2);
});

test("a call from the lead's card: one key, join, dial, advice, keypad, consent before recording, the result", async ({ page }) => {
  const { p, mock, missing } = await setup(page);
  await openCalls(page);
  await page.getByRole("textbox", { name: "Qo'ng'iroq maqsadi" }).fill("Shartnoma");
  await page.getByRole("button", { name: "Qo'ng'iroqni boshlash" }).click();
  const box = phoneBox(page);
  await expect(box).toContainText("Chaqirilmoqda");
  expect(p.log).toEqual(["create", "join", "dial"]);
  expect(p.bodies.create).toEqual({ contact_id: "k1", direction: "outbound", purpose: "Shartnoma" });
  expect(mock.calls.find((c) => c.path === "/crm/leads/m1/calls" && c.method === "POST")?.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
  // The card shows the running call instead of offering another one.
  await expect(page.locator(".opx-cd-pane")).toContainText("Qo‘ng‘iroq telefon oynasida davom etmoqda");
  await expect(page.getByRole("button", { name: "Qo'ng'iroqni boshlash" })).toHaveCount(0);

  p.status = "active";
  p.advice = "Narxni ayting";
  await expect(box).toContainText("Narxni ayting");
  await box.getByRole("button", { name: "Raqamlar" }).click();
  await box.getByRole("button", { name: "5", exact: true }).click();
  await box.getByRole("button", { name: "#", exact: true }).click();
  await box.getByRole("button", { name: "Yozish", exact: true }).click();
  await expect(box).toContainText("Avval mijozdan rozilik oling");
  expect(p.log).not.toContain("record");
  await box.getByRole("button", { name: "Rozi bo‘ldi, yozamiz" }).click();
  await expect(box).toContainText("Yozish yoqildi");
  expect(mock.calls.some((c) => c.path === `/phone/calls/${CALL_ID}/record`)).toBe(true);
  await box.getByRole("button", { name: "Kutish" }).click();
  await expect(box).toContainText("Kutish yoqilgan");
  expect(await audioLog(page)).toEqual(expect.arrayContaining(["open wss://phone.test/livekit talk", "dtmf 5", "dtmf #", "deafen true", "mic false"]));

  await box.getByRole("button", { name: "Tugatish" }).click();
  await expect(box).toContainText("Suhbat tugadi");
  await box.getByRole("button", { name: "Natijani saqlash" }).click();
  await expect(box).toContainText("Xulosani yozing.");
  await box.getByRole("textbox").fill("Ertaga keladi");
  await box.getByRole("button", { name: "Natijani saqlash" }).click();
  await expect(box).toContainText("Natija saqlandi.");
  expect(p.bodies.complete).toEqual({ status: "completed", summary: "Ertaga keladi" });
  expect(missing).toEqual([]);
});

test("an incoming call: only after the microphone test, claimed and joined, never dialled; the call outlives a language switch", async ({ page }) => {
  const { p, missing } = await setup(page);
  p.rings = [{ call_id: CALL_ID, caller_number: "+998901112233" }];
  await page.goto(CARD);
  const box = phoneBox(page);
  await page.locator(".thp-launch").click();
  await page.waitForTimeout(4500);
  await expect(box.locator(".thp-ask")).toHaveCount(0);
  await box.getByRole("button", { name: "Mikrofonni tekshirib, ishga kirish" }).click();
  await expect(box.locator(".thp-ask")).toContainText("+998 90 111 22 33");
  expect(p.presence.at(-1)).toMatchObject({ status: "ready" });
  await box.getByRole("button", { name: "Javob berish" }).click();
  p.status = "active";
  await expect(box.locator(".thp-who")).toContainText("Suhbat");
  // In the workspace the customer's card is the workspace's own lead view.
  await expect(box.getByRole("link", { name: "Mijoz kartasi" })).toHaveAttribute("href", "/uz/crm/call-center?view=crm&s=leads&lead=m1");
  expect(p.log).toEqual(["claim", "join"]);
  await expect.poll(() => p.presence.at(-1)).toMatchObject({ status: "busy" });

  // The account menu folds the phone hung from the same top bar; the call
  // goes on in the launcher and is there again in the panel.
  await page.locator(".opx-me__btn").click();
  await expect(box.locator(".thp-panel")).toHaveCount(0);
  await page.locator(".opx-me__lang", { hasText: "RU" }).click();
  await expect(page).toHaveURL(/\/ru\//);
  await expect(page.locator(".thp-launch")).toHaveAttribute("data-st", "call");
  await page.locator(".thp-launch").click();
  await expect(box.locator(".thp-who")).toContainText("Разговор");
  await page.waitForTimeout(5000);
  await expect(box.locator(".thp-who")).toContainText("Разговор");
  expect(await audioLog(page)).not.toContain("close");
  expect(p.log).toEqual(["claim", "join"]);
  expect(missing).toEqual([]);
});

test("an unclear dial is not repeated; a wrong number never leaves the page", async ({ page }) => {
  const { p, mock } = await setup(page);
  await page.route(`**/api/backend/crm/calls/${CALL_ID}/dial`, (r) => {
    p.log.push("dial");
    p.status = "dispatch_unknown";
    return r.fulfill({ status: 502, contentType: "application/json", body: "{}" });
  });
  await page.goto(CARD);
  const box = phoneBox(page);
  await page.locator(".thp-launch").click();
  await box.getByRole("textbox", { name: "Telefon raqami" }).fill("123");
  await box.getByRole("button", { name: "Qo‘ng‘iroq qilish" }).click();
  await expect(box).toContainText("9 xonali");
  expect(mock.count("POST", /\/phone\/resolve$/)).toBe(0);
  await box.getByRole("textbox", { name: "Telefon raqami" }).fill("901112233");
  await box.getByRole("button", { name: "Qo‘ng‘iroq qilish" }).click();
  await expect(box).toContainText("Terish natijasi noma’lum");
  await expect(box).toContainText("Ulanish tekshirilmoqda");
  await page.waitForTimeout(5000);
  expect(p.log.filter((x) => x === "dial")).toHaveLength(1);
  await expect(box.getByRole("button", { name: "Qayta ulab terish" })).toHaveCount(0);
  await expect(box.getByRole("button", { name: "Tugatish" })).toBeEnabled();
});

test("a transfer is handed over only once the colleague is in the call", async ({ page }) => {
  const { p } = await setup(page);
  await openCalls(page);
  await page.getByRole("button", { name: "Qo'ng'iroqni boshlash" }).click();
  const box = phoneBox(page);
  await expect(box).toContainText("Chaqirilmoqda");
  p.status = "active";
  await box.getByRole("button", { name: "Xodim" }).click();
  const madina = box.locator("li", { hasText: "Madina" });
  await expect(box.locator("li", { hasText: "Abdurahmon" }).getByRole("button", { name: "O‘tkazish" })).toBeDisabled();
  await madina.getByRole("button", { name: "O‘tkazish" }).click();
  await expect(box).toContainText("Madina Operatorova javobini kutyapmiz");
  expect(p.bodies.invite).toEqual({ extension: 2002, mode: "transfer", call_id: CALL_ID });
  await expect(box.getByRole("button", { name: "Suhbatni topshirish" })).toHaveCount(0);
  p.invite = "accepted";
  await box.getByRole("button", { name: "Suhbatni topshirish" }).click();
  await expect(box).toContainText("Suhbat xodimga topshirildi");
  expect(p.log).toContain("handoff");
});

test("the second tab does not ring: it offers to move the phone, and moves it", async ({ page, context }) => {
  const a = await setup(page);
  await page.goto(CARD);
  await expect(page.locator(".thp-launch")).toHaveAttribute("data-st", "break");
  const other = await context.newPage();
  const b = await setup(other);
  await other.goto(CARD);
  // The second tab's launcher tells where the phone is; its panel moves it here.
  await expect(other.locator(".thp-launch")).toHaveAttribute("data-st", "away");
  await other.locator(".thp-launch").click();
  await expect(phoneBox(other)).toContainText("Telefon boshqa tabda ochiq");
  expect(b.p.presence).toHaveLength(0);
  await phoneBox(other).getByRole("button", { name: "Shu tabga o‘tkazish" }).click();
  await expect(other.locator(".thp-launch")).toHaveAttribute("data-st", "break");
  await expect(phoneBox(other).locator(".thp-duty")).toBeVisible();
  await expect(page.locator(".thp-launch")).toHaveAttribute("data-st", "away");
  const n = a.p.presence.length;
  await page.waitForTimeout(5000);
  expect(a.p.presence.length).toBe(n);
});

test("a supervisor sees the day and the live calls, listens without a microphone and advises in writing", async ({ page }) => {
  const { p, missing } = await setup(page, ROP, ROP_PERMS, { operator: false, supervisor: true });
  await page.goto("/uz/admin/crm");
  const box = phoneBox(page);
  await page.locator(".thp-launch").click();
  await expect(box.getByRole("tab", { name: "Terish" })).toHaveCount(0);
  await box.getByRole("tab", { name: "Nazorat" }).click();
  await expect(box.locator(".thp-sum")).toContainText("42");
  await box.locator("li", { hasText: "Madina" }).getByRole("button", { name: "Tinglash" }).click();
  await expect(box).toContainText("Siz tinglayapsiz");
  await expect(box.getByRole("button", { name: "Ovozsiz" })).toHaveCount(0);
  expect(await audioLog(page)).toEqual(["open wss://phone.test/livekit listen"]);
  await box.getByRole("textbox", { name: "Operatorga maslahat" }).fill("Chegirmani ayting");
  await box.getByRole("button", { name: "Yuborish" }).click();
  await expect(box).toContainText("Maslahat yuborildi.");
  expect(p.bodies.advice).toEqual({ text: "Chegirmani ayting" });
  await box.getByRole("button", { name: "Chiqish" }).click();
  await expect(box.getByRole("tab", { name: "Nazorat" })).toBeVisible();
  expect(missing).toEqual([]);
});

test("a recording is fetched with the session and played from memory; a missing one says so", async ({ page }) => {
  const { crm, mock } = await setup(page);
  crm.calls = [{ id: CALL_ID, lead_id: "m1", direction: "outbound", status: "completed", provider: "livekit_sip", summary: "", duration_seconds: 60, recording_url: `/phone/calls/${CALL_ID}/audio`, transcript: [], metadata: {}, created_at: new Date().toISOString() }];
  await openCalls(page);
  const pane = page.locator(".opx-cd-pane");
  await pane.getByRole("button", { name: "Yozuv" }).click();
  await expect(pane).toContainText("Yozuv fayli hali tayyor emas");
  expect(mock.calls.find((c) => c.path === `/phone/calls/${CALL_ID}/audio`)?.headers.authorization).toBe("Bearer test-token");
  // One silent second, so the player has something real to open.
  const wav = Buffer.alloc(44 + 8000);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + 8000, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(8000, 40); wav.fill(128, 44);
  await page.route(`**/api/backend/phone/calls/${CALL_ID}/audio`, (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: wav }));
  await pane.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(pane.locator("audio")).toHaveAttribute("src", /^blob:/);
});

test("the supervisor's answered call leads to the CRM's lead page, not into the operators' workspace", async ({ page }) => {
  const { p, missing } = await setup(page, ROP, ROP_PERMS, { operator: true, supervisor: true });
  p.rings = [{ call_id: CALL_ID, caller_number: "+998901112233" }];
  await page.goto("/uz/admin/crm");
  const box = phoneBox(page);
  await page.locator(".thp-launch").click();
  await box.getByRole("button", { name: "Mikrofonni tekshirib, ishga kirish" }).click();
  await box.getByRole("button", { name: "Javob berish" }).click();
  p.status = "active";
  const card = box.getByRole("link", { name: "Mijoz kartasi" });
  await expect(card).toHaveAttribute("href", "/uz/crm/leads/m1");
  await card.click();
  await expect(page).toHaveURL(/\/uz\/crm\/leads\/m1/);
  await expect(page.locator("header.lx-top .thp-launch.is-dock")).toHaveAttribute("data-st", "call");
  expect(missing).toEqual([]);
});

test("the phone sits among the admin, HRM and cabinet bars' tools where they have room, and floats where they have none", async ({ page }) => {
  const admin = await setup(page, ADMIN, ["*", ...ROP_PERMS], { operator: false, supervisor: true });
  await page.goto("/uz/admin/crm");
  const docked = (bar: string) => page.locator(`${bar} .thp-launch.is-dock`);
  await expect(docked("header.ptop")).toBeVisible();
  // The admin bar on a phone: no room, the launcher floats above the robot.
  await page.setViewportSize({ width: 540, height: 900 });
  await expect(page.locator(".thp-launch:not(.is-dock)")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(docked("header.ptop")).toBeVisible();
  await page.locator("[data-space-switcher]").locator('[aria-haspopup="listbox"]').click();
  await page.getByRole("option", { name: "HRM" }).click();
  await expect(page).toHaveURL(/\/uz\/hrm/);
  await expect(docked("header.hn-top")).toBeVisible();
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(page.locator(".thp-launch:not(.is-dock)")).toBeVisible();
  expect(admin.missing).toEqual([]);
});

test("an advocate's phone sits in the cabinet's bar on a phone and on a laptop", async ({ page }) => {
  const adv = await setup(page, ADVOCATE, ["crm.calls.start"], { operator: false, supervisor: false });
  await page.goto("/uz/portal/advocate");
  await expect(page.locator("header.lx-top .thp-launch.is-dock")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const launcher = page.locator("header.lx-top .thp-launch.is-dock");
  await expect(launcher).toBeVisible();
  const r = await launcher.boundingBox();
  expect(r && Math.round(r.width) === 40 && Math.round(r.height) === 40).toBe(true);
  expect(adv.missing).toEqual([]);
});

test("on a phone the open sheet keeps the keyboard inside it, and Escape gives the focus back to the launcher", async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(CARD);
  const launcher = page.locator(".thp-launch");
  await launcher.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".thp-panel")).toHaveAttribute("aria-modal", "true");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".thp-panel"))).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".thp-panel"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".thp-panel")).toHaveCount(0);
  await expect(launcher).toBeFocused();
});

// Guide 2026-12-26 §8: a call for help is on top, with what TH AI heard.
test("SOS rings above an ordinary call, with the reason and TH AI's talk", async ({ page }) => {
  const { p, missing } = await setup(page);
  p.rings = [
    { call_id: "c-usual", caller_number: "+998901110001", priority: "normal", handoff_reason: "requested", ai_history: [] },
    { call_id: "c-sos", caller_number: "+998901110002", priority: "urgent", handoff_reason: "sos", ai_history: [{ question: "Meni ushlab turishibdi, advokat kerak", answer: "Hozir operatorga ulayman." }] },
  ];
  p.missed = [{ id: "m-1", last_four: "4455", when: "2026-12-26T08:00:00Z", priority: "normal", handoff_reason: "silence" }];
  await openCalls(page);
  await page.locator(".thp-launch").click();
  await page.getByRole("button", { name: "Mikrofonni tekshirib, ishga kirish" }).click();
  const asks = page.locator(".thp-ask");
  await expect(asks).toHaveCount(2);
  await expect(asks.first()).toContainText("SOS");
  await expect(asks.nth(1)).toContainText("mijoz so‘radi");
  await asks.first().locator("summary").click();
  await expect(asks.first()).toContainText("Meni ushlab turishibdi");
  if (process.env.LAW_SHOTS) await page.screenshot({ path: `${process.env.LAW_SHOTS}/11-telefon-sos-light.png` });
  await asks.first().getByRole("button", { name: "Javob berish" }).click();
  await expect(asks).toHaveCount(0);
  await expect(page.locator(".thp-brief")).toContainText("SOS");
  expect(missing).toEqual([]);
});
