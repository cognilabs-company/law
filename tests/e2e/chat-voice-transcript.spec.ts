import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, CLIENT, mockBackend, signIn, type Mock, type Routes } from "./mock";

// TEZKOR_HIMOYA_CHAT_LIVE_STT: a voice message already in the chat can be
// turned into text (POST/GET /secure-chats/{room}/messages/{id}/transcript).
// The text shows under the player for any participant; nothing is sent.

test.use({ colorScheme: "light" });

const ME = { user_id: "u-client", name: "Test Mijoz", role: "client" };
const ROOM = { id: "ra", status: "active", participants: [ME, { user_id: "u-a", name: "Aziza Karimova", role: "advokat" }], unread_count: 0, last_message_at: "2026-12-11T09:12:00Z" };
const voice = (id: string, who: string, at: string) => ({ id, sender_user_id: who, message_type: "voice", meta: { file_name: `${id}.wav`, mime_type: "audio/wav", size: 16044, duration_seconds: 1 }, created_at: at });
const CHAT: Routes = {
  "/secure-chats": { rooms: [ROOM] },
  "/secure-chats/ra": ROOM,
  "/secure-chats/ra/messages": {
    messages: [
      { id: "m1", sender_user_id: "u-a", message_type: "text", filtered_content: "Ovozli xabar qoldiring", created_at: "2026-12-11T09:00:00Z" },
      voice("v1", "u-client", "2026-12-11T09:05:00Z"),
      voice("v2", "u-a", "2026-12-11T09:12:00Z"),
    ],
  },
};
const TEXT = "Shartnomada ijara muddati bir yil deb yozilgan bo'lsa, uy egasi uni muddatidan oldin bekor qila olmaydi. Hujjatning nusxasini shu yerga yuboring.";

function wav(): Buffer {
  const rate = 8000, n = rate;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 9) * 6000), 44 + i * 2);
  return b;
}

async function openRoom(page: Page, routes: Routes, locale = "uz"): Promise<Mock> {
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-client", "1"));
  const mock = await mockBackend(page, await signIn(page, CLIENT, { ...CHAT, ...routes }));
  await page.route(/\/secure-chats\/ra\/messages\/v\d\/file/, (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: wav() }));
  await page.goto(`/${locale}/portal/client/messages`);
  await page.locator(".mx-list__rows > li:not([aria-hidden])").first().click();
  await expect(page.locator(".vnote--bub")).toHaveCount(2);
  return mock;
}
const theirs = (page: Page) => page.locator(".mxm--them").filter({ has: page.locator(".vnote--bub") });
const posts = (mock: Mock) => mock.calls.filter((c) => c.method === "POST" && /\/transcript$/.test(c.path));
const sentMessages = (mock: Mock) => mock.calls.filter((c) => c.method === "POST" && /\/messages(\/upload)?$/.test(c.path)).length + mock.sent.filter((s) => !s.includes("ping")).length;

test("ready at once: the text shows under the player, hides and comes back without another request", async ({ page }) => {
  const mock = await openRoom(page, {
    "POST /secure-chats/ra/messages/v2/transcript": (b: unknown) => ({ status: "ready", text: (b as { lang: string }).lang === "ru" ? "Если в договоре срок аренды год…" : TEXT, language: (b as { lang: string }).lang }),
  });
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.locator(".vtx__text")).toHaveText(TEXT);
  // no dictation preference on this account: Uzbek latin, as the page language
  expect(posts(mock).map((c) => c.body)).toEqual([{ lang: "uz" }]);
  expect(posts(mock)[0].path).toBe("/secure-chats/ra/messages/v2/transcript");
  await expect(bub.getByRole("button", { name: "O‘zbekcha (lotin)" })).toHaveAttribute("aria-pressed", "true");
  await bub.getByRole("button", { name: "Yashirish" }).click();
  await expect(bub.locator(".vtx__text")).toHaveCount(0);
  await bub.getByRole("button", { name: "Matnni ko‘rsatish" }).click();
  await expect(bub.locator(".vtx__text")).toBeVisible();
  expect(posts(mock)).toHaveLength(1);
  // another language is one tap
  await bub.getByRole("button", { name: "Ruscha" }).click();
  await expect(bub.locator(".vtx__text")).toHaveText("Если в договоре срок аренды год…");
  expect(posts(mock).map((c) => c.body)).toEqual([{ lang: "uz" }, { lang: "ru" }]);
  // my own voice message can be transcribed too; nothing was sent into the chat
  await expect(page.locator(".mxm--me .vtx__go")).toBeVisible();
  expect(sentMessages(mock)).toBe(0);
});

test("queued: waits (GET every retry_after) until the text is ready", async ({ page }) => {
  let gets = 0;
  const mock = await openRoom(page, {
    "POST /secure-chats/ra/messages/v2/transcript": { status: 202, json: { status: "queued", job_id: "j1", retry_after: 2 } },
    "/secure-chats/ra/messages/v2/transcript": () => (++gets < 2 ? { status: "processing", retry_after: 2 } : { status: "ready", text: TEXT, language: "uz_latn" }),
  });
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.getByRole("status")).toHaveText("Matnga o‘girilmoqda…");
  await expect(bub.locator(".vtx__text")).toHaveText(TEXT, { timeout: 15_000 });
  expect(gets).toBe(2);
  expect(posts(mock)).toHaveLength(1);
});

test("the room socket event ends the wait without polling", async ({ page }) => {
  const mock = await openRoom(page, {
    "POST /secure-chats/ra/messages/v2/transcript": { status: 202, json: { status: "queued", retry_after: 15 } },
  });
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.getByRole("status")).toBeVisible();
  const rooms = mock.sockets.filter((s) => s.url.includes("/ws/secure-chats/ra"));
  expect(rooms.length).toBeGreaterThan(0);
  // dev mode opens the room twice (StrictMode); the frame goes to each
  for (const r of rooms) r.ws.send(JSON.stringify({ event: "secure_chat.message.transcript", room_id: "ra", message_id: "v2", status: "ready", text: TEXT, language: "uz_latn" }));
  await expect(bub.locator(".vtx__text")).toHaveText(TEXT);
  expect(mock.count("GET", /\/v2\/transcript$/)).toBe(0);
  // the event is not drawn as a new message
  await expect(page.locator(".mxm")).toHaveCount(3);
});

test("the dictation choice decides the alphabet asked for", async ({ page }) => {
  const mock = await openRoom(page, {
    "/me/stt-preferences": { variant: "uz_cyrl" },
    "POST /secure-chats/ra/messages/v2/transcript": { status: "ready", text: "Шартномада ижара муддати бир йил", language: "uz_cyrl" },
  });
  await expect(page.locator(".mxr__dict")).toBeVisible();
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.locator(".vtx__text")).toHaveText("Шартномада ижара муддати бир йил");
  expect(posts(mock).map((c) => c.body)).toEqual([{ lang: "uz_cyrl" }]);
  await expect(bub.getByRole("button", { name: "O‘zbekcha (kirill)" })).toHaveAttribute("aria-pressed", "true");
});

test("failures say why and can be retried; 403 removes the button", async ({ page }) => {
  let n = 0;
  await openRoom(page, {
    "POST /secure-chats/ra/messages/v2/transcript": () => (++n === 1 ? { status: "failed", error_code: "stt_audio_unreadable" } : { status: "ready", text: TEXT }),
    "POST /secure-chats/ra/messages/v1/transcript": { status: 403, json: { detail: "Forbidden" } },
  });
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.getByRole("status")).toContainText("Ovozni o‘qib bo‘lmadi");
  await bub.getByRole("button", { name: "Qayta urinish" }).click();
  await expect(bub.locator(".vtx__text")).toHaveText(TEXT);
  const mine = page.locator(".mxm--me");
  await mine.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(mine.locator(".vtx")).toHaveCount(0);
  await expect(mine.locator(".vnote--bub")).toBeVisible();
});

test("a language that fails leaves the text already there; going back asks nothing", async ({ page }) => {
  const mock = await openRoom(page, {
    "POST /secure-chats/ra/messages/v2/transcript": (b: unknown) => ((b as { lang: string }).lang === "ru" ? { status: 503, json: { detail: "down" } } : { status: "ready", text: TEXT, language: (b as { lang: string }).lang }),
  });
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.locator(".vtx__text")).toHaveText(TEXT);
  await bub.getByRole("button", { name: "Ruscha" }).click();
  await expect(bub.getByRole("status")).toContainText("Xizmat hozir ishlamayapti");
  await expect(bub.locator(".vtx__text")).toHaveText(TEXT);
  await bub.getByRole("button", { name: "O‘zbekcha (kirill)" }).click();
  await expect(bub.getByRole("button", { name: "O‘zbekcha (kirill)" })).toHaveAttribute("aria-pressed", "true");
  await bub.getByRole("button", { name: "O‘zbekcha (lotin)" }).click();
  await expect(bub.getByRole("button", { name: "O‘zbekcha (lotin)" })).toHaveAttribute("aria-pressed", "true");
  expect(posts(mock).map((c) => c.body)).toEqual([{ lang: "uz" }, { lang: "ru" }, { lang: "uz_cyrl" }]);
});

test("429 waits before another try", async ({ page }) => {
  await page.clock.install();
  await openRoom(page, { "POST /secure-chats/ra/messages/v2/transcript": { status: 429, json: { detail: "Too many requests", retry_after: 30 } } });
  const bub = theirs(page);
  await bub.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(bub.getByRole("status")).toContainText("Xizmat band");
  await expect(bub.getByRole("button", { name: /^Qayta urinish: 0:/ })).toBeDisabled();
  await page.clock.runFor(31_000);
  await expect(bub.getByRole("button", { name: "Qayta urinish", exact: true })).toBeEnabled();
});

test("advocate desk window: the same button, and the user socket event ends the wait", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
    localStorage.setItem("lexgo_desk_mode", "desktop");
    localStorage.setItem("lexgo_desk_os", "mac");
  });
  const room = { ...ROOM, participants: [{ user_id: "u-adv", name: "Test Advokat", role: "advokat" }, { user_id: "u-c", name: "Aziza Karimova", role: "client" }] };
  const mock = await mockBackend(
    page,
    await signIn(page, ADVOCATE, {
      "/secure-chats": { rooms: [room] },
      "/secure-chats/ra": room,
      "/secure-chats/ra/messages": { messages: [voice("v1", "u-adv", "2026-12-11T09:05:00Z"), voice("v2", "u-c", "2026-12-11T09:12:00Z")] },
      "/lawyers/me": { id: "u-adv" },
      "POST /secure-chats/ra/messages/v2/transcript": { status: 202, json: { status: "queued", retry_after: 15 } },
    }),
  );
  await page.route(/\/secure-chats\/ra\/messages\/v\d\/file/, (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: wav() }));
  await page.goto("/uz/portal/advocate/messages");
  await page.locator(".dxm-room").first().click();
  const theirMsg = page.locator(".dxm-msg:not(.is-me)").filter({ has: page.locator(".dxm-voice") });
  await theirMsg.getByRole("button", { name: "Matnga o‘girish" }).click();
  await expect(theirMsg.getByRole("status")).toBeVisible();
  await expect.poll(() => posts(mock).length).toBe(1);
  await mock.push({ event: "secure_chat.message.transcript", data: { room_id: "ra", message_id: "v2", status: "ready", text: TEXT, language: "uz_latn" } });
  await expect(theirMsg.locator(".vtx__text")).toHaveText(TEXT);
  await expect(page.locator(".dxm-msg.is-me .vtx__go")).toBeVisible();
  // the chips and text stay inside the bubble
  const out = await theirMsg.locator(".dxm-bub").evaluate((b) => {
    const box = b.getBoundingClientRect();
    return Array.from(b.querySelectorAll<HTMLElement>(".vtx *")).filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width && (r.left < box.left - 1 || r.right > box.right + 1);
    }).length;
  });
  expect(out).toBe(0);
});

// ── every width, every language ──────────────────────────────────────────

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];

async function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
    const roots = Array.from(document.querySelectorAll<HTMLElement>(".mxm__bub")).filter((b) => b.querySelector(".vtx"));
    if (!roots.length) return ["no transcript bubble"];
    for (const root of roots) {
      const box = root.getBoundingClientRect();
      for (const el of Array.from(root.querySelectorAll<HTMLElement>(".vtx, .vtx *"))) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${el.tagName.toLowerCase()}.${el.className} sticks out of the bubble`);
        const cs = getComputedStyle(el);
        if (el.scrollWidth > el.clientWidth + 1 && (cs.overflowX !== "visible" || cs.textOverflow === "ellipsis")) out.push(`${el.tagName.toLowerCase()}.${el.className} is cut`);
      }
      // the buttons and chips keep their words on one line
      for (const el of Array.from(root.querySelectorAll<HTMLElement>(".vtx__go, .vtx__langs button, .vtx__hide, .vtx__wait, .vtx__msg"))) {
        const tops: number[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const rr of Array.from(range.getClientRects())) if (rr.width && !tops.some((t) => Math.abs(t - rr.top) < rr.height / 2)) tops.push(rr.top);
        }
        if (tops.length > 1) out.push(`"${el.textContent?.trim()}" wraps onto ${tops.length} lines`);
      }
    }
    return out;
  });
}

for (const locale of ["uz", "ru", "en"] as const) {
  test(`voice transcript fits every width (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const LONG = `${TEXT} ${TEXT} Telefon: +998 90 123 45 67.`;
    await openRoom(
      page,
      {
        "POST /secure-chats/ra/messages/v2/transcript": { status: "ready", text: LONG, language: "uz_latn" },
        "POST /secure-chats/ra/messages/v1/transcript": { status: "failed", error_code: "stt_media_not_found" },
      },
      locale,
    );
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    const found: string[] = [];
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(150);
      for (const p of await problems(page)) found.push(`idle @${w}: ${p}`);
    }
    await page.setViewportSize({ width: 1470, height: 900 });
    await theirs(page).locator(".vtx__go").click();
    await page.locator(".mxm--me .vtx__go").click();
    await expect(theirs(page).locator(".vtx__text")).toBeVisible();
    await expect(page.locator(".mxm--me .vtx__msg")).toBeVisible();
    // contacts are masked in the transcript as in any message
    await expect(theirs(page).locator(".vtx__text")).not.toContainText("123 45 67");
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.waitForTimeout(150);
      for (const p of await problems(page)) found.push(`done @${w}: ${p}`);
    }
    expect(found).toEqual([]);
  });
}
