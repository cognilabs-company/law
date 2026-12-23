// The `ui_context` of every agent request (section C): the screen the lawyer
// is looking at, the entity selected on it, the filters in force and whether
// "back" has somewhere to go. Pure builder plus the small store pages report
// their selection and filters to (useAgentSelection / useAgentFilters).
import { agentParams } from "./params";
import { screenOfPath } from "./registry";
import type { AgentRoleTree, AgentUiContext } from "./types";

export const MAX_FILTERS = 16;
const MAX_VALUE = 200;
const MAX_ID = 128;

// Parameters that are not filters: they pick or open one thing.
const NOT_FILTERS = new Set(["focus", "file", "room", "order", "page", "range", "case", "folder"]);

export type ContextInput = {
  role: AgentRoleTree;
  pathname: string;
  search: string;
  selected?: { type: string; id: string } | null;
  filters?: Record<string, string>;
  canGoBack: boolean;
  maxFilters?: number;
};

export function buildUiContext(i: ContextInput): AgentUiContext {
  const here = screenOfPath(i.pathname, i.search, i.role);
  const filters: Record<string, string> = {};
  const limit = Math.max(0, Math.min(MAX_FILTERS, i.maxFilters ?? MAX_FILTERS));
  const add = (k: string, v: string) => {
    if (Object.keys(filters).length >= limit) return;
    const val = String(v ?? "").trim();
    if (!val || val === "all") return;
    filters[k.slice(0, 40)] = val.slice(0, MAX_VALUE);
  };
  for (const [k, v] of Object.entries(i.filters ?? {})) add(k, v);
  for (const [k, v] of Object.entries(agentParams(i.search))) if (!NOT_FILTERS.has(k) && !(k in filters)) add(k, v);
  const pick = i.selected && i.selected.id ? i.selected : here.selected;
  return {
    current_screen: here.screen,
    selected: pick ? { type: pick.type.slice(0, 40), id: pick.id.slice(0, MAX_ID) } : null,
    filters,
    can_go_back: i.canGoBack,
  };
}
