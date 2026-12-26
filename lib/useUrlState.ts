"use client";

import { useCallback } from "react";
import { useSearchParams } from "next/navigation";

// Page state kept in the address: Back from another page, a reload and a
// copied link bring the same view. An empty value removes its key.
export function useUrlState(): [URLSearchParams, (patch: Record<string, string | null | undefined>) => void] {
  const params = useSearchParams();
  const put = useCallback((patch: Record<string, string | null | undefined>) => {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(patch)) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  return [params as unknown as URLSearchParams, put];
}
