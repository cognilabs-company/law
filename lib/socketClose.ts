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
import { getToken } from "./client";
import { currentTokenOwner, refreshAccessToken } from "./http";

export const WS_CLOSE_AUTH = 1008;
export const WS_CLOSE_SLOW = 1013;

export type SocketCloseKind = "auth" | "slow" | "other";

export function socketCloseKind(code: number | undefined | null): SocketCloseKind {
  if (code === WS_CLOSE_AUTH) return "auth";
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
