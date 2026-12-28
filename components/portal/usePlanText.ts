"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import { humanText } from "@/lib/humanText";
import { dateOnly } from "@/lib/date";
import { isSpent, type FeatureAccess } from "@/lib/services/subscriptionContract";

// Features that state a size, not a count to spend: "20%", "up to 10 pages".
const FIXED: Record<string, "percent" | "page"> = { service_discount_percent: "percent", review_pages: "page" };
const UNIT: Record<string, "minute" | "session"> = { sos_call_minutes: "minute", regular_consultation: "session" };

/** Whether a feature has a counter that is used up and renews. */
export const isCounted = (key: string): boolean => !(key in FIXED);

// A plan's feature in words, one way everywhere (my plan, the comparison, the
// desktop app): its name, what a tariff gives, and what is left of it.
export function usePlanText() {
  const t = useTranslations("portal.myPlan");
  const ts = useTranslations("studio");
  const locale = useLocale();

  const name = useCallback((key: string, title = "") => (ts.has(`sx.feature.${key}`) ? ts(`sx.feature.${key}`) : humanText(title || t("featureOther"))), [t, ts]);
  /** What a tariff gives: "30 kunda 3 ta", "20%", "Cheklovsiz". */
  const terms = useCallback(
    (e: { key: string; mode: string; limit: number | null; resetPeriod: string } | undefined): string => {
      if (!e || e.mode === "unavailable") return t("term.unavailable");
      if (e.mode === "unlimited") return t("term.unlimited");
      if (e.limit === null) return t("term.limitedNoNumber");
      if (FIXED[e.key]) return t(`value.${FIXED[e.key]}`, { n: e.limit });
      const period = t.has(`per.${e.resetPeriod}`) ? t(`per.${e.resetPeriod}`) : t("per.other");
      return e.key === "sos_call_minutes" ? `${t("unit.minute", { n: e.limit })} ${period}` : t("term.limited", { n: e.limit, period });
    },
    [t],
  );
  /** What is used: a spent limit still shows its numbers. */
  const usage = useCallback(
    (f: FeatureAccess): string => {
      if (f.mode === "unavailable" || (!f.allowed && !isSpent(f))) return t("unavailable");
      if (f.mode === "unlimited") return t("unlimited");
      if (FIXED[f.key] && f.limit !== null) return t(`value.${FIXED[f.key]}`, { n: f.limit });
      if (f.limit !== null) return t("used", { used: f.used ?? 0, limit: f.key in UNIT && UNIT[f.key] === "minute" ? t("unit.minute", { n: f.limit }) : String(f.limit) });
      return f.remaining !== null ? t("remaining", { n: f.remaining }) : t("limited");
    },
    [t],
  );
  const renews = useCallback((f: FeatureAccess): string => (f.resetsAt ? t("resetsNext", { date: dateOnly(f.resetsAt, locale) }) : t("resetsEvery30")), [t, locale]);
  return { name, terms, usage, renews };
}
