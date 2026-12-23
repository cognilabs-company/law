"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth";
import { getIntakeOptions, getReplyOptions, listRecordings, type IntakeOptions, type ReplyOptions } from "./api";
import { laiAnyOn, laiProbeFailed, laiState, noteLaiError, probeLai, subscribeLai, type LaiFeature, type LaiState } from "./gate";

// The options double as the replies/intake probes; kept for the screens so
// they are fetched once per account.
let replyOpts: { owner: string; p: Promise<ReplyOptions> } | null = null;
let intakeOpts: { owner: string; p: Promise<IntakeOptions> } | null = null;

export function replyOptions(owner: string): Promise<ReplyOptions> {
  if (!replyOpts || replyOpts.owner !== owner) {
    const p = getReplyOptions();
    replyOpts = { owner, p };
    p.catch((e) => {
      noteLaiError("replies", e);
      if (replyOpts?.p === p) replyOpts = null;
    });
  }
  return replyOpts.p;
}
export function intakeOptions(owner: string): Promise<IntakeOptions> {
  if (!intakeOpts || intakeOpts.owner !== owner) {
    const p = getIntakeOptions();
    intakeOpts = { owner, p };
    p.catch((e) => {
      noteLaiError("intake", e);
      if (intakeOpts?.p === p) intakeOpts = null;
    });
  }
  return intakeOpts.p;
}

const isSeller = (role?: string) => role === "advocate" || role === "lawyer";

function probe(uid: string): Promise<void> {
  return probeLai(uid, {
    replies: () => replyOptions(uid),
    intake: () => intakeOptions(uid),
    recordings: () => listRecordings({ page: 1 }),
  });
}

function useProbe(): string {
  const { session } = useAuth();
  const uid = isSeller(session?.role) ? session?.id ?? "" : "";
  useEffect(() => {
    if (!uid) return;
    void probe(uid);
  }, [uid]);
  return uid;
}

// "on" only for an advocate/lawyer whose account has the feature.
export function useLaiFeature(f: LaiFeature): LaiState {
  const uid = useProbe();
  const s = useSyncExternalStore(subscribeLai, () => laiState(f), () => "unknown" as LaiState);
  return uid ? s : "off";
}

export function useLaiAny(): boolean {
  const uid = useProbe();
  const on = useSyncExternalStore(subscribeLai, laiAnyOn, () => false);
  return !!uid && on;
}

// Some feature could not be checked (no network, 5xx), and how to look again.
export function useLaiProbe(): { failed: boolean; retry: () => Promise<void> } {
  const owner = useLaiOwner();
  const failed = useSyncExternalStore(subscribeLai, laiProbeFailed, () => false);
  return { failed: !!owner && failed, retry: () => (owner ? probe(owner) : Promise.resolve()) };
}

export function useLaiOwner(): string {
  const { session } = useAuth();
  return isSeller(session?.role) ? session?.id ?? "" : "";
}
