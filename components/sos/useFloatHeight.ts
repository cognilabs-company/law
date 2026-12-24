"use client";

import { useEffect, type RefObject } from "react";

// A card fixed in the corner (an SOS offer, an operator's permission
// request) publishes its height as a CSS variable on <html>, so the page
// can add that much room at its end (wsos.css) and its last row scrolls
// clear of the card instead of hiding under it.
export function useFloatHeight(ref: RefObject<HTMLElement | null>, name: string, active: boolean) {
  useEffect(() => {
    const el = ref.current;
    const root = document.documentElement;
    if (!active || !el) {
      root.style.removeProperty(name);
      return;
    }
    const put = () => root.style.setProperty(name, `${Math.ceil(el.getBoundingClientRect().height)}px`);
    put();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(put);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      root.style.removeProperty(name);
    };
  }, [ref, name, active]);
}
