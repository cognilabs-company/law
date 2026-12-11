import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import {
  defaultVtLang,
  emitVtEvent,
  normVoiceTranscript,
  parseVtEvent,
  runVoiceTranscript,
  vtFailureOf,
  vtLangOf,
  type VoiceTranscript,
  type VtDeps,
} from "@/lib/stt/voiceTranscript";

// TEZKOR_HIMOYA_CHAT_LIVE_STT: a sent voice message turned into text through
// POST/GET /secure-chats/{room}/messages/{id}/transcript.

describe("transcript answers", () => {
  it("reads a ready answer with its language", () => {
    expect(normVoiceTranscript({ status: "ready", text: " Salom ", language: "uz_latn", duration_seconds: 2 })).toEqual({
      status: "ready",
      text: "Salom",
      lang: "uz",
      errorCode: "",
      retryAfter: null,
    });
  });
  it("reads a queued job with retry_after, and a nested transcript", () => {
    expect(normVoiceTranscript({ status: "queued", job_id: "j1", retry_after: 5 })).toMatchObject({ status: "queued", retryAfter: 5 });
    expect(normVoiceTranscript({ transcript: { status: "processing" } }).status).toBe("processing");
    expect(normVoiceTranscript({ data: { text: "Привет", lang: "ru" } })).toMatchObject({ status: "ready", lang: "ru" });
  });
  it("treats unknown or empty answers as not requested", () => {
    expect(normVoiceTranscript(null).status).toBe("not_requested");
    expect(normVoiceTranscript({ status: "weird" }).status).toBe("not_requested");
  });
  it("names languages and drops auto", () => {
    expect(vtLangOf("uz_cyrl")).toBe("uz_cyrl");
    expect(vtLangOf("uz-UZ")).toBe("uz");
    expect(vtLangOf("ru")).toBe("ru");
    expect(vtLangOf("auto")).toBe("");
    expect(vtLangOf("en")).toBe("");
  });
  it("asks in the dictation choice, else the page language", () => {
    expect(defaultVtLang("uz_cyrl", "uz")).toBe("uz_cyrl");
    expect(defaultVtLang("uz_latn_old", "ru")).toBe("uz");
    expect(defaultVtLang("ru", "uz")).toBe("ru");
    expect(defaultVtLang(null, "ru")).toBe("ru");
    expect(defaultVtLang(null, "en")).toBe("uz");
  });
  it("groups failure codes", () => {
    expect(vtFailureOf("stt_audio_unreadable")).toBe("unreadable");
    expect(vtFailureOf("stt_audio_too_long")).toBe("tooLong");
    expect(vtFailureOf("file_storage_missing")).toBe("missing");
    expect(vtFailureOf("stt_busy")).toBe("busy");
    expect(vtFailureOf("stt_whatever")).toBe("failed");
  });
  it("reads the realtime event at the top or in data", () => {
    expect(parseVtEvent({ event: "secure_chat.message.transcript", room_id: "r", message_id: "m", status: "ready", text: "ok" })).toMatchObject({ roomId: "r", messageId: "m", transcript: { status: "ready", text: "ok" } });
    expect(parseVtEvent({ event: "secure_chat.message.transcript", data: { room_id: "r", message_id: "m", status: "failed", error_code: "stt_busy" } })?.transcript.errorCode).toBe("stt_busy");
    expect(parseVtEvent({ event: "message.created", message_id: "m" })).toBeNull();
  });
});

const T = (o: Partial<VoiceTranscript>): VoiceTranscript => ({ status: "not_requested", text: "", lang: "", errorCode: "", retryAfter: null, ...o });

function deps(post: () => Promise<VoiceTranscript>, gets: (() => Promise<VoiceTranscript>)[] = []): Partial<VtDeps> & { posts: string[]; fetches: number; sleeps: number[] } {
  const d = {
    posts: [] as string[],
    fetches: 0,
    sleeps: [] as number[],
    request: async (_r: string, _m: string, lang: string) => {
      d.posts.push(lang);
      return post();
    },
    fetch: async () => {
      const g = gets[d.fetches++];
      if (!g) throw new Error("no more answers");
      return g();
    },
    sleep: async (ms: number) => {
      d.sleeps.push(ms);
    },
    now: () => 0,
  };
  return d;
}

describe("asking for the text and waiting for it", () => {
  it("a ready answer ends at once", async () => {
    const d = deps(async () => T({ status: "ready", text: "Salom", lang: "uz" }));
    const out = await runVoiceTranscript("r", "m", "uz", new AbortController().signal, d);
    expect(out).toEqual({ kind: "ready", transcript: expect.objectContaining({ text: "Salom" }) });
    expect(d.posts).toEqual(["uz"]);
    expect(d.fetches).toBe(0);
  });
  it("a queued job is asked again after retry_after until it is ready", async () => {
    const d = deps(async () => T({ status: "queued", retryAfter: 3 }), [async () => T({ status: "processing", retryAfter: 4 }), async () => T({ status: "ready", text: "Tayyor" })]);
    const out = await runVoiceTranscript("r", "m", "ru", new AbortController().signal, d);
    expect(out?.kind).toBe("ready");
    expect(d.sleeps).toEqual([3000, 4000]);
  });
  it("409 (already running) waits for the running job", async () => {
    const d = deps(async () => Promise.reject(new ApiError(409, "transcript_in_progress")), [async () => T({ status: "ready", text: "Bor" })]);
    expect((await runVoiceTranscript("r", "m", "uz", new AbortController().signal, d))?.kind).toBe("ready");
  });
  it("403 and 404 hide the action; 429 waits Retry-After; 413 is too long", async () => {
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, deps(async () => Promise.reject(new ApiError(403))))).toEqual({ kind: "off" });
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, deps(async () => Promise.reject(new ApiError(429, "slow", 30))))).toEqual({ kind: "failed", failure: "busy", retryIn: 30 });
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, deps(async () => Promise.reject(new ApiError(413))))).toEqual({ kind: "failed", failure: "tooLong" });
  });
  it("a failed job and a ready job without speech say why", async () => {
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, deps(async () => T({ status: "failed", errorCode: "stt_audio_unreadable" })))).toEqual({ kind: "failed", failure: "unreadable" });
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, deps(async () => T({ status: "ready", text: "" })))).toEqual({ kind: "failed", failure: "empty" });
  });
  it("a job the server forgot (not requested twice) fails instead of waiting forever", async () => {
    const d = deps(async () => T({ status: "queued" }), [async () => T({}), async () => T({})]);
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, d)).toEqual({ kind: "failed", failure: "failed" });
  });
  it("the realtime event ends the wait", async () => {
    const d = deps(async () => T({ status: "queued" }));
    d.sleep = async () => {
      emitVtEvent({ roomId: "r", messageId: "m", transcript: T({ status: "ready", text: "Hodisa" }) });
    };
    const out = await runVoiceTranscript("r", "m", "uz", new AbortController().signal, d);
    expect(out).toMatchObject({ kind: "ready", transcript: { text: "Hodisa" } });
    expect(d.fetches).toBe(0);
  });
  it("an event that arrives while the POST is still held is not lost", async () => {
    const d = deps(async () => {
      emitVtEvent({ roomId: "r", messageId: "m", transcript: T({ status: "ready", text: "Erta" }) });
      return T({ status: "queued", retryAfter: 15 });
    });
    const out = await runVoiceTranscript("r", "m", "uz", new AbortController().signal, d);
    expect(out).toMatchObject({ kind: "ready", transcript: { text: "Erta" } });
    expect(d.sleeps).toEqual([]);
  });
  it("events for other messages are ignored", async () => {
    const d = deps(async () => T({ status: "queued" }), [async () => T({ status: "ready", text: "O'zi" })]);
    d.sleep = async () => {
      emitVtEvent({ roomId: "r", messageId: "other", transcript: T({ status: "ready", text: "Boshqa" }) });
    };
    expect(await runVoiceTranscript("r", "m", "uz", new AbortController().signal, d)).toMatchObject({ kind: "ready", transcript: { text: "O'zi" } });
  });
  it("leaving the chat stops quietly", async () => {
    const ac = new AbortController();
    const d = deps(async () => T({ status: "queued" }));
    d.sleep = async () => ac.abort();
    expect(await runVoiceTranscript("r", "m", "uz", ac.signal, d)).toBeNull();
  });
});
