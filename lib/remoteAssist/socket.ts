// One remote-assistance socket per session (contract §12):
// wss://<backend>/ws/remote-assistance/{session_id}?token=… — the browser
// can't set headers, so the token rides the query and the URL is never
// logged. Pings every 25 s, reconnects with backoff, and tells the owner after
// a reconnect so it can re-read the session and publish a higher revision.
import { getToken, onTokenChange } from "@/lib/client";
import { asDict, asStr, backoffMs, backendOrigin, type Dict } from "@/lib/http";
import { socketAuth, socketCloseKind, watchSocketErrors } from "@/lib/socketClose";

export type RaSocketEvent = { event: string; data: Dict; raw: Dict };

export type RaSocket = {
  // false when the socket is not open — the caller falls back to REST.
  send: (event: string, payload?: Dict) => boolean;
  isOpen: () => boolean;
  close: () => void;
};

const PING_MS = 25_000;

export function parseRaFrame(text: string): RaSocketEvent | null {
  let raw: Dict;
  try {
    raw = asDict(JSON.parse(text));
  } catch {
    return null;
  }
  const event = asStr(raw.event ?? raw.type);
  if (!event || event === "pong") return null;
  const inner = asDict(raw.payload ?? raw.data);
  return { event, data: Object.keys(inner).length ? inner : raw, raw };
}

export function openRaSocket(sessionId: string, on: { event: (e: RaSocketEvent) => void; reconnected?: () => void }): RaSocket {
  let ws: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  let opened = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  // Backend hardening 2026-12-02 §1: 1008 = the token expired or the session
  // was revoked → one refresh and one reconnect; a token the server refused
  // is never reused. A refreshed token reopens the socket with it.
  let openedWith = "";
  let refusedToken = "";
  let denied = false;
  const auth = socketAuth();

  const schedule = () => {
    if (closed || timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      retry = Math.min(retry + 1, 8);
      connect();
    }, backoffMs(retry));
  };

  const connect = () => {
    if (closed || denied || typeof window === "undefined") return;
    const token = getToken();
    if (!token) return schedule();
    if (token === refusedToken) return;
    let s: WebSocket;
    try {
      s = new WebSocket(`${backendOrigin("ws")}/ws/remote-assistance/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(token)}`);
    } catch {
      return schedule();
    }
    ws = s;
    openedWith = token;
    watchSocketErrors(s);
    s.onopen = () => {
      if (ws !== s) return;
      retry = 0;
      clearInterval(ping);
      ping = setInterval(() => {
        if (s.readyState === WebSocket.OPEN) s.send('{"event":"ping"}');
      }, PING_MS);
      if (opened) on.reconnected?.();
      opened = true;
    };
    s.onmessage = (m) => {
      const e = parseRaFrame(String(m.data));
      if (e) on.event(e);
    };
    s.onclose = (e) => {
      if (ws !== s) return;
      ws = null;
      clearInterval(ping);
      // 1013 (a slow reader) reconnects as any drop; `reconnected` re-reads
      // the session over REST.
      const kind = socketCloseKind(e?.code, s);
      // A 403 frame before the 1008 (answers 2026-12-02 Q4): no access to
      // this session — no refresh, no retry, also not with a later token.
      if (kind === "denied") {
        refusedToken = token;
        denied = true;
        return;
      }
      if (kind === "auth") {
        refusedToken = token;
        void auth.renew(token).then((fresh) => {
          if (fresh && !closed && !ws) connect();
        });
        return;
      }
      schedule();
    };
    s.onerror = () => {
      /* onclose reconnects */
    };
  };

  const offToken = onTokenChange((token) => {
    if (closed || !token || token === openedWith) return;
    const old = ws;
    ws = null;
    if (old) {
      old.onclose = null;
      try {
        old.close();
      } catch {
        /* already closing */
      }
    }
    clearInterval(ping);
    clearTimeout(timer);
    timer = undefined;
    retry = 0;
    connect();
  });

  connect();

  return {
    send: (event, payload) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      try {
        ws.send(JSON.stringify(payload ? { event, payload } : { event }));
        return true;
      } catch {
        return false;
      }
    },
    isOpen: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    close: () => {
      closed = true;
      offToken();
      clearTimeout(timer);
      clearInterval(ping);
      const s = ws;
      ws = null;
      s?.close();
    },
  };
}
