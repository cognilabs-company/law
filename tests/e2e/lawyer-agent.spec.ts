import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn, type Routes } from "./mock";
import { mocksFor } from "./design1920/data";
import { AGENT_OFF, APPROVAL_HIGH, APPROVAL_MEDIUM, ORDER_IN_WORK, WARM_TEXT, agentRoutes, updateDraft } from "./lawyer-agent-data";

// The lawyer agent, FINAL contract of 2026-12-07 (backend 517cf9b): voice
// conversation, in-app agent calls, briefing settings, analytics and rating
// advice, training consent, approvals with the exact payload, and client
// status updates. Mocked backend and mocked sockets only; a synthetic microphone.

// Headless Chrome may never answer getUserMedia; the page gets a quiet
// synthetic stream instead (an oscillator through a MediaStream destination).
async function fakeMic(page: Page) {
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    if (!md) return;
    md.getUserMedia = async () => {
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

async function open(page: Page, path: string, over: Routes = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await fakeMic(page);
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  const routes = await signIn(page, ADVOCATE, { ...mocksFor("advocate"), ...agentRoutes(over) });
  const mock = await mockBackend(page, routes);
  await page.goto(path);
  return mock;
}

// Plays the voice server: records what the page sends, answers `start`.
// (A socket route has one message handler: later messages go to `onText`.)
async function voiceServer(page: Page, onStart: (ws: WebSocketRoute, start: Record<string, unknown>) => void, onText?: (ws: WebSocketRoute, msg: Record<string, unknown>) => void) {
  const sent: Record<string, unknown>[] = [];
  let binary = 0;
  await page.routeWebSocket(/\/ws\/agent\/voice/, (ws) => {
    ws.onMessage((m) => {
      if (typeof m !== "string") {
        binary += 1;
        return;
      }
      const o = JSON.parse(m) as Record<string, unknown>;
      sent.push(o);
      if (o.type === "start") onStart(ws, o);
      else onText?.(ws, o);
    });
  });
  return { sent, frames: () => binary };
}

test("with the agent switched off the AI page stays as it was", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/assistant", AGENT_OFF);
  await expect.poll(() => mock.count("GET", /^\/agent\/analytics$/)).toBeGreaterThan(0);
  await expect(page.locator('[data-ai-id="agent.tabs"]')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="agent.approvals"]')).toHaveCount(0);
  await expect(page.locator(".aiw__ws")).toBeVisible();
});

test("the AI agent tab: money awaiting payment, rating, advice, briefing settings and training consent", async ({ page }) => {
  let saved: unknown = null;
  let consent: unknown = null;
  await open(page, "/uz/portal/advocate/assistant", {
    "PUT /agent/outreach/settings": (body: unknown) => {
      saved = body;
      return { user_id: "u-adv", settings: { quiet_start: "22:00", quiet_end: "07:00", lang: "uz", briefing_opt_in: true, briefing_time: "08:00", briefing_voice: true, calls_enabled: true } };
    },
    "PUT /agent/training/consent": (body: unknown) => {
      consent = body;
      return { granted: true, version: "1", granted_at: new Date().toISOString(), withdrawn_at: null };
    },
  });
  await expect(page.locator('[data-ai-id="agent.tabs"]')).toBeVisible();
  await page.getByRole("tab", { name: "AI agent" }).click();
  await expect(page).toHaveURL(/tab=agent/);
  const kpis = page.locator('[data-ai-id="agent.analytics"]');
  await expect(kpis).toContainText("650 000");
  await expect(kpis).toContainText("2 ta buyurtma");
  await expect(kpis).toContainText("4,6");
  await expect(kpis).toContainText("82,4");
  const advice = page.locator('[data-ai-id="agent.rating-advice"]');
  await expect(advice).toContainText("Hujjatlar mezoni bo'yicha balingiz past");
  await expect(advice).toContainText("82,4 → 85,6");
  await expect(advice).toContainText("Davom etsa, ball 2 ga tushishi mumkin.");
  const brief = page.locator('[data-ai-id="agent.briefing"]');
  await expect(brief).toContainText("Mehnat nizosi bo'yicha konsultatsiya");
  await page.locator('[data-ai-id="agent.settings.channel.voice"]').click();
  await expect.poll(() => saved).toEqual({ briefing_voice: true });
  const calls = page.locator('[data-ai-id="agent.calls"]');
  await expect(calls).toContainText("O'tkazib yuborilgan");
  await expect(calls).toContainText("Ertalabki brifing");
  const box = page.locator('[data-ai-id="agent.training-consent"]');
  await expect(box).toContainText("Ixtiyoriy");
  await box.getByText("Agent bilan ishlarimdan AI ni o'qitishda foydalanishga roziman").click();
  await expect.poll(() => consent).toEqual({ granted: true });
  await expect(box).toContainText("Ruxsat berilgan");
});

test("on a 1280px laptop the agent page keeps two readable columns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, "/uz/portal/advocate/assistant?tab=agent");
  const voice = page.locator('[data-ai-id="agent.voice"]');
  await expect(voice).toBeVisible();
  expect((await voice.boundingBox())!.width).toBeGreaterThan(400);
});

test("each agent card hides itself when only its own flag is off", async ({ page }) => {
  await open(page, "/uz/portal/advocate/assistant?tab=agent", {
    "/agent/voice/info": { enabled: false, languages: ["uz", "ru"] },
    "/agent/training/consent": { status: 404, json: { detail: { code: "agent_training_export_disabled" } } },
    "/agent/outreach/calls": { status: 404, json: { detail: { code: "agent_outreach_disabled" } } },
  });
  await expect(page.locator('[data-ai-id="agent.analytics"]')).toBeVisible();
  await expect(page.locator('[data-ai-id="agent.rating-advice"]')).toBeVisible();
  await expect(page.locator('[data-ai-id="agent.voice"]')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="agent.training-consent"]')).toHaveCount(0);
  await expect(page.locator('[data-ai-id="agent.calls"]')).toHaveCount(0);
});

test("approvals show the exact payload and a high-risk one is confirmed once more", async ({ page }) => {
  let decided: unknown = null;
  await open(page, "/uz/portal/advocate/assistant", {
    "POST /agent/approvals/ap-high/decision": (body: unknown) => {
      decided = body;
      return { ...APPROVAL_HIGH, status: "executed", execution_state: "done" };
    },
  });
  const row = page.locator('[data-ai-id="agent.approval.ap-high"]');
  await expect(row).toContainText("Muhim amal");
  // The payload is on screen before any press.
  await expect(row).toContainText("Sud majlisi 12-dekabr soat 10:00 ga ko'chirildi.");
  await expect(page.locator('[data-ai-id="agent.approval.ap-med"]')).toContainText("O'rta xavf");
  await page.locator('[data-ai-id="agent.approval.ap-high.approve"]').click();
  await expect(page.getByRole("dialog", { name: "Mijozga yuborilsinmi?" })).toBeVisible();
  await page.getByRole("button", { name: "Ha, yuborish" }).click();
  await expect.poll(() => decided).toEqual({ decision: "approve", payload_hash: APPROVAL_HIGH.payload_hash, channel: "in_app", note: "" });
});

test("a hash the server now requires reloads the approval instead of failing", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/assistant", {
    "POST /agent/approvals/ap-med/decision": { status: 422, json: { detail: { code: "payload_hash_required" } } },
  });
  await page.locator('[data-ai-id="agent.approval.ap-med.approve"]').click();
  await expect(page.locator(".ntf__t", { hasText: "Ma'lumot o'zgargan — ro'yxat yangilandi" })).toBeVisible();
  await expect.poll(() => mock.count("GET", /^\/agent\/approvals$/)).toBeGreaterThan(1);
});

test("an agent.approval notification opens that approval on the AI page", async ({ page }) => {
  await open(page, "/uz/portal/advocate/assistant?approval=ap-med");
  await expect(page.locator("#agap-ap-med")).toHaveClass(/is-focus/);
});

test("the dashboard asks to look at the details before approving", async ({ page }) => {
  let decided = 0;
  await open(page, "/uz/portal/advocate", {
    "/agent/approvals": { items: [APPROVAL_MEDIUM], total: 1 },
    "POST /agent/approvals/ap-med/decision": () => {
      decided += 1;
      return { ...APPROVAL_MEDIUM, status: "executed" };
    },
  });
  const row = page.locator('[data-ai-id="agent.approval.ap-med"]');
  await expect(row).not.toContainText("Da'vo arizasini tayyorlash");
  await page.locator('[data-ai-id="agent.approval.ap-med.approve"]').click();
  await expect(row).toContainText("Da'vo arizasini tayyorlash");
  await expect(row).toContainText("Avval tafsilotlarni ko'rib chiqing");
  expect(decided).toBe(0);
  await page.locator('[data-ai-id="agent.approval.ap-med.approve"]').click();
  await expect.poll(() => decided).toBe(1);
});

test("an agent call rings; decline tells the server, a cancel takes the ring away", async ({ page }) => {
  let declined = 0;
  const mock = await open(page, "/uz/portal/advocate", {
    "POST /agent/outreach/calls/call-9/decline": () => {
      declined += 1;
      return {};
    },
  });
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me"))).toBe(true);
  const ring = { event: "agent.call", call_id: "call-9", kind: "order_accept", body: "Yangi buyurtma: Mehnat nizosi bo'yicha konsultatsiya" };
  await mock.push(ring);
  const card = page.locator('[data-ai-id="agent.ring"]');
  await expect(card).toContainText("TH AI Agent qo'ng'irog'i");
  await expect(card).toContainText("Mehnat nizosi");
  await page.locator('[data-ai-id="agent.ring.decline"]').click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => declined).toBe(1);
  await mock.push({ ...ring, call_id: "call-10" });
  await expect(card).toBeVisible();
  await mock.push({ event: "agent.call.cancelled", call_id: "call-10" });
  await expect(card).toHaveCount(0);
});

test("answering an agent call opens the voice conversation with that call", async ({ page }) => {
  // Registered after the generic socket mock: the last matching route wins.
  const mock = await open(page, "/uz/portal/advocate");
  const voice = await voiceServer(page, (ws) => {
    ws.send(JSON.stringify({ type: "ready", session_id: "s1", language: "uz" }));
    ws.send(JSON.stringify({ type: "agent_text", kind: "callout", text: "Sizga yangi buyurtma keldi. Qabul qilasizmi?" }));
    ws.send(JSON.stringify({ type: "callout_result", intent: "accept", next: "confirm_in_app", order_id: "so-1" }));
  });
  await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me"))).toBe(true);
  await mock.push({ event: "agent.call", call_id: "call-9", kind: "order_accept" });
  await page.locator('[data-ai-id="agent.ring.accept"]').click();
  await expect(page).toHaveURL(/\/portal\/advocate\/assistant\?tab=agent/);
  await expect.poll(() => voice.sent.find((m) => m.type === "start")).toMatchObject({ type: "start", language: "uz", call_attempt_id: "call-9" });
  const card = page.locator('[data-ai-id="agent.voice"]');
  await expect(card).toContainText("Qabul qilasizmi?");
  // Saying "accept" never accepts: the order page has the button.
  await expect(page.locator('[data-ai-id="agent.voice.order"]')).toContainText("ovoz bilan qabul qilinmaydi");
  expect(mock.calls.some((c) => c.method === "POST" && /\/orders\/so-1\/accept/.test(c.path))).toBe(false);
});

test("talking to the agent: live text, an approval asked by voice, language switch, hang up", async ({ page }) => {
  await open(page, "/uz/portal/advocate/assistant?tab=agent");
  const voice = await voiceServer(page, (ws) => {
    ws.send(JSON.stringify({ type: "ready", session_id: "s1", language: "uz" }));
    ws.send(JSON.stringify({ type: "partial", text: "bugungi muddat" }));
    ws.send(JSON.stringify({ type: "final", text: "Bugungi muddatlarim qaysilar?" }));
    ws.send(JSON.stringify({ type: "agent_text", text: "Bugun bitta muddat bor: soat 16:00 gacha da'vo arizasi." }));
    ws.send(JSON.stringify({ type: "approval_required", approval_id: "ap-high", summary: APPROVAL_HIGH.summary, risk: "high", action_type: APPROVAL_HIGH.action_type }));
  }, (ws, m) => {
    if (m.type === "language") ws.send(JSON.stringify({ type: "language_changed", language: m.language }));
    if (m.type === "end") ws.send(JSON.stringify({ type: "call_summary", summary: "Bugungi muddat aytildi, bitta tasdiq kutilmoqda." }));
  });
  await page.locator('[data-ai-id="agent.voice.start"]').click();
  await expect.poll(() => voice.sent[0]).toEqual({ type: "start", language: "uz", format: "pcm_s16le", sample_rate: 16000, channels: 1 });
  const card = page.locator('[data-ai-id="agent.voice"]');
  await expect(card).toContainText("Bugungi muddatlarim qaysilar?");
  await expect(card).toContainText("soat 16:00 gacha da'vo arizasi");
  // High risk: only the in-app button approves it; the card in the list is opened.
  await expect(page.locator('[data-ai-id="agent.voice.approval"]')).toContainText("faqat shu yerda tugma bilan");
  await expect(page.locator("#agap-ap-high")).toHaveClass(/is-focus/);
  // Microphone audio goes out as binary frames.
  await expect.poll(() => voice.frames()).toBeGreaterThan(2);
  await page.locator('[data-ai-id="agent.voice.lang.ru"]').click();
  await expect.poll(() => voice.sent.some((m) => m.type === "language" && m.language === "ru")).toBe(true);
  await page.locator('[data-ai-id="agent.voice.end"]').first().click();
  await expect.poll(() => voice.sent.some((m) => m.type === "end")).toBe(true);
  await expect(card).toContainText("Suhbat tugadi");
  await expect(page.locator('[data-ai-id="agent.voice.summary"]')).toContainText("bitta tasdiq kutilmoqda");
});

test("a kill switch ends the conversation with a plain message", async ({ page }) => {
  await open(page, "/uz/portal/advocate/assistant?tab=agent");
  await voiceServer(page, (ws) => {
    ws.send(JSON.stringify({ type: "error", code: "agent_kill_switch", message: "agent_kill_switch", fatal: true }));
    void ws.close({ code: 1008, reason: "agent_kill_switch" });
  });
  await page.locator('[data-ai-id="agent.voice.start"]').click();
  await expect(page.locator('[data-ai-id="agent.voice.error"]')).toContainText("Agent hozir o'chirilgan");
  await expect(page.locator('[data-ai-id="agent.voice.start"]')).toBeVisible();
});

test("client update: pick a tone, edit, and send exactly the text on screen", async ({ page }) => {
  let created: unknown = null;
  let patched: unknown = null;
  let sent: unknown = null;
  await open(page, "/uz/portal/advocate/marketplace-orders/so-1", {
    "/marketplace/me/orders/so-1": { order: ORDER_IN_WORK },
    "POST /agent/client-updates/drafts": (body: unknown) => {
      created = body;
      return { status: 201, json: updateDraft("warm", WARM_TEXT) };
    },
    "PATCH /agent/client-updates/drafts/upd-warm": (body: unknown) => {
      patched = body;
      return { ...updateDraft("warm", (body as { body_text: string }).body_text, "e".repeat(64)), edited: true };
    },
    "POST /agent/client-updates/drafts/upd-warm/send": (body: unknown) => {
      sent = body;
      return { draft: { status: "sent" }, message: { id: "m1", room_id: "r1" }, idempotent: false };
    },
  });
  const panel = page.locator('[data-ai-id$=".client-update"]');
  await expect(panel).toContainText("Mijozga holat xabari");
  await page.locator('[data-ai-id$=".client-update.tone.warm"]').click();
  await page.locator('[data-ai-id$=".client-update.make"]').click();
  await expect.poll(() => created).toMatchObject({ order_id: "so-1", tone: "warm", language: "uz" });
  const text = page.locator('[data-ai-id$=".client-update.text"]');
  await expect(text).toHaveValue(WARM_TEXT);
  await text.fill(`${WARM_TEXT}\nErtaga qo'ng'iroq qilaman.`);
  await page.locator('[data-ai-id$=".client-update.send"]').click();
  await page.getByRole("button", { name: "Ha, yuborish" }).click();
  await expect.poll(() => sent).toEqual({ approved: true, content_hash: "e".repeat(64) });
  expect(patched).toEqual({ body_text: `${WARM_TEXT}\nErtaga qo'ng'iroq qilaman.` });
  await expect(page.locator('[data-ai-id$=".client-update.make"]')).toBeVisible();
});

test("client update: changed order facts ask for a new draft", async ({ page }) => {
  await open(page, "/uz/portal/advocate/marketplace-orders/so-1", {
    "/marketplace/me/orders/so-1": { order: ORDER_IN_WORK },
    "/agent/client-updates/drafts": { items: [updateDraft("neutral", WARM_TEXT)], total: 1 },
    "POST /agent/client-updates/drafts/upd-neutral/send": { status: 409, json: { detail: { code: "draft_stale", message: "stale" } } },
  });
  await expect(page.locator('[data-ai-id$=".client-update.text"]')).toHaveValue(WARM_TEXT);
  await page.locator('[data-ai-id$=".client-update.send"]').click();
  await page.getByRole("button", { name: "Ha, yuborish" }).click();
  await expect(page.locator('[data-ai-id$=".client-update.problem"]')).toContainText("Yangi xabar tayyorlang");
  await expect(page.locator('[data-ai-id$=".client-update.make"]')).toBeVisible();
});

test("client update stays hidden while its flag is off", async ({ page }) => {
  const mock = await open(page, "/uz/portal/advocate/marketplace-orders/so-1", {
    "/marketplace/me/orders/so-1": { order: ORDER_IN_WORK },
    "/agent/client-updates/options": { status: 404, json: { detail: { code: "agent_client_updates_disabled" } } },
  });
  await expect.poll(() => mock.count("GET", /^\/agent\/client-updates\/options$/)).toBeGreaterThan(0);
  await expect(page.locator('[data-ai-id$=".client-update"]')).toHaveCount(0);
});

test("the agent tab opens from its link when the figures cannot be read, and each failed card can be retried", async ({ page }) => {
  let down = true;
  const { ANALYTICS } = await import("./lawyer-agent-data");
  await open(page, "/uz/portal/advocate/assistant?tab=agent", {
    "/agent/analytics": () => (down ? { status: 500, json: { detail: "x" } } : ANALYTICS),
    "/agent/outreach/calls": () => (down ? { status: 500, json: { detail: "x" } } : { items: [] }),
  });
  await expect(page.locator('[data-ai-id="agent.analytics.error"]')).toBeVisible();
  // Talking to the agent does not depend on the figures.
  await expect(page.locator('[data-ai-id="agent.voice.start"]')).toBeVisible();
  down = false;
  await page.locator('[data-ai-id="agent.calls.retry"]').click();
  await expect(page.locator('[data-ai-id="agent.calls"]')).toContainText("Hali qo'ng'iroq bo'lmagan.");
  await page.locator('[data-ai-id="agent.analytics.retry"]').click();
  await expect(page.locator('[data-ai-id="agent.analytics"]')).toBeVisible();
});

test("a link to an approval that is no longer waiting says so", async ({ page }) => {
  await open(page, "/uz/portal/advocate/assistant?approval=gone-1");
  await expect(page.locator('[data-ai-id="agent.approvals.gone"]')).toContainText("Bu so'rov endi kutilmayapti");
});
