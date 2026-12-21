"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { http } from "@/lib/http";
import { SPACES, isSpace, type Space } from "@/components/workspace/wsCore";

type Entry = { owner: string; list: Space[] };

let cache: Entry | null = null;
let inflight: { owner: string; run: Promise<Space[] | null> } | null = null;

function parse(raw: unknown): Space[] {
  const d = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const given = Array.isArray(d.spaces) ? d.spaces.filter((v): v is string => typeof v === "string") : [];
  const known = new Set(given.filter(isSpace));
  return SPACES.filter((s) => known.has(s));
}

function load(owner: string): Promise<Space[] | null> {
  if (inflight && inflight.owner === owner) return inflight.run;
  const run = http<unknown>("/workspace/spaces")
    .then((raw) => {
      const list = parse(raw);
      cache = { owner, list };
      return list;
    })
    .catch(() => null)
    .finally(() => {
      if (inflight && inflight.run === run) inflight = null;
    });
  inflight = { owner, run };
  return run;
}

export function useWorkspaceSpaces(): Space[] {
  const { session, ready } = useAuth();
  const owner = session?.token ? session.id || session.phone || "" : "";
  const [got, setGot] = useState<Entry | null>(cache);

  useEffect(() => {
    if (!ready || !owner) return;
    if (cache && cache.owner === owner) return;
    let alive = true;
    void load(owner).then((list) => {
      if (alive && list) setGot({ owner, list });
    });
    return () => {
      alive = false;
    };
  }, [ready, owner]);

  if (!owner) return [];
  const hit = cache && cache.owner === owner ? cache : got && got.owner === owner ? got : null;
  return hit ? hit.list : [];
}

export type Shortcut = { space: Space; href: string; label: string; hint: string };

const SHORTCUTS: Shortcut[] = [
  {space:"pro",href:"/workspace/pro/agent",label:"TH AI Agent",hint:"Ovoz, vazifalar va eslatmalar"},
  {space:"admin",href:"/workspace/admin/agent",label:"TH AI Agent",hint:"Foydalanish va tahrirlar"},
  { space: "pro", href: "/workspace/pro/practice", label: "Amaliyot", hint: "Yurist va advokatlar faoliyati" },
  { space: "legal", href: "/workspace/legal/documents", label: "Hujjatlar", hint: "Yuridik hujjatlar ro'yxati" },
  { space: "admin", href: "/workspace/admin/expenses", label: "Xarajatlar", hint: "Xarajatlar hisobi" },
  { space: "crm", href: "/workspace/crm/inbox", label: "CRM qutisi", hint: "Mijozlar murojaatlari" },
  { space: "marketing", href: "/workspace/marketing/inbox", label: "Marketing qutisi", hint: "Kelgan murojaatlar" },
  { space: "developer", href: "/workspace/developer/inbox", label: "Dasturchi qutisi", hint: "Ishlab chiqish so'rovlari" },
];

export const shortcutsFor = (spaces: readonly Space[]): Shortcut[] => SHORTCUTS.filter((s) => spaces.includes(s.space));
