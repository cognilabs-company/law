import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// BACKEND_HARDENING_CLIENT_IMPACT_2026-12-02.md §1: every socket treats a
// 1008 close as "token expired or session revoked" (refresh once, reconnect
// once) and a 1013 close as "too slow, reconnect and re-read over REST";
// sockets reconnect with the new token after every refresh.

class MemStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

type Listener = (e: { key: string; newValue: string | null; oldValue: string | null }) => void;
let storageListeners: Listener[] = [];

beforeEach(() => {
  vi.resetModules();
  storageListeners = [];
  vi.stubGlobal("localStorage", new MemStorage());
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: Listener) => {
      if (type === "storage") storageListeners.push(fn);
    },
    removeEventListener: () => undefined,
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("socket close codes", () => {
  it("1008 is auth, 1013 is a slow reader, anything else is an ordinary drop", async () => {
    const { socketCloseKind, WS_CLOSE_AUTH, WS_CLOSE_SLOW } = await import("@/lib/socketClose");
    expect(WS_CLOSE_AUTH).toBe(1008);
    expect(WS_CLOSE_SLOW).toBe(1013);
    expect(socketCloseKind(1008)).toBe("auth");
    expect(socketCloseKind(1013)).toBe("slow");
    expect(socketCloseKind(1006)).toBe("other");
    expect(socketCloseKind(1000)).toBe("other");
    expect(socketCloseKind(undefined)).toBe("other");
  });
  it("reads the token a socket URL carries", async () => {
    const { socketToken } = await import("@/lib/socketClose");
    expect(socketToken("wss://x/ws/users/me?token=a%2Bb")).toBe("a+b");
    expect(socketToken("wss://x/ws/secure-chats/r?foo=1&token=t1")).toBe("t1");
    expect(socketToken("wss://x/ws/users/me")).toBe("");
  });
});

describe("socket token renewal after 1008", () => {
  it("refreshes once with the refused token and hands back the new one", async () => {
    const http = await import("@/lib/http");
    const client = await import("@/lib/client");
    const { socketAuth } = await import("@/lib/socketClose");
    client.setToken("old");
    const refresh = vi.fn(async (failed: string) => {
      expect(failed).toBe("old");
      client.setToken("new");
      return "new";
    });
    http.setRefreshHandler(refresh);
    const auth = socketAuth();
    expect(await auth.renew("old")).toBe("new");
    expect(refresh).toHaveBeenCalledTimes(1);
    http.setRefreshHandler(null);
  });
  it("uses a token another request already refreshed, without a second refresh", async () => {
    const http = await import("@/lib/http");
    const client = await import("@/lib/client");
    const { socketAuth } = await import("@/lib/socketClose");
    client.setToken("fresh");
    const refresh = vi.fn(async () => "other");
    http.setRefreshHandler(refresh);
    expect(await socketAuth().renew("stale")).toBe("fresh");
    expect(refresh).not.toHaveBeenCalled();
    http.setRefreshHandler(null);
  });
  it("stays closed when the refresh fails (the refresh handler logs the user out)", async () => {
    const http = await import("@/lib/http");
    const client = await import("@/lib/client");
    const { socketAuth } = await import("@/lib/socketClose");
    client.setToken("old");
    http.setRefreshHandler(async () => null);
    expect(await socketAuth().renew("old")).toBeNull();
    http.setRefreshHandler(async () => {
      throw new Error("network");
    });
    expect(await socketAuth().renew("old")).toBeNull();
    http.setRefreshHandler(null);
  });
  it("does not loop: a second 1008 within a minute stays closed", async () => {
    const http = await import("@/lib/http");
    const client = await import("@/lib/client");
    const { socketAuth, SOCKET_RENEW_COOLDOWN_MS } = await import("@/lib/socketClose");
    let now = 1_000_000;
    client.setToken("t1");
    let n = 1;
    const refresh = vi.fn(async () => {
      n += 1;
      client.setToken(`t${n}`);
      return `t${n}`;
    });
    http.setRefreshHandler(refresh);
    const auth = socketAuth(() => now);
    expect(await auth.renew("t1")).toBe("t2");
    // The new token is refused again right away: no second refresh.
    expect(await auth.renew("t2")).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    now += SOCKET_RENEW_COOLDOWN_MS;
    expect(await auth.renew("t2")).toBe("t3");
    expect(refresh).toHaveBeenCalledTimes(2);
    http.setRefreshHandler(null);
  });
});

describe("token change events", () => {
  it("tells listeners when the token changes in this tab, once per change", async () => {
    const client = await import("@/lib/client");
    const seen: (string | null)[] = [];
    const off = client.onTokenChange((t) => seen.push(t));
    client.setToken("a");
    client.setToken("a");
    client.setToken("b");
    client.setToken(null);
    off();
    client.setToken("c");
    expect(seen).toEqual(["a", "b", null]);
  });
  it("tells listeners when another tab refreshed the token", async () => {
    const client = await import("@/lib/client");
    const seen: (string | null)[] = [];
    client.onTokenChange((t) => seen.push(t));
    for (const fn of storageListeners) fn({ key: "lexgo_token", oldValue: "a", newValue: "b" });
    for (const fn of storageListeners) fn({ key: "lexgo_session", oldValue: "x", newValue: "y" });
    expect(seen).toEqual(["b"]);
  });
});
