// The urgent-advokat direction tree (backend ea4f3b9 / 1976066 / ea638f6,
// handoff 2026-12-06 §17.2 item 2). POST /urgent-advokat/requests now needs
// `direction_path`: the keys from the root down to a LEAF of the tree served
// by GET /urgent-advokat/directions. The tree is edited by admins, so it is
// read at runtime (cached per page load, keyed by its `version`) and never
// hard-coded here; "bilmayman" ("I don't know") is always a valid answer and
// sends the request to an operator for classification.
import { ApiError, asArr, asDict, asNum, asStr, http } from "@/lib/http";

export type DirectionNode = { key: string; title: string; children: DirectionNode[] };
export type DirectionTree = {
  version: string;
  nodes: DirectionNode[];
  unknownKey: string;
  unknownTitle: string;
  maxDepth: number;
  required: boolean;
};

function normNode(v: unknown, depth: number): DirectionNode | null {
  const d = asDict(v);
  const key = asStr(d.key).trim();
  if (!key) return null;
  return {
    key,
    title: asStr(d.title).trim() || key,
    // max_depth is 5 on the server; a deeper tree is cut rather than looped.
    children: depth < 8 ? asArr(d.children).map((c) => normNode(c, depth + 1)).filter((c): c is DirectionNode => !!c) : [],
  };
}

export function normDirectionTree(v: unknown): DirectionTree {
  const d = asDict(v);
  return {
    version: asStr(d.version),
    nodes: asArr(d.nodes).map((n) => normNode(n, 1)).filter((n): n is DirectionNode => !!n),
    unknownKey: asStr(d.unknown_key).trim() || "bilmayman",
    unknownTitle: asStr(d.unknown_title).trim() || "Bilmayman",
    maxDepth: asNum(d.max_depth, 5),
    required: d.required !== false,
  };
}

let cached: Promise<DirectionTree> | null = null;
export function getUrgentDirections(fresh = false): Promise<DirectionTree> {
  if (!cached || fresh) {
    const p = http("/urgent-advokat/directions").then(normDirectionTree);
    cached = p;
    // A failed load is not remembered: the next form opening asks again.
    p.catch(() => {
      if (cached === p) cached = null;
    });
  }
  return cached;
}

// The nodes along `path`, root first; stops at the first key that does not
// match (a tree edited since the pick).
export function nodesAlong(roots: DirectionNode[], path: string[]): DirectionNode[] {
  const out: DirectionNode[] = [];
  let level = roots;
  for (const key of path) {
    const n = level.find((x) => x.key === key);
    if (!n) break;
    out.push(n);
    level = n.children;
  }
  return out;
}

// Complete = every key resolved and the last one has no children.
export function isCompletePath(roots: DirectionNode[], path: string[]): boolean {
  if (!path.length) return false;
  const along = nodesAlong(roots, path);
  return along.length === path.length && along[along.length - 1].children.length === 0;
}

// The road-accident services start one level down: their path is always
// under the YTX node (the server prepends "ytx" itself when it is missing,
// but the full path is sent so the request reads the same everywhere).
export const YTX_KEY = "ytx";
export function rootsFor(tree: DirectionTree, ytxOnly: boolean): { prefix: string[]; roots: DirectionNode[] } {
  if (!ytxOnly) return { prefix: [], roots: tree.nodes };
  const ytx = tree.nodes.find((n) => n.key === YTX_KEY);
  return ytx ? { prefix: [YTX_KEY], roots: ytx.children } : { prefix: [], roots: [] };
}

// 422 refusals of the path: direction_required | direction_invalid |
// direction_incomplete. Anything else → "".
export function directionErrorOf(e: unknown): "" | "direction_required" | "direction_invalid" | "direction_incomplete" {
  if (!(e instanceof ApiError) || e.status !== 422) return "";
  const d = asDict(e.data.detail);
  const code = asStr(d.code ?? e.code ?? e.data.code);
  return code === "direction_required" || code === "direction_invalid" || code === "direction_incomplete" ? code : "";
}

// `direction_path` on a saved record: [{key, title}] (strings tolerated).
export type DirectionStep = { key: string; title: string };
export function normDirectionPath(v: unknown): DirectionStep[] {
  return asArr(v)
    .map((x) => (typeof x === "string" ? { key: x, title: "" } : { key: asStr(asDict(x).key), title: asStr(asDict(x).title) }))
    .filter((s) => s.key || s.title);
}
