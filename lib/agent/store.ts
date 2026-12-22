"use client";

// The agent window's state lives here, not in a page (section I): the
// conversation, whether the window is open and the tour/prefill on screen
// survive every navigation inside the cabinet.
import { useSyncExternalStore } from "react";
import type { VoiceInfo } from "@/lib/services/lawyerAgent";
import type { AgentCard, AgentResults, AgentSuggestion, TourStep, UiMode } from "./types";

export type AgentMsg =
  | { kind: "me"; id: string; text: string; voice?: boolean }
  | {
      kind: "agent";
      id: string;
      text: string;
      runId: string;
      mode: UiMode;
      cards: AgentCard[];
      results: AgentResults[];
      suggestions: AgentSuggestion[];
      approvalIds: string[];
      voice?: boolean;
    }
  | { kind: "note"; id: string; text: string; cards: AgentCard[] }
  | { kind: "err"; id: string; text: string; retry: string };

export type AgentAvail = "unknown" | "on" | "off";

export type AgentState = {
  avail: AgentAvail;
  voice: VoiceInfo | null;
  // 404 agent_ui_disabled: plain chat, no screen driving.
  uiOff: boolean;
  open: boolean;
  // On a phone, the window folded to a bar with the latest answer, so the
  // page the agent is showing stays in view.
  peek: boolean;
  // On a desktop the window moves to the left when it would cover the item
  // the agent points at.
  side: "right" | "left";
  busy: boolean;
  progress: string;
  msgs: AgentMsg[];
  tour: { steps: TourStep[]; index: number } | null;
  // The form the agent filled ("advocate.tasks.form"), until the lawyer
  // saves or closes it.
  prefill: string;
};

const INITIAL: AgentState = { avail: "unknown", voice: null, uiOff: false, open: false, peek: false, side: "right", busy: false, progress: "", msgs: [], tour: null, prefill: "" };

let state: AgentState = INITIAL;
const listeners = new Set<() => void>();
const MAX_MSGS = 60;

export function agentState(): AgentState {
  return state;
}

export function patchAgent(p: Partial<AgentState>): void {
  state = { ...state, ...p };
  listeners.forEach((fn) => fn());
}

export function pushAgentMsg(m: AgentMsg): void {
  patchAgent({ msgs: [...state.msgs, m].slice(-MAX_MSGS) });
}

export function resetAgent(): void {
  state = INITIAL;
  listeners.forEach((fn) => fn());
}

export function subscribeAgent(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const server = () => INITIAL;

export function useAgent(): AgentState {
  return useSyncExternalStore(subscribeAgent, agentState, server);
}

export function useAgentOn(): boolean {
  return useSyncExternalStore(subscribeAgent, () => state.avail === "on", () => false);
}

// Whether this account has the agent, once the first answer about it is in:
// a robot pressed in the first second must not open the other assistant.
export function whenAgentKnown(ms = 1500): Promise<boolean> {
  if (state.avail !== "unknown") return Promise.resolve(state.avail === "on");
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      off();
      resolve(state.avail === "on");
    };
    const timer = setTimeout(done, ms);
    const off = subscribeAgent(() => {
      if (state.avail !== "unknown") done();
    });
  });
}

export function openAgent(): void {
  patchAgent({ open: true, peek: false });
}

export function closeAgent(): void {
  patchAgent({ open: false, peek: false, side: "right" });
}

// The form the agent prefilled, for the page to show its note.
export function useAgentPrefill(form: string): boolean {
  return useSyncExternalStore(subscribeAgent, () => state.prefill === form, () => false);
}

export function clearAgentPrefill(form?: string): void {
  if (!state.prefill || (form && state.prefill !== form)) return;
  patchAgent({ prefill: "" });
}

let seq = 0;
export const agentMsgId = () => `am${Date.now().toString(36)}${(++seq).toString(36)}`;
