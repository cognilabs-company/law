import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADVOCATE, mockBackend, signIn } from "./mock";
import { mocksFor } from "./design1920/data";
import { APPROVAL_HIGH, ORDER_IN_WORK, WARM_TEXT, agentRoutes, updateDraft } from "./lawyer-agent-data";

// The lawyer agent screens (FINAL contract 2026-12-07) at the owner's 15
// widths in uz/ru/en: no page-level sideways scroll, nothing past the right
// edge, no cut text, no button, badge, tile value or segment on two lines.
// Run on demand: AGENT_SWEEP=1 npx playwright test tests/e2e/lawyer-agent-sweep
test.skip(!process.env.AGENT_SWEEP, "set AGENT_SWEEP=1");
test.setTimeout(900_000);

const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const ONE_LINE = ".btn,.agap__risk,.agh__delta,.agh__cst,.lxs-kpi__v,.lxs-kpi__l,.seg__t,.sx-btn__label,.incall__m b";

async function check(page: Page, scope: string): Promise<string[]> {
  return page.evaluate(
    ({ sel, oneLine }) => {
      const out: string[] = [];
      const vw = window.innerWidth;
      if (document.documentElement.scrollWidth > vw + 1) out.push(`hscroll ${document.documentElement.scrollWidth}`);
      const roots = [...document.querySelectorAll(sel)];
      if (!roots.length) return [`missing ${sel}`];
      // Line boxes of TEXT only (an icon beside the text sits at its own
      // height; a smaller unit next to a big number shares its line): a new
      // line starts only below the bottom of the previous one.
      const lines = (el: Element) => {
        const rects: DOMRect[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          for (const x of r.getClientRects()) if (x.width > 0) rects.push(x);
        }
        rects.sort((a, b) => a.top - b.top);
        let count = 0;
        let bottom = -Infinity;
        for (const x of rects) {
          if (x.top >= bottom - 2) count += 1;
          bottom = Math.max(bottom, x.bottom);
        }
        return count;
      };
      for (const root of roots)
        for (const el of root.querySelectorAll<HTMLElement>("b,span,a,button,h1,h2,h3,p,li,label,small,dt,dd,textarea")) {
          const rc = el.getBoundingClientRect();
          if (rc.width <= 1 || rc.height <= 1) continue;
          if (el.closest("[hidden],[aria-hidden='true'],.sr-only")) continue;
          const name = `${el.tagName}.${String(el.className).slice(0, 40)} "${(el.textContent || "").trim().slice(0, 30)}"`;
          if (el.matches(oneLine) && lines(el) > 1) out.push(`wrap ${name}`);
          if (el.closest(".scue-x")) continue;
          let p = el.parentElement;
          let inScroller = false;
          while (p && p !== root.parentElement) {
            const ox = getComputedStyle(p).overflowX;
            if (ox === "auto" || ox === "scroll") {
              inScroller = true;
              break;
            }
            p = p.parentElement;
          }
          if (!inScroller && rc.right > vw + 1) out.push(`out ${name}`);
          const cs = getComputedStyle(el);
          const clipped = el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && cs.overflowX !== "auto" && cs.overflowX !== "scroll";
          if (clipped && el.children.length === 0 && el.tagName !== "TEXTAREA") out.push(`clip ${name}`);
        }
      // A squeezed text column next to the voice button or a tip's badge.
      for (const m of document.querySelectorAll<HTMLElement>(".agv__st,.agh__tiph b")) {
        const w = m.getBoundingClientRect().width;
        if (w > 0 && w < 110) out.push(`narrow ${m.className} ${Math.round(w)}px`);
      }
      return [...new Set(out)].slice(0, 6);
    },
    { sel: scope, oneLine: ONE_LINE },
  );
}

async function sweep(page: Page, name: string, scope: string, bad: string[]) {
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(150);
    const r = await check(page, scope);
    if (r.length) bad.push(`${name} @${w}: ${r.join(" | ")}`);
  }
  await page.setViewportSize({ width: 1470, height: 900 });
}

for (const lang of ["uz", "ru", "en"]) {
  test(`lawyer agent sweep ${lang}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("lexgo_theme", "light");
      localStorage.setItem("lexgo_onboarding_v1:u-adv", "1");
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
      document.addEventListener("DOMContentLoaded", () => {
        const st = document.createElement("style");
        st.textContent = "nextjs-portal{display:none!important}";
        document.head.appendChild(st);
      });
    });
    const bad: string[] = [];
    await page.setViewportSize({ width: 1470, height: 900 });
    const routes = await signIn(page, ADVOCATE, {
      ...mocksFor("advocate"),
      ...agentRoutes({
        "/marketplace/me/orders/so-1": { order: ORDER_IN_WORK },
        "/agent/client-updates/drafts": { items: [updateDraft("warm", WARM_TEXT)], total: 1 },
      }),
    });
    const mock = await mockBackend(page, routes);

    // The AI page: approvals, tabs, the agent tab.
    await page.goto(`/${lang}/portal/advocate/assistant?tab=agent`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-ai-id="agent.training-consent"]')).toBeVisible();
    await sweep(page, "agent-tab", '[data-ai-id="agent.approvals"], [data-ai-id="agent.tabs"], [data-ai-id="agent.hub"]', bad);

    // A live conversation with an approval asked by voice.
    await page.routeWebSocket(/\/ws\/agent\/voice/, (ws) => {
      ws.onMessage((m) => {
        if (typeof m !== "string" || !m.includes('"start"')) return;
        ws.send(JSON.stringify({ type: "ready", language: "uz" }));
        ws.send(JSON.stringify({ type: "final", text: "Bugungi muddatlarim qaysilar va qaysi buyurtma to'lov kutyapti?" }));
        ws.send(JSON.stringify({ type: "agent_text", text: "Bugun bitta muddat bor: soat 16:00 gacha Mehnat nizosi bo'yicha da'vo arizasini topshirish kerak. Ikkita buyurtma mijoz to'lovini kutmoqda: jami 650 000 so'm." }));
        ws.send(JSON.stringify({ type: "approval_required", approval_id: "ap-high", summary: APPROVAL_HIGH.summary, risk: "high" }));
        ws.send(JSON.stringify({ type: "callout_result", intent: "accept", next: "confirm_in_app", order_id: "so-1" }));
        ws.send(JSON.stringify({ type: "partial", text: "Ha, xabarni yuboring" }));
      });
    });
    await page.locator('[data-ai-id="agent.voice.start"]').click();
    await expect(page.locator('[data-ai-id="agent.voice.log"]')).toBeVisible();
    await sweep(page, "voice-live", '[data-ai-id="agent.voice"]', bad);
    await page.locator('[data-ai-id="agent.voice.end"]').first().click();

    // The ring card and the compact approvals on the dashboard.
    await page.goto(`/${lang}/portal/advocate`, { waitUntil: "networkidle" });
    await expect.poll(() => mock.sockets.some((s) => s.url.includes("/ws/users/me"))).toBe(true);
    await mock.push({ event: "agent.call", call_id: "call-9", kind: "order_accept", body: "Yangi buyurtma: Mehnat nizosi bo'yicha konsultatsiya, 24 daqiqa ichida javob bering" });
    await expect(page.locator('[data-ai-id="agent.ring"]')).toBeVisible();
    await sweep(page, "ring+dashboard", '[data-ai-id="agent.ring"], [data-ai-id="agent.approvals"]', bad);
    await page.locator('[data-ai-id="agent.ring.decline"]').click().catch(() => undefined);

    // The client update draft on the order page.
    await page.goto(`/${lang}/portal/advocate/marketplace-orders/so-1`, { waitUntil: "networkidle" });
    await expect(page.locator('[data-ai-id$=".client-update.text"]')).toBeVisible();
    await sweep(page, "client-update", '[data-ai-id$=".client-update"]', bad);

    const dir = join(process.cwd(), "test-results", "lawyer-agent");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sweep-${lang}.txt`), bad.join("\n") || "OK");
    expect(bad, bad.join("\n")).toEqual([]);
  });
}
