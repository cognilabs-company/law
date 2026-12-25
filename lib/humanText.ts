import { currentLocale, type Locale } from "./apiMessage";

// UI law: no screen ever shows a machine value — a backend code
// ("caller_cancelled", "open_pool"), a JSON blob, an "[object Object]" or a
// record id. Every place that prints a value the backend sent, after its own
// translation lookup missed, goes through humanText(): a value that is already
// words passes through, anything machine-like becomes a plain, translated
// "other …" text. The raw value stays in the data and in the logs.

export type HumanKind = "status" | "reason" | "type" | "generic";

const FALLBACK: Record<Locale, Record<HumanKind, string>> = {
  uz: { status: "Boshqa holat", reason: "Boshqa sabab", type: "Boshqa", generic: "Boshqa" },
  ru: { status: "Другой статус", reason: "Другая причина", type: "Другое", generic: "Другое" },
  en: { status: "Other status", reason: "Other reason", type: "Other", generic: "Other" },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JSONISH = /^\s*(\{[\s\S]*\}|\[[\s\S]*\])\s*$/;
// Tokens joined by "_", "." or ":" ("caller_cancelled", "seller.not_found"),
// all-lower-case kebab ("meeting-active"), camelCase ("callStatus") and a
// lone lower-case ASCII word ("pending", "missed"). "Anna-Maria" or
// "Toshkent" are words.
const JOINED = /^[A-Za-z][A-Za-z0-9]*([_.:][A-Za-z0-9]+)+$/;
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/;
const CAMEL = /^[a-z]+[A-Z][A-Za-z0-9]*$/;
const LOWER_WORD = /^[a-z][a-z0-9]*$/;

function obviousMachine(t: string): boolean {
  if (t === "[object Object]" || t === "undefined" || t === "null" || t === "NaN") return true;
  return UUID.test(t) || JSONISH.test(t);
}

/**
 * True for a value no person should read where a code is expected (a status,
 * a type, a reason key): a code, JSON, an id — a lone lower-case word too.
 */
export function isMachineText(value: string): boolean {
  const t = value.trim();
  if (!t) return false;
  if (obviousMachine(t)) return true;
  if (/\s/.test(t)) return false;
  return JOINED.test(t) || KEBAB.test(t) || CAMEL.test(t) || LOWER_WORD.test(t);
}

/**
 * Free text a person or the backend wrote (a result summary, a note, a typed
 * reason): kept as written, a single word included; only what can only be a
 * machine value — JSON, an id, a joined code like "caller_cancelled" — is
 * replaced.
 */
export function freeText(value: unknown, kind: HumanKind = "generic", locale?: Locale): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return fallbackText(kind, locale);
  const s = String(value).trim();
  if (!s) return "";
  return obviousMachine(s) || (!/\s/.test(s) && JOINED.test(s)) ? fallbackText(kind, locale) : s;
}

/** The translated "other …" text shown instead of an unknown code. */
export function fallbackText(kind: HumanKind = "generic", locale: Locale = currentLocale()): string {
  return (FALLBACK[locale] ?? FALLBACK.uz)[kind];
}

/**
 * What to show for a value the backend sent: the value itself when it is
 * already words, else a translated "other …". Empty in → empty out, so
 * callers can keep their own "—" placeholders.
 */
export function humanText(value: unknown, kind: HumanKind = "generic", locale?: Locale): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return fallbackText(kind, locale);
  const s = String(value).trim();
  if (!s) return "";
  return isMachineText(s) ? fallbackText(kind, locale) : s;
}

type Translator = { (key: string): string; has(key: string): boolean };

/**
 * One lookup for a code: `${prefix}.${code}` (then its lower-case form) in
 * the given translations, else humanText(code). The single helper for
 * status / reason / type codes on any screen.
 */
export function codeLabel(t: Translator, prefix: string, code: unknown, kind: HumanKind = "generic"): string {
  const v = typeof code === "string" ? code.trim() : "";
  if (!v) return humanText(code, kind);
  const key = prefix ? `${prefix}.${v}` : v;
  if (t.has(key)) return t(key);
  const low = v.toLowerCase();
  const lowKey = prefix ? `${prefix}.${low}` : low;
  if (low !== v && t.has(lowKey)) return t(lowKey);
  return humanText(v, kind);
}
