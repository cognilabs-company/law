// Legal sources and their verification on AI assistant answers
// (handoff 2026-12-06 §12.2–§12.4). On the legal route the assistant answers
// with "source card A" items and a `verification` object; the labelling rules
// of §12.4 are applied by legalStateOf() so every surface reads them the same.
import { asArr, asDict, asNum, asStr } from "@/lib/http";

export type LegalSource = {
  id: string;
  // Citation number: "[n]" in the answer text points here.
  n: number | null;
  title: string;
  // Only an http(s) address; "" means show the card as plain text.
  url: string;
  documentTitle: string;
  articleNumber: string;
  articleTitle: string;
  // "in_force" or e.g. repealed/amended; "" when unknown.
  statusEffective: string;
  versionDate: string;
  excerpt: string;
};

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
  sources: LegalSource[];
  verification: LegalVerification | null;
  missingFacts: string[];
  sourceless: boolean;
};

const safeUrl = (v: unknown) => {
  const s = asStr(v).trim();
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : "";
};

export function isLegalSourceItem(v: unknown): boolean {
  return asStr(asDict(v).type) === "legal_source";
}

export function normLegalSource(v: unknown): LegalSource {
  const d = asDict(v);
  const n = typeof d.n === "number" && Number.isFinite(d.n) ? d.n : asNum(d.n, NaN);
  const article = asStr(d.article_number);
  return {
    id: asStr(d.id),
    n: Number.isFinite(n) ? n : null,
    title: asStr(d.title).trim() || [asStr(d.document_title), article ? `${article}-modda` : ""].filter(Boolean).join(", ") || asStr(d.article_title) || "Manba",
    url: safeUrl(d.url),
    documentTitle: asStr(d.document_title),
    articleNumber: article,
    articleTitle: asStr(d.article_title),
    statusEffective: asStr(d.status_effective).trim().toLowerCase(),
    versionDate: asStr(d.version_date),
    excerpt: asStr(d.excerpt).trim(),
  };
}

// A norm that may no longer apply (§12.4: non-empty and not "in_force").
export const isOutOfForce = (s: LegalSource) => !!s.statusEffective && s.statusEffective !== "in_force";

// Merge cards by (id, n): `references` add to what `sources` gave.
export function mergeLegalSources(a: LegalSource[], b: LegalSource[]): LegalSource[] {
  const key = (s: LegalSource) => `${s.id}|${s.n ?? ""}`;
  const seen = new Set(a.map(key));
  const out = [...a];
  for (const s of b) {
    if (seen.has(key(s))) continue;
    seen.add(key(s));
    out.push(s);
  }
  return out;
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
  const sources = asArr(d.sources).filter(isLegalSourceItem).map(normLegalSource);
  const verification = normLegalVerification(d.verification);
  const route = asStr(d.route ?? meta.route);
  const sourceless = verification?.status === "no_sources" || meta.sourceless === true;
  if (!sources.length && !verification && !sourceless) return null;
  return {
    route,
    grounded: typeof meta.grounded === "boolean" ? meta.grounded : null,
    sources,
    verification,
    missingFacts: normMissingFacts(meta.missing_facts ?? d.missing_facts),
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
