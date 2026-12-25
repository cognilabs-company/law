"use client";

import { useEffect, useSyncExternalStore } from "react";
import { ApiError, errorCode, http } from "@/lib/http";
import { useAuth } from "@/lib/auth";

// Whether this account has the TH AI Agent. Only pilot accounts do; everyone
// else is answered 403 or 404 by the profile, and their menu has no row for
// it. The last answer is remembered, so the row of a pilot account does not
// jump in on every page, and a lost connection does not take it away.
const KEY = "lexgo_thagent:";
const CODES_OFF = /_disabled$|_required$|kill_switch$/;
let owner = "";
let on = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
function set(v: boolean) {
  if (on === v) return;
  on = v;
  listeners.forEach((fn) => fn());
}
const box = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  put: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: asked again next time */
    }
  },
};

// true: has it; false: does not; null: no answer about this account (the
// network, a 5xx, or the agent switched off for everyone for now).
export function capOf(e: unknown): boolean | null {
  if (!(e instanceof ApiError)) return null;
  const code = errorCode(e);
  if (code !== "agent_lawyer_required" && CODES_OFF.test(code)) return null;
  return e.status === 403 || e.status === 404 ? false : null;
}

function probe(uid: string) {
  if (owner === uid) return;
  owner = uid;
  set(box.get(KEY + uid) === "1");
  const answer = (v: boolean | null) => {
    if (owner !== uid || v === null) return;
    box.put(KEY + uid, v ? "1" : "0");
    set(v);
  };
  http("/agent/assistant/profile")
    .then(() => answer(true))
    .catch((e) => {
      answer(capOf(e));
      // No answer at all: the next page looks again. Switched off for
      // everyone is an answer; it is asked again with the next visit.
      if (owner === uid && (!(e instanceof ApiError) || e.status >= 500)) owner = "";
    });
}

export function useThAgentOn(at: string): boolean {
  const { session } = useAuth();
  const uid = session?.role === "advocate" || session?.role === "lawyer" ? session.id : "";
  useEffect(() => {
    if (uid) probe(uid);
  }, [uid, at]);
  const v = useSyncExternalStore(subscribe, () => on, () => false);
  return !!uid && v;
}
