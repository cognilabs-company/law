// What a closing WebSocket means (backend hardening 2026-12-02 §1, every
// socket):
// - 1008: the access token expired (30 min) or the session was revoked
//   (logout, password reset, a blocked account). Refresh the token, then
//   reconnect once; when the refresh fails the user is logged out — the
//   shared refresh handler in lib/auth.tsx does that when /auth/refresh
//   itself refuses, the same rule a 401 on any request follows.
// - 1013: the client read too slowly and its send buffer overflowed.
//   Reconnect, then re-read the state over REST (events were dropped).
// The server also checks expiry on every ping and before each message, so an
// open socket dies with its token: sockets reconnect with the new token after
// every refresh (lib/client.ts onTokenChange).
//
// No socket is refused at the handshake (web hardening answers 2026-12-02
// Q4): on a missing, expired or revoked token the server accepts, sends one
// frame {"event":"error","detail":…,"status_code":401|403}, then closes with
// 1008. Only 401 is worth a token refresh; 403 means no access to that room,
// call or chat — the socket stays closed and is not retried ("denied").
import { getToken } from "./client";
import { currentTokenOwner, refreshAccessToken } from "./http";

export const WS_CLOSE_AUTH = 1008;
export const WS_CLOSE_SLOW = 1013;

export type SocketCloseKind = "auth" | "denied" | "slow" | "other";

// The last error frame each socket got. The one before a 1008 arrives right
// before the close; an older one (a refused send) says nothing about it.
const lastError = new WeakMap<object, { status: number; at: number }>();
export const DENIAL_FRAME_MS = 5000;

// Note an incoming frame (raw text or already parsed) for `socket`.
export function noteSocketFrame(socket: object, frame: unknown, now: number = Date.now()): void {
  let v: unknown = frame;
  if (typeof v === "string") {
    if (!v.includes('"error"')) return;
    try {
      v = JSON.parse(v);
    } catch {
      return;
    }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return;
  const d = v as Record<string, unknown>;
  if ((d.event ?? d.type) !== "error") return;
  const status = Number(d.status_code);
  if (Number.isFinite(status) && status > 0) lastError.set(socket, { status, at: now });
}

// Every frame a socket receives is noted (a listener beside its own onmessage).
export function watchSocketErrors(socket: WebSocket): void {
  try {
    socket.addEventListener("message", (m: MessageEvent) => {
      if (typeof m.data === "string") noteSocketFrame(socket, m.data);
    });
  } catch {
    /* a socket without listeners: the close code alone decides */
  }
}

export function socketCloseKind(code: number | undefined | null, socket?: object | null, now: number = Date.now()): SocketCloseKind {
  if (code === WS_CLOSE_AUTH) {
    const last = socket ? lastError.get(socket) : undefined;
    return last && last.status === 403 && now - last.at <= DENIAL_FRAME_MS ? "denied" : "auth";
  }
  if (code === WS_CLOSE_SLOW) return "slow";
  return "other";
}

// A socket that renewed its token and is refused again within this window
// stays closed instead of spending refresh after refresh: the server keeps
// refusing that token for this socket (e.g. a token scoped to another API).
// It comes back when the token changes for another reason.
export const SOCKET_RENEW_COOLDOWN_MS = 60_000;

export type SocketAuth = {
  // The token to reconnect with after a 1008, or null = stay closed.
  renew: (usedToken: string) => Promise<string | null>;
};

// One per socket (or per socket channel): a 1008 is answered with one token
// refresh and one reconnect. A token that already changed (another request or
// tab refreshed it meanwhile) is used as it is, without a new refresh.
export function socketAuth(now: () => number = Date.now): SocketAuth {
  let last = Number.NEGATIVE_INFINITY;
  return {
    async renew(usedToken) {
      const current = getToken();
      if (current && current !== usedToken) return current;
      if (now() - last < SOCKET_RENEW_COOLDOWN_MS) return null;
      last = now();
      const fresh = await refreshAccessToken(usedToken, currentTokenOwner()).catch(() => null);
      return fresh && fresh !== usedToken ? fresh : null;
    },
  };
}

// The access token a socket URL carries (?token=…), '' when none.
export function socketToken(url: string): string {
  const m = /[?&]token=([^&#]*)/.exec(url);
  if (!m) return "";
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}
