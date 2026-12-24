// The GPU legal AI behind the client and lawyer copilots
// (TEZKOR_GPU_LEGAL_AI_WEB_2026_12_15.md, backend 905c331).
//
// POST /api/ai/assistant/stream answers with Server-Sent Events:
//   meta (route/provider; several possible, the last one counts) ·
//   research (public progress) · plan · sources (+ missing_facts) ·
//   references (more cards — merged, never replacing) · delta {text} ·
//   claim · done {response} · error {code, message, retryable}.
// Unknown events are ignored. A 200 is not completion: only `done` is.
//
// Nothing here logs a question, a frame or an answer.
import { ApiError, asArr, asDict, asStr, httpStream, type Dict } from "@/lib/http";
import { isLegalSourceItem, legalStateOf, normCopilotLegal, normMissingFacts, uncheckedMentions, type LegalState } from "@/lib/services/aiLegal";
import { readSse, type SseFrame } from "@/lib/sse";

export const LEGAL_DEPTHS = ["normal", "deep", "extended", "auto"] as const;
export type LegalDepth = (typeof LEGAL_DEPTHS)[number];
export const isLegalDepth = (v: unknown): v is LegalDepth => typeof v === "string" && (LEGAL_DEPTHS as readonly string[]).includes(v);

// The upstream budget is 300 s; the browser waits a little longer so the
// server's own timeout (an `error` frame) is what the person sees.
export const LEGAL_STREAM_TIMEOUT_MS = 330_000;

export type ResearchStatus = "started" | "completed" | "info" | "failed";
export type LegalSource = {
  n: number | null;
  key: string;
  act: string;
  article: string;
  title: string;
  url: string;
  snippet: string;
  web: boolean;
  // "in_force" or e.g. repealed/amended; "" when the server did not say.
  status: string;
  // The edition of the norm the answer read.
  version: string;
};
export type ResearchEvent = {
  id: string;
  seq: number;
  type: string;
  stage: string;
  status: ResearchStatus;
  elapsedMs: number | null;
  params: Record<string, number | string | boolean>;
  refs: LegalSource[];
};

export type LegalLive = {
  requestId: string;
  route: string;
  provider: string;
  events: ResearchEvent[];
  sources: LegalSource[];
  missingFacts: string[];
  planSteps: number;
  text: string;
  claims: string[];
  error: { code: string; message: string; retryable: boolean | null } | null;
  done: boolean;
};

export type LegalResearchSummary = {
  mode: string;
  durationMs: number | null;
  discovered: number | null;
  reviewed: number | null;
  cited: number | null;
  acts: number | null;
  additionalSearches: number | null;
  limitations: string[];
  timeline: ResearchEvent[];
};

export type LegalExtras = {
  route: string;
  model: string;
  research: LegalResearchSummary | null;
  // null: the backend did not say which sources the answer cites.
  citedSources: number[] | null;
  citedWeb: string[];
  sources: LegalSource[];
  missingFacts: string[];
  verification: { status: string; warnings: string[] } | null;
  // How the answer is labelled (handoff 2026-12-06 §12.4): checked against
  // its sources, partly checked, answered without sources, or nothing to say.
  state: LegalState;
  // Articles and citation numbers the check could not confirm.
  unchecked: string[];
  unsupportedClaims: number;
};

export const emptyLive = (requestId: string): LegalLive => ({
  requestId,
  route: "",
  provider: "",
  events: [],
  sources: [],
  missingFacts: [],
  planSteps: 0,
  text: "",
  claims: [],
  error: null,
  done: false,
});

// ── Normalisers ────────────────────────────────────────────────────────

// Only a plain web address is ever made a link; anything else (javascript:,
// data:, relative paths, credentials in the URL) is shown as text only.
export function safeUrl(v: unknown): string {
  const s = asStr(v).trim();
  if (!s || s.length > 2000 || /[\s<>"'`\\]/.test(s)) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (u.username || u.password) return "";
    return u.href;
  } catch {
    return "";
  }
}

const clip = (v: unknown, n: number) => asStr(v).replace(/\s+/g, " ").trim().slice(0, n);

const posInt = (v: unknown): number | null => {
  const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
};

const optNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

export function normLegalSource(v: unknown): LegalSource | null {
  const d = asDict(v);
  const n = posInt(d.n ?? d.number ?? d.index);
  // "Source card A" (handoff 2026-12-06 §12.2) names the same things
  // differently, and its title already is "document, article".
  const no = clip(d.article_number, 60);
  const whole = d.document_title !== undefined || d.article_number !== undefined ? clip(d.title, 300) : "";
  const act = whole || clip(d.act ?? d.act_title ?? d.document_title ?? d.document ?? d.law, 300);
  const article = whole ? "" : clip(d.article ?? d.article_no ?? d.section, 120) || (/^\d/.test(no) ? `${no}-modda` : no);
  const title = clip(whole ? d.article_title : (d.title ?? d.name ?? d.label ?? d.article_title), 300);
  const url = safeUrl(d.url ?? d.link ?? d.href);
  const snippet = clip(d.snippet ?? d.excerpt ?? d.quote ?? d.text, 2000);
  if (!act && !title && !article) return null;
  const id = clip(d.id ?? d.source_id ?? d.chunk_id, 120);
  const key = n !== null ? `n:${n}` : id ? `id:${id}` : `t:${act}|${article}|${title}`;
  const web = /^w\d+$/i.test(id) || asStr(d.type ?? d.kind).toLowerCase() === "web";
  return { n, key, act, article, title, url, snippet, web, status: clip(d.status_effective, 40).toLowerCase(), version: clip(d.version_date, 40) };
}

// A norm that may no longer apply (non-empty and not "in_force").
export const isOutOfForce = (s: LegalSource) => !!s.status && s.status !== "in_force";

// A card that is a legal source, not a system page the navigator named.
export const looksLegal = (v: unknown): boolean => {
  const d = asDict(v);
  return isLegalSourceItem(v) || posInt(d.n) !== null || !!asStr(d.act).trim() || !!asStr(d.article).trim();
};

// Later cards add to the inventory; a card seen again fills in what the
// first copy lacked, but never erases it.
export function mergeSources(into: LegalSource[], more: LegalSource[]): LegalSource[] {
  if (!more.length) return into;
  const out = into.slice();
  const at = new Map(out.map((s, i) => [s.key, i]));
  for (const s of more) {
    const i = at.get(s.key);
    if (i === undefined) {
      at.set(s.key, out.length);
      out.push(s);
    } else {
      const old = out[i];
      out[i] = {
        ...old,
        act: old.act || s.act,
        article: old.article || s.article,
        title: old.title || s.title,
        url: old.url || s.url,
        snippet: old.snippet || s.snippet,
        status: old.status || s.status,
        version: old.version || s.version,
      };
    }
  }
  return out;
}

const strList = (v: unknown, n = 12): string[] =>
  asArr(v)
    .map((x) => (typeof x === "string" ? clip(x, 300) : clip(asDict(x).message ?? asDict(x).text ?? asDict(x).title ?? asDict(x).label ?? asDict(x).fact, 300)))
    .filter(Boolean)
    .slice(0, n);

const STATUS = new Set<ResearchStatus>(["started", "completed", "info", "failed"]);

export function normResearchEvent(v: unknown): ResearchEvent | null {
  const d = asDict(v);
  const type = clip(d.type ?? d.key, 80);
  const key = clip(d.key ?? d.type, 80);
  if (!/^[a-z][a-z0-9_.-]*$/i.test(key || type)) return null;
  const seq = posInt(d.seq) ?? -1;
  const id = clip(d.id, 160) || (seq >= 0 ? `seq:${seq}` : "");
  const rawStatus = asStr(d.status).trim().toLowerCase() as ResearchStatus;
  const params: Record<string, number | string | boolean> = {};
  const refs: LegalSource[] = [];
  const p = asDict(d.params);
  for (const [k, x] of Object.entries(p)) {
    if (Object.keys(params).length >= 16) break;
    if (!/^[a-z][a-z0-9_]*$/i.test(k)) continue;
    if (typeof x === "number" && Number.isFinite(x)) params[k] = x;
    else if (typeof x === "boolean") params[k] = x;
    else if (typeof x === "string") params[k] = clip(x, 200);
  }
  for (const r of [...asArr(p.refs ?? p.sources ?? d.refs), ...(p.act || p.title ? [p] : [])]) {
    const s = normLegalSource(r);
    if (s) refs.push(s);
  }
  return {
    id,
    seq,
    type: key || type,
    stage: clip(d.stage, 40),
    status: STATUS.has(rawStatus) ? rawStatus : "info",
    elapsedMs: optNum(d.elapsed_ms),
    params,
    refs,
  };
}

export function normResearchSummary(v: unknown): LegalResearchSummary | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const d = asDict(v);
  return {
    mode: clip(d.mode, 30),
    durationMs: optNum(d.duration_ms),
    discovered: posInt(d.discovered),
    reviewed: posInt(d.reviewed),
    cited: posInt(d.cited),
    acts: posInt(d.acts),
    additionalSearches: posInt(d.additional_searches),
    limitations: strList(d.limitations),
    timeline: asArr(d.timeline)
      .map(normResearchEvent)
      .filter((e): e is ResearchEvent => !!e)
      .slice(0, 80),
  };
}

const UNSUPPORTED = /unsupported|unverified|not_supported|contradict|refuted|insufficient|weak|failed/i;

export function normLegalExtras(raw: unknown, live?: LegalLive | null): LegalExtras | null {
  const d = asDict(raw);
  const legalCards = asArr(d.sources).filter(looksLegal).map(normLegalSource).filter((s): s is LegalSource => !!s);
  const refCards = asArr(d.references).map(normLegalSource).filter((s): s is LegalSource => !!s);
  const meta = asDict(d.metadata);
  const route = asStr(d.route ?? meta.route).trim().toLowerCase() || live?.route || "";
  const research = normResearchSummary(d.research);
  const hasCited = Array.isArray(d.cited_sources);
  const v = d.verification;
  const vd = asDict(v);
  const verification =
    typeof v === "string" && v.trim()
      ? { status: clip(v, 40), warnings: [] }
      : v && typeof v === "object" && !Array.isArray(v)
        ? { status: clip(vd.status ?? vd.state, 40), warnings: strList(vd.warnings ?? vd.issues ?? vd.notes) }
        : null;
  const claims = live?.claims ?? [];
  const checked = normCopilotLegal({ ...d, route });
  const state = legalStateOf(checked);
  const facts = strList(d.missing_facts).length ? strList(d.missing_facts) : normMissingFacts(meta.missing_facts);
  const extras: LegalExtras = {
    route,
    model: clip(d.model, 80),
    research,
    citedSources: hasCited ? [...new Set(asArr(d.cited_sources).map(posInt).filter((n): n is number => n !== null))] : null,
    citedWeb: [...new Set(asArr(d.cited_web).map((x) => clip(x, 20)).filter((x) => /^[A-Za-z]{0,3}\d{1,4}$/.test(x)))],
    // An answer given without the legal sources never shows citation cards.
    sources: state === "sourceless" ? [] : mergeSources(mergeSources(live?.sources ?? [], legalCards), refCards),
    missingFacts: facts.length ? facts : (live?.missingFacts ?? []),
    verification: verification && (verification.status || verification.warnings.length) ? verification : null,
    state,
    unchecked: state === "warning" ? uncheckedMentions(checked?.verification ?? null) : [],
    unsupportedClaims: claims.filter((c) => UNSUPPORTED.test(c)).length,
  };
  const meaningful =
    !!extras.route || !!extras.research || extras.citedSources !== null || extras.citedWeb.length > 0 || extras.sources.length > 0 || !!extras.verification || extras.missingFacts.length > 0;
  return meaningful ? extras : null;
}

// ── Progress rows (what the panel lists) ─────────────────────────────

export type RowState = "run" | "ok" | "warn" | "fail" | "wait";
export type ResearchRow = { group: string; type: string; stage: string; state: RowState; elapsedMs: number | null; params: ResearchEvent["params"]; ref: LegalSource | null };

const PAIRED = /^(.*)\.(started|completed|failed|unavailable)$/;

function stateOf(e: ResearchEvent): RowState {
  if (e.type === "research.queued") return "wait";
  if (e.type === "research.failed") return "fail";
  if (/\.unavailable$|^research\.cancelled$|^evidence\.gap\.detected$/.test(e.type)) return "warn";
  // A failed optional step (web search, verification) is a limitation of
  // the answer, not a failure of it: the answer still comes.
  if (e.status === "failed") return "warn";
  if (e.type === "research.started") return "ok";
  if (e.status === "started") return "run";
  return "ok";
}

// One row per step: "search.started" then "search.completed" is one line
// that turns from running to done. Rows keep the order steps began in.
export function researchRows(events: ResearchEvent[]): ResearchRow[] {
  const rows: ResearchRow[] = [];
  const at = new Map<string, number>();
  for (const e of events) {
    const m = PAIRED.exec(e.type);
    const group = m ? m[1] : e.type;
    const i = at.get(group);
    const prev = i === undefined ? null : rows[i];
    const row: ResearchRow = {
      group,
      type: e.type,
      stage: e.stage,
      state: stateOf(e),
      elapsedMs: e.elapsedMs ?? prev?.elapsedMs ?? null,
      params: { ...(prev?.params ?? {}), ...e.params },
      ref: e.refs[0] ?? prev?.ref ?? null,
    };
    if (i === undefined) {
      at.set(group, rows.length);
      rows.push(row);
    } else rows[i] = row;
  }
  return rows;
}

export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// ── The stream, frame by frame ────────────────────────────────────────

export type LegalFrameResult = { live: LegalLive; done?: Dict; failed?: boolean };

const idOf = (d: Dict) => asStr(d.request_id ?? asDict(d.meta).request_id).trim();

// A pure step: the next live state for one frame. A frame that names another
// request is dropped (progress from two requests is never mixed); a research
// event already seen (same id, or same seq) is dropped too.
export function applyLegalFrame(live: LegalLive, f: SseFrame): LegalFrameResult {
  if (live.done) return { live };
  let data: unknown;
  try {
    data = f.data ? JSON.parse(f.data) : {};
  } catch {
    return { live };
  }
  const d = asDict(data);
  const other = idOf(d);
  if (other && live.requestId && other !== live.requestId) return { live };
  switch (f.event) {
    case "meta": {
      const route = asStr(d.route).trim().toLowerCase();
      const provider = asStr(d.provider ?? asDict(d.metadata).provider).trim();
      // The last meta counts: a switch to the direct route takes back the
      // sources shown so far.
      return { live: { ...live, route: route || live.route, provider: provider || live.provider, sources: route === "direct" ? [] : live.sources } };
    }
    case "research": {
      const ev = normResearchEvent(d.event ?? d);
      if (!ev) return { live };
      const dup = live.events.some((e) => (ev.id && e.id === ev.id) || (ev.seq >= 0 && e.seq === ev.seq));
      if (dup) return { live };
      const events = [...live.events, ev].sort((a, b) => (a.seq >= 0 && b.seq >= 0 ? a.seq - b.seq : 0)).slice(-120);
      return { live: { ...live, events, sources: ev.refs.length ? mergeSources(live.sources, ev.refs) : live.sources } };
    }
    case "plan": {
      const steps = asArr(d.steps ?? d.queries ?? d.plan ?? data).length;
      return { live: { ...live, planSteps: Math.max(live.planSteps, steps) } };
    }
    case "sources":
    case "references": {
      const list = Array.isArray(data) ? data : asArr(d.sources ?? d.references ?? d.items);
      const cards = list.map(normLegalSource).filter((s): s is LegalSource => !!s);
      const facts = strList(d.missing_facts);
      if (asStr(d.route).trim().toLowerCase() === "direct") return { live: { ...live, sources: [], missingFacts: facts.length ? facts : live.missingFacts } };
      return { live: { ...live, sources: mergeSources(live.sources, cards), missingFacts: facts.length ? facts : live.missingFacts } };
    }
    case "delta": {
      const text = typeof data === "string" ? data : asStr(d.text ?? d.delta);
      return text ? { live: { ...live, text: live.text + text } } : { live };
    }
    case "claim": {
      const status = clip(d.status ?? d.verdict ?? d.state, 40);
      return status ? { live: { ...live, claims: [...live.claims, status].slice(-200) } } : { live };
    }
    case "done": {
      const response = asDict(d.response ?? d);
      return { live: { ...live, done: true }, done: response };
    }
    case "error": {
      const e = asDict(d.error ?? d);
      return {
        live: {
          ...live,
          error: { code: clip(e.code ?? e.error_code, 80), message: clip(e.message ?? e.detail, 300), retryable: typeof e.retryable === "boolean" ? e.retryable : null },
        },
        failed: true,
      };
    }
    default:
      return { live };
  }
}

// ── The request ───────────────────────────────────────────────────────

// The stream ended without `done` or `error`, or an `error` frame arrived.
export class LegalStreamError extends Error {
  code: string;
  publicMessage: string;
  retryable: boolean | null;
  constructor(code: string, publicMessage = "", retryable: boolean | null = null) {
    super(code || "stream_interrupted");
    this.name = "LegalStreamError";
    this.code = code || "stream_interrupted";
    this.publicMessage = publicMessage;
    this.retryable = retryable;
  }
}

export type LegalStreamOutcome = { kind: "done"; response: Dict; live: LegalLive } | { kind: "json"; response: unknown; live: LegalLive };

// Posts the body to the stream endpoint and plays it into `onLive`. Resolves
// with the final response; throws ApiError for an HTTP failure (status 0
// "aborted" on cancel), LegalStreamError for a failed or cut-off stream.
export async function streamLegal(body: Dict, onLive: (live: LegalLive) => void, signal?: AbortSignal): Promise<LegalStreamOutcome> {
  const requestId = asStr(body.request_id);
  let live = emptyLive(requestId);
  const res = await httpStream("/api/ai/assistant/stream", { method: "POST", body: JSON.stringify(body), signal });
  const type = (res.headers.get("content-type") || "").toLowerCase();
  // An answer that came back as plain JSON (no streaming on this server).
  if (!type.includes("text/event-stream")) {
    let text = "";
    try {
      text = await res.text();
    } catch {
      throw new ApiError(0, signal?.aborted ? "aborted" : "network_error");
    }
    try {
      return { kind: "json", response: text ? JSON.parse(text) : null, live };
    } catch {
      throw new LegalStreamError("stream_invalid");
    }
  }
  if (!res.body) throw new LegalStreamError("stream_invalid");
  let done: Dict | null = null;
  let failed = false;
  try {
    await readSse(
      res.body,
      (f) => {
        const r = applyLegalFrame(live, f);
        if (r.live !== live) {
          live = r.live;
          onLive(live);
        }
        if (r.done) done = r.done;
        if (r.failed) failed = true;
        return !!(done || failed);
      },
      signal,
    );
  } catch (e) {
    if (signal?.aborted || (e instanceof DOMException && e.name === "AbortError")) throw new ApiError(0, "aborted");
    if (done) return { kind: "done", response: done, live };
    throw new LegalStreamError(failed ? (live.error?.code ?? "") : "stream_interrupted");
  }
  if (done) return { kind: "done", response: done, live };
  if (failed && live.error) throw new LegalStreamError(live.error.code, live.error.message, live.error.retryable);
  throw new LegalStreamError("stream_interrupted");
}
