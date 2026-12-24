"use client";

import { useEffect, useState, type RefObject } from "react";

// A floating helper (the cabinet's robot, the public site's AI button) sits
// over the page, so sooner or later a button scrolls under it. It has a list
// of places, best first, and takes the first one with no control under it; the
// last place is a sliver in the page's side margin, where nothing is.

export type Box = { left: number; top: number; right: number; bottom: number };

const CONTROLS = 'a[href],button,input,select,textarea,summary,label,[role="button"],[role="tab"],[role="checkbox"],[role="switch"],[role="radio"]';

const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The first place nothing sits under; the last one when all are taken. */
export function pickSpot(spots: Box[], controls: Box[]): number {
  const free = spots.findIndex((s) => !controls.some((c) => overlap(s, c)));
  return free < 0 ? spots.length - 1 : free;
}

function controlsNear(area: Box, self: Element): Box[] {
  const found: Box[] = [];
  for (const el of document.querySelectorAll(CONTROLS)) {
    if (self.contains(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || !overlap(r, area)) continue;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    found.push(r);
  }
  return found;
}

const WAIT_MS = 220;

/** Index of the place to stand in. `spots` must be stable (module level or memoised). */
export function useClearSpot(ref: RefObject<Element | null>, spots: () => Box[], on = true): number {
  const [spot, setSpot] = useState(0);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const look = () => {
      timer = 0;
      const self = ref.current;
      if (!self) return;
      const list = spots();
      const area = list.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }));
      setSpot(pickSpot(list, controlsNear(area, self)));
    };
    // Scrolling restarts the wait; a page that keeps changing does not, or a
    // live list would put the look off for ever.
    const later = () => {
      if (!timer) timer = window.setTimeout(look, WAIT_MS);
    };
    const afterScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(look, WAIT_MS);
    };
    later();
    const seen = new MutationObserver(later);
    seen.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("scroll", afterScroll, { capture: true, passive: true });
    window.addEventListener("resize", afterScroll);
    return () => {
      window.clearTimeout(timer);
      seen.disconnect();
      window.removeEventListener("scroll", afterScroll, { capture: true });
      window.removeEventListener("resize", afterScroll);
    };
  }, [ref, spots, on]);
  return spot;
}
