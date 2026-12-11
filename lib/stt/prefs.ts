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
import { http } from "@/lib/http";
import { isSttVariant, normSttPrefs, type SttPrefs, type SttVariant } from "./protocol";

export type SttState = { status: "idle" | "loading" | "on" | "off"; prefs: SttPrefs | null; saving: boolean };

const IDLE: SttState = { status: "idle", prefs: null, saving: false };
let owner = "";
let state: SttState = IDLE;
let loading: Promise<void> | null = null;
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

function load(forUser: string) {
  if (owner !== forUser) {
    owner = forUser;
    loading = null;
    set(IDLE);
  }
  if (!forUser || loading || state.status !== "idle") return;
  set({ ...state, status: "loading" });
  const mine = forUser;
  loading = getSttPrefs().then(
    (prefs) => {
      if (owner === mine) set({ status: "on", prefs, saving: false });
    },
    () => {
      if (owner === mine) set({ status: "off", prefs: null, saving: false });
    },
  );
}

// The server said live_stt_disabled mid-way: hide the button for this account
// until the page is reloaded.
export function markSttDisabled(): void {
  set({ status: "off", prefs: null, saving: false });
}

// Saves the choice; the old one comes back if the server refuses it.
export async function chooseSttVariant(variant: SttVariant): Promise<boolean> {
  const before = state;
  if (!before.prefs || before.prefs.variant === variant) return true;
  set({ ...before, prefs: { ...before.prefs, variant }, saving: true });
  try {
    const saved = await putSttPrefs(variant);
    set({ status: "on", prefs: { variants: before.prefs.variants, variant: saved }, saving: false });
    return true;
  } catch {
    set({ ...before, saving: false });
    return false;
  }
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
  set(IDLE);
}

// The account's dictation variant if the prefs are already known (null for
// accounts without dictation). Reads only — never triggers the GET itself.
const readVariant = () => state.prefs?.variant ?? null;
const readNoVariant = () => null;
export function useSttVariant(): SttVariant | null {
  return useSyncExternalStore(subscribe, readVariant, readNoVariant);
}
