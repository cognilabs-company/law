// Persistent anonymous client id for the AI API (used when no user is logged in).
const KEY = "lexgo_client_id";
const TOKEN_KEY = "lexgo_token";

export function getClientId(): string {
  if (typeof window === "undefined") return "";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `c_${Date.now().toString(36)}${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(KEY, id);
  }
  return id;
}

// Bearer token for the authenticated backend (FRONTEND_API.md). Stored
// separately so the non-React HTTP layer can read it without the auth context.
export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  const before = getToken();
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  if ((token || null) !== before) tellToken(token || null);
}

// The access token changed — refreshed, logged in or out — in this tab or in
// another one (the token is shared through localStorage). Realtime sockets
// listen: the server closes a socket whose token expired, so each one
// reconnects with the new token (backend hardening 2026-12-02 §1).
type TokenListener = (token: string | null) => void;
const tokenListeners = new Set<TokenListener>();
let storageHooked = false;
function tellToken(token: string | null): void {
  for (const fn of [...tokenListeners]) {
    try {
      fn(token);
    } catch {
      /* one listener must not stop the rest */
    }
  }
}
export function onTokenChange(fn: TokenListener): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (!storageHooked) {
    storageHooked = true;
    window.addEventListener("storage", (e) => {
      if (e.key === TOKEN_KEY && e.newValue !== e.oldValue) tellToken(e.newValue || null);
    });
  }
  tokenListeners.add(fn);
  return () => {
    tokenListeners.delete(fn);
  };
}
