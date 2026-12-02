// Global per-user realtime socket (LEXGO_CALL_WEBSOCKET_FRONTEND_UPDATE):
// wss://…/ws/users/me?token=… — one connection per tab, opened once a session
// exists, with exponential reconnect. Events (e.g. `call.incoming`) fan out to
// subscribers; call/meeting invites no longer need per-second polling.
import { backendOrigin } from "./http";
import { keepAlive, type KeepAlive } from "./socketKeepalive";
import { socketAuth, socketCloseKind, watchSocketErrors } from "./socketClose";

export type UserEvent = { event: string } & Record<string, unknown>;
type Handler = (e: UserEvent) => void;
type State = "offline" | "connecting" | "online";

let ws: WebSocket | null = null;
let token = "";
let retry = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let state: State = "offline";
const handlers = new Set<Handler>();
const stateHandlers = new Set<(s: State) => void>();
// Called once after every RE-connect (never after the first connect, which
// the caller's own initial load already covered).
const syncHandlers = new Set<() => void>();
let everConnected = false;
let connection = 0;
const seenOn = new Map<string, number>();
// A token the server closed the socket for with 1008 (expired or revoked):
// never reopened with it. The refreshed token, handed in by
// connectUserSocket (IncomingCallWatcher follows the session), opens it again.
let refusedToken = "";
const auth = socketAuth();

export function userSocketUrl(tok: string): string {
  return `${backendOrigin("ws")}/ws/users/me?token=${encodeURIComponent(tok)}`;
}
function setState(s: State) {
  state = s;
  for (const h of stateHandlers) h(s);
}
export const userSocketState = () => state;

// LEXGO_REALTIME_NOTIFICATIONS_CALLS_FRONTEND.md spells the ladder out:
// 1s, 2s, 5s, 10s, then 30s for every attempt after that. Jitter keeps a
// server restart from bringing every open tab back in the same millisecond.
const RETRY_LADDER = [1000, 2000, 5000, 10_000, 30_000];
function backoffMs(n: number): number {
  return RETRY_LADDER[Math.min(n, RETRY_LADDER.length - 1)] + Math.random() * 500;
}
// The socket is idle most of the time and anything in the path (a proxy, a
// phone radio) will drop a silent connection. The documented keepalive is a
// plain {"event":"ping"} answered with {"event":"pong"}.
// No pong within 10 s → the socket is closed and reconnects (2026-11-21 §7.1).
let ping: KeepAlive | null = null;
function startPing(sock: WebSocket) {
  ping?.stop();
  ping = keepAlive(sock);
}

function open() {
  if (!token || typeof window === "undefined") return;
  if (token === refusedToken) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  setState("connecting");
  let sock: WebSocket;
  try {
    sock = new WebSocket(userSocketUrl(token));
  } catch {
    schedule();
    return;
  }
  ws = sock;
  watchSocketErrors(sock);
  let mine = 0;
  sock.onopen = () => {
    if (ws !== sock) return;
    const reconnected = everConnected;
    everConnected = true;
    connection += 1;
    mine = connection;
    retry = 0;
    startPing(sock);
    setState("online");
    // One-shot state sync after a drop: the events missed while offline are
    // gone, so the authoritative counts are re-read once here rather than by
    // any interval (see the MD — "Interval polling qaytadan yoqilmaydi").
    if (reconnected) for (const h of syncHandlers) { try { h(); } catch { /* keep the rest */ } }
  };
  sock.onmessage = (e) => {
    let o: unknown;
    try { o = JSON.parse(String(e.data)); } catch { return; }
    if (!o || typeof o !== "object") return;
    const ev = o as UserEvent;
    if (typeof ev.event !== "string") return;
    if (ev.event === "pong") {
      // keepalive answer, not an app event
      if (ws === sock) ping?.pong();
      return;
    }
    if (mine) seenOn.set(ev.event, mine);
    for (const h of handlers) {
      try { h(ev); } catch { /* one bad handler must not break the rest */ }
    }
  };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    ws = null;
    ping?.stop();
    ping = null;
    setState("offline");
    if (!token) return;
    // 1008 (backend hardening 2026-12-02 §1): this token is dead. Refresh it
    // once and reconnect with the new one; a failed refresh leaves the socket
    // closed (the refresh handler logs the user out when the server refused).
    // 1013 (too slow to read) is an ordinary reconnect: the resync handlers
    // re-read the state over REST once it is back.
    const kind = socketCloseKind(e?.code, sock);
    // A 403 frame before the 1008 (answers 2026-12-02 Q4): no access, so no
    // refresh and no retry with this token.
    if (kind === "denied") {
      refusedToken = token;
      clearTimeout(timer);
      return;
    }
    if (kind === "auth") {
      const used = token;
      refusedToken = used;
      clearTimeout(timer);
      void auth.renew(used).then((fresh) => {
        if (fresh && token === used) connectUserSocket(fresh);
      });
      return;
    }
    schedule();
  };
  sock.onerror = () => { /* onclose follows */ };
}
function schedule() {
  clearTimeout(timer);
  if (!token) return;
  timer = setTimeout(() => { retry = Math.min(retry + 1, RETRY_LADDER.length - 1); open(); }, backoffMs(retry));
}

// Connect for this token (a new token replaces the connection).
export function connectUserSocket(tok: string): void {
  if (!tok) { disconnectUserSocket(); return; }
  if (tok === token && ws) return;
  token = tok;
  retry = 0;
  clearTimeout(timer);
  if (ws) { const old = ws; ws = null; old.close(); }
  open();
}
export function disconnectUserSocket(): void {
  token = "";
  refusedToken = "";
  clearTimeout(timer);
  ping?.stop();
  ping = null;
  everConnected = false;
  seenOn.clear();
  if (ws) { const old = ws; ws = null; old.close(); }
  setState("offline");
}
export function subscribeUserEvents(h: Handler): () => void {
  handlers.add(h);
  return () => { handlers.delete(h); };
}
export function subscribeUserSocketState(h: (s: State) => void): () => void {
  stateHandlers.add(h);
  return () => { stateHandlers.delete(h); };
}
// Run once every time the socket comes back after a drop — the place for the
// single /notifications/unread-count + /calls/invited re-sync the MD asks for.
export function onUserSocketResync(h: () => void): () => void {
  syncHandlers.add(h);
  return () => { syncHandlers.delete(h); };
}

// Send one event on the open socket (e.g. marketplace.map.subscribe); false
// when it is not open — the caller sends again once the state turns online.
export function sendUserEvent(e: UserEvent): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try { ws.send(JSON.stringify(e)); return true; } catch { return false; }
}

export const userSocketConnection = () => connection;
export const userSocketSeen = (name: string) => seenOn.get(name) ?? 0;

// Reconnect promptly when the tab comes back / network returns.
if (typeof window !== "undefined") {
  const kick = () => { if (token && !ws && document.visibilityState === "visible") { clearTimeout(timer); retry = 0; open(); } };
  document.addEventListener("visibilitychange", kick);
  window.addEventListener("online", kick);
}
