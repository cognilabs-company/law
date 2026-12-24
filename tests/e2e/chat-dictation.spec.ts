import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Mock, type Routes } from "./mock";

// kd3 contract: live speech-to-text in the chat composer. Hold the button,
// the words appear live in the field (gray until settled), release and the
// final text stays there to be edited — never sent on its own. Tap for the
// language picker (PUT /me/stt-preferences). Hidden for accounts the backend
// has not opened it for (404), with the voice message as the fallback.

test.use({ colorScheme: "light" });

const ME = { user_id: "u-client", name: "Test Mijoz", role: "client" };
const ROOM = { id: "ra", status: "active", participants: [ME, { user_id: "u-a", name: "Aziza Karimova", role: "advokat" }], unread_count: 0, last_message_at: "2026-12-07T09:00:00Z" };
const CHAT: Routes = {
  "/secure-chats": { rooms: [ROOM] },
  "/secure-chats/ra": ROOM,
  "/secure-chats/ra/messages": { messages: [{ id: "a1", sender_user_id: "u-a", message_type: "text", filtered_content: "Savolingizni yozing", created_at: "2026-12-07T09:00:00Z" }] },
};
const PREFS_ON: Routes = {
  "/me/stt-preferences": { variant: "uz_latn_new" },
  "PUT /me/stt-preferences": (b: unknown) => b,
};

// Headless Chrome never answers getUserMedia here: a quiet tone instead.
async function fakeMic(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_onboarding_v1:u-client", "1");
    const md = navigator.mediaDevices;
    if (!md) return;
    md.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.2;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      return dest.stream;
    };
  });
}

type Stt = { sent: Record<string, unknown>[]; frames: number[]; ws: () => WebSocketRoute | null };

// Plays the recognition server. `onStart` decides what a start gets
// (default: ready). Registered after mockBackend so it wins over its /ws/ catch-all.
async function sttServer(page: Page, onStart?: (ws: WebSocketRoute, start: Record<string, unknown>) => void, onText?: (ws: WebSocketRoute, m: Record<string, unknown>) => void): Promise<Stt> {
  const stt: Stt = { sent: [], frames: [], ws: () => null };
  let last: WebSocketRoute | null = null;
  stt.ws = () => last;
  await page.routeWebSocket(/\/ws\/stt\/stream/, (ws) => {
    last = ws;
    ws.onMessage((m) => {
      if (typeof m !== "string") {
        stt.frames.push(m.length);
        return;
      }
      const o = JSON.parse(m) as Record<string, unknown>;
      stt.sent.push(o);
      if (o.type === "start") (onStart ?? ((w) => w.send(JSON.stringify({ type: "ready", session_id: "s1", variant: o.variant ?? "uz_latn_new" }))))(ws, o);
      else onText?.(ws, o);
    });
  });
  return stt;
}

async function openChat(page: Page, extra: Routes = PREFS_ON): Promise<Mock> {
  await fakeMic(page);
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...CHAT, ...extra }));
  return mock;
}
async function gotoRoom(page: Page, locale = "uz") {
  await page.goto(`/${locale}/portal/client/messages`);
  await page.locator(".mx-list__rows > li:not([aria-hidden])").first().click();
  await expect(page.locator(".mxr__bar textarea")).toBeVisible();
}
async function press(page: Page) {
  const b = await page.locator(".mxr__dict").boundingBox();
  if (!b) throw new Error("no dictation button");
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  return b;
}
const field = (page: Page) => page.locator(".mxr__bar textarea");
const types = (s: Stt) => s.sent.map((m) => m.type);

test("hidden when the backend has not opened dictation (404); voice messages stay", async ({ page }) => {
  await openChat(page, {});
  await gotoRoom(page);
  await expect(page.getByRole("button", { name: "Ovozli xabar" })).toBeVisible();
  await expect(page.locator(".mxr__dict")).toHaveCount(0);
});

test("hold: live gray draft in the field, release: final text stays to edit, nothing is sent", async ({ page }) => {
  const mock = await openChat(page);
  const stt = await sttServer(page, undefined, (ws, m) => {
    if (m.type === "end") {
      ws.send(JSON.stringify({ type: "final", text: "ertaga soat uchda kelaman", audio_ms: 2100, complete: true }));
      ws.send(JSON.stringify({ type: "closed", reason: "stop" }));
    }
  });
  await gotoRoom(page);
  await field(page).fill("Salom,");
  await press(page);
  await expect(page.locator(".mxd")).toBeVisible();
  await expect.poll(() => types(stt)).toContain("start");
  expect(stt.sent[0]).toMatchObject({ type: "start", format: "pcm_s16le", sample_rate: 16000, channels: 1, variant: "uz_latn_new" });
  // PCM frames keep flowing, 100 ms = 3200 bytes each
  await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(3);
  expect(stt.frames[0]).toBe(3200);
  stt.ws()!.send(JSON.stringify({ type: "partial", seq: 1, text: "ertaga soat uchda", stable_text: "ertaga" }));
  await expect(field(page)).toHaveValue("Salom, ertaga soat uchda");
  await expect(page.locator(".mxr__mirror")).toContainText("Salom, ertaga");
  await expect(page.locator(".mxr__ghost")).toHaveText(" soat uchda");
  await expect(page.getByRole("button", { name: "Yuborish" })).toBeDisabled();
  await page.mouse.up();
  await expect.poll(() => types(stt)).toContain("end");
  await expect(field(page)).toHaveValue("Salom, ertaga soat uchda kelaman");
  await expect(page.locator(".mxd")).toHaveCount(0);
  await expect(field(page)).not.toHaveAttribute("readonly", "");
  // never auto-sent: no message went out by HTTP or socket
  await page.waitForTimeout(500);
  expect(mock.count("POST", /\/secure-chats\/ra\/messages$/)).toBe(0);
  expect(mock.sent.some((m) => m.includes("ertaga"))).toBe(false);
  // the user can still edit before sending
  await field(page).press("End");
  await field(page).pressSequentially(".");
  await expect(field(page)).toHaveValue("Salom, ertaga soat uchda kelaman.");
});

test("slide left cancels: the session is discarded and the typed text comes back", async ({ page }) => {
  await openChat(page);
  const stt = await sttServer(page);
  await gotoRoom(page);
  await field(page).fill("Salom");
  const b = await press(page);
  await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
  stt.ws()!.send(JSON.stringify({ type: "partial", seq: 1, text: "keraksiz gap", stable_text: "" }));
  await expect(field(page)).toHaveValue("Salom keraksiz gap");
  await page.mouse.move(b.x - 60, b.y + b.height / 2, { steps: 4 });
  await page.mouse.move(b.x - 140, b.y + b.height / 2, { steps: 4 });
  await expect.poll(() => types(stt)).toContain("cancel");
  await page.mouse.up();
  await expect(page.locator(".mxd")).toHaveCount(0);
  await expect(field(page)).toHaveValue("Salom");
  expect(types(stt)).not.toContain("end");
});

test("microphone permission denied: says so, keeps the typed text, sends nothing", async ({ page }) => {
  const mock = await openChat(page);
  // after fakeMic, so this one wins: the browser refuses the microphone
  await page.addInitScript(() => {
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  const stt = await sttServer(page);
  await gotoRoom(page);
  await field(page).fill("Salom");
  await press(page);
  await expect(page.locator(".ntf__t", { hasText: "Mikrofonga ruxsat berilmadi." })).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".mxd")).toHaveCount(0);
  await expect(field(page)).toHaveValue("Salom");
  expect(stt.frames).toHaveLength(0);
  expect(types(stt)).not.toContain("end");
  expect(mock.calls.filter((c) => c.method === "POST" && /\/messages/.test(c.path))).toHaveLength(0);
  // the button is still there for another try
  await expect(page.locator(".mxr__dict")).toBeVisible();
});

test("tap: the panel picks language and script (PUT), hands-free start and Done", async ({ page }) => {
  const mock = await openChat(page);
  const stt = await sttServer(page, undefined, (ws, m) => {
    if (m.type === "end") ws.send(JSON.stringify({ type: "final", text: "Здравствуйте", complete: true }));
  });
  await gotoRoom(page);
  await page.locator(".mxr__dict").click();
  const panel = page.getByRole("dialog", { name: "Ovoz bilan yozish" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("radio", { name: /lotin \(yangi\)/ })).toHaveAttribute("aria-checked", "true");
  await panel.getByRole("radio", { name: /Ruscha/ }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PUT" && c.path === "/me/stt-preferences")?.body).toEqual({ variant: "ru" });
  await expect(panel.getByRole("radio", { name: /Ruscha/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".mxr__dictlang")).toHaveText("RU");
  await panel.getByRole("button", { name: "Gapirishni boshlash" }).click();
  await expect(page.locator(".mxd")).toBeVisible();
  await expect.poll(() => stt.sent[0]?.variant).toBe("ru");
  await expect(page.locator(".mxd__lang")).toHaveText("RU");
  await page.locator(".mxd").getByRole("button", { name: "Tayyor" }).click();
  await expect(field(page)).toHaveValue("Здравствуйте");
});

test("hands-free: the lit button itself is Done; nothing heard is said in words", async ({ page }) => {
  await openChat(page);
  const stt = await sttServer(page, undefined, (ws, m) => {
    if (m.type === "end") ws.send(JSON.stringify({ type: "final", text: "", complete: true }));
  });
  await gotoRoom(page);
  await field(page).fill("Salom");
  await page.locator(".mxr__dict").click();
  await page.locator(".mxdp__start").click();
  await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(page.locator(".mxd__b--done")).toBeFocused();
  await page.locator(".mxr__dict").click();
  await expect.poll(() => types(stt)).toContain("end");
  await expect(page.locator(".mxd")).toHaveCount(0);
  await expect(page.locator(".ntf__t", { hasText: "Nutq eshitilmadi" })).toBeVisible();
  await expect(field(page)).toHaveValue("Salom");
});

test("no microphone connected is not called a refusal", async ({ page }) => {
  await openChat(page);
  await page.addInitScript(() => {
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => Promise.reject(new DOMException("none", "NotFoundError"));
  });
  await sttServer(page);
  await gotoRoom(page);
  await press(page);
  await expect(page.locator(".ntf__t", { hasText: "Mikrofon topilmadi" })).toBeVisible();
  await page.mouse.up();
});

test("a phone on its side: the panel fits, its Start is in reach, and the field stays in view", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openChat(page);
  const stt = await sttServer(page);
  await gotoRoom(page);
  await page.locator(".mxr__dict").click();
  await expect(page.locator(".mxdp__start")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".mxdp__x")).toBeInViewport({ ratio: 1 });
  await page.locator(".mxdp__start").click();
  await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await expect(page.locator(".mxd__b--done")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".mxr__bar")).toBeInViewport({ ratio: 1 });
});

test("the advocate's desk window dictates too", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 745 });
  await fakeMic(page);
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
    localStorage.setItem("lexgo_desk_mode", "desktop");
    localStorage.setItem("lexgo_desk_os", "mac");
  });
  const room = { ...ROOM, participants: [{ user_id: "u-adv", name: "Test Advokat", role: "advokat" }, { user_id: "u-c", name: "Aziza Karimova", role: "client" }] };
  const mock = await mockBackend(page, await signIn(page, ADVOCATE, { ...CHAT, ...PREFS_ON, "/secure-chats": { rooms: [room] }, "/secure-chats/ra": room, "/lawyers/me": { id: "u-adv" } }));
  const stt = await sttServer(page, undefined, (ws, m) => {
    if (m.type === "end") ws.send(JSON.stringify({ type: "final", text: "ertaga kelaman", complete: true }));
  });
  await page.goto("/uz/portal/advocate/messages");
  await page.locator(".dxm-room").first().click();
  await page.locator(".mxr__dict").click();
  await page.locator(".mxdp__start").click();
  await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.locator(".mxd__b--done").click();
  await expect(page.locator(".dxm-field")).toHaveValue("ertaga kelaman");
  expect(mock.count("POST", /\/messages$/)).toBe(0);
});

test("the advocate's document workspace on a phone: the chat opens and dictates", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeMic(page);
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
    localStorage.setItem("lexgo_desk_mode", "web");
  });
  const room = { ...ROOM, participants: [{ user_id: "u-adv", name: "Test Advokat", role: "advokat" }, { user_id: "u-c", name: "Aziza Karimova", role: "client" }] };
  const rec = { lawyer_request: { id: "r1", status: "claimed", title: "Ijara shartnomasi", client: { name: "Aziza Karimova" }, secure_chat_room: { id: "ra" }, can_open_editor: true } };
  await mockBackend(page, await signIn(page, ADVOCATE, { ...CHAT, ...PREFS_ON, "/secure-chats": { rooms: [room] }, "/secure-chats/ra": room, "/lawyers/me": { id: "u-adv" }, "/lawyers/me/document-requests/r1": rec, "/lawyers/me/document-requests/r1/editor": { editor_mode: "draft", record_id: "r1" } }));
  await sttServer(page);
  await page.goto("/uz/portal/advocate/document-requests/r1/editor");
  // the page's own menu button used to lie over this toggle
  await page.locator(".deditor__toggle").last().click();
  await page.locator(".mxr__dict").click();
  await expect(page.locator(".mxdp__start")).toBeInViewport({ ratio: 1 });
});

test("keyboard: Enter on the button opens the panel, Escape closes it", async ({ page }) => {
  await openChat(page);
  await gotoRoom(page);
  await page.locator(".mxr__dict").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".mxdp")).toBeVisible();
  // the chosen language has the focus; arrows move the choice
  await expect(page.locator(".mxdp__opt[aria-checked=true]")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".mxdp__opt").nth(1)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator(".mxdp")).toHaveCount(0);
  await expect(page.locator(".mxr__dict")).toBeFocused();
});

test("live_stt_disabled hides the button and offers a voice message instead", async ({ page }) => {
  await openChat(page);
  await sttServer(page, (ws) => {
    ws.send(JSON.stringify({ type: "error", code: "live_stt_disabled", fatal: true }));
    ws.close();
  });
  await gotoRoom(page);
  await press(page);
  await expect(page.locator(".ntf__t", { hasText: "Ovoz bilan yozish hozircha mavjud emas" })).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".mxr__dict")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ovozli xabar" }).first()).toBeVisible();
});

test("rate_limited: waits retry_after before another try", async ({ page }) => {
  await openChat(page);
  await sttServer(page, (ws) => ws.send(JSON.stringify({ type: "error", code: "rate_limited", fatal: true, retry_after: 30 })));
  await gotoRoom(page);
  await press(page);
  await expect(page.locator(".ntf__t", { hasText: "30 soniyadan keyin" })).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".mxr__dict")).toBeDisabled();
});

test("socket failure keeps the heard words and offers the voice message", async ({ page }) => {
  await openChat(page);
  const stt = await sttServer(page);
  await gotoRoom(page);
  await press(page);
  await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
  stt.ws()!.send(JSON.stringify({ type: "partial", seq: 1, text: "uzilib qolgan gap", stable_text: "uzilib" }));
  await expect(field(page)).toHaveValue("uzilib qolgan gap");
  await stt.ws()!.close();
  await expect(page.locator(".ntf__t", { hasText: "Ovoz bilan yozib bo‘lmadi" })).toBeVisible();
  await page.mouse.up();
  await expect(field(page)).toHaveValue("uzilib qolgan gap");
  await expect(page.locator(".ntf").getByRole("button", { name: "Ovozli xabar" })).toBeVisible();
});

test("settings: the dictation language card saves the choice; absent when closed", async ({ page }) => {
  const mock = await openChat(page, { ...PREFS_ON, "/clients/me": { id: "u-client", full_name: "Test Mijoz", phone: "+998900000005" }, "/notifications/preferences": { push: true } });
  await page.goto("/uz/portal/client/profile?tab=notifications");
  const card = page.locator(".stt-card");
  await expect(card).toBeVisible();
  await card.getByRole("radio", { name: /kirill/ }).click();
  await expect.poll(() => mock.calls.find((c) => c.method === "PUT" && c.path === "/me/stt-preferences")?.body).toEqual({ variant: "uz_cyrl" });
  await expect(card.getByRole("radio", { name: /kirill/ })).toHaveAttribute("aria-checked", "true");
});

test("settings: no card for accounts without dictation", async ({ page }) => {
  await openChat(page, { "/clients/me": { id: "u-client", full_name: "Test Mijoz", phone: "+998900000005" }, "/notifications/preferences": { push: true } });
  await page.goto("/uz/portal/client/profile?tab=notifications");
  await expect(page.getByText("Xabarnoma sozlamalari")).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator(".stt-card")).toHaveCount(0);
});

// ── every width, every language ──────────────────────────────────────────

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];

async function problems(page: Page, scope: string, oneLine: string[]): Promise<string[]> {
  return page.evaluate(
    ({ scope, oneLine }) => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
      const root = document.querySelector(scope);
      if (!root) return [`${scope} missing`];
      const box = root.getBoundingClientRect();
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || el.closest(".sr-only")) continue;
        if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} sticks out of ${scope}`);
        if (el.tagName !== "TEXTAREA" && el.tagName !== "CANVAS" && !el.classList.contains("mxr__mirror") && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") out.push(`${el.tagName.toLowerCase()}.${el.className} is cut`);
        if (el.tagName !== "TEXTAREA" && el.tagName !== "CANVAS" && !el.classList.contains("mxr__mirror") && el.scrollHeight > el.clientHeight + 1 && !["visible", "auto"].includes(getComputedStyle(el).overflowY)) out.push(`${el.tagName.toLowerCase()}.${el.className} is cut vertically`);
      }
      const lines = (el: HTMLElement): number => {
        const tops: number[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of Array.from(range.getClientRects())) {
            if (!r.width) continue;
            if (!tops.some((t) => Math.abs(t - r.top) < r.height / 2)) tops.push(r.top);
          }
        }
        return tops.length;
      };
      for (const sel of oneLine) {
        for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
          const n = lines(el);
          if (n > 1) out.push(`"${el.textContent?.trim()}" wraps onto ${n} lines (${Math.round(el.getBoundingClientRect().width)}px)`);
        }
      }
      // the field keeps room to read what is dictated
      const ta = root.querySelector<HTMLElement>(".mxr__field");
      if (ta && ta.getBoundingClientRect().width < 90) out.push(`field only ${Math.round(ta.getBoundingClientRect().width)}px wide`);
      return out;
    },
    { scope, oneLine },
  );
}

async function sweep(page: Page, label: string, scope: string, oneLine: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    for (const p of await problems(page, scope, oneLine)) found.push(`${label} @${w}: ${p}`);
  }
  return found;
}

const ONE_LINE = [".mxdp__start", ".mxdp__chip", ".sttv__n", ".sttv__s", ".mxd__lang", ".mxd__clock", ".mxr__dictlang", ".mxdp__head b"];

for (const locale of ["uz", "ru", "en"] as const) {
  test(`composer, panel and live strip fit every width (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    await openChat(page);
    const stt = await sttServer(page);
    await gotoRoom(page, locale);
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    const found: string[] = [];
    found.push(...(await sweep(page, "idle", ".mxr__foot", ONE_LINE)));
    await page.locator(".mxr__dict").click();
    await expect(page.locator(".mxdp")).toBeVisible();
    found.push(...(await sweep(page, "panel", ".mxdp", ONE_LINE)));
    // hands-free (the buttons) and push-to-talk (the slide hint)
    await page.locator(".mxdp__start").click();
    await expect(page.locator(".mxd")).toBeVisible();
    await expect.poll(() => stt.frames.length, { timeout: 10_000 }).toBeGreaterThan(0);
    stt.ws()!.send(JSON.stringify({ type: "partial", seq: 1, text: "Ijara shartnomasini muddatidan oldin bekor qilsam bo'ladimi", stable_text: "Ijara shartnomasini" }));
    found.push(...(await sweep(page, "hands-free", ".mxr__foot", ONE_LINE)));
    await page.keyboard.press("Escape");
    await expect(page.locator(".mxd")).toHaveCount(0);
    await page.setViewportSize({ width: 1470, height: 900 });
    await press(page);
    await expect(page.locator(".mxd[data-phase=live]")).toBeVisible();
    found.push(...(await sweep(page, "hold", ".mxr__foot", ONE_LINE)));
    await page.mouse.up();
    expect(found).toEqual([]);
  });

  test(`settings card fits every width (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    await openChat(page, { ...PREFS_ON, "/clients/me": { id: "u-client", full_name: "Test Mijoz", phone: "+998900000005" }, "/notifications/preferences": { push: true } });
    await page.goto(`/${locale}/portal/client/profile?tab=notifications`);
    await expect(page.locator(".stt-card")).toBeVisible();
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    const found = await sweep(page, "card", ".stt-card", [".sttv__n", ".sttv__s", ".stt-card__chip", ".ppanel__t"]);
    expect(found).toEqual([]);
  });
}
