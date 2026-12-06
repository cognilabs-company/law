// Unified AI feedback (part 2 contract 2026-12-03 §2). Every AI response
// that can be rated carries `ai_result_id` and a `feedback` hint
// { feature_key, result_id, ask }; the rating UI shows only when the hint
// says ask. A rating is 👍 or 👎, a reason code, an optional comment; sending
// again for the same result updates it. Guests add their client id and the
// guest token. The owner gets each rating on Telegram — never the chat text.
import { asArr, asDict, asStr, http, type Dict } from "@/lib/http";
import { getClientId, getToken } from "@/lib/client";

export type FeedbackHint = { featureKey: string; resultId: string; ask: boolean };
export type Verdict = "up" | "down";
export const REASONS: Readonly<Record<Verdict, readonly string[]>> = {
  up: ["helpful", "accurate", "saved_time", "other"],
  down: ["wrong_info", "incomplete", "unclear", "irrelevant", "too_slow", "unsafe", "other"],
};
export const COMMENT_MAX = 1000;

/** The hint of one AI response: its `feedback` object, else null. */
export function feedbackHintOf(v: unknown): FeedbackHint | null {
  const d = asDict(v);
  const f = asDict(d.feedback);
  if (!Object.keys(f).length) return null;
  const featureKey = asStr(f.feature_key);
  const resultId = asStr(f.result_id ?? d.ai_result_id);
  if (!featureKey || !resultId) return null;
  return { featureKey, resultId, ask: f.ask === true };
}

// ── Guest token ──────────────────────────────────────────────────
// A guest proves the result is theirs with X-Guest-Token. The contract does
// not say where the token comes from; any guest_token an AI answer carries
// is kept for this browser and sent with the rating.
const GUEST_KEY = "lexgo_ai_guest_token";
export function rememberGuestToken(v: unknown): void {
  const d = asDict(v);
  const tok = asStr(d.guest_token ?? asDict(d.guest).token ?? asDict(d.limit_status).guest_token);
  if (!tok || typeof window === "undefined") return;
  try {
    localStorage.setItem(GUEST_KEY, tok);
  } catch {
    /* storage blocked: the rating goes without it */
  }
}
function guestToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(GUEST_KEY) || "";
  } catch {
    return "";
  }
}
function guestPart(): { body: Dict; headers: Record<string, string> } {
  if (getToken()) return { body: {}, headers: {} };
  const tok = guestToken();
  return { body: { client_id: getClientId() }, headers: tok ? { "X-Guest-Token": tok } : {} };
}

// ── Meta ─────────────────────────────────────────────────────────
export type FeedbackMeta = { reasons: Record<Verdict, { code: string; label: string }[]>; features: Record<string, string>; commentMax: number };
const reasonList = (v: unknown) =>
  asArr(v)
    .map((x) => (typeof x === "string" ? { code: x, label: "" } : { code: asStr(asDict(x).code ?? asDict(x).key), label: asStr(asDict(x).label ?? asDict(x).title) }))
    .filter((r) => r.code);
export function feedbackMetaOf(raw: unknown): FeedbackMeta {
  const d = asDict(raw);
  const r = asDict(d.reasons ?? d.reason_codes ?? d.reasons_by_verdict);
  const byVerdict = (v: Verdict) => {
    let list = reasonList(r[v]);
    if (!list.length) for (const x of asArr(d.verdicts)) if (asStr(asDict(x).verdict ?? asDict(x).key) === v) list = reasonList(asDict(x).reasons ?? asDict(x).reason_codes);
    return list.length ? list : REASONS[v].map((code) => ({ code, label: "" }));
  };
  const features: Record<string, string> = {};
  const fs = d.features ?? d.feature_labels;
  if (Array.isArray(fs)) for (const x of fs) features[asStr(asDict(x).key)] = asStr(asDict(x).label);
  else for (const [k, v] of Object.entries(asDict(fs))) features[k] = typeof v === "string" ? v : asStr(asDict(v).label);
  const max = Number(d.comment_max_length ?? d.comment_max);
  return { reasons: { up: byVerdict("up"), down: byVerdict("down") }, features, commentMax: Number.isFinite(max) && max > 0 ? Math.min(max, COMMENT_MAX) : COMMENT_MAX };
}
let metaOnce: Promise<FeedbackMeta> | null = null;
export function getFeedbackMeta(): Promise<FeedbackMeta> {
  if (!metaOnce) {
    metaOnce = http("/api/ai/feedback/meta")
      .then(feedbackMetaOf)
      .catch(() => {
        metaOnce = null;
        return feedbackMetaOf({});
      });
  }
  return metaOnce;
}

// ── Ratings ──────────────────────────────────────────────────────
export type Rating = { verdict: Verdict | null; reasonCode: string; comment: string; ask: boolean };
const verdictOf = (v: unknown): Verdict | null => (v === "up" || v === "down" ? v : null);
export function ratingOf(raw: unknown): Rating {
  const d = asDict(raw);
  const r = asDict(d.rating ?? d.feedback ?? d);
  return { verdict: verdictOf(r.verdict), reasonCode: asStr(r.reason_code), comment: asStr(r.comment), ask: d.ask === true };
}
const enc = encodeURIComponent;
export async function getMyRating(hint: Pick<FeedbackHint, "featureKey" | "resultId">, signal?: AbortSignal): Promise<Rating> {
  const g = guestPart();
  const q = g.body.client_id ? `?client_id=${enc(String(g.body.client_id))}` : "";
  return ratingOf(await http(`/api/ai/feedback/results/${enc(hint.featureKey)}/${enc(hint.resultId)}${q}`, { signal, headers: g.headers }));
}
export function ratingBody(hint: Pick<FeedbackHint, "featureKey" | "resultId">, input: { verdict: Verdict; reasonCode: string; comment?: string }): Dict {
  const comment = (input.comment ?? "").trim().slice(0, COMMENT_MAX);
  return { feature_key: hint.featureKey, result_id: hint.resultId, verdict: input.verdict, reason_code: input.reasonCode, ...(comment ? { comment } : {}) };
}
export async function sendRating(hint: Pick<FeedbackHint, "featureKey" | "resultId">, input: { verdict: Verdict; reasonCode: string; comment?: string }): Promise<Rating> {
  const g = guestPart();
  const raw = await http("/api/ai/feedback/results", { method: "POST", body: JSON.stringify({ ...ratingBody(hint, input), ...g.body }), headers: g.headers });
  const got = ratingOf(raw);
  return got.verdict ? got : { verdict: input.verdict, reasonCode: input.reasonCode, comment: (input.comment ?? "").trim(), ask: false };
}
