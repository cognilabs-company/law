// Pure helpers for the lawyer AI screens: placeholder highlighting, the
// intake answer inputs and the transcript's optimistic versioning.

// ── {{placeholders}} ────────────────────────────────────────────────
export type TextPart = { text: string; placeholder?: string };
const PH = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

// The text cut into plain runs and unresolved {{placeholders}}, in order.
export function splitPlaceholders(text: string): TextPart[] {
  const out: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(PH)) {
    const i = m.index ?? 0;
    if (i > at) out.push({ text: text.slice(at, i) });
    out.push({ text: m[0], placeholder: m[1] });
    at = i + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

// The distinct placeholder names still in the text, in order of appearance.
export function unresolvedPlaceholders(text: string): string[] {
  const seen: string[] = [];
  for (const m of text.matchAll(PH)) if (!seen.includes(m[1])) seen.push(m[1]);
  return seen;
}

// Where the first {{name}} sits, to select it in the composer ([-1,-1] when gone).
export function placeholderRange(text: string, name: string): [number, number] {
  for (const m of text.matchAll(PH)) {
    if (m[1] === name) {
      const i = m.index ?? 0;
      return [i, i + m[0].length];
    }
  }
  return [-1, -1];
}

// Placeholders an own template may not use: only options.variables are allowed.
export function unknownVariables(body: string, allowed: readonly string[]): string[] {
  const ok = new Set(allowed);
  return unresolvedPlaceholders(body).filter((v) => !ok.has(v));
}

// ── Intake answer inputs ────────────────────────────────────────────
export type AnswerInput = "text" | "date" | "number" | "yesno" | "choice" | "document";

// answer_type → the input the question is asked with. Unknown types fall
// back to free text; a type with choices but no known name is a choice.
export function answerInputOf(answerType: string, choices: readonly string[] = []): AnswerInput {
  const t = answerType.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (t === "date" || t === "datetime") return "date";
  if (t === "number" || t === "integer" || t === "money" || t === "amount") return "number";
  if (t === "yes_no" || t === "yesno" || t === "boolean" || t === "bool") return "yesno";
  if (t === "choice" || t === "single_choice" || t === "multiple_choice" || t === "select") return choices.length ? "choice" : "text";
  if (t === "document" || t === "file") return "document";
  if (t === "text" || t === "long_text" || t === "string" || !t) return "text";
  return choices.length ? "choice" : "text";
}

// Whether a typed answer may be sent for this input.
export function answerValid(kind: AnswerInput, value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (kind === "number") return /^-?\d+([.,]\d+)?$/.test(v.replace(/\s/g, ""));
  if (kind === "yesno") return v === "yes" || v === "no" || v === "unknown";
  return true;
}

// The answer as sent: numbers without spaces and with a dot.
export function answerWire(kind: AnswerInput, value: string): string {
  const v = value.trim();
  if (kind === "number") return v.replace(/\s/g, "").replace(",", ".");
  return v;
}

// ── Transcript versions ─────────────────────────────────────────────
// The editor keeps the version it was loaded from; a save sends it as
// expected_version and a 409 means someone saved a newer one meanwhile.
export type TranscriptDraft = { base: number; serverText: string; text: string };

export const draftOf = (text: string, version: number): TranscriptDraft => ({ base: version, serverText: text, text });
export const draftDirty = (d: TranscriptDraft): boolean => d.text !== d.serverText;
export const draftEdit = (d: TranscriptDraft, text: string): TranscriptDraft => ({ ...d, text });
// The server took the save: the saved text is the new base.
export const draftSaved = (d: TranscriptDraft, version: number, text?: string): TranscriptDraft => ({ base: version, serverText: text ?? d.text, text: text ?? d.text });
// Reloaded after a conflict: the server's text wins, the lawyer's edit is
// returned so the screen can offer to copy it.
export function draftReload(d: TranscriptDraft, text: string, version: number): { draft: TranscriptDraft; lost: string } {
  return { draft: draftOf(text, version), lost: draftDirty(d) ? d.text : "" };
}
