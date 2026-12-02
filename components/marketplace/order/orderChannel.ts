"use client";

import { getToken, onTokenChange } from "@/lib/client";
import { backendOrigin, backoffMs } from "@/lib/http";
import { socketAuth, socketCloseKind, watchSocketErrors } from "@/lib/socketClose";

export type OrderChannelEvent = { event: string } & Record<string, unknown>;
type Handler = (event: OrderChannelEvent) => void;

type Channel = {
  name: string;
  handlers: Set<Handler>;
  // Re-read over REST after a reconnect (events sent meanwhile are gone).
  resyncs: Set<() => void>;
  socket: WebSocket | null;
  token: string;
  refusedToken: string;
  opened: boolean;
  retry: number;
  failures: number;
  timer?: ReturnType<typeof setTimeout>;
  ping?: ReturnType<typeof setInterval>;
  closed: boolean;
  refused: boolean;
};

export const ORDER_CHANNEL_MAX_FAILURES = 3;
// 1008 is not among them: since the backend hardening of 2026-12-02 it means
// the token expired or the session was revoked — refresh and reconnect once.
const REFUSED_CODES = new Set([1003, 4001, 4003, 4004, 4401, 4403, 4404]);
const channels = new Map<string, Channel>();
const auth = socketAuth();
let tokenHooked = false;

// A refreshed token reopens every live channel with it.
function hookToken(): void {
  if (tokenHooked) return;
  tokenHooked = true;
  onTokenChange((token) => {
    if (!token) return;
    for (const ch of channels.values()) {
      if (ch.closed || ch.refused || !ch.handlers.size || ch.token === token) continue;
      if (ch.timer) clearTimeout(ch.timer);
      ch.timer = undefined;
      if (ch.ping) clearInterval(ch.ping);
      ch.ping = undefined;
      const old = ch.socket;
      ch.socket = null;
      if (old) {
        old.onclose = null;
        try {
          old.close();
        } catch {}
      }
      ch.retry = 0;
      open(ch);
    }
  });
}

export function orderChannelOf(name: string, orderId: string): string {
  const raw = (name || "").trim();
  const id = (orderId || "").trim();
  if (!raw || !id) return "";
  if (!/^[A-Za-z0-9_.:-]{1,160}$/.test(raw)) return "";
  if (!raw.split(":").includes(id)) return "";
  return raw;
}

export function orderChannelUrl(name: string, token: string): string {
  return `${backendOrigin("ws")}/internal/ws/${encodeURIComponent(name)}?token=${encodeURIComponent(token)}`;
}

function halt(ch: Channel): void {
  ch.closed = true;
  if (ch.timer) clearTimeout(ch.timer);
  if (ch.ping) clearInterval(ch.ping);
  ch.timer = undefined;
  ch.ping = undefined;
  const s = ch.socket;
  ch.socket = null;
  if (s) {
    try {
      s.close();
    } catch {}
  }
}

function later(ch: Channel): void {
  if (ch.closed || ch.refused || !ch.handlers.size || ch.timer) return;
  if (ch.failures >= ORDER_CHANNEL_MAX_FAILURES) {
    ch.refused = true;
    return;
  }
  ch.timer = setTimeout(() => {
    ch.timer = undefined;
    ch.retry = Math.min(ch.retry + 1, 6);
    open(ch);
  }, backoffMs(ch.retry));
}

// A frame that shuts this channel for good: no access (403) or no such
// order (404). A 401 is only the token: the 1008 close that follows it is
// answered with one refresh and one reconnect (answers 2026-12-02 Q4).
function refusedFrame(v: Record<string, unknown>): boolean {
  if (v.event !== "error") return false;
  const code = Number(v.status_code ?? v.status ?? v.code);
  return code === 403 || code === 404;
}

function open(ch: Channel): void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined" || ch.closed || ch.refused || !ch.handlers.size) return;
  if (ch.socket && (ch.socket.readyState === WebSocket.OPEN || ch.socket.readyState === WebSocket.CONNECTING)) return;
  const token = getToken();
  if (!token || token === ch.refusedToken) return;
  let socket: WebSocket;
  try {
    socket = new WebSocket(orderChannelUrl(ch.name, token));
  } catch {
    ch.failures += 1;
    later(ch);
    return;
  }
  ch.socket = socket;
  ch.token = token;
  watchSocketErrors(socket);
  let opened = false;
  socket.onopen = () => {
    if (ch.socket !== socket) return;
    opened = true;
    if (ch.opened) {
      for (const r of ch.resyncs) {
        try {
          r();
        } catch {}
      }
    }
    ch.opened = true;
    if (ch.ping) clearInterval(ch.ping);
    ch.ping = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: "ping" }));
    }, 25_000);
  };
  socket.onmessage = (m) => {
    let value: unknown;
    try {
      value = JSON.parse(String(m.data));
    } catch {
      return;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const ev = value as Record<string, unknown>;
    if (refusedFrame(ev)) {
      ch.refused = true;
      return;
    }
    if (typeof ev.event !== "string" || ev.event === "pong") return;
    ch.failures = 0;
    ch.retry = 0;
    for (const h of ch.handlers) {
      try {
        h(ev as OrderChannelEvent);
      } catch {}
    }
  };
  socket.onclose = (e) => {
    if (ch.socket !== socket) return;
    ch.socket = null;
    if (ch.ping) clearInterval(ch.ping);
    ch.ping = undefined;
    if (REFUSED_CODES.has(e?.code ?? 0)) ch.refused = true;
    // 1008: one refresh, one reconnect with the new token; a failed refresh
    // leaves the channel closed until the token changes. 1013 (a slow
    // reader) reconnects as any drop and the resync re-reads the order.
    const kind = socketCloseKind(e?.code, socket);
    if (kind === "denied") {
      ch.refused = true;
      return;
    }
    if (kind === "auth") {
      ch.refusedToken = token;
      void auth.renew(token).then((fresh) => {
        if (fresh && !ch.closed && !ch.refused && !ch.socket) open(ch);
      });
      return;
    }
    if (!opened) ch.failures += 1;
    later(ch);
  };
  socket.onerror = () => {};
}

export function subscribeOrderChannel(name: string, handler: Handler, onResync?: () => void): () => void {
  const key = (name || "").trim();
  if (!key || typeof window === "undefined") return () => undefined;
  hookToken();
  let ch = channels.get(key);
  if (!ch) {
    ch = { name: key, handlers: new Set(), resyncs: new Set(), socket: null, token: "", refusedToken: "", opened: false, retry: 0, failures: 0, closed: false, refused: false };
    channels.set(key, ch);
  }
  ch.closed = false;
  ch.handlers.add(handler);
  if (onResync) ch.resyncs.add(onResync);
  open(ch);
  return () => {
    const cur = channels.get(key);
    if (!cur) return;
    cur.handlers.delete(handler);
    if (onResync) cur.resyncs.delete(onResync);
    if (!cur.handlers.size) {
      halt(cur);
      if (!cur.refused) channels.delete(key);
    }
  };
}

export function orderChannelRefused(name: string): boolean {
  return channels.get((name || "").trim())?.refused === true;
}
