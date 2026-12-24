import type { Page } from "@playwright/test";

// The GPU legal AI (TEZKOR_GPU_LEGAL_AI_WEB_2026_12_15.md), mocked in the
// browser. Playwright's route.fulfill sends a body all at once, so a real
// stream — frames arriving seconds apart, an answer that has not ended yet —
// is played by a fetch stub instead: POST …/api/ai/assistant/stream answers
// with a ReadableStream that emits the scenario's chunks on timers. Nothing
// reaches the real backend. `{{rid}}` in a chunk becomes the request's id.

export type SseStep = { wait?: number; chunk: string };
export type SseScenario = { status?: number; json?: unknown; steps: SseStep[]; hold?: boolean };

export const frame = (event: string, data: unknown, id?: string) => `${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export async function installFakeStream(page: Page, scenario: SseScenario): Promise<void> {
  await page.addInitScript((initial: SseScenario) => {
    type W = Window & { __sse?: SseScenario; __sseCalls?: { body: Record<string, unknown>; headers: Record<string, string> }[] };
    const w = window as W;
    w.__sse = initial;
    w.__sseCalls = [];
    const orig = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!/\/api\/ai\/assistant\/stream(\?|$)/.test(url)) return orig(input, init);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
      w.__sseCalls!.push({ body, headers });
      const sc = w.__sse!;
      if (sc.status && sc.status >= 400) {
        return new Response(JSON.stringify(sc.json ?? { detail: "error" }), { status: sc.status, headers: { "content-type": "application/json" } });
      }
      const rid = String(body.request_id ?? "");
      const enc = new TextEncoder();
      const signal = init?.signal;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(ctl) {
          let i = 0;
          const stop = () => {
            if (timer) clearTimeout(timer);
            try {
              ctl.error(new DOMException("The user aborted a request.", "AbortError"));
            } catch {
              /* already closed */
            }
          };
          if (signal?.aborted) return stop();
          signal?.addEventListener("abort", stop, { once: true });
          const next = () => {
            if (i >= sc.steps.length) {
              if (!sc.hold) ctl.close();
              return;
            }
            const s = sc.steps[i++];
            timer = setTimeout(() => {
              ctl.enqueue(enc.encode(s.chunk.split("{{rid}}").join(rid)));
              next();
            }, s.wait ?? 0);
          };
          next();
        },
        cancel() {
          if (timer) clearTimeout(timer);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
    };
  }, scenario);
}

export async function setScenario(page: Page, scenario: SseScenario): Promise<void> {
  await page.evaluate((s) => {
    (window as Window & { __sse?: SseScenario }).__sse = s;
  }, scenario);
}

export async function streamCalls(page: Page): Promise<{ body: Record<string, unknown>; headers: Record<string, string> }[]> {
  return page.evaluate(() => (window as Window & { __sseCalls?: { body: Record<string, unknown>; headers: Record<string, string> }[] }).__sseCalls ?? []);
}

// ── Sample data ────────────────────────────────────────────────────────

export const QUESTION = "Mehnat shartnomasi bekor qilinganda qanday hujjatlar beriladi?";

export const SOURCES = [
  { n: 1, act: "O'zbekiston Respublikasi Mehnat kodeksi", article: "161-modda", title: "Mehnat shartnomasini bekor qilish tartibi", url: "https://lex.uz/docs/6257288" },
  { n: 2, act: "O'zbekiston Respublikasi Mehnat kodeksi", article: "170-modda", title: "Ishdan bo'shatish nafaqasi", url: "https://lex.uz/docs/6257288" },
  { n: 3, act: "O'zbekiston Respublikasi Mehnat kodeksi", article: "112-modda", title: "Mehnat daftarchasini va hisob-kitobni berish", url: "https://lex.uz/docs/6257288" },
];
export const LATE_REFERENCE = { n: 4, act: "Vazirlar Mahkamasining 2023-yil 15-maydagi qarori", article: "12-band", title: "Elektron mehnat daftarchasi yuritish tartibi", url: "javascript:alert(1)" };

export const ANSWER =
  "Mehnat shartnomasi bekor qilinganda ish beruvchi oxirgi ish kunida xodimga quyidagilarni berishi shart [1]:\n\n" +
  "- mehnat shartnomasini bekor qilish to'g'risidagi buyruq nusxasi;\n" +
  "- mehnat daftarchasi yoki elektron mehnat daftarchasidan ko'chirma [3];\n" +
  "- barcha to'lovlar bo'yicha yakuniy hisob-kitob.\n\n" +
  "Ishdan bo'shatish nafaqasi asosga qarab to'lanadi. Aniq summani hisoblash uchun ishdan bo'shatish asosi va ish staji kerak bo'ladi.";

export function finalResponse(rid: string, over: Record<string, unknown> = {}) {
  return {
    request_id: rid,
    session_id: "s-1",
    intent: "answer",
    answer: ANSWER,
    actions: [],
    sources: [...SOURCES, LATE_REFERENCE],
    metadata: { provider: "legal_rag" },
    verification: { status: "partial", warnings: ["Nafaqa miqdori bo'yicha da'vo manba bilan to'liq tasdiqlanmadi."] },
    route: "rag",
    model: "sft_v1",
    confidence: 0.72,
    research: {
      mode: "deep",
      duration_ms: 48200,
      discovered: 40,
      reviewed: 12,
      cited: 2,
      acts: 2,
      additional_searches: 1,
      limitations: ["Veb-qidiruv vaqtincha mavjud emas edi."],
      timeline: [],
    },
    cited_sources: [1, 3],
    cited_web: ["W1"],
    prompt_version: "legal-v7",
    ...over,
  };
}

const ev = (rid: string, seq: number, type: string, params: Record<string, unknown> = {}, elapsed = seq * 900) => {
  const [stage, status] = (() => {
    const parts = type.split(".");
    const st = parts[parts.length - 1];
    return [parts.slice(0, -1).join("_") || parts[0], st === "started" || st === "completed" || st === "failed" ? st : "info"];
  })();
  return { id: `${rid}:${seq}`, seq, type, stage, status, ts: 1790000000000 + elapsed, elapsed_ms: elapsed, key: type, params };
};

// A deep request: progress first, then sources, a late reference, text, done.
export function deepSteps(opts: { stopBeforeText?: boolean; beforeText?: number } = {}): SseStep[] {
  const rid = "{{rid}}";
  const steps: SseStep[] = [
    { wait: 120, chunk: frame("meta", { request_id: rid, route: "rag", provider: "legal_rag" }) },
    { wait: 150, chunk: frame("research", ev(rid, 1, "research.started")) },
    { wait: 150, chunk: frame("research", ev(rid, 2, "question.analyzed")) },
    { wait: 150, chunk: frame("research", ev(rid, 3, "search.completed", { candidates: 40, selected: 8 })) },
    // The same event twice: shown once.
    { wait: 80, chunk: frame("research", ev(rid, 3, "search.completed", { candidates: 40, selected: 8 })) },
    { wait: 150, chunk: frame("research", ev(rid, 4, "web.unavailable")) },
    { wait: 150, chunk: frame("research", ev(rid, 5, "source.reviewed", { reviewed: 12, n: 1, act: SOURCES[0].act, article: SOURCES[0].article, title: SOURCES[0].title, url: SOURCES[0].url })) },
    { wait: 150, chunk: frame("sources", { sources: SOURCES, missing_facts: ["Ishdan bo'shatish asosi", "Ish staji"] }) },
    { wait: 150, chunk: frame("research", ev(rid, 6, "additional_search.completed", { candidates: 6 })) },
    { wait: 150, chunk: frame("research", ev(rid, 7, "draft.started")) },
  ];
  if (opts.stopBeforeText) return steps;
  const half = Math.floor(ANSWER.length / 2);
  return [
    ...steps,
    { wait: opts.beforeText ?? 120, chunk: frame("delta", { text: ANSWER.slice(0, half) }) },
    { wait: 120, chunk: frame("references", { references: [LATE_REFERENCE] }) },
    { wait: 120, chunk: frame("delta", { text: ANSWER.slice(half) }) },
    { wait: 100, chunk: frame("research", ev(rid, 8, "verification.completed", { checked: 5, unsupported: 1 })) },
    { wait: 100, chunk: frame("research", ev(rid, 9, "answer.ready")) },
    { wait: 100, chunk: frame("done", { response: finalResponse(rid) }) },
  ];
}
