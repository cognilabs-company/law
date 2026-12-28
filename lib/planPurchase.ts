import { ApiError } from "@/lib/http";
import type { BillingPeriod } from "@/lib/planPrice";
import { getClientEntitlements, listPayments, refusedBillingPeriods } from "@/lib/services/backend";
import { getMyFeatures } from "@/lib/services/subscriptionContract";

// What a refused or interrupted plan purchase means for the screen. A lost
// connection says nothing about the payment: the account's payments are read
// first, and the purchase is never sent again by itself.
export type PlanFault =
  | { kind: "role" }
  | { kind: "period"; allowed: BillingPeriod[] }
  | { kind: "price" }
  | { kind: "lost"; found: boolean };

const isPlanPayment = (kind: string) => !kind || kind === "subscription" || kind === "subscription_plan";

/** The request may have reached the backend, but its answer never came back. */
export const isAnswerLost = (e: unknown): boolean => e instanceof ApiError && ((e.status === 0 && e.detail !== "aborted") || e.status === 504 || (e.status === 502 && !e.code));

export async function planFaultOf(e: unknown, knownPayments: readonly string[]): Promise<PlanFault | null> {
  if (!(e instanceof ApiError)) return null;
  if (isAnswerLost(e)) {
    const rows = await listPayments().catch(() => []);
    return { kind: "lost", found: rows.some((p) => isPlanPayment(p.kind) && p.status === "pending" && !knownPayments.includes(p.id)) };
  }
  if (e.status === 403) return { kind: "role" };
  if (e.status === 409 && e.code === "plan_price_unavailable") return { kind: "price" };
  const allowed = refusedBillingPeriods(e);
  return allowed.length ? { kind: "period", allowed } : null;
}

/** The message key (namespace `plans`) for a fault. */
export const planFaultKey = (f: PlanFault): "notForRole" | "periodRefused" | "priceUnavailable" | "checkFound" | "checkFirst" =>
  f.kind === "role" ? "notForRole" : f.kind === "period" ? "periodRefused" : f.kind === "price" ? "priceUnavailable" : f.found ? "checkFound" : "checkFirst";

/**
 * After a payment: the plan counts as running only when the backend's own
 * features (and, for a client, entitlements) name a subscription that was not
 * there before. Asked a few times, since activation follows the provider's
 * callback; false = not yet.
 */
export async function planTookEffect(role: string, before: readonly string[], tries = 4, waitMs = 2500): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    const [features, access] = await Promise.all([getMyFeatures().catch(() => null), role === "client" ? getClientEntitlements().catch(() => null) : null]);
    const ids = [features?.subscriptionId ?? "", ...(access?.subscriptions.map((s) => s.id) ?? [])].filter(Boolean);
    if (ids.some((id) => !before.includes(id))) return true;
  }
  return false;
}
