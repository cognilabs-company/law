// Streamed AI assistant answers (handoff 2026-12-06 §3): POST
// /api/ai/assistant/stream answers Server-Sent Events — meta, plan, sources,
// delta, references, claim and one terminal done | error. The text is shown
// while it arrives; `done.response` is the same object POST /api/ai/assistant
// returns, so the final reply is normalized exactly like the JSON one.
//
// Falls back to POST /api/ai/assistant when the stream route is not deployed
// (404/405), when the request fails on the network before any byte, and when
// no `meta` arrives within 15 s (a buffering proxy) — the handoff's §3.11.
import { ApiError, asArr, asDict, asStr, httpStream, isRouteMissing } from "@/lib/http";
import { mergeLegalSources, normLegalSource, normMissingFacts, type LegalSource } from "@/lib/services/aiLegal";
import { askCopilotFull, copilotAskBody, newCopilotId, normCopilotReply, type CopilotAskInput, type CopilotReply } from "@/lib/services/copilotPanel";

export type SseFrame = { event: string; data: string };

// Splits complete frames (ended by a blank line) off the buffer; what is left
// is the start of a frame still on its way.
export function splitSse(buffer: string): { frames: SseFrame[]; rest: string } {
  // A "\r" at the very end may be half of a "\r\n" still on its way.
  const held = buffer.endsWith("\r") ? "\r" : "";
  const buf = (held ? buffer.slice(0, -1) : buffer).replace(/\r\n?/g, "\n");
  const frames: SseFrame[] = [];
  let from = 0;
  for (;;) {
    const sep = buf.indexOf("\n\n", from);
    if (sep < 0) break;
    const block = buf.slice(from, sep);
    from = sep + 2;
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) frames.push({ event, data: data.join("\n") });
  }
  return { frames, rest: buf.slice(from) + held };
}

// What is visible while the answer is still coming.
export type CopilotPartial = {
  text: string;
  sources: LegalSource[];
  missingFacts: string[];
  // A legal question answered without official sources (meta route=direct).
  sourceless: boolean;
  route: string;
};

// A stream that ended in `error` (or went silent) after it had started:
// carries the server's message and whatever text had arrived.
export class CopilotStreamError extends ApiError {
  retryable: boolean;
  serverMessage: string;
  partial: CopilotPartial | null;
  constructor(o: { status: number; code: string; message: string; retryable: boolean; partial: CopilotPartial | null; detail?: string }) {
    super(o.status, o.detail ?? (o.message || o.code), undefined, { code: o.code, data: { detail: { code: o.code, message: o.message, retryable: o.retryable } } });
    this.name = "CopilotStreamError";
    this.retryable = o.retryable;
    this.serverMessage = o.message;
    this.partial = o.partial;
  }
}

export const STREAM_META_WAIT_MS = 15_000;
const IDLE_MS = 120_000;
const TOTAL_MS = 330_000;
const EMIT_EVERY_MS = 60;

// Once the stream route answered "not here", this page load asks the JSON
// endpoint directly instead of paying a 404 per question.
let streamMissing = false;
export function resetCopilotStream(): void {
  streamMissing = false;
}

export type CopilotStreamOpts = {
  signal?: AbortSignal;
  onPartial?: (p: CopilotPartial) => void;
  metaWaitMs?: number;
};

export async function askCopilotStream(input: CopilotAskInput, opts: CopilotStreamOpts = {}): Promise<CopilotReply> {
  const outer = opts.signal;
  const requestId = input.requestId || newCopilotId();
  const full = () => askCopilotFull({ ...input, requestId }, outer);
  if (streamMissing || typeof TextDecoder === "undefined") return full();
  if (outer?.aborted) throw new ApiError(0, "aborted");

  const ctl = new AbortController();
  const relay = () => ctl.abort();
  outer?.addEventListener("abort", relay, { once: true });
  // Why this side cut the connection (set by the timers below).
  const cut: { why: "" | "meta" | "idle" | "total" } = { why: "" };
  let timer = setTimeout(() => {
    cut.why = "meta";
    ctl.abort();
  }, opts.metaWaitMs ?? STREAM_META_WAIT_MS);
  const total = setTimeout(() => {
    cut.why = "total";
    ctl.abort();
  }, TOTAL_MS);
  const idle = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      cut.why = "idle";
      ctl.abort();
    }, IDLE_MS);
  };

  const st: CopilotPartial = { text: "", sources: [], missingFacts: [], sourceless: false, route: "" };
  let gotMeta = false;
  let lastEmit = 0;
  let emitTimer: ReturnType<typeof setTimeout> | null = null;
  const emitNow = () => {
    if (emitTimer) clearTimeout(emitTimer);
    emitTimer = null;
    lastEmit = Date.now();
    opts.onPartial?.({ ...st, sources: [...st.sources], missingFacts: [...st.missingFacts] });
  };
  const emit = () => {
    if (!opts.onPartial || emitTimer) return;
    const wait = EMIT_EVERY_MS - (Date.now() - lastEmit);
    if (wait <= 0) emitNow();
    else emitTimer = setTimeout(emitNow, wait);
  };
  const fail = (status: number, code: string, message: string, retryable: boolean, detail?: string) =>
    new CopilotStreamError({ status, code, message, retryable, partial: st.text || st.sources.length ? { ...st } : null, detail });

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    let res: Response;
    try {
      res = await httpStream("/api/ai/assistant/stream", { method: "POST", body: JSON.stringify(copilotAskBody(input, requestId)), signal: ctl.signal });
    } catch (e) {
      if (outer?.aborted) throw new ApiError(0, "aborted");
      if (isRouteMissing(e)) {
        streamMissing = true;
        return await full();
      }
      // Network failure or a silent connection before any byte: the JSON
      // endpoint answers the same question.
      if (e instanceof ApiError && e.status === 0) return await full();
      throw e;
    }
    if (!res.body || !/event-stream/i.test(res.headers.get("content-type") || "")) return await full();

    reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const handle = (f: SseFrame): CopilotReply | null => {
      let d: Record<string, unknown>;
      try {
        d = asDict(JSON.parse(f.data));
      } catch {
        return null;
      }
      idle();
      switch (f.event) {
        case "meta": {
          gotMeta = true;
          const route = asStr(d.route);
          if (route) {
            st.route = route;
            // The latest meta is authoritative: a switch to the direct route
            // drops whatever sources were shown (§3.5).
            if (route === "direct") {
              st.sources = [];
              st.sourceless = d.sourceless === true;
            }
          }
          emit();
          return null;
        }
        case "sources":
          st.sources = asStr(d.route) === "direct" ? [] : asArr(d.sources).map(normLegalSource);
          st.missingFacts = normMissingFacts(d.missing_facts);
          emit();
          return null;
        case "references":
          st.sources = mergeLegalSources(st.sources, asArr(d.sources).map(normLegalSource));
          emit();
          return null;
        case "delta":
          st.text += asStr(d.text);
          emit();
          return null;
        case "done":
          return normCopilotReply(d.response ?? d, requestId, input.sessionId);
        case "error":
          throw fail(503, asStr(d.code) || "ai_stream_error", asStr(d.message), d.retryable === true);
        default:
          // plan, claim: progress only.
          return null;
      }
    };
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        if (outer?.aborted) throw new ApiError(0, "aborted");
        if (cut.why === "meta" && !gotMeta) return await full();
        if (cut.why === "idle" || cut.why === "total") throw fail(0, "timeout", "", true, "timeout");
        throw fail(0, "network_error", "", true, "network_error");
      }
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      const { frames, rest } = splitSse(buf);
      buf = rest;
      for (const f of frames) {
        const r = handle(f);
        if (r) return r;
      }
    }
    // The connection closed: a last frame without its blank line still counts.
    const { frames } = splitSse(buf + dec.decode() + "\n\n");
    for (const f of frames) {
      const r = handle(f);
      if (r) return r;
    }
    if (!gotMeta) return await full();
    // Closed with no terminal event: an unfinished answer.
    throw fail(0, "network_error", "", true, "network_error");
  } finally {
    clearTimeout(timer);
    clearTimeout(total);
    if (emitTimer) clearTimeout(emitTimer);
    outer?.removeEventListener("abort", relay);
    if (reader) reader.cancel().catch(() => {});
  }
}
