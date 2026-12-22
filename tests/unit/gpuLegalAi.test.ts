import { afterEach, describe, expect, it, vi } from "vitest";
import { createSseParser, readSse, type SseFrame } from "@/lib/sse";
import {
  LegalStreamError,
  applyLegalFrame,
  emptyLive,
  isLegalDepth,
  mergeSources,
  normLegalExtras,
  normLegalSource,
  researchRows,
  safeUrl,
  streamLegal,
  type LegalLive,
} from "@/lib/services/legalResearch";
import { copilotErrorKind, normCopilotReply, streamCopilotFull, streamRouteMissing } from "@/lib/services/copilotPanel";
import { ApiError } from "@/lib/http";

// TEZKOR_GPU_LEGAL_AI_WEB_2026_12_15.md — the stream parser, the frame
// rules and the final-answer fields, without a browser.

const enc = new TextEncoder();
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const bytesStream = (parts: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      parts.forEach((p) => c.enqueue(p));
      c.close();
    },
  });
const textStream = (parts: string[]) => bytesStream(parts.map((p) => enc.encode(p)));

describe("SSE parser", () => {
  it("joins frames split at any point, with LF, CRLF and CR line ends", () => {
    const whole = "event: a\r\ndata: 1\r\n\r\nevent: b\ndata: 2\n\nevent: c\rdata: 3\r\r";
    for (let cut = 1; cut < whole.length; cut++) {
      const p = createSseParser();
      const got = [...p.push(whole.slice(0, cut)), ...p.push(whole.slice(cut))];
      expect(got.map((f) => `${f.event}=${f.data}`), `cut at ${cut}`).toEqual(["a=1", "b=2", "c=3"]);
    }
  });

  it("joins multi-line data with newlines and skips comments and unknown fields", () => {
    const p = createSseParser();
    const got = p.push(": keep-alive\nretry: 100\nfoo: bar\nevent: delta\ndata: first\ndata:second\nid: 7\n\n");
    expect(got).toEqual([{ event: "delta", data: "first\nsecond", id: "7" }]);
  });

  it("a frame without data, or without its closing blank line, is not dispatched", () => {
    const p = createSseParser();
    expect(p.push("event: meta\n\n")).toEqual([]);
    expect(p.push("event: delta\ndata: x\n")).toEqual([]);
    expect(p.end()).toEqual([]);
  });

  it("decodes a UTF-8 letter split between network chunks", async () => {
    const bytes = enc.encode(frame("delta", { text: "Oʻzbekiston — Ўзбекистон, право" }));
    const parts: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += 3) parts.push(bytes.slice(i, i + 3));
    const got: SseFrame[] = [];
    await readSse(bytesStream(parts), (f) => {
      got.push(f);
    });
    expect(JSON.parse(got[0].data).text).toBe("Oʻzbekiston — Ўзбекистон, право");
  });

  it("stops reading when the handler says the terminal frame came", async () => {
    const got: string[] = [];
    await readSse(textStream([frame("done", {}), frame("delta", { text: "late" })]), (f) => {
      got.push(f.event);
      return f.event === "done";
    });
    expect(got).toEqual(["done"]);
  });
});

const run = (frames: [string, unknown][], live: LegalLive = emptyLive("r1")) =>
  frames.reduce((l, [event, data]) => applyLegalFrame(l, { event, data: JSON.stringify(data), id: "" }).live, live);

describe("stream frames", () => {
  it("drops duplicate research events by id or seq, and keeps seq order", () => {
    const ev = (seq: number, type = "search.completed") => ({ id: `r1:${seq}`, seq, type, key: type, stage: "search", status: "completed", elapsed_ms: seq * 100, params: { candidates: 40 } });
    const live = run([
      ["research", ev(2)],
      ["research", ev(1, "question.analyzed")],
      ["research", ev(2)],
      ["research", { ...ev(2), id: "" }],
    ]);
    expect(live.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(live.events[1].params.candidates).toBe(40);
  });

  it("never mixes in a frame that names another request", () => {
    const live = run([
      ["research", { id: "r2:1", seq: 1, type: "research.started", request_id: "r2" }],
      ["delta", { text: "x", request_id: "r2" }],
      ["delta", { text: "ok" }],
    ]);
    expect(live.events).toEqual([]);
    expect(live.text).toBe("ok");
  });

  it("merges references into the sources and never erases earlier cards", () => {
    const live = run([
      ["sources", { sources: [{ n: 1, act: "Mehnat kodeksi", article: "161-modda" }], missing_facts: ["Ish staji"] }],
      ["references", { references: [{ n: 2, act: "Qaror", url: "https://lex.uz/docs/1" }, { n: 1, title: "Bekor qilish", url: "https://lex.uz/docs/2" }] }],
    ]);
    expect(live.sources.map((s) => s.n)).toEqual([1, 2]);
    expect(live.sources[0]).toMatchObject({ act: "Mehnat kodeksi", title: "Bekor qilish", url: "https://lex.uz/docs/2" });
    expect(live.missingFacts).toEqual(["Ish staji"]);
  });

  it("appends delta text, ignores unknown and reasoning events, ends on done", () => {
    const r1 = run([
      ["delta", { text: "Bir " }],
      ["thinking", { text: "private chain of thought" }],
      ["debug", { prompt: "raw" }],
      ["delta", { text: "ikki" }],
    ]);
    expect(r1.text).toBe("Bir ikki");
    const r = applyLegalFrame(r1, { event: "done", data: JSON.stringify({ response: { answer: "Bir ikki uch" } }), id: "" });
    expect(r.done).toEqual({ answer: "Bir ikki uch" });
    expect(applyLegalFrame(r.live, { event: "delta", data: '{"text":"!"}', id: "" }).live.text).toBe("Bir ikki");
  });

  it("an error frame keeps the text already shown", () => {
    const r = applyLegalFrame(run([["delta", { text: "qisman" }]]), { event: "error", data: JSON.stringify({ code: "upstream_error", message: "x", retryable: true }), id: "" });
    expect(r.failed).toBe(true);
    expect(r.live.text).toBe("qisman");
    expect(r.live.error).toEqual({ code: "upstream_error", message: "x", retryable: true });
  });

  it("a malformed frame is skipped, not fatal", () => {
    expect(applyLegalFrame(emptyLive("r1"), { event: "delta", data: "{oops", id: "" }).live.text).toBe("");
  });

  it("groups started/completed into one row and treats unavailable web as a limitation", () => {
    const rows = researchRows(
      run([
        ["research", { seq: 1, type: "research.queued", status: "info" }],
        ["research", { seq: 2, type: "search.started", status: "started" }],
        ["research", { seq: 3, type: "search.completed", status: "completed", params: { candidates: 40, selected: 8 } }],
        ["research", { seq: 4, type: "web.unavailable", status: "failed" }],
        ["research", { seq: 5, type: "verification.started", status: "started" }],
      ]).events,
    );
    expect(rows.map((r) => [r.group, r.state])).toEqual([
      ["research.queued", "wait"],
      ["search", "ok"],
      ["web", "warn"],
      ["verification", "run"],
    ]);
    expect(rows[1].params).toMatchObject({ candidates: 40, selected: 8 });
  });
});

describe("final response", () => {
  const raw = {
    request_id: "r1",
    answer: "Javob [1] va [3].",
    route: "rag",
    sources: [
      { n: 1, act: "Mehnat kodeksi", article: "161-modda", url: "https://lex.uz/docs/1" },
      { n: 3, act: "Qaror", title: "<img src=x onerror=alert(1)>", url: "javascript:alert(1)" },
      { type: "system_page", id: "client.documents", title: "Hujjatlarim", route: "/portal/client/documents" },
    ],
    cited_sources: [3, 1, 1],
    cited_web: ["W1", "<b>"],
    research: { mode: "deep", duration_ms: 48200, discovered: 40, reviewed: 12, cited: 2, limitations: ["Veb-qidiruv mavjud emas"] },
    verification: { status: "partial", warnings: ["Bir da'vo tasdiqlanmadi"] },
    confidence: 0.72,
  };

  it("keeps cited numbers as the backend gave them and splits legal cards from page cards", () => {
    const reply = normCopilotReply(raw, "r1", "s1");
    expect(reply.legal?.citedSources).toEqual([3, 1]);
    expect(reply.legal?.citedWeb).toEqual(["W1"]);
    expect(reply.legal?.sources.map((s) => s.n)).toEqual([1, 3]);
    expect(reply.sources.map((s) => s.title)).toEqual(["Hujjatlarim"]);
    expect(reply.legal?.research).toMatchObject({ mode: "deep", durationMs: 48200, reviewed: 12, limitations: ["Veb-qidiruv mavjud emas"] });
    expect(reply.legal?.verification).toEqual({ status: "partial", warnings: ["Bir da'vo tasdiqlanmadi"] });
  });

  it("never makes a link of a non-web address, and keeps labels as plain text", () => {
    const s = normLegalSource(raw.sources[1]);
    expect(s?.url).toBe("");
    expect(s?.title).toBe("<img src=x onerror=alert(1)>");
    expect(safeUrl("https://user:pw@lex.uz/")).toBe("");
    expect(safeUrl("data:text/html,x")).toBe("");
    expect(safeUrl("/relative")).toBe("");
    expect(safeUrl("https://lex.uz/docs/6257288")).toBe("https://lex.uz/docs/6257288");
  });

  it("keeps the stream's source inventory (references that came late) in the final answer", () => {
    const live = run([["references", { references: [{ n: 4, act: "Qaror 12-band" }] }]]);
    const extras = normLegalExtras({ ...raw, sources: raw.sources.slice(0, 1) }, live);
    expect(extras?.sources.map((s) => s.n)).toEqual([4, 1]);
  });

  it("marks the direct fallback route, and says nothing when no legal field came", () => {
    expect(normLegalExtras({ answer: "x", route: "direct" })?.route).toBe("direct");
    expect(normLegalExtras({ answer: "x", sources: [{ type: "system_page", title: "Bosh sahifa" }] })).toBeNull();
    expect(normLegalExtras({ answer: "x", cited_sources: [] })?.citedSources).toEqual([]);
  });

  it("counts claims the verification did not support", () => {
    const live = run([
      ["claim", { status: "supported" }],
      ["claim", { status: "unsupported" }],
      ["claim", { status: "unverified" }],
    ]);
    expect(normLegalExtras({ route: "rag" }, live)?.unsupportedClaims).toBe(2);
  });

  it("a final frame without the text keeps what was already streamed", () => {
    const live: LegalLive = { ...emptyLive("r1"), text: "Javob matni" };
    expect(normCopilotReply({ route: "rag", answer: "" }, "r1", "s1", live).answer).toBe("Javob matni");
    expect(normCopilotReply({ route: "rag", answer: "Yakuniy" }, "r1", "s1", live).answer).toBe("Yakuniy");
  });

  it("merges cards with the same number and fills only the gaps", () => {
    const a = normLegalSource({ n: 1, act: "A" })!;
    const b = normLegalSource({ n: 1, act: "B", url: "https://x.uz/" })!;
    expect(mergeSources([a], [b])).toEqual([{ ...a, url: "https://x.uz/" }]);
  });

  it("accepts only the four depths", () => {
    expect(["normal", "deep", "extended", "auto"].every(isLegalDepth)).toBe(true);
    expect(isLegalDepth("max")).toBe(false);
  });
});

describe("the request", () => {
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    sent.length = 0;
  });
  const stub = (answer: (url: string) => Response) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const headers: Record<string, string> = {};
        new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
        sent.push({ url: String(url), headers, body: init?.body ? JSON.parse(String(init.body)) : {} });
        return answer(String(url));
      }),
    );
  const sse = (parts: string[]) => new Response(textStream(parts), { status: 200, headers: { "content-type": "text/event-stream" } });
  const input = { message: "Savol", sessionId: "s1", requestId: "r1", mode: "lawyer_copilot" as const, locale: "uz", depth: "deep" as const, page: { route: "/portal/lawyer", pageId: "lawyer_dashboard", title: "Panel" } };

  it("posts to the stream with the depth and asks for an event stream", async () => {
    stub(() => sse([frame("research", { seq: 1, type: "research.started" }), frame("delta", { text: "Ja" }), frame("delta", { text: "vob" }), frame("done", { response: { request_id: "r1", answer: "Javob", route: "rag", cited_sources: [] } })]));
    const seen: string[] = [];
    const reply = await streamCopilotFull(input, (l) => seen.push(l.text));
    expect(sent[0].url).toMatch(/\/api\/ai\/assistant\/stream$/);
    expect(sent[0].headers.accept).toBe("text/event-stream");
    expect(sent[0].body).toMatchObject({ message: "Savol", request_id: "r1", session_id: "s1", mode: "lawyer_copilot", locale: "uz", depth: "deep" });
    expect(sent[0].body).not.toHaveProperty("debug");
    expect(reply.answer).toBe("Javob");
    expect(reply.legal?.route).toBe("rag");
    expect(seen).toContain("Javob");
  });

  it("omits depth when none was chosen", async () => {
    stub(() => sse([frame("done", { response: { answer: "x" } })]));
    await streamCopilotFull({ ...input, depth: undefined }, () => undefined);
    expect(sent[0].body).not.toHaveProperty("depth");
  });

  it("an error frame fails the request but the text stays in the live state", async () => {
    stub(() => sse([frame("delta", { text: "qisman" }), frame("error", { code: "upstream_unavailable", message: "x", retryable: true })]));
    let last: LegalLive | null = null;
    const e = await streamLegal({ request_id: "r1" }, (l) => (last = l)).catch((x) => x);
    expect(e).toBeInstanceOf(LegalStreamError);
    expect(copilotErrorKind(e)).toBe("interrupted");
    expect(last!.text).toBe("qisman");
  });

  it("a 200 that ends without done is not a completed answer", async () => {
    stub(() => sse([frame("delta", { text: "yarim" })]));
    const e = await streamLegal({ request_id: "r1" }, () => undefined).catch((x) => x);
    expect(e).toBeInstanceOf(LegalStreamError);
    expect((e as LegalStreamError).code).toBe("stream_interrupted");
  });

  it("falls back to the single-answer endpoint, without depth, only when the stream route is missing", async () => {
    stub((url) =>
      /\/stream$/.test(url)
        ? new Response('{"detail":"Not Found"}', { status: 404, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ request_id: "r1", answer: "Eski javob" }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const reply = await streamCopilotFull(input, () => undefined);
    expect(reply.answer).toBe("Eski javob");
    expect(sent.map((s) => s.url.replace(/^.*\/api\/ai/, "/api/ai"))).toEqual(["/api/ai/assistant/stream", "/api/ai/assistant"]);
    expect(sent[1].body).not.toHaveProperty("depth");
    expect(sent[1].body.request_id).toBe("r1");
  });

  it("a coded 404 (order not found) or a role refusal is not asked again", async () => {
    expect(streamRouteMissing(new ApiError(404, "Buyurtma topilmadi", undefined, { code: "order_not_found", data: { detail: { code: "order_not_found" } } }))).toBe(false);
    expect(streamRouteMissing(new ApiError(403, "x"))).toBe(false);
    expect(streamRouteMissing(new ApiError(404, "Not Found", undefined, { data: { detail: "Not Found" } }))).toBe(true);
    stub(() => new Response(JSON.stringify({ detail: { code: "lawyer_copilot_role_required", message: "x" } }), { status: 403, headers: { "content-type": "application/json" } }));
    const e = await streamCopilotFull(input, () => undefined).catch((x) => x);
    expect(copilotErrorKind(e)).toBe("role");
    expect(sent).toHaveLength(1);
  });

  it("an unknown depth (422) reads as a depth error", async () => {
    stub(() => new Response(JSON.stringify({ detail: [{ loc: ["body", "depth"], msg: "Input should be 'normal', 'deep', 'extended' or 'auto'" }] }), { status: 422, headers: { "content-type": "application/json" } }));
    const e = await streamCopilotFull(input, () => undefined).catch((x) => x);
    expect(copilotErrorKind(e)).toBe("depth");
  });

  it("cancel stops the stream and reads as aborted", async () => {
    const ctl = new AbortController();
    stub(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(enc.encode(frame("delta", { text: "a" })));
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    );
    const p = streamLegal({ request_id: "r1" }, () => ctl.abort(), ctl.signal).catch((x) => x);
    const e = await p;
    expect(copilotErrorKind(e)).toBe("aborted");
  });
});
