"use client";
// A voice message that is already in the chat, turned into text
// (TEZKOR_HIMOYA_CHAT_LIVE_STT, backend STT 2026-11-23 §4.5–4.6):
//
//   POST /secure-chats/{room}/messages/{message}/transcript  {"lang"}
//        → 200 ready | 202 queued (the server holds up to 20 s first)
//        → 409 transcript_in_progress, 413, 429 (Retry-After), 503, 403, 404
//   GET  the same path → the current state
//   room socket / user socket: `secure_chat.message.transcript` when a job ends
//
// This is separate from live dictation (lib/stt/session.ts): it acts on a
// message that was sent, for every participant, and nothing is ever sent
// from it. The mobile app (764fc4e, lib/core/transcripts) is the reference
// for shapes; the text lives in memory only and is never logged.
import { ApiError, http, retryAfterSec } from "@/lib/http";
import { subscribeUserEvents } from "@/lib/userSocket";
import type { SttVariant } from "./protocol";

export type VtStatus = "not_requested" | "queued" | "processing" | "ready" | "failed";
export type VtLang = "uz" | "uz_cyrl" | "ru";
export const VT_LANGS: readonly VtLang[] = ["uz", "uz_cyrl", "ru"];

export type VoiceTranscript = {
  status: VtStatus;
  text: string;
  // The language the text came back in ('' when the server did not say).
  lang: VtLang | "";
  errorCode: string;
  // While a job runs: seconds until it is worth asking again.
  retryAfter: number | null;
};

const STATUSES: readonly VtStatus[] = ["not_requested", "queued", "processing", "ready", "failed"];
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

// `uz_latn`, `uz`, `uz-UZ` → uz; `uz_cyrl` → uz_cyrl; `ru…` → ru; `auto`/unknown → ''.
export function vtLangOf(raw: unknown): VtLang | "" {
  const v = str(raw).trim().toLowerCase().replace("-", "_");
  if (!v || v === "auto") return "";
  if (v.startsWith("uz_cyrl") || v === "uz_cyr") return "uz_cyrl";
  if (v === "uz" || v.startsWith("uz_")) return "uz";
  if (v === "ru" || v.startsWith("ru_")) return "ru";
  return "";
}

// A POST/GET answer or an event body. The transcript may sit at the top, in
// `data`, or in `transcript`; text without a status counts as ready.
export function normVoiceTranscript(raw: unknown): VoiceTranscript {
  let d = obj(raw);
  if (!("status" in d) && !("text" in d)) {
    for (const k of ["transcript", "data"]) {
      const inner = obj(d[k]);
      if ("status" in inner || "text" in inner) {
        d = inner;
        break;
      }
    }
  }
  const text = str(d.text).trim();
  const s = str(d.status).trim().toLowerCase();
  let status: VtStatus = (STATUSES as readonly string[]).includes(s) ? (s as VtStatus) : "not_requested";
  if (!s && text) status = "ready";
  const retry = Number(d.retry_after);
  return {
    status,
    text,
    lang: vtLangOf(d.language ?? d.lang),
    errorCode: str(d.error_code ?? d.code).trim(),
    retryAfter: Number.isFinite(retry) && retry > 0 ? retry : null,
  };
}

export const vtActive = (t: VoiceTranscript) => t.status === "queued" || t.status === "processing";

// The language to ask for: the account's dictation choice when it has one,
// else the page language (Russian page → Russian, otherwise Uzbek latin).
export function defaultVtLang(variant: SttVariant | null | undefined, locale: string): VtLang {
  if (variant === "ru") return "ru";
  if (variant === "uz_cyrl") return "uz_cyrl";
  if (variant) return "uz";
  return locale === "ru" ? "ru" : "uz";
}

// Why a job failed, as the user is told it (§4.7). All of them may be retried.
export type VtFailure = "unreadable" | "tooLong" | "missing" | "busy" | "empty" | "unavailable" | "failed";
export function vtFailureOf(code: string): VtFailure {
  switch (code.trim().toLowerCase()) {
    case "stt_audio_unreadable":
      return "unreadable";
    case "stt_audio_too_long":
      return "tooLong";
    case "stt_media_not_found":
    case "file_storage_missing":
      return "missing";
    case "stt_busy":
    case "stt_stale":
      return "busy";
    default:
      return "failed";
  }
}

const path = (roomId: string, messageId: string) => `/secure-chats/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/transcript`;

export async function getVoiceTranscript(roomId: string, messageId: string, signal?: AbortSignal): Promise<VoiceTranscript> {
  return normVoiceTranscript(await http(path(roomId, messageId), { signal }));
}

export async function requestVoiceTranscript(roomId: string, messageId: string, lang: VtLang, signal?: AbortSignal): Promise<VoiceTranscript> {
  return normVoiceTranscript(
    await http(path(roomId, messageId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang }), signal }),
  );
}

// ── realtime: `secure_chat.message.transcript` ───────────────────────────
export const VT_EVENT = "secure_chat.message.transcript";
export type VtEvent = { roomId: string; messageId: string; transcript: VoiceTranscript };

// The event's fields sit at the top of the frame or in `data`/`payload`.
export function parseVtEvent(frame: unknown): VtEvent | null {
  const f = obj(frame);
  if (str(f.event).trim() !== VT_EVENT) return null;
  let d = f;
  if (!("message_id" in d)) {
    for (const k of ["data", "payload"]) {
      if ("message_id" in obj(f[k])) {
        d = obj(f[k]);
        break;
      }
    }
  }
  const roomId = str(d.room_id).trim();
  const messageId = str(d.message_id).trim();
  if (!messageId) return null;
  return { roomId, messageId, transcript: normVoiceTranscript(d) };
}

const subs = new Set<(e: VtEvent) => void>();
export function emitVtEvent(e: VtEvent): void {
  for (const fn of subs) {
    try {
      fn(e);
    } catch {
      /* keep the others */
    }
  }
}
// The event comes on the room socket (the chat views pass it to emitVtEvent)
// and may come on the user socket too: that one is bridged here while
// anyone is waiting.
let userUnsub: (() => void) | null = null;
export function subscribeVtEvents(fn: (e: VtEvent) => void): () => void {
  if (!subs.size && !userUnsub)
    userUnsub = subscribeUserEvents((e) => {
      const v = parseVtEvent(e);
      if (v) emitVtEvent(v);
    });
  subs.add(fn);
  return () => {
    subs.delete(fn);
    if (!subs.size && userUnsub) {
      userUnsub();
      userUnsub = null;
    }
  };
}

// ── results kept for the tab's life ──────────────────────────────────────
// A bubble that scrolls away or a room that is reopened shows its text again
// without another request. Memory only.
// Each language's text is kept, so going back to one is instant.
const done = new Map<string, VoiceTranscript>();
const key = (roomId: string, messageId: string) => `${roomId}/${messageId}`;
export const vtCached = (roomId: string, messageId: string, lang: VtLang | "" = "") => done.get(`${key(roomId, messageId)}/${lang}`) ?? null;
export function vtRemember(roomId: string, messageId: string, t: VoiceTranscript): void {
  if (t.status !== "ready") return;
  done.set(`${key(roomId, messageId)}/`, t); // the last one shown
  if (t.lang) done.set(`${key(roomId, messageId)}/${t.lang}`, t);
}
export function resetVtCache(): void {
  done.clear();
}

// ── one request, followed to the end ────────────────────────────────────
export type VtOutcome =
  | { kind: "ready"; transcript: VoiceTranscript }
  | { kind: "failed"; failure: VtFailure; retryIn?: number }
  // 403/404: this account or this message cannot be transcribed — the button goes away.
  | { kind: "off" };

export type VtDeps = {
  request: typeof requestVoiceTranscript;
  fetch: typeof getVoiceTranscript;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  now: () => number;
};
const realSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const h = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(h);
      resolve();
    });
  });
const REAL: VtDeps = { request: requestVoiceTranscript, fetch: getVoiceTranscript, sleep: realSleep, now: () => Date.now() };

// A job is given this long; a voice note is short, the server's own limit
// for a stuck job (`stt_stale`) ends it sooner.
export const VT_WAIT_MS = 3 * 60_000;
const POLL_DEFAULT_S = 5;

function outcomeOfError(e: unknown): VtOutcome | "wait" {
  if (!(e instanceof ApiError)) return { kind: "failed", failure: "failed" };
  if (e.status === 409) return "wait"; // already being transcribed (double click, another device)
  if (e.status === 403 || e.status === 404) return { kind: "off" };
  if (e.status === 413) return { kind: "failed", failure: "tooLong" };
  if (e.status === 429) return { kind: "failed", failure: "busy", retryIn: retryAfterSec(e, 60) };
  if (e.status === 503) return { kind: "failed", failure: "unavailable" };
  return { kind: "failed", failure: "failed" };
}

function finished(t: VoiceTranscript): VtOutcome {
  if (t.status === "ready") return t.text ? { kind: "ready", transcript: t } : { kind: "failed", failure: "empty" };
  return { kind: "failed", failure: vtFailureOf(t.errorCode) };
}

// POST, then — when the job is queued or already running — wait for it: a
// GET every `retry_after` seconds (5 by default), or the realtime event,
// whichever comes first. Two "not requested" answers in a row mean the job
// was lost. Aborting the signal stops everything quietly (null).
export async function runVoiceTranscript(roomId: string, messageId: string, lang: VtLang, signal: AbortSignal, deps: Partial<VtDeps> = {}): Promise<VtOutcome | null> {
  const d = { ...REAL, ...deps };
  // Listening starts before the POST: the server may hold it for 20 s and
  // announce the finished job meanwhile. Set by the event (a closure
  // TypeScript cannot follow, hence the box).
  const got: { t: VoiceTranscript | null } = { t: null };
  let wake: (() => void) | null = null;
  const unsub = subscribeVtEvents((e) => {
    if (e.messageId !== messageId || (e.roomId && e.roomId !== roomId) || vtActive(e.transcript)) return;
    got.t = e.transcript;
    wake?.();
  });
  const onAbort = () => wake?.();
  signal.addEventListener("abort", onAbort);
  try {
    let first: VoiceTranscript | null = null;
    try {
      first = await d.request(roomId, messageId, lang, signal);
    } catch (e) {
      if (signal.aborted) return null;
      const o = outcomeOfError(e);
      if (o !== "wait") return o;
    }
    if (signal.aborted) return null;
    if (first && !vtActive(first) && first.status !== "not_requested") return finished(first);
    if (got.t) return finished(got.t);

    const until = d.now() + VT_WAIT_MS;
    let wait = first?.retryAfter ?? POLL_DEFAULT_S;
    let lost = 0;
    while (!signal.aborted) {
      const pause = new AbortController();
      wake = () => pause.abort();
      await d.sleep(Math.min(Math.max(wait, 2), 15) * 1000, pause.signal);
      wake = null;
      if (signal.aborted) return null;
      if (got.t) return finished(got.t);
      if (d.now() > until) return { kind: "failed", failure: "busy" };
      try {
        const t = await d.fetch(roomId, messageId, signal);
        if (signal.aborted) return null;
        if (got.t) return finished(got.t);
        if (vtActive(t)) {
          lost = 0;
          wait = t.retryAfter ?? POLL_DEFAULT_S;
        } else if (t.status !== "not_requested") {
          return finished(t);
        } else if (++lost >= 2) {
          return { kind: "failed", failure: "failed" };
        }
      } catch (e) {
        if (signal.aborted) return null;
        if (got.t) return finished(got.t);
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return { kind: "off" };
        // a dropped connection: keep waiting, the next tick asks again
      }
    }
    return null;
  } finally {
    unsub();
    signal.removeEventListener("abort", onAbort);
  }
}
