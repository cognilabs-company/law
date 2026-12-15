import { expect, test, type Page } from "@playwright/test";
import { mockBackend, signIn, type Who } from "./mock";
import { mocksFor } from "./design1920/data";
import { ANSWER, QUESTION, deepSteps, finalResponse, frame, installFakeStream, setScenario, streamCalls, type SseScenario } from "./gpu-ai/fixture";

// TEZKOR_GPU_LEGAL_AI_WEB_2026_12_15.md in the cabinet's AI copilot: the
// live stream (progress before text, late references, cited numbers),
// depth, cancel, a mid-stream error with a manual retry, the direct
// fallback notice, the old endpoint when the stream route is missing — and
// the panel at every promised width in uz, ru and en. The stream is played
// in the browser (gpu-ai/fixture.ts); nothing reaches the real backend.

const CLIENT: Who = { id: "u-client", name: "Malika Namunova", phone: "+998900000005", role: "client", backendRole: "client" };
const LAWYER: Who = { id: "u-law", name: "Dilnoza Misolova", phone: "+998900000007", role: "lawyer", backendRole: "yurist" };
const WIDTHS = [320, 375, 430, 640, 768, 1024, 1280, 1366, 1440, 1470, 1512, 1600, 1728, 1920, 2560];
const LOCALES = ["uz", "ru", "en"] as const;
const PANEL = "#lexgo-copilot";

test.use({ colorScheme: "light", locale: "uz-UZ" });

async function setup(page: Page, who: Who, sse: SseScenario, extra: Record<string, unknown> = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((id) => {
    localStorage.setItem(`lexgo_onboarding_v1:${id}`, "1");
    localStorage.setItem("lexgo_theme", "light");
  }, who.id);
  await installFakeStream(page, sse);
  return mockBackend(page, await signIn(page, who, { ...mocksFor(who.role), ...extra }));
}

async function openPanel(page: Page, who: Who, locale = "uz") {
  await page.setViewportSize({ width: 1470, height: 900 });
  const [path, launcher] = who.role === "client" ? ["portal/client/services", "copilot.launcher.service_catalog"] : ["portal/lawyer/marketplace-orders", "copilot.launcher.lawyer_work_queue"];
  await page.goto(`/${locale}/${path}`);
  await page.addStyleTag({ content: "nextjs-portal,.robot-edge-zone,.lgr,.nprog{display:none!important}" });
  await page.locator(`[data-ai-id="${launcher}"]`).first().click();
  await expect(page.locator(`${PANEL}[data-open]`)).toBeVisible();
}

async function ask(page: Page, q = QUESTION) {
  await page.locator('[data-ai-id="copilot.input"]').fill(q);
  await page.locator('[data-ai-id="copilot.send"]').click();
}

test("lawyer: deep research shows progress before text, then cited sources by their own numbers", async ({ page }) => {
  test.setTimeout(90_000);
  const mock = await setup(page, LAWYER, { steps: deepSteps() });
  await openPanel(page, LAWYER);
  await page.locator('[data-ai-id="copilot.depth"]').click();
  await page.locator('[data-ai-id="copilot.depth.deep"]').click();
  await expect(page.locator('[data-ai-id="copilot.depth"]')).toContainText("Batafsil");
  await ask(page);

  // Progress before the first word: the panel names the step and counts time.
  const progress = page.locator(".cpl-rs--live");
  await expect(progress).toBeVisible();
  await expect(progress).toContainText("3 ta manba topildi");
  await expect(page.locator(".cpl-stream")).toHaveCount(0);
  await page.locator('[data-ai-id="copilot.research.toggle"]').click();
  await expect(progress.locator(".cpl-rs__list li")).toContainText(["Huquqiy manbalar qidirildi"]);
  // The duplicated search event is listed once.
  await expect(progress.locator(".cpl-rs__list li", { hasText: "Huquqiy manbalar qidirildi" })).toHaveCount(1);
  await expect(progress.locator(".cpl-rs__list li", { hasText: "Internet qidiruvi mavjud emas" })).toHaveAttribute("data-state", "warn");

  // The final answer: cited 1 and 3 (not renumbered), 2 and the late 4 as others.
  const answer = page.locator(".cpl-ai").last();
  await expect(answer.locator(".cpl-text").first()).toContainText("berishi shart [1]");
  const cited = answer.locator(".cpl-ls").first();
  await expect(cited.locator(".cpl-ls__n")).toHaveText(["1", "3"]);
  await expect(cited).toContainText("112-modda");
  await answer.locator('[data-ai-id$=".sources"]').click();
  const others = answer.locator(".cpl-ls__more .cpl-ls__it");
  await expect(others.locator(".cpl-ls__n")).toHaveText(["2", "4"]);
  // The late reference's javascript: address is never a link.
  await expect(others.nth(1).locator("a")).toHaveCount(0);
  await expect(answer.locator('a[href^="javascript"]')).toHaveCount(0);
  await expect(cited.locator("a").first()).toHaveAttribute("href", "https://lex.uz/docs/6257288");
  await expect(cited.locator("a").first()).toHaveAttribute("rel", /noopener/);
  await expect(answer).toContainText("Veb-manbalarga havola: W1");
  await expect(answer).toContainText("Nafaqa miqdori bo'yicha da'vo manba bilan to'liq tasdiqlanmadi.");
  await expect(answer).toContainText("Veb-qidiruv vaqtincha mavjud emas edi.");
  await expect(answer).toContainText("Ish staji");
  await expect(answer.locator('[data-ai-id$=".research"]')).toContainText("Batafsil tadqiqot");
  await expect(answer.locator('[data-ai-id$=".research"]')).toContainText("0:48");

  const calls = await streamCalls(page);
  expect(calls).toHaveLength(1);
  expect(calls[0].headers.accept).toBe("text/event-stream");
  expect(calls[0].headers.authorization).toBe("Bearer test-token");
  expect(calls[0].body).toMatchObject({ message: QUESTION, mode: "lawyer_copilot", locale: "uz", depth: "deep" });
  expect(calls[0].body).not.toHaveProperty("debug");
  expect(mock.count("POST", /\/api\/ai\/assistant$/)).toBe(0);
  // The choice is remembered for the next question.
  expect(await page.evaluate(() => localStorage.getItem("lexgo_copilot_depth"))).toBe("deep");
});

test("client: stop keeps the text already shown and never resends by itself", async ({ page }) => {
  const half = Math.floor(ANSWER.length / 2);
  await setup(page, CLIENT, { steps: [...deepSteps({ stopBeforeText: true }).slice(0, 3), { wait: 150, chunk: frame("delta", { text: ANSWER.slice(0, half) }) }], hold: true });
  await openPanel(page, CLIENT);
  await ask(page);
  await expect(page.locator(".cpl-stream")).toContainText("berishi shart");
  await page.locator('[data-ai-id="copilot.cancel"]').click();
  await expect(page.locator(".cpl-ai--partial")).toContainText("berishi shart");
  await expect(page.locator(".cpl-ai--partial .cpl-tag")).toHaveText(/Javob to'liq emas/i);
  await expect(page.locator(".cpl-err--soft")).toBeVisible();
  await page.waitForTimeout(800);
  expect(await streamCalls(page)).toHaveLength(1);
  // Standard depth is sent when nothing was chosen.
  expect((await streamCalls(page))[0].body).toMatchObject({ mode: "client_copilot", depth: "normal" });
});

test("client: an error mid-answer keeps the partial text, and retry is the person's choice", async ({ page }) => {
  const half = Math.floor(ANSWER.length / 2);
  await setup(page, CLIENT, {
    steps: [
      { wait: 100, chunk: frame("research", { id: "{{rid}}:1", seq: 1, type: "research.started", status: "started" }) },
      { wait: 150, chunk: frame("delta", { text: ANSWER.slice(0, half) }) },
      { wait: 150, chunk: frame("error", { code: "upstream_unavailable", message: "x", retryable: true }) },
    ],
  });
  await openPanel(page, CLIENT);
  await ask(page);
  await expect(page.locator(".cpl-ai--partial")).toContainText("berishi shart");
  await expect(page.locator(".cpl-err")).toContainText("oxirigacha kelmadi");
  await page.waitForTimeout(600);
  expect(await streamCalls(page)).toHaveLength(1);

  await setScenario(page, { steps: deepSteps() });
  await page.locator('[data-ai-id="copilot.turn.0.retry"]').click();
  await expect(page.locator(".cpl-ls").first().locator(".cpl-ls__n")).toHaveText(["1", "3"]);
  await expect(page.locator(".cpl-ai--partial")).toHaveCount(0);
  const calls = await streamCalls(page);
  expect(calls).toHaveLength(2);
  expect(calls[1].body.request_id).not.toBe(calls[0].body.request_id);
});

test("client: the direct route is shown as not grounded in legal sources", async ({ page }) => {
  await setup(page, CLIENT, {
    steps: [
      { wait: 100, chunk: frame("meta", { route: "direct", provider: "fallback" }) },
      { wait: 100, chunk: frame("delta", { text: "Umumiy javob." }) },
      { wait: 100, chunk: frame("done", { response: { ...finalResponse("{{rid}}"), answer: "Umumiy javob.", route: "direct", sources: [], cited_sources: [], cited_web: [], research: null, verification: null } }) },
    ],
  });
  await openPanel(page, CLIENT);
  await ask(page);
  await expect(page.locator('[data-ai-id="copilot.direct"]')).toContainText("Huquqiy manbalar bazasi ishlatilmadi");
  await expect(page.locator(".cpl-ls__it")).toHaveCount(0);
});

test("client: a backend without the stream route is asked the old way, without depth", async ({ page }) => {
  const mock = await setup(page, CLIENT, { status: 404, json: { detail: "Not Found" }, steps: [] }, {
    "POST /api/ai/assistant": (b: unknown) => ({ ...finalResponse(String((b as { request_id?: string }).request_id)), answer: "Eski yo'l bilan javob." }),
  });
  await openPanel(page, CLIENT);
  await ask(page);
  await expect(page.locator(".cpl-ai").last()).toContainText("Eski yo'l bilan javob.");
  const old = mock.calls.filter((c) => c.method === "POST" && /\/api\/ai\/assistant$/.test(c.path));
  expect(old).toHaveLength(1);
  expect(old[0].body).not.toHaveProperty("depth");
});

// ── Widths ──────────────────────────────────────────────────────────────

async function problems(page: Page, oneLine: string[]): Promise<string[]> {
  return page.evaluate(
    ({ scope, oneLine }) => {
      const out: string[] = [];
      const doc = document.documentElement;
      if (doc.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${window.innerWidth})`);
      const root = document.querySelector<HTMLElement>(scope);
      if (!root) return [`${scope} missing`];
      const box = root.getBoundingClientRect();
      // The quick-question row scrolls sideways on purpose; the header's
      // tagline is clamped with an ellipsis by the panel's design (before
      // this work) — neither is this contract's UI.
      const skip = (el: Element) => !!el.closest(".cpl-chips,.sr-only,.cpl-head__id");
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        if (skip(el)) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const name = `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} "${(el.textContent || "").trim().slice(0, 30)}"`;
        if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`${name} sticks out`);
        const cs = getComputedStyle(el);
        if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && el.scrollWidth > el.clientWidth + 1 && (cs.overflowX !== "visible" || cs.textOverflow === "ellipsis")) out.push(`${name} is cut`);
      }
      const lines = (el: HTMLElement): number => {
        const bottoms: number[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const rr of Array.from(range.getClientRects())) {
            if (!rr.width) continue;
            if (!bottoms.some((b) => Math.abs(b - rr.bottom) < rr.height / 2)) bottoms.push(rr.bottom);
          }
        }
        return bottoms.length;
      };
      for (const sel of oneLine) {
        for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
          const n = lines(el);
          if (n > 1) out.push(`"${el.textContent?.trim()}" wraps onto ${n} lines`);
        }
      }
      // A squeezed text column next to a fixed piece (icon, number, time).
      for (const el of Array.from(root.querySelectorAll<HTMLElement>(".cpl-ls__tx,.cpl-rs__tx,.cpl-depth__tx"))) {
        const w = el.getBoundingClientRect().width;
        if (w && w < 120) out.push(`${el.className} squeezed to ${Math.round(w)}px`);
      }
      return out;
    },
    { scope: PANEL, oneLine },
  );
}

const ONE_LINE = [".cpl-depth__btn", ".cpl-depth__l", ".cpl-rs__clock", ".cpl-rs__at", ".cpl-ls__n", ".cpl-tag", ".cpl-err button", ".cpl-depth__tx b", ".cpl-rs__sum time", ".cpl-rs__bar .cpl-link"];

async function sweep(page: Page, label: string, prep?: () => Promise<void>): Promise<string[]> {
  const found: string[] = [];
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(150);
    if (prep) await prep();
    await page.mouse.move(1, 1);
    for (const p of await problems(page, ONE_LINE)) found.push(`${label} @${w}: ${p}`);
  }
  return found;
}

for (const locale of LOCALES) {
  test(`the legal AI panel fits every width (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const found: string[] = [];
    await setup(page, LAWYER, { steps: deepSteps({ stopBeforeText: true }), hold: true });
    await openPanel(page, LAWYER, locale);

    // The depth menu open.
    found.push(
      ...(await sweep(page, "depth menu", async () => {
        if (!(await page.locator(".cpl-depth__pop").count())) await page.locator('[data-ai-id="copilot.depth"]').click();
        await page.locator('[data-ai-id="copilot.depth.extended"]').scrollIntoViewIfNeeded();
      })),
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(".cpl-depth__pop")).toHaveCount(0);
    await expect(page.locator(`${PANEL}[data-open]`)).toBeVisible();

    // Research running, steps listed.
    await page.setViewportSize({ width: 1470, height: 900 });
    await ask(page);
    await page.locator('[data-ai-id="copilot.research.toggle"]').click();
    await expect(page.locator(".cpl-rs__list li")).toHaveCount(7);
    found.push(...(await sweep(page, "progress")));

    // A finished answer with every legal block opened.
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.locator('[data-ai-id="copilot.cancel"]').click();
    await setScenario(page, { steps: deepSteps() });
    await page.locator('[data-ai-id="copilot.turn.0.retry"]').click();
    await expect(page.locator(".cpl-ls").first()).toBeVisible();
    await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>(".cpl-legal details").forEach((d) => (d.open = true)));
    found.push(...(await sweep(page, "answer")));

    // An answer cut off mid-way.
    await page.setViewportSize({ width: 1470, height: 900 });
    await setScenario(page, {
      steps: [
        { wait: 100, chunk: frame("delta", { text: ANSWER.slice(0, 120) }) },
        { wait: 100, chunk: frame("error", { code: "upstream_unavailable", message: "x", retryable: true }) },
      ],
    });
    await ask(page, "Ikkinchi savol: ishdan bo'shatish nafaqasi qancha?");
    await expect(page.locator(".cpl-ai--partial")).toBeVisible();
    found.push(...(await sweep(page, "partial")));

    expect(found, found.join("\n")).toEqual([]);
  });
}
