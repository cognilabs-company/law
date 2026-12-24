import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { legalStateOf, normCopilotLegal, uncheckedMentions } from "@/lib/services/aiLegal";
import { isOutOfForce, LegalStreamError, mergeSources, normLegalSource, type LegalLive } from "@/lib/services/legalResearch";
import { copilotErrorKind, normCopilotReply, resetCopilotStream, streamCopilotFull, type CopilotAskInput } from "@/lib/services/copilotPanel";

// Handoff 2026-12-06 §3 (assistant streaming) and §12 (legal sources).

const INPUT: CopilotAskInput = {
  message: "Ishdan bo'shatilsam qaysi modda?",
  sessionId: "s1",
  mode: "client_copilot",
  locale: "uz",
  page: { route: "/portal/client", pageId: "client_dashboard", title: "Panel" },
  requestId: "r1",
};

const CARD = {
  type: "legal_source",
  id: "chunk-1",
  n: 1,
  title: "Mehnat kodeksi, 78-modda",
  url: "https://lex.uz/docs/6257288#1",
  document_title: "Mehnat kodeksi",
  article_number: "78",
  article_title: "Mehnat shartnomasini bekor qilish",
  status_effective: "in_force",
  version_date: "2024-01-01",
  excerpt: "Modda matni",
  score: 0.91,
};
const DONE = {
  request_id: "r1",
  session_id: "s1",
  intent: "answer",
  answer: "Mehnat shartnomasi bekor qilinishi mumkin [1].",
  confidence: 0.8,
  sources: [CARD],
  metadata: { provider: "legal_rag", route: "rag", grounded: true, missing_facts: ["Ish staji qancha?"] },
  verification: { status: "grounded", route: "rag", ok: true, ok_grounded: true, cited_sources: [1], invalid_citation_numbers: [] },
  route: "rag",
  feedback: { feature_key: "ai_assistant", result_id: "r1", ask: true },
};

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

type Call = { url: string; init?: RequestInit };
// Answers the stream route with `chunks` (one network chunk each) and the
// JSON route with `json`.
function serveStream(opts: { chunks?: string[]; status?: number; streamBody?: unknown; json?: unknown; hang?: boolean }): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/api/ai/assistant")) return new Response(JSON.stringify(opts.json ?? DONE), { status: 200, headers: { "content-type": "application/json" } });
      if (opts.status && opts.status !== 200) return new Response(JSON.stringify(opts.streamBody ?? { detail: "Not Found" }), { status: opts.status, headers: { "content-type": "application/json" } });
      const enc = new TextEncoder();
      const chunks = opts.chunks ?? [];
      const signal = init?.signal;
      const body = new ReadableStream<Uint8Array>({
        async start(c) {
          for (const ch of chunks) c.enqueue(enc.encode(ch));
          if (opts.hang) {
            await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
            c.error(new DOMException("aborted", "AbortError"));
            return;
          }
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } });
    }),
  );
  return calls;
}
beforeEach(() => resetCopilotStream());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("legal sources and labels (§12.4)", () => {
  it("reads card A and refuses non-http urls", () => {
    const s = normLegalSource({ ...CARD, url: "javascript:alert(1)" });
    expect(s).toMatchObject({ n: 1, act: "Mehnat kodeksi, 78-modda", article: "", title: "Mehnat shartnomasini bekor qilish", url: "", status: "in_force", version: "2024-01-01", snippet: "Modda matni" });
    expect(normLegalSource({ document_title: "Mehnat kodeksi", article_number: "80" })).toMatchObject({ act: "Mehnat kodeksi", article: "80-modda" });
    expect(isOutOfForce(normLegalSource({ ...CARD, status_effective: "repealed" })!)).toBe(true);
    expect(isOutOfForce(s!)).toBe(false);
  });
  it("a late reference adds to the cards already shown", () => {
    const a = [normLegalSource(CARD)!];
    const b = [normLegalSource(CARD)!, normLegalSource({ ...CARD, id: "chunk-9", n: 2 })!];
    expect(mergeSources(a, b).map((s) => s.n)).toEqual([1, 2]);
  });
  it("verified only on the rag route with grounded verification", () => {
    expect(legalStateOf(normCopilotLegal(DONE))).toBe("verified");
    expect(legalStateOf(normCopilotLegal({ ...DONE, metadata: { ...DONE.metadata, grounded: false } }))).toBe("warning");
  });
  it("warning lists the unchecked articles", () => {
    const l = normCopilotLegal({ ...DONE, verification: { status: "warning", invalid_citation_numbers: [3], unresolved_article_mentions: ["81"], repealed_article_mentions: ["80"] } });
    expect(legalStateOf(l)).toBe("warning");
    expect(uncheckedMentions(l?.verification ?? null)).toEqual(["[3]", "81", "80"]);
  });
  it("the label and the unchecked articles reach the answer", () => {
    const r = normCopilotReply({ ...DONE, verification: { status: "warning", unresolved_article_mentions: ["165"] } }, "r", "s");
    expect(r.legal).toMatchObject({ state: "warning", unchecked: ["165"] });
    expect(normCopilotReply(DONE, "r", "s").legal).toMatchObject({ state: "verified", unchecked: [] });
  });
  it("an answer without sources shows no source cards", () => {
    const r = normCopilotReply({ ...DONE, verification: { status: "no_sources" } }, "r", "s");
    expect(r.legal).toMatchObject({ state: "sourceless", sources: [] });
  });
  it("no_sources is a sourceless answer", () => {
    const l = normCopilotLegal({ answer: "x", sources: [], route: "direct", verification: { status: "no_sources", route: "direct", grounded: false } });
    expect(legalStateOf(l)).toBe("sourceless");
  });
  it("a non-legal answer has no legal part, and keeps its page sources", () => {
    const r = normCopilotReply({ answer: "Salom", sources: [{ type: "system_page", id: "client_documents", title: "Hujjatlar" }] }, "r", "s");
    expect(r.legal).toBeNull();
    expect(r.sources).toHaveLength(1);
    const legal = normCopilotReply(DONE, "r", "s");
    expect(legal.sources).toHaveLength(0);
    expect(legal.legal?.sources).toHaveLength(1);
    expect(legal.legal?.missingFacts).toEqual(["Ish staji qancha?"]);
  });
  it("respects feedback.ask", () => {
    expect(normCopilotReply({ answer: "x", feedback: { ask: false } }, "r", "s").askRating).toBe(false);
    expect(normCopilotReply({ answer: "x" }, "r", "s").askRating).toBe(true);
  });
});

describe("streamCopilotFull (handoff 2026-12-06)", () => {
  it("shows text as it arrives and ends with done.response", async () => {
    const all =
      frame("meta", { request_id: "r1", mode: "client_copilot", provider: "local" }) +
      frame("meta", { route: "rag", request_id: "r1" }) +
      frame("plan", { area: "labor", queries: ["x"] }) +
      frame("sources", { sources: [CARD], missing_facts: ["Ish staji qancha?"], route: "rag" }) +
      frame("delta", { text: "Mehnat shartnomasi " }) +
      frame("delta", { text: "bekor qilinishi mumkin [1]." }) +
      frame("done", { response: DONE });
    // Split mid-frame and mid-character: "ʻ"-free but a multi-byte "—" works too.
    const cut = all.indexOf("Mehnat shartnomasi") + 4;
    const calls = serveStream({ chunks: [all.slice(0, cut), all.slice(cut)] });
    const seen: LegalLive[] = [];
    const r = await streamCopilotFull(INPUT, (p) => seen.push(p));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toMatch(/\/api\/ai\/assistant\/stream$/);
    expect(new Headers(calls[0].init?.headers as HeadersInit).get("Accept")).toBe("text/event-stream");
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ message: INPUT.message, session_id: "s1", request_id: "r1", mode: "client_copilot" });
    expect(r.answer).toBe(DONE.answer);
    expect(r.legal?.sources[0].act).toBe("Mehnat kodeksi, 78-modda");
    expect(seen.length).toBeGreaterThan(0);
  });
  it("a direct meta after rag drops the sources shown so far", async () => {
    serveStream({
      chunks: [
        frame("meta", { provider: "local" }) +
          frame("meta", { route: "rag" }) +
          frame("sources", { sources: [CARD], route: "rag" }) +
          frame("meta", { route: "direct", sourceless: true, fallback_reason: "legal_rag_not_ready" }) +
          frame("delta", { text: "Umumiy javob" }),
      ],
      hang: false,
    });
    const seen: LegalLive[] = [];
    const err = await streamCopilotFull(INPUT, (p) => seen.push(p)).catch((e) => e);
    // Closed without done/error: unfinished, with what arrived.
    expect(err).toBeInstanceOf(LegalStreamError);
    expect(seen.at(-1)).toMatchObject({ text: "Umumiy javob", sources: [], route: "direct" });
  });
  it("an error event keeps the partial text and the server's message", async () => {
    serveStream({
      chunks: [frame("meta", { provider: "local" }) + frame("delta", { text: "Qisman" }) + frame("error", { code: "llm_timeout", message: "Tezkor Himoya AI javobi kechikdi", retryable: true })],
    });
    const seen: LegalLive[] = [];
    const err = await streamCopilotFull(INPUT, (p) => seen.push(p)).catch((e) => e);
    expect(err).toBeInstanceOf(LegalStreamError);
    expect(err.retryable).toBe(true);
    expect(err.publicMessage).toBe("Tezkor Himoya AI javobi kechikdi");
    expect(seen.at(-1)?.text).toBe("Qisman");
    expect(copilotErrorKind(err)).toBe("timeout");
  });
  it("falls back to the JSON endpoint when the stream route is missing, and remembers", async () => {
    const calls = serveStream({ status: 404 });
    const r = await streamCopilotFull(INPUT, () => undefined);
    expect(r.answer).toBe(DONE.answer);
    expect(calls.map((c) => c.url.replace(/^.*\/api\/ai/, ""))).toEqual(["/assistant/stream", "/assistant"]);
    await streamCopilotFull(INPUT, () => undefined);
    expect(calls.map((c) => c.url.replace(/^.*\/api\/ai/, ""))).toEqual(["/assistant/stream", "/assistant", "/assistant"]);
  });
  it("a standard question falls back when nothing arrives in time (a buffering proxy)", async () => {
    const calls = serveStream({ chunks: [], hang: true });
    const r = await streamCopilotFull({ ...INPUT, firstWaitMs: 30 }, () => undefined);
    expect(r.answer).toBe(DONE.answer);
    expect(calls.map((c) => c.url.replace(/^.*\/api\/ai/, ""))).toEqual(["/assistant/stream", "/assistant"]);
  });
  it("deeper research is waited for, never swapped for a shallower answer", async () => {
    const calls = serveStream({ chunks: [], hang: true });
    const ac = new AbortController();
    const p = streamCopilotFull({ ...INPUT, depth: "deep", firstWaitMs: 20 }, () => undefined, ac.signal).catch((e) => e);
    await new Promise((r) => setTimeout(r, 80));
    expect(calls).toHaveLength(1);
    ac.abort();
    expect(copilotErrorKind(await p)).toBe("aborted");
  });
  it("a quota refusal is not retried on the JSON endpoint", async () => {
    const calls = serveStream({ status: 402, streamBody: { detail: { code: "ai_subscription_required", plan: "free", monthly_limit: 10, used: 10 } } });
    const err = await streamCopilotFull(INPUT, () => undefined).catch((e) => e);
    expect(copilotErrorKind(err)).toBe("quota");
    expect(calls).toHaveLength(1);
  });
  it("stopping gives an aborted error, not a fallback", async () => {
    const calls = serveStream({ chunks: [frame("meta", { provider: "local" })], hang: true });
    const ac = new AbortController();
    const p = streamCopilotFull(INPUT, () => undefined, ac.signal);
    setTimeout(() => ac.abort(), 20);
    const err = await p.catch((e) => e);
    expect(copilotErrorKind(err)).toBe("aborted");
    expect(calls).toHaveLength(1);
  });
});
