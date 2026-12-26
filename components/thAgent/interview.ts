// TH AI Agent order interview (web guide 2026-12-21, backend ac799f3): pure
// helpers shared by the professional's inbox, review and case card, the
// client's interview and the in-app call. No React, no network here. The
// server stays the authority on every gate; unknown states are read-only.

export const INTERVIEW_STATES = ["unavailable", "requested", "refused", "pending", "active", "processing", "review", "human", "declined", "completed"] as const;
export type InterviewState = (typeof INTERVIEW_STATES)[number];
export const isInterviewState = (s: unknown): s is InterviewState => typeof s === "string" && (INTERVIEW_STATES as readonly string[]).includes(s);

export const APP_CALL_STATES = ["ringing", "joining", "connected", "human", "declined", "cancelled", "missed", "ended", "failed"] as const;
export type AppCallState = (typeof APP_CALL_STATES)[number];
const LIVE_CALL = new Set(["ringing", "joining", "connected", "human"]);
const TERMINAL_CALL = new Set(["declined", "cancelled", "missed", "ended", "failed"]);

// app_call times are Unix seconds; ring events may carry ISO strings.
export type AppCall = { id: string; state: string; expires_at?: number | string | null; retry_at?: number | string | null; joined?: boolean };
export type Media = { url: string; room: string; token: string; expires_at?: number | string };
// A line names its sender only by account: the client's own id, or the
// professional's for whatever the Agent wrote on their behalf.
export type InterviewLine = { sender_user_id?: string; text?: string; at?: string };

export type Interview = {
  order_id: string;
  state: string;
  revision: number;
  kind?: string;
  disclosure?: string;
  question?: string;
  last_reply?: string;
  answers?: { question: string; text: string; kind?: string; at?: string; source?: string }[];
  messages?: InterviewLine[];
  // professional-only review fields
  draft?: string;
  summary?: unknown;
  room_id?: string;
  strategy?: unknown;
  app_call?: AppCall | null;
};

// What the client's page may hold. The server already leaves the
// professional's fields out; should one ever arrive, it is dropped before it
// reaches the page's state.
export function clientView(iv: Interview): Interview {
  const seen = { ...iv };
  for (const k of ["strategy", "draft", "summary", "kind", "room_id", "client_question", "client_text"]) delete (seen as Record<string, unknown>)[k];
  return seen;
}

export type InboxItem = { order_id: string; revision: number; state: string; kind?: string; app_call?: AppCall | null };

export const PRO_ACTIONS = ["invite", "refuse", "call", "cancel_call", "takeover", "approve", "edit_send", "delegate", "reject", "finish"] as const;
export type ProAction = (typeof PRO_ACTIONS)[number];
export type ClientAction = "consent" | "reply" | "human" | "decline";
export type CallAction = "accept" | "decline" | "join" | "takeover" | "hangup";

export const EDIT_MAX = 2000;
export const ANSWER_MAX = 3000;
export const RING_SECONDS = 45;

// Seconds, milliseconds or ISO → epoch ms; 0 when absent or unreadable.
export function toMs(v: number | string | null | undefined): number {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? (v < 1e12 ? v * 1000 : v) : 0;
  if (/^\d+(\.\d+)?$/.test(v)) return toMs(Number(v));
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

export const callLive = (c?: AppCall | null) => !!c && LIVE_CALL.has(c.state);
export const callTerminal = (c?: AppCall | null) => !!c && TERMINAL_CALL.has(c.state);
export const callRinging = (c: AppCall | null | undefined, now = Date.now()) => !!c && c.state === "ringing" && (!toMs(c.expires_at) || toMs(c.expires_at) > now);
export const retryPending = (c: AppCall | null | undefined, now = Date.now()) => !!c && toMs(c.retry_at) > now;

// What the assigned professional may do now. Unknown states offer nothing.
export function proActions(iv: Pick<Interview, "state" | "answers" | "app_call"> | undefined, now = Date.now()): ProAction[] {
  if (!iv || !isInterviewState(iv.state)) return [];
  const call = iv.app_call;
  const calling = callLive(call) || retryPending(call, now);
  const out: ProAction[] = [];
  // In a live room the handoff goes through the room itself: taking the
  // interview over would cut the client's call off instead.
  const inTalk = call?.state === "joining" || call?.state === "connected";
  const over: ProAction[] = inTalk ? [] : ["takeover"];
  switch (iv.state) {
    case "requested":
      return ["invite", "refuse"];
    case "active":
      if (!calling) out.push("call");
      if (calling) out.push("cancel_call");
      if (iv.answers?.length) out.push("finish");
      out.push(...over);
      return out;
    case "pending":
    case "processing":
      if (calling) out.push("cancel_call");
      out.push(...over);
      return out;
    case "review":
      out.push("approve", "edit_send", "delegate", "reject");
      if (calling) out.push("cancel_call");
      out.push("takeover");
      return out;
    default:
      return [];
  }
}

// The client's buttons. While processing or under review no new automated
// answer is sent, but the handoff stays open.
export function clientActions(iv: Pick<Interview, "state"> | undefined): ClientAction[] {
  switch (iv?.state) {
    case "pending":
      return ["consent", "human", "decline"];
    case "active":
      return ["reply", "human", "decline"];
    case "processing":
    case "review":
      return ["human"];
    default:
      return [];
  }
}

// The professional's live-room buttons: only while the client's app call is
// live; an already connected professional never gets "join" again.
export function proCallActions(call: AppCall | null | undefined, connected: boolean): CallAction[] {
  if (!callLive(call)) return [];
  // Taken over already: only the person in the room can end it.
  if (call!.state === "human") return connected ? ["hangup"] : [];
  if (connected) return ["takeover", "hangup"];
  return call!.state === "ringing" ? [] : ["join", "takeover"];
}

// The optional scheduled retry, in Tashkent time: one minute to seven days
// ahead.
export function retryAtIso(local: string, now = Date.now()): { iso: string } | { error: "empty" | "range" } {
  if (!local) return { error: "empty" };
  const at = new Date(`${local.length === 16 ? `${local}:00` : local}+05:00`);
  const ms = at.getTime();
  if (Number.isNaN(ms)) return { error: "empty" };
  if (ms < now + 60_000 || ms > now + 7 * 86_400_000) return { error: "range" };
  return { iso: at.toISOString() };
}

// Inbox order: decisions first, then ringing calls, then conversations.
export function inboxRank(i: InboxItem, now = Date.now()): number {
  if (i.state === "review") return 0;
  if (i.state === "requested") return 1;
  if (callRinging(i.app_call, now) || callLive(i.app_call)) return 2;
  if (i.state === "active" || i.state === "processing" || i.state === "pending") return 3;
  if (i.state === "human") return 4;
  return 5;
}
export function rankInbox(items: InboxItem[], now = Date.now()): InboxItem[] {
  return items.map((i, n) => ({ i, n, r: inboxRank(i, now) })).sort((a, b) => a.r - b.r || a.n - b.n).map((x) => x.i);
}
export const needsMe = (i: InboxItem, now = Date.now()) => inboxRank(i, now) <= 2;

const lineText = (l: InterviewLine) => String(l.text ?? "").trim();

// The client's question behind a review: the answer that raised the legal
// point (the server files it as kind "legal"), otherwise their last answer.
export function originalQuestion(iv: Interview): string {
  const said = iv.answers ?? [];
  const legal = said.filter((a) => a.kind === "legal");
  return String((legal.length ? legal : said).at(-1)?.text ?? "").trim();
}

// Recent messages without the reply shown separately as last_reply and
// without the agent repeating itself, so the client never reads the same text
// twice. What the client said stays every time: a second "Yo'q" is a second
// answer.
// `client`: the line's sender is the client; both sides know only their own
// id, so each page says how to tell (never guessed when the id is missing).
export function recentLines(iv: Interview, client: (senderId: string) => boolean, max = 6): { text: string; mine: boolean }[] {
  const out: { text: string; mine: boolean }[] = [];
  const seen = new Set<string>();
  const last = (iv.last_reply || "").trim();
  if (last) seen.add(last);
  for (const l of iv.messages || []) {
    const text = lineText(l);
    const mine = !!l.sender_user_id && client(l.sender_user_id);
    if (!text || (!mine && seen.has(text))) continue;
    if (!mine) seen.add(text);
    out.push({ text, mine });
  }
  return out.slice(-max);
}

// Window events between the app-level listener and the open panels.
export const ALERT_EVENT = "th-agent:alert";
export const REPORT_CALL_EVENT = "th-agent:report-call";

// ---- realtime payloads ------------------------------------------------------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : NaN);

// The fields may sit on the event itself or inside payload / data /
// notification.data (the user socket wraps inbox rows).
function layers(ev: Obj): Obj[] {
  const out = [ev];
  for (const k of ["payload", "data", "notification"]) {
    const o = obj(ev[k]);
    if (o) {
      out.push(o);
      const inner = obj(o.data);
      if (inner) out.push(inner);
    }
  }
  return out;
}
const pick = (ls: Obj[], key: string) => ls.map((l) => l[key]).find((v) => v != null && v !== "");

export type Ring = { order_id: string; call_id: string; expires_at: number; revision: number };
export function ringOf(ev: Obj): Ring | null {
  const ls = layers(ev);
  const name = str(pick(ls, "event")) || str(pick(ls, "type"));
  if (name !== "agent.interview.ring") return null;
  const order_id = str(pick(ls, "order_id"));
  const call_id = str(pick(ls, "call_id"));
  const revision = num(pick(ls, "revision"));
  const expires_at = toMs(pick(ls, "expires_at") as string | number | undefined);
  if (!order_id || !call_id || !expires_at) return null;
  return { order_id, call_id, expires_at, revision: Number.isNaN(revision) ? 0 : revision };
}

// A ring is shown only when the latest order state confirms it: same call,
// still ringing, not expired, not dismissed in this browser.
export function ringConfirmed(ring: Ring, latest: Interview | undefined, dismissed: ReadonlySet<string>, now = Date.now()): boolean {
  if (dismissed.has(ring.call_id) || ring.expires_at <= now) return false;
  if (!latest || latest.order_id !== ring.order_id || latest.revision < ring.revision) return false;
  const c = latest.app_call;
  return !!c && c.id === ring.call_id && callRinging(c, now);
}

// The ring the latest order state itself describes (no event needed).
export function ringFromInterview(iv: Interview | undefined, now = Date.now()): Ring | null {
  const c = iv?.app_call;
  if (!iv || !c || !callRinging(c, now)) return null;
  return { order_id: iv.order_id, call_id: c.id, expires_at: toMs(c.expires_at) || now + RING_SECONDS * 1000, revision: iv.revision };
}

export const ALERT_KINDS = ["contact", "legal_reply", "sensitive_document", "handoff", "missed", "report_ready"] as const;
// Alerts that wait for a decision open the approvals, the rest the case.
export const alertTab = (kind: string) => (kind === "legal_reply" || kind === "sensitive_document" ? "approvals" : "case");
export type Alert = { order_id: string; kind: string; revision: number };
// agent.outreach transport, payload type agent_outreach, event
// agent.interview_alert. Routing only: never a decision.
export function alertOf(ev: Obj): Alert | null {
  const ls = layers(ev);
  const names = ls.flatMap((l) => [str(l.event), str(l.type)]);
  if (!names.includes("agent.interview_alert")) return null;
  const order_id = str(pick(ls, "order_id"));
  if (!order_id) return null;
  const revision = num(pick(ls, "revision"));
  return { order_id, kind: str(pick(ls, "approval_kind")), revision: Number.isNaN(revision) ? 0 : revision };
}

// agent.watch: the once-a-day work check found something. A signal to open the
// overview and read it there; nothing from the payload is shown.
export function isWatchEvent(ev: Obj): boolean {
  return layers(ev).some((l) => str(l.event) === "agent.watch" || str(l.type) === "agent.watch");
}

export const INTERVIEW_EVENTS = ["agent.interview.join", "agent.interview.takeover", "agent.interview.ended"] as const;
export function interviewEventOf(ev: Obj): { event: string; order_id: string; call_id: string } | null {
  const ls = layers(ev);
  // The server names it in `type` alone; `event` is read as well.
  const event = ls.flatMap((l) => [str(l.event), str(l.type)]).find((n) => (INTERVIEW_EVENTS as readonly string[]).includes(n));
  if (!event) return null;
  const order_id = str(pick(ls, "order_id"));
  return order_id ? { event, order_id, call_id: str(pick(ls, "call_id")) } : null;
}

// Writes for one order run one after another, never in parallel.
const queues = new Map<string, Promise<unknown>>();
export function serial<T>(key: string, job: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(job);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return next;
}

// agent.task.apply_changes preview: up to five tasks; due_at null = complete.
export type TaskChange = { task_id: string; title: string; previous: string; due_at: string | null; complete: boolean };
export function taskChanges(payload: unknown): TaskChange[] {
  const p = obj(payload);
  const list = Array.isArray(payload) ? payload : Array.isArray(p?.changes) ? p!.changes : Array.isArray(p?.tasks) ? p!.tasks : Array.isArray(p?.items) ? p!.items : [];
  return (list as unknown[]).flatMap((raw) => {
    const c = obj(raw);
    if (!c) return [];
    const has = "due_at" in c;
    const due = c.due_at == null ? null : str(c.due_at);
    const complete = (has && c.due_at === null) || str(c.action) === "complete";
    return [{ task_id: str(c.task_id ?? c.id), title: str(c.title ?? c.task_title), previous: str(c.previous_due), due_at: complete ? null : due, complete }];
  }).slice(0, 5);
}
