import { departmentOf, toPage, type Department } from "@/lib/spaces";

const KEY = "lexgo_return_to";

export function isSafeReturnPath(p: string): boolean {
  return /^\/(?![/\\])[^\s\\]*$/.test(p) && !p.startsWith("/login") && !p.startsWith("/register");
}

export function setReturnTo(path: string): void {
  if (!isSafeReturnPath(path)) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {}
}

export function takeReturnTo(): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { path?: unknown; at?: unknown };
    const path = typeof v.path === "string" ? v.path : "";
    const at = typeof v.at === "number" ? v.at : 0;
    if (!isSafeReturnPath(path) || Date.now() - at > 30 * 60 * 1000) return null;
    return path;
  } catch {
    return null;
  }
}

// The department whose page asked for the sign-in ("" for anything else).
export function returnDepartment(): Department | "" {
  try {
    const { path } = JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as { path?: unknown };
    return typeof path === "string" ? departmentOf(path) : "";
  } catch {
    return "";
  }
}

export function forgetReturnTo(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}

// A page that needs a session sends the visitor to /login: where they were
// (with its query and hash) is kept, so signing in brings them back (guide
// §13.4). Signing out on purpose keeps nothing — the next person at this
// browser starts from their own home.
export function rememberHere(signedOut: boolean): void {
  if (signedOut) return forgetReturnTo();
  if (typeof window === "undefined") return;
  const { pathname, search, hash } = window.location;
  setReturnTo((pathname.replace(/^\/(uz|ru|en)(?=\/|$)/, "") || "/") + search + hash);
}

// Whether this account may be sent back there: staff to the admin panel,
// everyone to their own cabinet and to pages that belong to no role. What the
// account may open inside is still checked by that page itself.
export function mayReturnTo(path: string, who: { role: string; staff: boolean; internal: boolean }): boolean {
  const [first = "", second = ""] = toPage(path).split(/[?#]/)[0].split("/").filter(Boolean);
  if (first === "admin") return who.staff;
  if (first === "internal") return who.internal;
  if (first === "portal") {
    if (second === "chat" || (second === "organization" && !who.staff)) return true;
    return second === who.role;
  }
  // The public site: a client goes on with what they were buying; staff and
  // professionals sign in to work.
  return who.role === "client" && !who.staff;
}
