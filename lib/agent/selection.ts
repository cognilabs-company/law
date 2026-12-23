"use client";

// What pages tell the agent about the screen (section I.1, lib/agent/context):
// the entity in focus (useAgentSelection, like useAiSelection) and the
// filters in force (useAgentFilters). The last page to report wins; a page
// that unmounts takes its report with it.
import { useEffect } from "react";

type Sel = { type: string; id: string };

let selection: Sel | null = null;
let filters: Record<string, string> = {};

export function agentSelection(): Sel | null {
  return selection;
}

export function agentFilters(): Record<string, string> {
  return filters;
}

export function useAgentSelection(type: string, id: string | number | null | undefined): void {
  const v = id == null ? "" : String(id);
  useEffect(() => {
    if (!type || !v) return;
    const mine = { type, id: v };
    selection = mine;
    return () => {
      if (selection === mine) selection = null;
    };
  }, [type, v]);
}

export function useAgentFilters(next: Record<string, string | null | undefined>): void {
  const key = JSON.stringify(next);
  useEffect(() => {
    const mine: Record<string, string> = {};
    for (const [k, v] of Object.entries(JSON.parse(key) as Record<string, string | null>)) if (v) mine[k] = v;
    filters = mine;
    return () => {
      if (filters === mine) filters = {};
    };
  }, [key]);
}
