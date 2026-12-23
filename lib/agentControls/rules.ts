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
export type Tone = "ok" | "wait" | "stop" | "info" | "off";

// Authority denials, a failed prerequisite and capacity limits are stopped
// states, never a finish; dependency_waiting is only a wait.
export function toneOfCode(code: string): Tone {
  if (!code) return "info";
  if (code === "dependency_waiting") return "wait";
  return "stop";
}

export function toneOfStatus(status: string): Tone {
  if (["completed", "done", "confirmed", "executed", "active"].includes(status)) return "ok";
  if (["failed", "attention"].includes(status)) return "stop";
  // Over, but nothing went wrong: closed by the lawyer or by time.
  if (["cancelled", "expired", "revoked", "discarded", "rejected"].includes(status)) return "off";
  if (["waiting_lawyer", "waiting_client", "paused", "queued", "building", "draft", "pending", "cancelling"].includes(status)) return "wait";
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

// ── Workflow actions (handoff 2026-12-12) ─────────────────────────────
// pause stops the next order from starting (the running one goes on);
// resume is for paused and attention workflows; cancel is offered until the
// server settles it — `cancelling` waits, nothing more can be asked.
export type WorkflowActions = { pause: boolean; resume: boolean; cancel: boolean };

export function workflowActions(status: string): WorkflowActions {
  return {
    pause: status === "queued" || status === "running",
    resume: status === "paused" || status === "attention",
    cancel: ["queued", "running", "paused", "attention"].includes(status),
  };
}

export const RETRY_MAX_ATTEMPTS = 3;

// A failed order may be retried (never a completed one), up to three
// attempts in all, unless the server already said a retry could repeat a
// side effect — that needs the lawyer's own review.
export function canRetryItem(
  workflowStatus: string,
  item: { status: string; attempt: number },
  manualReview: boolean,
): boolean {
  if (item.status !== "failed" || manualReview) return false;
  if (item.attempt >= RETRY_MAX_ATTEMPTS) return false;
  return workflowStatus === "attention" || workflowStatus === "failed";
}

// What the panel does after a refused workflow request.
export function afterWorkflowError(code: string): "refresh" | "manual" | "reselect" | "" {
  if (code === "workflow_transition_invalid") return "refresh";
  if (code === "workflow_retry_side_effect") return "manual";
  if (code === "context_mismatch") return "reselect";
  return "";
}

// ── Saved command schedules ───────────────────────────────────────────
export const SCHEDULE_MAX_RUNS = 30;
export const SCHEDULE_MAX_DAYS = 365;

// Offset of an IANA zone from UTC at an instant, in minutes (Tashkent: 300).
export function zoneOffsetMinutes(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"), n("second"));
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

// "2026-12-14" + "09:00" in `timeZone` → the instant and an ISO time with
// that zone's offset ("2026-12-14T09:00:00+05:00"). Empty for bad input.
export function zonedTime(date: string, time: string, timeZone: string): { ms: number; iso: string } {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t || !timeZone) return { ms: NaN, iso: "" };
  const wall = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  let offset: number;
  try {
    offset = zoneOffsetMinutes(wall, timeZone);
    offset = zoneOffsetMinutes(wall - offset * 60000, timeZone);
  } catch {
    return { ms: NaN, iso: "" };
  }
  const ms = wall - offset * 60000;
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const pad = (x: number) => String(x).padStart(2, "0");
  return { ms, iso: `${date}T${time}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}` };
}

export type ScheduleProblem = "time" | "past" | "far" | "runs" | "zone";

export function scheduleProblems(input: { date: string; time: string; timeZone: string; maxRuns: number }, now = Date.now()): ScheduleProblem[] {
  const out: ScheduleProblem[] = [];
  if (!input.timeZone) out.push("zone");
  const { ms } = zonedTime(input.date, input.time, input.timeZone || "UTC");
  if (!Number.isFinite(ms)) out.push("time");
  else if (ms <= now) out.push("past");
  else if (ms > now + SCHEDULE_MAX_DAYS * 86_400_000) out.push("far");
  if (!Number.isInteger(input.maxRuns) || input.maxRuns < 1 || input.maxRuns > SCHEDULE_MAX_RUNS) out.push("runs");
  return out;
}

// The text an approval would send or save (a client message draft, a
// status update), shown before the lawyer decides. "" when there is none.
export function approvalPreview(payload: Record<string, unknown>): string {
  for (const k of ["text", "message", "body", "content", "draft"]) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

// Approval actions the backend names by dotted ids → the agent tool behind
// them, so both read the same.
export function approvalAction(actionType: string): string {
  const known: Record<string, string> = {
    "agent.client_message.send": "send_client_message",
    "agent.artifact.save": "draft_document",
    "agent.package.confirm": "confirm_package",
  };
  return known[actionType] ?? actionType;
}

// A client message approval carries only the draft's id and content hash;
// the text is read separately and must be the very one the hash names.
export function approvalDraftId(payload: Record<string, unknown>): string {
  return typeof payload.draft_id === "string" ? payload.draft_id : "";
}

export function draftMatchesApproval(payload: Record<string, unknown>, contentHash: string): boolean {
  return !payload.content_hash || payload.content_hash === contentHash;
}

// Finished workflows show folded: their orders need nothing any more.
export function workflowSettled(status: string): boolean {
  return status === "completed" || status === "cancelled";
}
