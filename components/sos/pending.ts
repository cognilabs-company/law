// The case the client left for a payment page, so the same case is shown
// as "Checking payment" when they come back (§5, §13: no token or personal
// data in the URL — only this tab's storage, for half an hour).
const KEY = "wsx.pendingCase";
const TTL = 30 * 60 * 1000;
export type PendingCase = { kind: "doc" | "att" | "sos"; key: string; at: number };

export function rememberCase(kind: PendingCase["kind"], key: string): void {
  if (!key) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ kind, key, at: Date.now() }));
  } catch {
    /* storage off: the list still shows the case */
  }
}
export function pendingCase(): PendingCase | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || "null") as PendingCase | null;
    if (!v || !v.key || Date.now() - v.at > TTL) return null;
    return v;
  } catch {
    return null;
  }
}
export function forgetCase(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing to forget */
  }
}
