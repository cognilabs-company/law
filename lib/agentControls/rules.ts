// Pure rules behind the advocate agent controls (contract "Advocate Agent:
// Web Backend Completion", backend db255a0). Kept free of React and fetch so
// tests/unit/agentControls.test.ts can pin them.

import type { Dependencies } from "@/lib/services/agentWorkflows";

// ── Workflow dependencies ─────────────────────────────────────────────
export type DependencyProblem = { kind: "unknown" | "self" | "duplicate" | "cycle"; order: string };

// The backend refuses dependencies that point outside the selection, at the
// order itself, twice at the same prerequisite, or round in a circle. The
// form checks the same before sending.
export function dependencyProblems(orderIds: string[], deps: Dependencies): DependencyProblem[] {
  const out: DependencyProblem[] = [];
  const picked = new Set(orderIds);
  for (const [order, prereqs] of Object.entries(deps)) {
    if (!picked.has(order)) out.push({ kind: "unknown", order });
    const seen = new Set<string>();
    for (const p of prereqs) {
      if (p === order) out.push({ kind: "self", order });
      else if (!picked.has(p)) out.push({ kind: "unknown", order: p });
      if (seen.has(p)) out.push({ kind: "duplicate", order });
      seen.add(p);
    }
  }
  const cyc = cycleOf(deps);
  if (cyc) out.push({ kind: "cycle", order: cyc });
  return out;
}

// One order on a cycle, or "" when the graph has none.
export function cycleOf(deps: Dependencies): string {
  const state = new Map<string, 1 | 2>();
  const visit = (n: string): string => {
    const s = state.get(n);
    if (s === 1) return n;
    if (s === 2) return "";
    state.set(n, 1);
    for (const p of deps[n] ?? []) {
      if (p === n) return n;
      const hit = visit(p);
      if (hit) return hit;
    }
    state.set(n, 2);
    return "";
  };
  for (const n of Object.keys(deps)) {
    const hit = visit(n);
    if (hit) return hit;
  }
  return "";
}

// Would making `order` wait for `prereq` close a circle? Such choices are
// not offered.
export function wouldCycle(deps: Dependencies, order: string, prereq: string): boolean {
  if (order === prereq) return true;
  return !!cycleOf({ ...deps, [order]: [...(deps[order] ?? []), prereq] });
}

// Drops dependencies on orders that left the selection.
export function pruneDependencies(orderIds: string[], deps: Dependencies): Dependencies {
  const out: Dependencies = {};
  for (const [order, prereqs] of Object.entries(deps)) {
    if (!orderIds.includes(order)) continue;
    const list = [...new Set(prereqs.filter((p) => p !== order && orderIds.includes(p)))];
    if (list.length) out[order] = list;
  }
  return out;
}

// The prerequisites of an order that failed or were cancelled: retry those
// first (the dependent is never run while they are not done).
export function failedPrerequisites(
  deps: Dependencies,
  items: { orderId: string; status: string }[],
  order: string,
): string[] {
  const bad = new Set(["failed", "cancelled", "cancelling"]);
  return (deps[order] ?? []).filter((p) => bad.has(items.find((i) => i.orderId === p)?.status ?? ""));
}

// ── Error codes → how a row reads ─────────────────────────────────────
export type Tone = "ok" | "wait" | "stop" | "info";

// Authority denials, a failed prerequisite and capacity limits are stopped
// states, never a finish; dependency_waiting is only a wait.
export function toneOfCode(code: string): Tone {
  if (!code) return "info";
  if (code === "dependency_waiting") return "wait";
  return "stop";
}

export function toneOfStatus(status: string): Tone {
  if (["completed", "done", "confirmed", "executed", "active"].includes(status)) return "ok";
  if (["failed", "cancelled", "attention", "expired", "revoked", "discarded", "rejected"].includes(status)) return "stop";
  if (["waiting_lawyer", "waiting_client", "paused", "queued", "building", "draft", "pending"].includes(status)) return "wait";
  return "info";
}

// ── Scoped authority ──────────────────────────────────────────────────
export const AUTHORITY_MAX_DAYS = 30;
export const AUTHORITY_MAX_ORDERS = 10;
export const AUTHORITY_MAX_CALLS = 500;

export type AuthorityDraft = {
  title: string;
  orderIds: string[];
  tools: string[];
  supportedTools: string[];
  expiresAt: Date | null;
  maxCalls: number;
};
export type AuthorityProblem = "title" | "orders" | "tools" | "expiry" | "calls";

export function authorityProblems(d: AuthorityDraft, now = new Date()): AuthorityProblem[] {
  const out: AuthorityProblem[] = [];
  if (!d.title.trim() || d.title.trim().length > 200) out.push("title");
  const orders = new Set(d.orderIds);
  if (!orders.size || orders.size > AUTHORITY_MAX_ORDERS || orders.size !== d.orderIds.length) out.push("orders");
  const tools = new Set(d.tools);
  if (!tools.size || tools.size !== d.tools.length || d.tools.some((x) => !d.supportedTools.includes(x))) out.push("tools");
  const at = d.expiresAt?.getTime() ?? NaN;
  if (!Number.isFinite(at) || at <= now.getTime() || at > now.getTime() + AUTHORITY_MAX_DAYS * 86_400_000) out.push("expiry");
  if (!Number.isInteger(d.maxCalls) || d.maxCalls < 1 || d.maxCalls > AUTHORITY_MAX_CALLS) out.push("calls");
  return out;
}

// An ISO time that carries the browser's own UTC offset
// ("2026-12-19T18:00:00+05:00"), as the backend requires.
export function offsetIso(d: Date): string {
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

// active / expired / revoked from the grant's own fields when it names no
// status.
export function authorityState(a: { status: string; expiresAt: string; revokedAt: string }, now = Date.now()): string {
  if (a.revokedAt || a.status === "revoked") return "revoked";
  const exp = Date.parse(a.expiresAt);
  if (a.status === "expired" || (Number.isFinite(exp) && exp <= now)) return "expired";
  return a.status || "active";
}

// ── Document packages ─────────────────────────────────────────────────
export const PACKAGE_MAX_FILES = 20;
export const PACKAGE_MAX_BYTES = 50 * 1024 * 1024;

export function packageSelectionProblem(files: { size: number }[]): "" | "empty" | "count" | "size" {
  if (!files.length) return "empty";
  if (files.length > PACKAGE_MAX_FILES) return "count";
  if (files.reduce((s, f) => s + Math.max(0, f.size), 0) > PACKAGE_MAX_BYTES) return "size";
  return "";
}

// The approval shown for confirmation must describe this very package: same
// action, same package and manifest. Otherwise it is not offered.
export function approvalMatchesPackage(
  approval: { actionType: string; payload: Record<string, unknown>; payloadHash: string },
  pkg: { id: string; manifestHash: string },
): boolean {
  return (
    approval.actionType === "agent.package.confirm" &&
    /^[0-9a-f]{64}$/i.test(approval.payloadHash) &&
    String(approval.payload.package_id ?? "") === pkg.id &&
    (!pkg.manifestHash || String(approval.payload.manifest_hash ?? "") === pkg.manifestHash)
  );
}

export function formatBytes(n: number, locale: string): string {
  const units = locale === "ru" ? ["Б", "КБ", "МБ"] : locale === "en" ? ["B", "KB", "MB"] : ["B", "KB", "MB"];
  if (n < 1024) return `${n} ${units[0]}`;
  const kb = n / 1024;
  if (kb < 1024) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(kb)} ${units[1]}`;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(kb / 1024)} ${units[2]}`;
}

// ── Meeting briefing ──────────────────────────────────────────────────
export const BRIEFING_MAX_LEAD = 1440;

// When the reminder would ring; null when the lead is out of range or the
// moment has already passed (the backend wants it in the future).
export function briefingRemindAt(startsAt: string, leadMinutes: number, now = Date.now()): Date | null {
  const start = Date.parse(startsAt);
  if (!Number.isFinite(start) || !Number.isInteger(leadMinutes) || leadMinutes < 1 || leadMinutes > BRIEFING_MAX_LEAD) return null;
  const at = start - leadMinutes * 60_000;
  return at > now ? new Date(at) : null;
}

// Only the existing reminder cancel endpoint is ever called from a
// server-given cancel_path.
export function reminderCancelPath(cancelPath: string, reminderId: string): string {
  if (/^\/agent\/reminders\/[A-Za-z0-9_-]{1,80}\/cancel$/.test(cancelPath)) return cancelPath;
  return reminderId ? `/agent/reminders/${encodeURIComponent(reminderId)}/cancel` : "";
}
