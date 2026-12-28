"use client";

import { useCallback, useEffect, useState } from "react";
import type { LegalLang } from "@/lib/legal";
import { listRegistrationDocs, type RegistrationDoc, type RegistrationRole } from "@/lib/services/backend";

// A server that never answers ends in the error state with its retry.
const TIMEOUT_MS = 30_000;
const NONE: readonly RegistrationDoc[] = [];

export type RegistrationDocs = { status: "loading" | "ready" | "error"; docs: readonly RegistrationDoc[]; reload: () => void };

// The chosen role's sign-up documents, in the page's language. Kept by role
// and language: another choice aborts the request under way, and an answer
// that arrives late belongs to a key nobody reads any more. No role (or one
// with a flow of its own) asks for nothing. Another `rev` loads them anew.
export function useRegistrationDocs(role: RegistrationRole | null, lang: LegalLang, rev = ""): RegistrationDocs {
  const [round, setRound] = useState(0);
  const key = role ? `${role}:${lang}:${rev}:${round}` : "";
  const [got, setGot] = useState<{ key: string; docs: readonly RegistrationDoc[] | null }>({ key: "", docs: null });
  useEffect(() => {
    if (!role) return;
    const ctl = new AbortController();
    let live = true;
    const done = (docs: readonly RegistrationDoc[] | null) => {
      if (live) setGot({ key, docs });
    };
    const timer = setTimeout(() => {
      done(null);
      live = false;
      ctl.abort();
    }, TIMEOUT_MS);
    listRegistrationDocs(role, lang, ctl.signal)
      .then(done, () => done(null))
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [role, lang, key]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  if (!key || got.key !== key) return { status: "loading", docs: NONE, reload };
  return got.docs ? { status: "ready", docs: got.docs, reload } : { status: "error", docs: NONE, reload };
}

// What a person agreed to: this document at this version, for this role. Read
// in another language it is the same document; another version starts unticked.
export type RegistrationTick = { role: RegistrationRole; id: string; version: string };
const same = (t: RegistrationTick, role: RegistrationRole, d: RegistrationDoc) => t.role === role && t.id === d.id && t.version === d.version;
export const isTicked = (ticks: readonly RegistrationTick[], role: RegistrationRole, d: RegistrationDoc) => ticks.some((t) => same(t, role, d));
export function withTick(ticks: readonly RegistrationTick[], role: RegistrationRole, d: RegistrationDoc, on: boolean): RegistrationTick[] {
  const rest = ticks.filter((t) => !same(t, role, d));
  return on ? [...rest, { role, id: d.id, version: d.version }] : rest;
}

// How a refusal is put right (contract "Recovery"): `again` = the texts are
// loaded anew and asked again, the pending code is dropped; `down` = the
// server has no documents to offer right now.
export function consentFault(code: string): "again" | "down" | "" {
  if (code === "registration_consent_required" || code === "registration_terms_changed" || code === "registration_consent_restart_required") return "again";
  return code === "registration_terms_unavailable" ? "down" : "";
}
