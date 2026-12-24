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
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

// Guest AI token (X-Guest-Token): the backend hands it out on the guest's
// first POST /clients/{id}/chats and requires it on every later chat call of
// that guest. Kept per client id; never sent once a user is logged in.
const GUEST_KEY = "lexgo_guest_ai_token";

export function getGuestToken(clientId: string): string | null {
  if (typeof window === "undefined" || !clientId) return null;
  try {
    const d = JSON.parse(localStorage.getItem(GUEST_KEY) || "{}");
    return typeof d[clientId] === "string" && d[clientId] ? d[clientId] : null;
  } catch {
    return null;
  }
}

export function setGuestToken(clientId: string, token: string): void {
  if (typeof window === "undefined" || !clientId || !token) return;
  let d: Record<string, string> = {};
  try {
    d = JSON.parse(localStorage.getItem(GUEST_KEY) || "{}") || {};
  } catch {
    d = {};
  }
  d[clientId] = token;
  localStorage.setItem(GUEST_KEY, JSON.stringify(d));
}
