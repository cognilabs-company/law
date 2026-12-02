// Task-level realtime for Internal HRM. The general user socket covers broad
// notifications; this channel is needed for task comments and status changes
// while an operator is viewing a specific task.
import { getToken, onTokenChange } from "./client";
import { backoffMs, backendOrigin } from "./http";
import { socketAuth, socketCloseKind, watchSocketErrors } from "./socketClose";

export type InternalEvent = { event: string } & Record<string, unknown>;
type Handler = (event: InternalEvent) => void;

type ChannelState = {
  channel: string;
  handlers: Set<Handler>;
  // Called after a reconnect: events sent while the socket was down (or
  // dropped by the server for a slow reader, 1013) are re-read over REST.
  resyncs: Set<() => void>;
  socket: WebSocket | null;
  // The token the socket was opened with, and one the server refused (1008).
  token: string;
  refusedToken: string;
  // The server said 403 (no access) before closing: not opened again.
  denied: boolean;
  opened: boolean;
  retry: number;
  timer?: ReturnType<typeof setTimeout>;
  ping?: ReturnType<typeof setInterval>;
  closed: boolean;
};

const channels = new Map<string, ChannelState>();
const auth = socketAuth();
let tokenHooked = false;

// A refreshed token reopens every channel with it (backend hardening
// 2026-12-02 §1: the server closes a socket whose token expired).
function hookToken(): void {
  if (tokenHooked) return;
  tokenHooked = true;
  onTokenChange((token) => {
    if (!token) return;
    for (const state of channels.values()) {
      if (state.closed || !state.handlers.size || state.token === token) continue;
      reopen(state);
    }
  });
}

function reopen(state: ChannelState): void {
  if (state.timer) clearTimeout(state.timer);
  state.timer = undefined;
  if (state.ping) clearInterval(state.ping);
  state.ping = undefined;
  const old = state.socket;
  state.socket = null;
  if (old) {
    old.onclose = null;
    try { old.close(); } catch { /* already closing */ }
  }
  state.retry = 0;
  open(state);
}

function url(channel: string, token: string): string {
  return `${backendOrigin("ws")}/internal/ws/${encodeURIComponent(channel)}?token=${encodeURIComponent(token)}`;
}

function stop(state: ChannelState): void {
  state.closed = true;
  if (state.timer) clearTimeout(state.timer);
  if (state.ping) clearInterval(state.ping);
  state.timer = undefined;
  state.ping = undefined;
  const socket = state.socket;
  state.socket = null;
  if (socket) socket.close();
}

function schedule(state: ChannelState): void {
  if (state.closed || !state.handlers.size || state.timer) return;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    state.retry = Math.min(state.retry + 1, 8);
    open(state);
  }, backoffMs(state.retry));
}

function open(state: ChannelState): void {
  if (typeof window === "undefined" || state.closed || state.denied || !state.handlers.size) return;
  if (state.socket && (state.socket.readyState === WebSocket.OPEN || state.socket.readyState === WebSocket.CONNECTING)) return;
  const token = getToken();
  if (!token) {
    schedule(state);
    return;
  }
  if (token === state.refusedToken) return;

  let socket: WebSocket;
  try {
    socket = new WebSocket(url(state.channel, token));
  } catch {
    schedule(state);
    return;
  }
  state.socket = socket;
  state.token = token;
  watchSocketErrors(socket);
  socket.onopen = () => {
    if (state.socket !== socket) return;
    state.retry = 0;
    if (state.opened) {
      for (const resync of state.resyncs) {
        try { resync(); } catch { /* one subscriber must not break the channel */ }
      }
    }
    state.opened = true;
    if (state.ping) clearInterval(state.ping);
    state.ping = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: "ping" }));
    }, 25_000);
  };
  socket.onmessage = (message) => {
    let value: unknown;
    try { value = JSON.parse(String(message.data)); } catch { return; }
    if (!value || typeof value !== "object") return;
    const event = value as InternalEvent;
    if (event.event === "pong" || typeof event.event !== "string") return;
    for (const handler of state.handlers) {
      try { handler(event); } catch { /* one subscriber must not break the channel */ }
    }
  };
  socket.onclose = (e) => {
    if (state.socket !== socket) return;
    state.socket = null;
    if (state.ping) clearInterval(state.ping);
    state.ping = undefined;
    // 1008: refresh the token once and reconnect with it; otherwise stay
    // closed until the token changes. 1013 reconnects like any drop and the
    // resync above re-reads the state.
    const kind = socketCloseKind(e?.code, socket);
    // A 403 frame before the 1008 (answers 2026-12-02 Q4): no access to this
    // channel — no refresh, no retry, also not with a later token.
    if (kind === "denied") {
      state.refusedToken = token;
      state.denied = true;
      return;
    }
    if (kind === "auth") {
      state.refusedToken = token;
      void auth.renew(token).then((fresh) => {
        if (fresh && !state.closed && !state.socket) open(state);
      });
      return;
    }
    schedule(state);
  };
  socket.onerror = () => { /* onclose schedules reconnect */ };
}

// `onResync` runs after every reconnect, for the subscriber to re-read what
// it shows over REST.
export function subscribeInternalEvents(channel: string, handler: Handler, onResync?: () => void): () => void {
  const key = channel.trim();
  if (!key || typeof window === "undefined") return () => undefined;
  hookToken();
  let state = channels.get(key);
  if (!state) {
    state = { channel: key, handlers: new Set(), resyncs: new Set(), socket: null, token: "", refusedToken: "", denied: false, opened: false, retry: 0, closed: false };
    channels.set(key, state);
  }
  state.closed = false;
  state.handlers.add(handler);
  if (onResync) state.resyncs.add(onResync);
  open(state);
  return () => {
    const current = channels.get(key);
    if (!current) return;
    current.handlers.delete(handler);
    if (onResync) current.resyncs.delete(onResync);
    if (!current.handlers.size) {
      stop(current);
      channels.delete(key);
    }
  };
}
