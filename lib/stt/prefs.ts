"use client";
// Whether live dictation is open to this account, and in which language and
// alphabet it writes (GET/PUT /me/stt-preferences).
//
// The backend opens the feature account by account (only the pilot account
// for now); everyone else gets 404 here. So a 404, or any failed read, means
// "no dictation": the button and the settings card stay hidden and the chat
// keeps its voice messages. One read per signed-in account, shared by every
// composer and the settings card.
import { useEffect, useSyncExternalStore } from "react";
import { ApiError, http } from "@/lib/http";
import { isSttVariant, normSttPrefs, type SttPrefs, type SttVariant } from "./protocol";

export type SttState = { status: "idle" | "loading" | "on" | "off"; prefs: SttPrefs | null; saving: boolean };

const IDLE: SttState = { status: "idle", prefs: null, saving: false };
let owner = "";
let state: SttState = IDLE;
let loading: Promise<void> | null = null;
// The variant the server holds, and the newest one the user picked while an
// earlier pick was still being saved.
let stored: SttVariant | null = null;
let wanted: SttVariant | null = null;
let running: Promise<boolean> | null = null;
const subs = new Set<() => void>();

function set(next: SttState) {
  state = next;
  for (const fn of subs) fn();
}

export async function getSttPrefs(): Promise<SttPrefs> {
  return normSttPrefs(await http("/me/stt-preferences"));
}

// Answers with the variant the server stored (the chosen one when the reply
// does not echo it).
export async function putSttPrefs(variant: SttVariant): Promise<SttVariant> {
  const raw = await http("/me/stt-preferences", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ variant }) });
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const inner = d.data && typeof d.data === "object" ? (d.data as Record<string, unknown>) : d;
  return isSttVariant(inner.variant) ? inner.variant : variant;
}

let retry = false;
function load(forUser: string) {
  if (owner !== forUser) {
    owner = forUser;
    loading = null;
    stored = null;
    wanted = null;
    running = null;
    set(IDLE);
  }
  if (forUser && retry && state.status === "off") {
    loading = null;
    set(IDLE);
  }
  retry = false;
  if (!forUser || loading || state.status !== "idle") return;
  set({ ...state, status: "loading" });
  const mine = forUser;
  loading = getSttPrefs().then(
    (prefs) => {
      if (owner === mine) set({ status: "on", prefs, saving: false });
    },
    (e: unknown) => {
      if (owner !== mine) return;
      set({ status: "off", prefs: null, saving: false });
      // "Not opened for this account" is final; a dropped connection or a
      // server error is asked again by the next page that needs it.
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) retry = true;
    },
  );
}

// The server said live_stt_disabled mid-way: hide the button for this account
// until the page is reloaded.
export function markSttDisabled(): void {
  set({ status: "off", prefs: null, saving: false });
}

// Saves the choice. It shows at once; picks made while one is being saved are
// not lost, the last one wins. The server's own comes back if it refuses.
export function chooseSttVariant(variant: SttVariant): Promise<boolean> {
  const cur = state.prefs;
  if (!cur || cur.variant === variant) return running ?? Promise.resolve(true);
  stored ??= cur.variant;
  wanted = variant;
  set({ ...state, prefs: { ...cur, variant }, saving: true });
  return (running ??= save(owner));
}

async function save(mine: string): Promise<boolean> {
  let ok = true;
  while (owner === mine && wanted) {
    const v = wanted;
    wanted = null;
    try {
      stored = await putSttPrefs(v);
      ok = true;
    } catch {
      ok = false;
    }
  }
  if (owner !== mine) return ok;
  running = null;
  if (state.prefs && stored) set({ ...state, prefs: { ...state.prefs, variant: stored }, saving: false });
  stored = null;
  return ok;
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
const read = () => state;
const readServer = () => IDLE;

export function useSttPrefs(userId: string | undefined | null): SttState {
  useEffect(() => {
    load(userId ?? "");
  }, [userId]);
  const s = useSyncExternalStore(subscribe, read, readServer);
  return owner === (userId ?? "") ? s : IDLE;
}

// Test hook: forget everything (unit tests run several accounts).
export function resetSttPrefs(): void {
  owner = "";
  loading = null;
  stored = null;
  wanted = null;
  running = null;
  retry = false;
  set(IDLE);
}

// The account's dictation variant if the prefs are already known (null for
// accounts without dictation). Reads only — never triggers the GET itself.
const readVariant = () => state.prefs?.variant ?? null;
const readNoVariant = () => null;
export function useSttVariant(): SttVariant | null {
  return useSyncExternalStore(subscribe, readVariant, readNoVariant);
}
