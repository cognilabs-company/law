// HTTP side of the global agent (sections B, C, D): the availability probe,
// the UI contract, POST /agent/chat (JSON, or Server-Sent Events when the
// server streams), GET /agent/runs/{id} and POST /agent/ui/results. The
// normalizers are pure and read the server's shapes defensively.
import { ApiError, asArr, asDict, asNum, asStr, http, httpStream, isRouteMissing, type Dict } from "@/lib/http";
import { splitSse } from "@/lib/services/aiStream";
import { normVoiceInfo, type VoiceInfo } from "@/lib/services/lawyerAgent";
import type {
  AgentCard,
  AgentChatBody,
  AgentFollowup,
  AgentRender,
  AgentReply,
  AgentResults,
  AgentSuggestion,
  AgentUiContract,
  TourStep,
  UiMode,
  UiResultCode,
} from "./types";

// ── Errors (section D, "Errors") ──────────────────────────────────────────
export type AgentErrorKind = "hidden" | "ui_disabled" | "kill_switch" | "daily_limit" | "invalid" | "offline" | "other";

export function agentErrorKind(e: unknown): AgentErrorKind {
  if (!(e instanceof ApiError)) return "other";
  const code = e.code ?? "";
  if (code === "agent_ui_disabled") return "ui_disabled";
  if (code === "agent_kill_switch" || code === "kill_switch" || (e.status === 503 && /^agent_/.test(code))) return "kill_switch";
  if (code === "agent_daily_token_limit" || e.status === 429) return "daily_limit";
  if (code === "agent_not_in_pilot" || isRouteMissing(e)) return "hidden";
  if ((e.status === 404 || e.status === 403) && (/^agent_/.test(code) || /_disabled$/.test(code))) return "hidden";
  if (e.status === 422) return "invalid";
  if (e.status === 0) return "offline";
  return "other";
}

// ── Probe (section B) ─────────────────────────────────────────────────────
export type AgentProbe = { available: boolean; voice: VoiceInfo | null };

// GET /agent/voice/info answers 200 only when the agent is on for this user.
export async function probeAgent(signal?: AbortSignal): Promise<AgentProbe> {
  try {
    const raw = await http("/agent/voice/info", { signal });
    const info = normVoiceInfo(raw);
    return { available: true, voice: info.enabled ? info : null };
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) throw e;
    return { available: false, voice: null };
  }
}

export function normContract(v: unknown): AgentUiContract {
  const d = asDict(v);
  const keys = (x: unknown): string[] => {
    if (Array.isArray(x)) return x.map((s) => (typeof s === "string" ? s : asStr(asDict(s).key ?? asDict(s).screen))).filter(Boolean);
    if (x && typeof x === "object") return Object.keys(x as Dict);
    return [];
  };
  const limits = asDict(d.limits);
  return {
    version: asStr(d.version),
    screens: keys(d.screens),
    actionTypes: keys(d.action_types),
    features: keys(d.features),
    maxFilters: asNum(limits.max_filters ?? limits.filters ?? limits.ui_context_filters, 16) || 16,
  };
}

// Cached per page load (section B: "Cache it per app launch").
let contractP: Promise<AgentUiContract | null> | null = null;
export function agentContract(): Promise<AgentUiContract | null> {
  if (!contractP) {
    contractP = http("/agent/ui/contract")
      .then(normContract)
      .catch(() => {
        contractP = null;
        return null;
      });
  }
  return contractP;
}
export function resetAgentContract(): void {
  contractP = null;
}

// ── Normalizers ───────────────────────────────────────────────────────────
const s = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const first = (...vals: unknown[]) => {
  for (const v of vals) {
    const x = s(v).trim();
    if (x) return x;
  }
  return "";
};

// A localized text: a plain string, or {uz, ru, en}.
export function localText(v: unknown, locale: string): string {
  if (typeof v === "string") return v;
  const d = asDict(v);
  return first(d[locale], d.uz, d.ru, d.en, d.text);
}

const CARD_KINDS = new Set(["file", "order", "client", "task"]);

export function normCard(v: unknown): AgentCard | null {
  const outer = asDict(v);
  if (!Object.keys(outer).length) return null;
  let kind = first(outer.type, outer.kind, outer.card_type, outer.entity).toLowerCase();
  // {type: "file", file: {...}} or {type: "file", data: {...}}
  const inner = asDict(outer[kind] ?? outer.data ?? outer.item ?? outer.card);
  const d: Dict = Object.keys(inner).length ? { ...outer, ...inner } : outer;
  if (!CARD_KINDS.has(kind)) {
    if (d.folder_id != null || d.mime != null || d.folder_path != null) kind = "file";
    else if (d.payment_status != null) kind = "order";
    else if (d.active_orders != null) kind = "client";
    else if (d.due_at != null || d.priority != null) kind = "task";
  }
  const id = first(d.id, d[`${kind}_id`]);
  switch (kind) {
    case "file":
      return {
        kind: "file",
        id,
        name: first(d.name, d.file_name, d.title),
        clientId: first(d.client_id),
        clientName: first(d.client_name),
        folderId: first(d.folder_id),
        folderPath: first(d.folder_path),
        modifiedAt: first(d.modified_at, d.updated_at, d.created_at),
        size: n(d.size) ?? 0,
        mime: first(d.mime, d.mime_type),
        snippet: first(d.snippet),
      };
    case "order":
      return { kind: "order", id, title: first(d.title, d.service_title, d.work_id), status: first(d.status).toLowerCase(), paymentStatus: first(d.payment_status).toLowerCase(), createdAt: first(d.created_at), amount: n(d.amount ?? d.price) };
    case "client":
      return { kind: "client", id, name: first(d.name, d.title), activeOrders: n(d.active_orders), lastActivity: first(d.last_activity, d.last_activity_at) };
    case "task":
      return { kind: "task", id, title: first(d.title, d.name), dueAt: first(d.due_at, d.due_date), status: first(d.status).toLowerCase(), priority: first(d.priority).toLowerCase() };
    default: {
      const title = first(d.title, d.name, d.label, d.text);
      if (!title) return null;
      return { kind: "other", type: kind, id, title, subtitle: first(d.subtitle, d.description, d.location, d.status), at: first(d.starts_at, d.at, d.due_at, d.created_at) };
    }
  }
}

export function normCards(v: unknown): AgentCard[] {
  return asArr(v)
    .map(normCard)
    .filter((c): c is AgentCard => Boolean(c))
    .slice(0, 50);
}

function normFields(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(v)) {
    for (const x of v) {
      const d = asDict(x);
      const k = first(d.ai_id, d.target, d.field, d.name, d.key);
      const val = s(d.value);
      if (k) out[k] = val;
    }
    return out;
  }
  for (const [k, val] of Object.entries(asDict(v))) {
    const x = typeof val === "string" ? val : typeof val === "number" || typeof val === "boolean" ? String(val) : "";
    if (k) out[k] = x;
  }
  return out;
}

function normParams(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(asDict(v))) {
    const x = s(val);
    if (x) out[k] = x;
  }
  return out;
}

export function normSteps(v: unknown, locale: string): TourStep[] {
  return asArr(v)
    .map((x) => {
      const d = asDict(x);
      return { screen: first(d.screen, d.route_key), target: first(d.target, d.ai_id, d.target_id), text: localText(d.text ?? d.caption ?? d.title, locale) };
    })
    .filter((st) => st.target || st.text)
    .slice(0, 20);
}

export function normRender(v: unknown, i: number, locale: string): AgentRender | null {
  const d = asDict(v);
  const type = first(d.type, d.command_type, d.kind, d.command).toLowerCase();
  if (!type) return null;
  const id = first(d.id, d.command_id) || `r${i + 1}`;
  const payload = asDict(d.payload);
  const params = normParams(d.params ?? payload.params);
  return {
    key: first(d.action_id, d.canonical_id, d.ui_action_id) || id,
    id,
    type,
    href: first(d.href, d.route, d.path, d.url),
    screen: first(d.screen, d.route_key),
    params,
    target: first(d.target, d.target_id, d.ai_id, d.target_ai_id, d.element),
    modal: first(d.modal, d.modal_id),
    form: first(d.form, d.form_id, payload.form),
    text: localText(d.text ?? d.message ?? d.caption ?? d.title ?? d.label, locale),
    action: first(d.action, d.action_type).toLowerCase(),
    fields: normFields(d.fields ?? d.values ?? payload.fields),
    steps: normSteps(d.steps ?? payload.steps, locale),
    items: normCards(d.items ?? d.results ?? payload.items),
    durationMs: n(d.duration_ms ?? d.duration) ?? 0,
    requiresConfirmation: d.requires_confirmation !== false,
  };
}

export function normRenders(v: unknown, locale: string): AgentRender[] {
  const out: AgentRender[] = [];
  asArr(v).forEach((x, i) => {
    const r = normRender(x, i, locale);
    if (r) out.push(r);
  });
  return out.slice(0, 20);
}

export function normSuggestions(v: unknown): AgentSuggestion[] {
  return asArr(v)
    .map((x) => {
      if (typeof x === "string") return { label: x, message: x, type: "" };
      const d = asDict(x);
      const label = first(d.label, d.title, d.text, d.message);
      return { label, message: first(d.message, d.query, d.text, d.label), type: first(d.type).toLowerCase() };
    })
    .filter((x) => x.label && x.message)
    .slice(0, 6);
}

function approvalIdsOf(d: Dict): string[] {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    const x = s(v).trim();
    if (x) ids.add(x);
  };
  add(d.approval_id);
  add(asDict(d.approval).id);
  for (const a of asArr(d.approvals ?? d.pending_approvals)) add(typeof a === "string" ? a : asDict(a).id ?? asDict(a).approval_id);
  return [...ids].slice(0, 5);
}

export function normReply(v: unknown, locale: string): AgentReply {
  const d = asDict(v);
  const render = asDict(d.ui_render);
  const actions = normRenders(d.ui_actions, locale);
  const web = normRenders(render.web, locale);
  const mode = first(d.ui_mode).toLowerCase();
  const results: AgentResults[] = [];
  for (const a of [...actions, ...web]) {
    if (a.type !== "show_results" || !a.items.length || results.some((r) => r.id === a.key)) continue;
    results.push({ id: a.key, title: a.text, items: a.items });
  }
  const suggestions = normSuggestions(d.suggestions);
  // A confirm_ui action is the same offer as a suggestion button.
  for (const a of actions) {
    if (a.type !== "confirm_ui") continue;
    const message = a.params.message || a.text;
    if (message && !suggestions.some((x) => x.message === message)) suggestions.push({ label: a.text || message, message, type: "confirm_ui" });
  }
  return {
    runId: first(d.run_id, d.id),
    status: first(d.status).toLowerCase(),
    reply: first(d.reply, d.answer, d.text, d.message),
    mode: (mode === "screen" || mode === "chat" || mode === "ask" ? mode : "") as UiMode,
    uiStatus: first(d.ui_status) || (web.length || actions.length ? "ok" : ""),
    actions,
    web,
    cards: normCards(d.cards),
    results,
    suggestions,
    approvalIds: approvalIdsOf(d),
  };
}

export function normFollowup(v: unknown): AgentFollowup | null {
  const d = asDict(asDict(v).followup);
  const text = first(d.text, d.message);
  const cards = normCards(d.cards);
  return text || cards.length ? { text, cards } : null;
}

// ── Chat (sections C, D) ──────────────────────────────────────────────────
export type ChatOpts = { signal?: AbortSignal; locale: string; onRun?: (runId: string) => void; onProgress?: (label: string) => void };

// Reads a text/event-stream answer: `run`, progress steps, then `end` with
// every field of the JSON answer (or `error`).
export async function readAgentSse(body: ReadableStream<Uint8Array>, opts: ChatOpts): Promise<AgentReply> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let runId = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      const { frames, rest } = splitSse(done ? `${buf}\n\n` : buf);
      buf = rest;
      for (const f of frames) {
        let data: Dict = {};
        try {
          data = asDict(JSON.parse(f.data));
        } catch {
          data = { text: f.data };
        }
        const ev = (f.event === "message" ? s(data.event ?? data.type) : f.event).toLowerCase();
        if (ev === "run") {
          runId = first(data.run_id, data.id);
          if (runId) opts.onRun?.(runId);
        } else if (ev === "end" || ev === "done" || ev === "final") {
          const out = normReply(asDict(data.response ?? data.result ?? data), opts.locale);
          if (!out.runId) out.runId = runId;
          return out;
        } else if (ev === "error") {
          const code = first(data.code, asDict(data.detail).code) || "agent_stream_error";
          throw new ApiError(n(data.status) ?? 500, first(data.message, data.detail) || code, undefined, { code, data: { detail: { code } } });
        } else {
          const label = first(data.label, data.title, data.step, data.text, data.message);
          if (label) opts.onProgress?.(label);
        }
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  throw new ApiError(0, "network_error", undefined, { code: "stream_ended" });
}

export async function agentChat(body: AgentChatBody, opts: ChatOpts): Promise<AgentReply> {
  const res = await httpStream("/agent/chat", { method: "POST", body: JSON.stringify(body), signal: opts.signal, headers: { "Content-Type": "application/json" } });
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("text/event-stream") && res.body && typeof TextDecoder !== "undefined") return readAgentSse(res.body, opts);
  let text = "";
  try {
    text = await res.text();
  } catch {
    if (opts.signal?.aborted) throw new ApiError(0, "aborted");
    throw new ApiError(0, "network_error");
  }
  return normReply(text ? JSON.parse(text) : {}, opts.locale);
}

export async function agentRun(runId: string, locale: string, signal?: AbortSignal): Promise<AgentReply> {
  return normReply(await http(`/agent/runs/${encodeURIComponent(runId)}`, { signal }), locale);
}

// Only failures are reported (section D); the answer to one carries the
// follow-up note for the chat. An unknown run/action answers 404.
export async function agentUiResult(r: { runId: string; actionId: string; status: "ok" | "failed"; code?: UiResultCode; locale: string }): Promise<AgentFollowup | null> {
  const body: Dict = { run_id: r.runId, action_id: r.actionId, status: r.status, locale: r.locale };
  if (r.code) body.code = r.code;
  try {
    return normFollowup(await http("/agent/ui/results", { method: "POST", body: JSON.stringify(body) }));
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 422)) return null;
    throw e;
  }
}
