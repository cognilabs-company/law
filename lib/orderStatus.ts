// Order statuses (T1-10) as the backend names them (ORDER_STATUSES in
// marketplace_routes.py), their labels, and the 5 simplified steps a client sees.
import { useState } from "react";
import { useTranslations } from "next-intl";
import { humanizeSlug } from "@/lib/lawyers";

export const ORDER_STATUSES = [
  "new",
  "waiting_info",
  "waiting_docs",
  "waiting_payment",
  "seller_selection",
  "sent_to_seller",
  "paid",
  "accepted",
  "started",
  "in_progress",
  "result_ready",
  "quality_check",
  "delivered",
  "client_confirmation",
  "completed",
  "rated",
  "lost",
  "cancelled",
  "declined",
] as const;

// Client-facing steps, in order. "closed" (lost / cancelled / declined) sits outside the track.
export const CLIENT_STAGES = ["request", "matching", "payment", "work", "done"] as const;
export type ClientStage = (typeof CLIENT_STAGES)[number] | "closed";

const STAGE_OF: Record<string, ClientStage> = {
  new: "request",
  waiting_info: "request",
  waiting_docs: "request",
  seller_selection: "matching",
  sent_to_seller: "matching",
  accepted: "matching",
  waiting_payment: "payment",
  // The marketplace's own names for the same steps (lib/services/marketplace.ts).
  pending_payment: "payment",
  payment_pending: "payment",
  full_payment_required: "payment",
  pending: "matching",
  cancellation_review: "work",
  paid: "work",
  started: "work",
  in_progress: "work",
  result_ready: "work",
  quality_check: "work",
  delivered: "done",
  client_confirmation: "done",
  completed: "done",
  rated: "done",
  lost: "closed",
  cancelled: "closed",
  canceled: "closed",
  declined: "closed",
};

// Mirror of ORDER_TRANSITIONS (marketplace_routes.py): what each status may
// become. The backend's table (web hardening answers 2026-12-02 Q3) matches
// these rows; the waiting_* and seller_selection rows are the ones cancelling
// before payment goes through.
const TRANSITIONS: Record<string, string[]> = {
  new: ["waiting_info", "waiting_docs", "waiting_payment", "seller_selection", "sent_to_seller", "paid", "accepted", "cancelled"],
  waiting_info: ["waiting_docs", "waiting_payment", "seller_selection", "cancelled"],
  waiting_docs: ["waiting_payment", "seller_selection", "sent_to_seller", "cancelled"],
  waiting_payment: ["paid", "cancelled"],
  seller_selection: ["sent_to_seller", "waiting_payment", "cancelled"],
  sent_to_seller: ["accepted", "declined", "cancelled"],
  paid: ["accepted", "started", "in_progress", "cancelled"],
  accepted: ["started", "in_progress", "result_ready", "cancelled"],
  started: ["in_progress", "result_ready", "cancelled"],
  in_progress: ["result_ready", "quality_check", "delivered", "cancelled"],
  result_ready: ["quality_check", "delivered", "client_confirmation"],
  quality_check: ["delivered", "in_progress"],
  delivered: ["client_confirmation", "completed", "rated"],
  client_confirmation: ["completed", "rated", "in_progress"],
  completed: ["rated"],
};
export type OrderSide = "client" | "seller" | "staff";
// Who may set which status through PATCH /orders/{id}/status (web hardening
// answers 2026-12-02 Q3; staff may set anything legal):
// - the seller on the order: these;
// - the client on the order: completed (and rated, which the review form
//   sets — no bare "rated" button);
// - either side: cancelled, only before payment.
// A target must also be a legal move from the current status, so a step is
// "skipped" only where the table has no such move (paid → started and
// result_ready → delivered are fine; quality_check is staff-only).
const SELLER_MOVES = new Set(["accepted", "declined", "started", "in_progress", "result_ready", "delivered", "waiting_info", "waiting_docs"]);
const CLIENT_MOVES = new Set(["completed"]);
const BEFORE_PAYMENT = new Set(["new", "waiting_info", "waiting_docs", "waiting_payment", "seller_selection"]);
// Next statuses this side may set from `status` (staff: everything legal).
export function nextStatusesFor(side: OrderSide, status: string): string[] {
  const from = norm(status);
  const all = TRANSITIONS[from] ?? [];
  if (side === "staff") return all;
  const ok = side === "seller" ? SELLER_MOVES : CLIENT_MOVES;
  return all.filter((s) => ok.has(s) || (s === "cancelled" && BEFORE_PAYMENT.has(from)));
}

// PATCH /orders/{id}/status refused (web hardening answers 2026-12-02 Q3.3),
// with detail {code, current_status, requested_status, allowed_next_statuses}:
// - 403 order_status_forbidden_for_role: this side may never set that status;
// - 409 order_status_transition_invalid: not from the current status.
// `moved`: the backend's current status differs from the one on screen, so
// someone else changed it meanwhile. `allowed` is already narrowed to what
// this side may do next — the step buttons are drawn from it.
export type StatusRefusal = { kind: "role" | "transition"; current: string; requested: string; allowed: string[]; moved: boolean };
export function statusRefusalOf(e: unknown, shown: string): StatusRefusal | null {
  if (!e || typeof e !== "object") return null;
  const err = e as { status?: unknown; data?: unknown };
  const body = err.data && typeof err.data === "object" ? (err.data as Record<string, unknown>) : {};
  const d = body.detail && typeof body.detail === "object" && !Array.isArray(body.detail) ? (body.detail as Record<string, unknown>) : body;
  const code = typeof d.code === "string" ? d.code : "";
  const kind = err.status === 403 && code === "order_status_forbidden_for_role" ? "role" : err.status === 409 && code === "order_status_transition_invalid" ? "transition" : null;
  if (!kind) return null;
  const current = norm(typeof d.current_status === "string" ? d.current_status : "");
  const allowed = Array.isArray(d.allowed_next_statuses) ? d.allowed_next_statuses.filter((x): x is string => typeof x === "string" && !!x.trim()).map(norm) : [];
  return {
    kind,
    current,
    requested: norm(typeof d.requested_status === "string" ? d.requested_status : ""),
    allowed: [...new Set(allowed)],
    moved: !!current && !!norm(shown) && current !== norm(shown),
  };
}

const norm = (s: string) => (s || "").trim().toLowerCase();

// null for a status the backend doesn't list (legacy or case statuses).
export function clientStageOf(status: string): ClientStage | null {
  return STAGE_OF[norm(status)] ?? null;
}

// Label for an order status; unknown values are humanized ("on_hold" → "On hold").
export function useOrderStatusLabel(): (status: string) => string {
  const t = useTranslations("portal.common");
  return (status: string) => {
    const s = norm(status);
    if (!s) return "";
    return t.has(`orderStatus.${s}`) ? t(`orderStatus.${s}`) : humanizeSlug(s);
  };
}

// The step buttons one side sees for an order in `current`, and what a refused
// move means. After a 403/409 with the backend's list of next steps, that list
// is drawn instead of the mirrored rule until the status moves on. `refused`
// returns the words to show, or "" when the refusal was not about the steps
// (any other 403/409 keeps the caller's own handling).
export function useOrderSteps(side: OrderSide, current: string) {
  const t = useTranslations("portal.orderFlow");
  const [served, setServed] = useState<{ from: string; to: string[] } | null>(null);
  const from = norm(current);
  const next = served && served.from === from ? served.to : nextStatusesFor(side, from);
  function refused(e: unknown): { text: string; refusal: StatusRefusal | null } {
    const r = statusRefusalOf(e, from);
    if (!r) return { text: "", refusal: null };
    // A client rates through the review form, never with a bare button.
    setServed({ from: r.current || from, to: side === "client" ? r.allowed.filter((s) => s !== "rated") : r.allowed });
    // Short enough for a 320px toast: the panel's badge names the new status
    // and the buttons show what is possible.
    if (r.moved) return { text: t("conflictMoved"), refusal: r };
    const why = t(r.kind === "role" ? "roleForbidden" : "conflictStep");
    return { text: r.allowed.length ? why : `${why} ${t("noNextStep")}`, refusal: r };
  }
  return { next, refused };
}
