"use client";

import { useCallback, useSyncExternalStore } from "react";
import { phoneDock } from "@/lib/phone/dock";

// Whether the bar has room for the launcher: always, or while a media query
// (the bar's own breakpoints) holds.
function useFits(media?: string): boolean {
  const subscribe = useCallback(
    (fn: () => void) => {
      if (!media) return () => {};
      const m = window.matchMedia(media);
      m.addEventListener("change", fn);
      return () => m.removeEventListener("change", fn);
    },
    [media],
  );
  return useSyncExternalStore(subscribe, () => (media ? window.matchMedia(media).matches : true), () => !media);
}

// The place for the phone's launcher in a page's own top bar (the operator
// workspace, the sales supervisor's, the admin and staff portals): while it
// is mounted, and the bar has room for it (`media`), the launcher sits here
// among the bar's tools instead of floating over the page. It takes no room
// of its own.
export default function PhoneDock({ media }: { media?: string }) {
  const fits = useFits(media);
  const ref = useCallback(
    (el: HTMLSpanElement | null) => {
      if (!el || !fits) return;
      phoneDock.set(el);
      return () => phoneDock.release(el);
    },
    [fits],
  );
  return <span ref={ref} className="thp-dock" style={{ display: "contents" }} />;
}
