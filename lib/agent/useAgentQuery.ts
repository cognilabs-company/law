"use client";

// Pages read the agent's query parameters (section I.3) when they mount and
// whenever an agent navigation changes them, apply them to their local state
// ONCE, and then leave the lawyer in control. Nothing is persisted: leaving
// the screen drops the page's state, and a screen opened without the
// parameters starts at "Hammasi" as always.
//
// Reads window.location instead of useSearchParams() so no page needs a new
// Suspense boundary; AgentHost announces its own navigations.
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname } from "@/i18n/navigation";

export const AGENT_URL_EVENT = "lexgo:agent-url";

export function announceAgentUrl(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AGENT_URL_EVENT));
}

export function useAgentQuery(keys: readonly string[], apply: (sp: URLSearchParams) => void): void {
  const pathname = usePathname();
  const ref = useRef(apply);
  useLayoutEffect(() => {
    ref.current = apply;
  });
  const last = useRef("");
  const keyList = keys.join(",");
  useEffect(() => {
    const names = keyList.split(",");
    const check = () => {
      const sp = new URLSearchParams(window.location.search);
      if (!names.some((k) => sp.get(k))) {
        last.current = "";
        return;
      }
      const sig = names.map((k) => `${k}=${sp.get(k) ?? ""}`).join("&");
      if (sig === last.current) return;
      last.current = sig;
      ref.current(sp);
    };
    check();
    window.addEventListener(AGENT_URL_EVENT, check);
    window.addEventListener("popstate", check);
    return () => {
      window.removeEventListener(AGENT_URL_EVENT, check);
      window.removeEventListener("popstate", check);
    };
  }, [pathname, keyList]);
}

// The lawyer removed the agent's filter: drop its parameters from the
// address too, so a reload or "back" does not bring it back.
export function dropAgentQuery(keys: readonly string[]): void {
  const url = new URL(window.location.href);
  let changed = false;
  for (const k of keys) {
    if (url.searchParams.has(k)) {
      url.searchParams.delete(k);
      changed = true;
    }
  }
  if (changed) window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}
