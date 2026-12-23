// Live speech-to-text for chat dictation (kd3 contract):
//   GET/PUT /me/stt-preferences          { variant }
//   WS      /ws/stt/stream?token=…        start → ready → PCM frames →
//                                         partial… → end → final → closed
// What the server sends is read here, defensively, into a small union the
// composer can switch on. Pure: unit-tested in tests/unit/stt.test.ts.
import { backendOrigin } from "@/lib/http";

// The four variants the contract names; they decide the alphabet of the
// recognized text.
export const STT_VARIANTS = ["uz_latn_new", "uz_latn_old", "uz_cyrl", "ru"] as const;
export type SttVariant = (typeof STT_VARIANTS)[number];
export const DEFAULT_VARIANT: SttVariant = "uz_latn_new";

export function isSttVariant(v: unknown): v is SttVariant {
  return typeof v === "string" && (STT_VARIANTS as readonly string[]).includes(v);
}

// The tiny chip on the dictation button: which language it listens for.
export function variantChip(v: SttVariant): string {
  return v === "ru" ? "RU" : v === "uz_cyrl" ? "ЎЗ" : "UZ";
}

export type SttPrefs = { variant: SttVariant; variants: SttVariant[] };

// GET /me/stt-preferences. The contract shows only `{ variant }`; a list of
// offered variants (strings or {code|id|value}) is taken when present, and
// anything unknown is dropped rather than shown as a raw code.
export function normSttPrefs(raw: unknown): SttPrefs {
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const inner = d.data && typeof d.data === "object" ? (d.data as Record<string, unknown>) : d;
  const list = inner.variants ?? inner.available ?? inner.available_variants ?? inner.options;
  const variants: SttVariant[] = [];
  if (Array.isArray(list)) {
    for (const it of list) {
      const code = it && typeof it === "object" ? ((it as Record<string, unknown>).code ?? (it as Record<string, unknown>).id ?? (it as Record<string, unknown>).value ?? (it as Record<string, unknown>).variant) : it;
      if (isSttVariant(code) && !variants.includes(code)) variants.push(code);
    }
  }
  const offered = variants.length ? variants : [...STT_VARIANTS];
  const v = inner.variant ?? inner.default_variant;
  return { variant: isSttVariant(v) && offered.includes(v) ? v : offered[0], variants: offered };
}

export function sttSocketUrl(token: string): string {
  return `${backendOrigin("ws")}/ws/stt/stream?token=${encodeURIComponent(token)}`;
}

export function startFrame(variant?: SttVariant): string {
  return JSON.stringify({ type: "start", format: "pcm_s16le", sample_rate: 16000, channels: 1, ...(variant ? { variant } : {}) });
}

// Error codes the contract asks to handle; anything else is treated as
// "the service could not do it" (stt_unavailable).
export const STT_ERRORS = ["live_stt_disabled", "unauthorized", "rate_limited", "start_required", "bad_message", "stt_unavailable", "duplicate"] as const;
export type SttErrorCode = (typeof STT_ERRORS)[number];
export const isSttErrorCode = (v: string): v is SttErrorCode => (STT_ERRORS as readonly string[]).includes(v);

export type SttMessage =
  | { type: "ready"; sessionId: string; variant: SttVariant | null }
  | { type: "partial"; seq: number; text: string; stable: string }
  | { type: "final"; text: string; complete: boolean; audioMs: number }
  | { type: "closed"; reason: string }
  | { type: "error"; code: SttErrorCode; fatal: boolean; retryAfter: number }
  | { type: "pong" };

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function parseSttMessage(raw: unknown): SttMessage | null {
  let o: Record<string, unknown>;
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!v || typeof v !== "object") return null;
    o = v as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (o.type) {
    case "ready":
      return { type: "ready", sessionId: str(o.session_id), variant: isSttVariant(o.variant) ? o.variant : null };
    case "partial": {
      const text = str(o.text);
      const stable = str(o.stable_text);
      // stable_text is a prefix of text by contract; if a frame ever breaks
      // that, nothing is drawn as "settled" rather than drawing it twice.
      return { type: "partial", seq: num(o.seq), text, stable: text.startsWith(stable) ? stable : "" };
    }
    case "final":
      return { type: "final", text: str(o.text), complete: o.complete !== false, audioMs: num(o.audio_ms) };
    case "closed":
      return { type: "closed", reason: str(o.reason) };
    case "error": {
      const c = str(o.code);
      const code = isSttErrorCode(c) ? c : "stt_unavailable";
      return { type: "error", code, fatal: o.fatal !== false, retryAfter: Math.max(0, num(o.retry_after)) };
    }
    case "pong":
      return { type: "pong" };
    default:
      return null;
  }
}

// What the field shows mid-dictation: the typed text and the settled words in
// normal colour (`settled`), the words that may still change in gray (`live`).
// `value` is the two together — exactly the field's text.
export function dictationView(prefix: string, text: string, stable: string): { value: string; settled: string; live: string } {
  const lead = text.length - text.trimStart().length;
  const spoken = text.slice(lead).trimEnd();
  if (!spoken) return { value: prefix, settled: prefix, live: "" };
  const head = prefix && !/\s$/.test(prefix) ? `${prefix} ` : prefix;
  const st = stable.length > lead ? stable.slice(lead) : "";
  const fixed = st && spoken.startsWith(st) ? st : st && st.trimEnd() && spoken.startsWith(st.trimEnd()) ? st.trimEnd() : "";
  return { value: head + spoken, settled: head + fixed, live: spoken.slice(fixed.length) };
}
