// Live Office realtime (guide §9): one socket per tab at
// /internal/live-office/ws?token=…, shared by every subscriber. Reconnects with
// exponential backoff; after a reconnect each subscriber is told once so it can
// re-read the board instead of trusting a state that missed events.
import { getToken, onTokenChange } from "./client";
import { asDict, asStr, backoffMs, backendOrigin } from "./http";
import { socketAuth, socketCloseKind, watchSocketErrors } from "./socketClose";

export type LiveEvent = { event: string; data: Record<string, unknown>; raw: Record<string, unknown> };
type Sub = { onEvent: (e: LiveEvent) => void; onResync?: () => void };

const subs = new Set<Sub>();
let socket: WebSocket | null = null;
let retry = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let ping: ReturnType<typeof setInterval> | undefined;
let everOpened = false;
// The token the socket was opened with, and one the server refused with
// 1008 (backend hardening 2026-12-02 §1) — never reopened with it.
let openedWith = "";
let refusedToken = "";
// The server said 403 (no access) before closing: not opened again until
// every subscriber has left.
let denied = false;
const auth = socketAuth();
let offToken: (() => void) | null = null;

// Frames come as {event, data} or {type, payload}; the payload may also sit
// flat on the frame.
function parse(value: unknown): LiveEvent | null {
  const d = asDict(value);
  const event = asStr(d.event ?? d.type ?? d.name);
  if (!event || event === "pong" || event === "ping") return null;
  const inner = asDict(d.data ?? d.payload ?? d.body);
  return { event, data: Object.keys(inner).length ? inner : d, raw: d };
}

function close(): void {
  if (timer) clearTimeout(timer);
  if (ping) clearInterval(ping);
  timer = undefined;
  ping = undefined;
  const s = socket;
  socket = null;
  if (s) s.close();
}

function schedule(): void {
  if (!subs.size || timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    retry = Math.min(retry + 1, 8);
    open();
  }, backoffMs(retry));
}

function open(): void {
  if (typeof window === "undefined" || !subs.size || denied) return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  const token = getToken();
  if (!token) {
    schedule();
    return;
  }
  if (token === refusedToken) return;
  let s: WebSocket;
  try {
    s = new WebSocket(`${backendOrigin("ws")}/internal/live-office/ws?token=${encodeURIComponent(token)}`);
  } catch {
    schedule();
    return;
  }
  socket = s;
  openedWith = token;
  watchSocketErrors(s);
  s.onopen = () => {
    if (socket !== s) return;
    retry = 0;
    if (ping) clearInterval(ping);
    ping = setInterval(() => {
      if (s.readyState === WebSocket.OPEN) s.send(JSON.stringify({ event: "ping" }));
    }, 25_000);
    if (everOpened) for (const sub of subs) sub.onResync?.();
    everOpened = true;
  };
  s.onmessage = (m) => {
    let value: unknown;
    try {
      value = JSON.parse(String(m.data));
    } catch {
      return;
    }
    const e = parse(value);
    if (!e) return;
    for (const sub of subs) {
      try {
        sub.onEvent(e);
      } catch {
        /* one subscriber must not break the others */
      }
    }
  };
  s.onclose = (e) => {
    if (socket !== s) return;
    socket = null;
    if (ping) clearInterval(ping);
    ping = undefined;
    // 1008: refresh once and reconnect with the new token; a failed refresh
    // leaves it closed until the token changes. 1013 reconnects as any drop,
    // and onResync re-reads the board.
    const kind = socketCloseKind(e?.code, s);
    // A 403 frame before the 1008 (answers 2026-12-02 Q4): no access — no
    // refresh, no retry with this token.
    if (kind === "denied") {
      refusedToken = token;
      denied = true;
      return;
    }
    if (kind === "auth") {
      refusedToken = token;
      void auth.renew(token).then((fresh) => {
        if (fresh && subs.size && !socket) open();
      });
      return;
    }
    schedule();
  };
  s.onerror = () => {
    /* onclose schedules the reconnect */
  };
}

export function subscribeLiveOffice(onEvent: (e: LiveEvent) => void, onResync?: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const sub: Sub = { onEvent, onResync };
  subs.add(sub);
  // A refreshed token reopens the socket with it.
  offToken ??= onTokenChange((token) => {
    if (!token || !subs.size || token === openedWith) return;
    const old = socket;
    socket = null;
    if (old) {
      old.onclose = null;
      try { old.close(); } catch { /* already closing */ }
    }
    if (ping) clearInterval(ping);
    ping = undefined;
    if (timer) clearTimeout(timer);
    timer = undefined;
    retry = 0;
    open();
  });
  open();
  return () => {
    subs.delete(sub);
    if (!subs.size) {
      close();
      everOpened = false;
      denied = false;
      retry = 0;
      offToken?.();
      offToken = null;
    }
  };
}
