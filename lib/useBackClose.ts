"use client";

import { useEffect, useRef } from "react";

// A layer that fills a phone's screen: Back closes it like a page instead of
// leaving the page (and the form) under it. It gets a history entry of its
// own, taken back a tick after it closes: React's development remount finds
// the entry still there and keeps it.
const leaving = new Map<string, ReturnType<typeof setTimeout>>();

export function useBackClose(mark: string, onClose: () => void): void {
  const popped = useRef(false);
  useEffect(() => {
    popped.current = false;
    clearTimeout(leaving.get(mark));
    if (!window.history.state?.[mark]) window.history.pushState({ ...window.history.state, [mark]: true }, "");
    const onPop = () => {
      popped.current = true;
      onClose();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (popped.current) return;
      leaving.set(mark, setTimeout(() => {
        if (window.history.state?.[mark]) window.history.back();
      }, 0));
    };
  }, [mark, onClose]);
}
