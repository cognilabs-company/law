"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth";

// The services this client opened last (2026-12-21 web guide §2, client
// home). The backend keeps no such list for a client, so it lives in this
// browser, apart for each account: which service, from whom, and when. No
// price is kept — it may change, and the purchase reads the current one.
export type RecentService = { id: string; title: string; category: string; sellerId: string; sellerName: string; at: number };
export const RECENT_MAX = 6;
const KEY = "th.recentServices.v1";
const keyOf = (userId: string) => `${KEY}:${userId}`;

// Newest first; the same service from the same specialist once.
export function addRecent(list: readonly RecentService[], s: RecentService): RecentService[] {
  return [s, ...list.filter((x) => x.id !== s.id || x.sellerId !== s.sellerId)].slice(0, RECENT_MAX);
}
export function parseRecent(raw: string | null): RecentService[] {
  try {
    const v: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(v)) return [];
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    return v
      .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
      .map((x) => ({ id: str(x.id), title: str(x.title), category: str(x.category), sellerId: str(x.sellerId), sellerName: str(x.sellerName), at: typeof x.at === "number" ? x.at : 0 }))
      .filter((x) => x.id && x.title)
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}
// Back to the service: the specialist's page opens it if it is still on sale
// there; without a specialist, those who offer it are listed.
export const recentHref = (s: RecentService): string =>
  s.sellerId ? `/portal/client/lawyers/${encodeURIComponent(s.sellerId)}?buy=${encodeURIComponent(s.id)}` : `/portal/client/lawyers?service=${encodeURIComponent(s.id)}`;

const subs = new Set<() => void>();
const cache = new Map<string, { raw: string | null; list: RecentService[] }>();
const NONE: RecentService[] = [];
function read(userId: string): RecentService[] {
  if (!userId) return NONE;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(keyOf(userId));
  } catch {
    return NONE;
  }
  const hit = cache.get(userId);
  if (hit && hit.raw === raw) return hit.list;
  const list = parseRecent(raw);
  cache.set(userId, { raw, list });
  return list;
}
const subscribe = (fn: () => void) => {
  subs.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    subs.delete(fn);
    window.removeEventListener("storage", fn);
  };
};

export function useRecentServices(): RecentService[] {
  const { session } = useAuth();
  const id = session?.role === "client" ? session.id : "";
  return useSyncExternalStore(subscribe, () => read(id), () => NONE);
}

// Called where a client opens a service to see its scope and price.
export function useRememberService(service: { id: string; title: string; categoryTitle: string } | null | undefined, sellerId: string, sellerName: string): void {
  const { session } = useAuth();
  const user = session?.role === "client" ? session.id : "";
  const id = service?.id ?? "";
  const title = service?.title ?? "";
  const category = service?.categoryTitle ?? "";
  useEffect(() => {
    if (!user || !id || !title) return;
    try {
      localStorage.setItem(keyOf(user), JSON.stringify(addRecent(read(user), { id, title, category, sellerId, sellerName, at: Date.now() })));
    } catch {
      return; // storage off: nothing to remember
    }
    subs.forEach((fn) => fn());
  }, [user, id, title, category, sellerId, sellerName]);
}
