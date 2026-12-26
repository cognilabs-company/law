"use client";

import { useEffect, useSyncExternalStore } from "react";
import { listFamilyReviews } from "@/lib/services/family";

// Whether this account checks family documents. One person is assigned by an
// administrator, and only the queue itself knows who: an account it answers
// sees the menu item, any other does not (guide 2026-12-26).
type State = { owner: string; ok: boolean; n: number };
let state: State = { owner: "", ok: false, n: 0 };
let asked = "";
const subs = new Set<() => void>();
const NONE: State = { owner: "", ok: false, n: 0 };

export function setFamilyReviewer(owner: string, ok: boolean, n = 0): void {
  asked = owner;
  if (state.owner === owner && state.ok === ok && state.n === n) return;
  state = { owner, ok, n };
  subs.forEach((f) => f());
}

export function useFamilyReviewer(owner: string, mayBe: boolean): { ok: boolean; n: number } {
  const s = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => state,
    () => NONE,
  );
  useEffect(() => {
    if (!mayBe || !owner || asked === owner) return;
    asked = owner;
    listFamilyReviews().then(
      (l) => setFamilyReviewer(owner, true, l.length),
      () => setFamilyReviewer(owner, false),
    );
  }, [mayBe, owner]);
  return mayBe && !!owner && s.owner === owner ? s : NONE;
}
