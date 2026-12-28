"use client";

import { useCallback, useEffect, useState } from "react";
import type { LegalLang } from "@/lib/legal";
import { CONSENTS_KEY, claimPendingRegistration, flushConsents, readAccepted, recordAccepted, shouldRecheck } from "@/lib/consents";
import { ApiError } from "@/lib/http";
import { listMyConsents, listRequiredConsents, type AcceptedConsentRef, type RegistrationRole } from "@/lib/services/backend";
import { useRegistrationDocs, type RegistrationDocs } from "@/lib/useRegistrationDocs";

const FLUSH_TICK_MS = 60_000;
const RETRY_MS = 30_000;
const MAX_RETRY_MS = 10 * 60_000;

type Ref = { id: string; version: string };

// The sign-up role of an account, by the backend's own role name. Staff have
// no sign-up documents (the server refuses the question), and a session whose
// role is not known yet is asked about once /auth/me has named it.
const ROLES: readonly string[] = ["client", "advokat", "yurist", "advokat_tashkiloti"] satisfies RegistrationRole[];
export const signUpRole = (backendRole: string | undefined): RegistrationRole | null =>
  backendRole && ROLES.includes(backendRole) ? (backendRole as RegistrationRole) : null;

// A document is accepted at the version the server serves now, and no other.
export function outstanding<T extends Ref>(docs: readonly T[], accepted: readonly Ref[]): T[] {
  return docs.filter((d) => !accepted.some((a) => a.id === d.id && a.version === d.version));
}

// Worth asking again by itself; a refusal waits for the next visit.
const passing = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500;

export type OutstandingDocs = {
  // Something is still to be accepted.
  open: boolean;
  // The sign-up documents not accepted yet, as the sign-up step takes them.
  res: RegistrationDocs;
  // One of them was accepted on this device at another version.
  updated: boolean;
  saved: (docs: readonly AcceptedConsentRef[]) => void;
  // The documents and the account's acceptances are read anew.
  refresh: () => void;
};

// What a signed-in account still has to accept: the documents its role accepts
// at sign-up, less those the server has from it. If the server cannot say, the
// person is let on and it is asked again later; once something is known to be
// outstanding, its text comes from the server or not at all.
export function useOutstandingDocs(role: RegistrationRole | null, id: string, phone: string, lang: LegalLang): OutstandingDocs {
  const key = role && (id || phone) ? `${id || phone}:${role}` : "";
  const [round, setRound] = useState(0);
  const [known, setKnown] = useState<{ key: string; required: AcceptedConsentRef[]; accepted: AcceptedConsentRef[] } | null>(null);

  useEffect(() => {
    if (!role || !key) return;
    let live = true;
    let fails = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async (force: boolean) => {
      claimPendingRegistration(id, phone);
      void flushConsents(id, phone);
      if (!shouldRecheck(force)) return;
      clearTimeout(timer);
      try {
        const [required, accepted] = await Promise.all([listRequiredConsents(role), listMyConsents("uz")]);
        if (!live) return;
        fails = 0;
        recordAccepted(id, phone, accepted, { synced: true });
        // What was accepted here while this was being read still counts.
        setKnown((k) => ({ key, required, accepted: [...accepted, ...(k?.key === key ? outstanding(k.accepted, accepted) : [])] }));
      } catch (e) {
        if (live && passing(e)) timer = setTimeout(() => void run(true), Math.min(RETRY_MS * 2 ** fails++, MAX_RETRY_MS));
      }
    };
    void run(true);
    const onWake = () => {
      if (document.visibilityState === "visible") void run(false);
    };
    const tick = setInterval(() => {
      if (document.visibilityState === "visible") void flushConsents(id, phone);
    }, FLUSH_TICK_MS);
    // Accepted in another tab: what it saved is not asked for here.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== CONSENTS_KEY) return;
      const there = readAccepted(id, phone).filter((r) => r.synced);
      setKnown((k) => (k?.key === key && outstanding(k.required, k.accepted).length ? { ...k, accepted: [...k.accepted, ...there] } : k));
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("storage", onStorage);
    return () => {
      live = false;
      clearTimeout(timer);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("storage", onStorage);
    };
  }, [role, key, id, phone, round]);

  const mine = known?.key === key ? known : null;
  const need = mine ? outstanding(mine.required, mine.accepted) : [];
  // Documents replaced since the texts were loaded load the new ones.
  const rev = mine ? mine.required.map((d) => `${d.id}@${d.version}`).join() : "";
  const all = useRegistrationDocs(need.length ? role : null, lang, rev);
  const res: RegistrationDocs = { ...all, docs: outstanding(all.docs, mine?.accepted ?? []) };
  const open = need.length > 0 && !(res.status === "ready" && !res.docs.length);

  const saved = useCallback((docs: readonly AcceptedConsentRef[]) => {
    if (docs.length) setKnown((k) => (k?.key === key ? { ...k, accepted: [...k.accepted, ...docs] } : k));
  }, [key]);
  const reload = all.reload;
  const refresh = useCallback(() => {
    setRound((n) => n + 1);
    reload();
  }, [reload]);
  const before = open ? readAccepted(id, phone) : [];
  const updated = need.some((d) => before.some((r) => r.slug === d.slug && r.version !== d.version));
  return { open, res, updated, saved, refresh };
}
