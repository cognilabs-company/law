"use client";

import "./myPlan.css";
import type { ReactElement } from "react";
import { useLocale } from "next-intl";
import { useMyFeatures } from "@/lib/useMyFeatures";
import { isSpent } from "@/lib/services/subscriptionContract";
import { usePlanText } from "./usePlanText";

// One line beside an action that spends a limited plan feature: how much of it
// is used and when it renews. Nothing for an unlimited feature, or one the
// plan does not limit; the first of `keys` the plan has is the one shown.
export default function PlanLeft({ keys }: { keys: readonly string[] }): ReactElement | null {
  const locale = useLocale();
  const words = usePlanText();
  const { feature } = useMyFeatures();
  const f = keys.map(feature).find((x) => x?.mode === "limited");
  if (!f) return null;
  return (
    <p className="planleft" data-spent={isSpent(f) || undefined} role="status" data-ai-id={`plan.left.${f.key}`}>
      <b>{words.name(f.key, f.titles[locale] || f.titles.any || f.titles.uz)}</b>
      <span>{words.usage(f)}</span>
      <small>{words.renews(f)}</small>
    </p>
  );
}
