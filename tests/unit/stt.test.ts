import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_BYTES, PcmFramer, toInt16 } from "@/lib/stt/pcm";
import { dictationView, normSttPrefs, parseSttMessage, startFrame, sttSocketUrl, variantChip } from "@/lib/stt/protocol";
import { micProblemOf, SttSession, type SttFailure } from "@/lib/stt/session";

// kd3 contract: live speech-to-text for chat dictation.

describe("PCM16 16 kHz frames (§4)", () => {
  it("cuts 48 kHz float audio into 100 ms, 3200-byte little-endian frames", () => {
    const f = new PcmFramer(48_000);
    // 0.5 s of a constant level: 24 000 input samples → 8 000 output → 5 frames.
    const frames = f.push(new Float32Array(24_000).fill(0.5));
    expect(frames).toHaveLength(5);
    for (const b of frames) expect(b.byteLength).toBe(FRAME_BYTES);
    const v = new DataView(frames[0]);
    expect(v.getInt16(0, true)).toBe(toInt16(0.5));
    // little-endian on the wire: low byte first
    const bytes = new Uint8Array(frames[0]);
    expect(bytes[0] | (bytes[1] << 8)).toBe(toInt16(0.5));
    expect(f.flush()).toBeNull();
  });

  it("handles 44.1 kHz (not a whole ratio) without losing or inventing time", () => {
    const f = new PcmFramer(44_100);
    let bytes = 0;
    // 1 s in uneven blocks, as an audio callback delivers it
    let left = 44_100;
    while (left > 0) {
      const n = Math.min(left, 128 + (left % 7));
      for (const b of f.push(new Float32Array(n))) bytes += b.byteLength;
      left -= n;
    }
    const tail = f.flush();
    const total = bytes + (tail?.byteLength ?? 0);
    expect(Math.abs(total / 2 - 16_000)).toBeLessThanOrEqual(1);
  });

  it("averages the samples of one slot (a box low-pass)", () => {
    const f = new PcmFramer(48_000);
    // alternating +1/-1 is far above 8 kHz: averaged towards silence
    const x = new Float32Array(4800).map((_, i) => (i % 2 ? 1 : -1));
    const [frame] = f.push(x);
    const v = new DataView(frame);
    for (let i = 0; i < 20; i++) expect(Math.abs(v.getInt16(i * 2, true))).toBeLessThan(12_000);
  });

  it("keeps the last partial frame for flush, then starts clean", () => {
    const f = new PcmFramer(16_000);
    expect(f.push(new Float32Array(1000))).toHaveLength(0);
    expect(f.flush()?.byteLength).toBe(2000);
    expect(f.flush()).toBeNull();
  });

  it("clamps samples", () => {
    expect(toInt16(2)).toBe(32767);
    expect(toInt16(-2)).toBe(-32768);
    expect(toInt16(Number.NaN)).toBe(0);
  });
});

describe("protocol", () => {
  it("start frame and socket URL", () => {
    expect(JSON.parse(startFrame())).toEqual({ type: "start", format: "pcm_s16le", sample_rate: 16000, channels: 1 });
    expect(JSON.parse(startFrame("ru")).variant).toBe("ru");
    const url = sttSocketUrl("a b");
    expect(url).toMatch(/^wss?:\/\/.+\/ws\/stt\/stream\?token=a%20b$/);
  });

  it("reads every server message the contract lists", () => {
    expect(parseSttMessage('{"type":"ready","session_id":"s1","variant":"uz_cyrl"}')).toEqual({ type: "ready", sessionId: "s1", variant: "uz_cyrl" });
    expect(parseSttMessage('{"type":"partial","seq":3,"text":"salom dunyo","stable_text":"salom"}')).toEqual({ type: "partial", seq: 3, text: "salom dunyo", stable: "salom" });
    expect(parseSttMessage('{"type":"final","text":"salom","audio_ms":1200,"complete":true}')).toEqual({ type: "final", text: "salom", complete: true, audioMs: 1200 });
    expect(parseSttMessage('{"type":"closed","reason":"max_duration"}')).toEqual({ type: "closed", reason: "max_duration" });
    expect(parseSttMessage('{"type":"error","code":"rate_limited","fatal":true,"retry_after":12}')).toEqual({ type: "error", code: "rate_limited", fatal: true, retryAfter: 12 });
    expect(parseSttMessage('{"type":"pong"}')).toEqual({ type: "pong" });
  });

  it("is defensive about odd frames", () => {
    expect(parseSttMessage("not json")).toBeNull();
    expect(parseSttMessage('{"type":"weird"}')).toBeNull();
    // stable_text that is not a prefix of text is not drawn as settled
    expect(parseSttMessage('{"type":"partial","text":"abc","stable_text":"xyz"}')).toMatchObject({ stable: "" });
    // an unknown error code is treated as the service being unavailable
    expect(parseSttMessage('{"type":"error","code":"boom"}')).toMatchObject({ code: "stt_unavailable", fatal: true });
    expect(parseSttMessage('{"type":"error","code":"bad_message","fatal":false}')).toMatchObject({ fatal: false });
  });

  it("preferences: the saved variant, unknown values dropped", () => {
    expect(normSttPrefs({ variant: "ru" })).toEqual({ variant: "ru", variants: ["uz_latn_new", "uz_latn_old", "uz_cyrl", "ru"] });
    expect(normSttPrefs({ variant: "klingon" }).variant).toBe("uz_latn_new");
    expect(normSttPrefs({ data: { variant: "uz_cyrl", variants: [{ code: "uz_cyrl" }, "ru", "xx"] } })).toEqual({ variant: "uz_cyrl", variants: ["uz_cyrl", "ru"] });
    expect(normSttPrefs(null).variant).toBe("uz_latn_new");
  });

  it("chips", () => {
    expect(variantChip("uz_latn_new")).toBe("UZ");
    expect(variantChip("uz_cyrl")).toBe("ЎЗ");
    expect(variantChip("ru")).toBe("RU");
  });
});

describe("the field while dictating", () => {
  it("puts the words after what was typed, settled part apart from the gray tail", () => {
    expect(dictationView("", "salom dunyo", "salom ")).toEqual({ value: "salom dunyo", settled: "salom ", live: "dunyo" });
    expect(dictationView("Assalomu alaykum,", "ertaga kelaman", "ertaga")).toEqual({ value: "Assalomu alaykum, ertaga kelaman", settled: "Assalomu alaykum, ertaga", live: " kelaman" });
    expect(dictationView("Salom ", "qalaysiz", "")).toEqual({ value: "Salom qalaysiz", settled: "Salom ", live: "qalaysiz" });
  });
  it("nothing heard leaves the typed text as it was", () => {
    expect(dictationView("Salom", "", "")).toEqual({ value: "Salom", settled: "Salom", live: "" });
    expect(dictationView("Salom", "   ", "")).toEqual({ value: "Salom", settled: "Salom", live: "" });
  });
  it("the final text (stable = text) is all settled", () => {
    expect(dictationView("", " tayyor ", " tayyor ")).toEqual({ value: "tayyor", settled: "tayyor", live: "" });
  });
});

// ── the session's socket side (the microphone never answers here) ──────────

class FakeWS {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static last: FakeWS | null = null;
  readyState = 0;
  binaryType = "";
  sent: (string | ArrayBuffer)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.last = this;
  }
  send(m: string | ArrayBuffer) {
    this.sent.push(m);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  server(o: unknown) {
    this.onmessage?.({ data: JSON.stringify(o) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  json() {
    return this.sent.filter((m): m is string => typeof m === "string").map((m) => JSON.parse(m) as Record<string, unknown>);
  }
}

describe("SttSession", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWS);
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise(() => {}) } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("start → ready → partials → end → final, never sending anything itself", async () => {
    const partials: string[] = [];
    const s = new SttSession("tok", { onPartial: (t) => partials.push(t) }, "uz_cyrl");
    void s.open();
    const ws = FakeWS.last!;
    expect(ws.url).toContain("/ws/stt/stream?token=tok");
    ws.open();
    expect(ws.json()[0]).toEqual({ type: "start", format: "pcm_s16le", sample_rate: 16000, channels: 1, variant: "uz_cyrl" });
    ws.server({ type: "ready", session_id: "s1", variant: "uz_cyrl" });
    ws.server({ type: "partial", seq: 1, text: "салом", stable_text: "" });
    expect(partials).toEqual(["салом"]);
    const done = s.end();
    expect(ws.json().at(-1)).toEqual({ type: "end" });
    ws.server({ type: "final", text: "Салом дунё", audio_ms: 900, complete: true });
    await expect(done).resolves.toBe("Салом дунё");
    expect(ws.readyState).toBe(3);
  });

  it("released before ready: end goes out right after ready", async () => {
    const s = new SttSession("tok", {});
    void s.open();
    const ws = FakeWS.last!;
    ws.open();
    const done = s.end();
    expect(ws.json().map((m) => m.type)).toEqual(["start"]);
    ws.server({ type: "ready", session_id: "s1" });
    expect(ws.json().map((m) => m.type)).toEqual(["start", "end"]);
    ws.server({ type: "final", text: "ok" });
    await expect(done).resolves.toBe("ok");
  });

  it("no final in time: the last draft is kept", async () => {
    const s = new SttSession("tok", {});
    void s.open();
    const ws = FakeWS.last!;
    ws.open();
    ws.server({ type: "ready" });
    ws.server({ type: "partial", text: "yarim gap", stable_text: "yarim" });
    const done = s.end();
    vi.advanceTimersByTime(9000);
    await expect(done).resolves.toBe("yarim gap");
  });

  it("cancel sends cancel and keeps nothing", () => {
    const s = new SttSession("tok", {});
    void s.open();
    const ws = FakeWS.last!;
    ws.open();
    ws.server({ type: "ready" });
    s.cancel();
    expect(ws.json().at(-1)).toEqual({ type: "cancel" });
    expect(s.text).toBe("");
  });

  it("fatal errors and early closes are reported once, with retry_after", () => {
    const fails: SttFailure[] = [];
    const s = new SttSession("tok", { onFail: (f) => fails.push(f) });
    void s.open();
    const ws = FakeWS.last!;
    ws.open();
    ws.server({ type: "error", code: "rate_limited", fatal: true, retry_after: 30 });
    ws.drop();
    expect(fails).toEqual([{ code: "rate_limited", retryAfter: 30 }]);

    const s2 = new SttSession("tok", { onFail: (f) => fails.push(f) });
    void s2.open();
    FakeWS.last!.open();
    FakeWS.last!.drop();
    expect(fails.at(-1)).toEqual({ code: "socket", retryAfter: 0 });
  });

  it("a non-fatal error does not end the session", () => {
    const fails: SttFailure[] = [];
    const s = new SttSession("tok", { onFail: (f) => fails.push(f) });
    void s.open();
    const ws = FakeWS.last!;
    ws.open();
    ws.server({ type: "error", code: "bad_message", fatal: false });
    expect(fails).toEqual([]);
    expect(ws.readyState).toBe(1);
  });

  it("max_duration: the server's final still lands", () => {
    const stops: string[] = [];
    const s = new SttSession("tok", { onServerStop: (t) => stops.push(t) });
    void s.open();
    const ws = FakeWS.last!;
    ws.open();
    ws.server({ type: "ready" });
    ws.server({ type: "final", text: "uzun gap", complete: true });
    ws.server({ type: "closed", reason: "max_duration" });
    expect(stops).toEqual(["uzun gap"]);
  });

  it("a server that never says ready is a failure, not an endless wait", () => {
    const fails: SttFailure[] = [];
    const s = new SttSession("tok", { onFail: (f) => fails.push(f) });
    void s.open();
    FakeWS.last!.open();
    vi.advanceTimersByTime(10_000);
    expect(fails).toEqual([{ code: "socket", retryAfter: 0 }]);
  });

  it("an expired token is renewed once, on a new socket", async () => {
    const fails: SttFailure[] = [];
    const s = new SttSession("old", { onFail: (f) => fails.push(f) }, "ru", async () => "new");
    void s.open();
    const first = FakeWS.last!;
    first.open();
    first.server({ type: "error", code: "unauthorized", fatal: true });
    first.drop();
    await vi.advanceTimersByTimeAsync(0);
    const second = FakeWS.last!;
    expect(second).not.toBe(first);
    expect(second.url).toContain("token=new");
    second.open();
    expect(second.json()[0]).toMatchObject({ type: "start", variant: "ru" });
    expect(fails).toEqual([]);
    second.server({ type: "error", code: "unauthorized", fatal: true });
    expect(fails).toEqual([{ code: "unauthorized", retryAfter: 0 }]);
  });

  it("closed with a known reason says that reason", () => {
    const fails: SttFailure[] = [];
    const s = new SttSession("tok", { onFail: (f) => fails.push(f) });
    void s.open();
    FakeWS.last!.open();
    FakeWS.last!.server({ type: "closed", reason: "duplicate" });
    expect(fails).toEqual([{ code: "duplicate", retryAfter: 0 }]);
  });
});

it("names why the microphone did not open", () => {
  expect(micProblemOf(new DOMException("x", "NotAllowedError"))).toBe("denied");
  expect(micProblemOf(new DOMException("x", "NotFoundError"))).toBe("missing");
  expect(micProblemOf(new DOMException("x", "NotReadableError"))).toBe("busy");
});
