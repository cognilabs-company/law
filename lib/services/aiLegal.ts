// The verification of a legal answer (handoff 2026-12-06 §12.3–§12.4): the
// labelling rules are applied by legalStateOf() so every surface reads them
// the same. The source cards themselves are read by legalResearch.ts.
import { asArr, asDict, asNum, asStr } from "@/lib/http";

export type LegalVerification = {
  // "grounded" | "warning" | "no_sources" | "" (absent).
  status: string;
  route: string;
  invalidCitations: number[];
  unresolved: string[];
  repealed: string[];
  unverified: string[];
};

// How an answer is labelled (§12.4).
//  verified  — rag route, verification grounded and metadata.grounded true
//  warning   — verification found problems (or grounded was not confirmed)
//  sourceless — answered without official sources: no citation chips at all
//  ""        — nothing to claim (no verification came); cards still shown
export type LegalState = "verified" | "warning" | "sourceless" | "";

export type CopilotLegal = {
  route: string;
  grounded: boolean | null;
  verification: LegalVerification | null;
  sourceless: boolean;
};

export function isLegalSourceItem(v: unknown): boolean {
  return asStr(asDict(v).type) === "legal_source";
}

const strList = (v: unknown) =>
  asArr(v)
    .map((x) => (typeof x === "number" ? String(x) : asStr(x)).trim())
    .filter(Boolean);

export function normLegalVerification(v: unknown): LegalVerification | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const d = asDict(v);
  return {
    status: asStr(d.status).trim().toLowerCase(),
    route: asStr(d.route),
    invalidCitations: asArr(d.invalid_citation_numbers)
      .map((x) => asNum(x, NaN))
      .filter((x) => Number.isFinite(x)),
    unresolved: strList(d.unresolved_article_mentions),
    repealed: strList(d.repealed_article_mentions),
    unverified: strList(d.unverified_article_mentions),
  };
}

// `missing_facts`: strings, or objects with a question/text (VERIFY in §3.5).
export function normMissingFacts(v: unknown): string[] {
  return asArr(v)
    .map((x) => (typeof x === "string" ? x : asStr(asDict(x).question ?? asDict(x).text ?? asDict(x).title)).trim())
    .filter(Boolean)
    .slice(0, 6);
}

// Reads the legal part of an AssistantResponse (POST /api/ai/assistant or
// the SSE `done.response`); null when the answer has nothing legal about it.
export function normCopilotLegal(raw: unknown): CopilotLegal | null {
  const d = asDict(raw);
  const meta = asDict(d.metadata);
  const cards = asArr(d.sources).some(isLegalSourceItem);
  const verification = normLegalVerification(d.verification);
  const route = asStr(d.route ?? meta.route);
  const sourceless = verification?.status === "no_sources" || meta.sourceless === true;
  if (!cards && !verification && !sourceless) return null;
  return {
    route,
    grounded: typeof meta.grounded === "boolean" ? meta.grounded : null,
    verification,
    sourceless,
  };
}

export function legalStateOf(l: CopilotLegal | null): LegalState {
  if (!l) return "";
  if (l.sourceless || l.verification?.status === "no_sources") return "sourceless";
  const st = l.verification?.status ?? "";
  if (l.route === "rag" && st === "grounded" && l.grounded !== false) return "verified";
  if (st === "warning" || st === "grounded") return "warning";
  // No verification at all: the cards are shown, nothing is claimed.
  return "";
}

// "Tekshirilmagan moddalar" for a warning: citation numbers that point at
// nothing, articles not found in the sources, repealed and unverified ones.
export function uncheckedMentions(v: LegalVerification | null): string[] {
  if (!v) return [];
  const out = [...v.invalidCitations.map((n) => `[${n}]`), ...v.unresolved, ...v.repealed, ...v.unverified];
  return [...new Set(out)].slice(0, 12);
}
