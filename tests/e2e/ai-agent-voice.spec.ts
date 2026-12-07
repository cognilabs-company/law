import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { agentChatRoutes, ymd } from "./ai-agent-data";

// §I.8 flow 11: the voice agent drives the screen. A mocked socket sends one
// `ui_action` before the answer's audio; the page opens the screen, shows
// the cards, and reports a failed action with `ui_result`. Synthetic mic.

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

test("11. voice: ui_action arrives before the audio, the screen changes, a failure goes back as ui_result", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await fakeMic(page);
  await page.addInitScript(() => localStorage.setItem("lexgo_onboarding_v1:u-adv", "1"));
  const routes = await signIn(page, ADVOCATE, { ...mocksFor("advocate"), ...agentChatRoutes() });
  await mockBackend(page, routes);
  await page.goto("/uz/portal/advocate");

  const sent: Record<string, unknown>[] = [];
  let sock: WebSocketRoute | null = null;
  const today = ymd(Date.now());
  await page.routeWebSocket(/\/ws\/agent\/voice/, (ws) => {
    sock = ws;
    ws.onMessage((m) => {
      if (typeof m !== "string") return;
      const o = JSON.parse(m) as Record<string, unknown>;
      sent.push(o);
      if (o.type !== "start") return;
      ws.send(JSON.stringify({ type: "ready", language: "uz", ui: { accepted: true } }));
      ws.send(JSON.stringify({ type: "final", text: "Bugun tushgan buyurtmalarni ekranda ko'rsat" }));
      ws.send(
        JSON.stringify({
          type: "ui_action",
          turn_id: "t1",
          run_id: "run-voice",
          ui_mode: "screen",
          actions: [{ id: "a1", type: "navigate", screen: "orders" }, { id: "a2", type: "focus" }],
          render: {
            web: [
              { id: "a1", action_id: "a1", type: "navigate", href: `/portal/advocate/marketplace-orders?date=today&date_from=${today}&date_to=${today}` },
              { id: "a2", action_id: "a2", type: "highlight", target: "advocate.marketplace-orders.item.ord-missing" },
            ],
            mobile: [],
          },
          cards: [{ type: "order", id: "ord-t1", title: "Mehnat nizosi bo'yicha konsultatsiya", status: "active", payment_status: "paid", created_at: new Date().toISOString(), amount: 350000 }],
          suggestions: [],
        }),
      );
      ws.send(JSON.stringify({ type: "agent_text", text: "Bugun 3 ta buyurtma tushdi." }));
      ws.send(JSON.stringify({ type: "tts_start", sample_rate: 24000 }));
      ws.send(Buffer.alloc(4800));
      ws.send(JSON.stringify({ type: "tts_end", first_audio_ms: 300, audio_ms: 100 }));
    });
  });

  await page.locator(".robot-viewport").click();
  await page.locator(".agt .agt__mic").click();
  await expect.poll(() => sent.find((m) => m.type === "start")).toMatchObject({
    type: "start",
    language: "uz",
    format: "pcm_s16le",
    sample_rate: 16000,
    channels: 1,
    ui: { platform: "web", role_tree: "advocate" },
    ui_context: { current_screen: "home" },
  });
  await expect(page).toHaveURL(/marketplace-orders\?date=today/);
  await expect(page.locator('.agt-chip[data-ai-id="advocate.marketplace-orders.date"]')).toContainText("Bugun");
  await expect(page.locator(".agt .agt-card--order")).toHaveCount(1);
  await expect(page.locator(".agt")).toContainText("Bugun 3 ta buyurtma tushdi.");
  // The missing order is reported, once.
  await expect.poll(() => sent.filter((m) => m.type === "ui_result"), { timeout: 10_000 }).toEqual([{ type: "ui_result", action_id: "a2", status: "failed", code: "target_not_found" }]);
  // The page changed: the server hears the new screen.
  await expect.poll(() => sent.filter((m) => m.type === "ui_context").length).toBeGreaterThan(0);
  expect(sent.filter((m) => m.type === "ui_context").pop()).toMatchObject({ current_screen: "orders" });
  // A replayed ui_action (same run, same ids) is not run again.
  const before = sent.filter((m) => m.type === "ui_result").length;
  (sock as WebSocketRoute | null)?.send(JSON.stringify({ type: "ui_action", run_id: "run-voice", render: { web: [{ id: "a2", action_id: "a2", type: "highlight", target: "advocate.marketplace-orders.item.ord-missing" }] } }));
  await page.waitForTimeout(3800);
  expect(sent.filter((m) => m.type === "ui_result").length).toBe(before);
  // End the conversation.
  await page.locator(".agt .agt__mic").click();
  await expect.poll(() => sent.some((m) => m.type === "end")).toBe(true);
});
