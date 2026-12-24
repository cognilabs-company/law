"use client";

import { useSyncExternalStore } from "react";

// Where the phone's launcher sits: a page's top bar offers a place
// (components/crm/PhoneDock) while it is on screen; without one the launcher
// floats at the bottom-right.
let place: HTMLElement | null = null;
const subs = new Set<() => void>();

export const phoneDock = {
  get: (): HTMLElement | null => place,
  set: (el: HTMLElement | null): void => {
    if (el === place) return;
    place = el;
    subs.forEach((fn) => fn());
  },
  // Only the place that is gone is given up: a new page's bar may already
  // have offered its own.
  release: (el: HTMLElement): void => {
    if (place === el) phoneDock.set(null);
  },
  subscribe: (fn: () => void): (() => void) => {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
};

export function usePhoneDock(): HTMLElement | null {
  return useSyncExternalStore(phoneDock.subscribe, phoneDock.get, () => null);
}
