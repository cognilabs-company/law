"use client";

import { useMemo } from "react";
import { useLocale } from "next-intl";
import { getMySubscription, getSubscriptionPlans } from "@/lib/services/backend";
import { useResource, useResourceOne } from "@/lib/useResource";
import { isAiTierPlan, isFreeTier } from "@/lib/planTiers";

// Whether the client has no paid Tezkor Himoya AI tier (Standart/Premium get
// raw-template downloads for free; without one the document is shown but an
// upgrade is needed) — GM's rule. No dedicated "my AI plan" endpoint exists,
// so this matches the client's subscription against the AI tiers by id/name, the
// same resolution PlansPanel.tsx and the services catalog both already use —
// pulled out here so every surface that needs the same check (the catalog's
// download button, DocPaper's toolbar) shares one implementation.
export function useIsFreeAiTier(): boolean {
  const locale = useLocale();
  const sub = useResourceOne(getMySubscription, []);
  const aiPlans = useResource(() => getSubscriptionPlans(locale), [locale]);
  const myAiPlan = useMemo(() => {
    const s = sub.data;
    if (!s) return null;
    return aiPlans.data.filter(isAiTierPlan).find((p) => (s.planId && p.id === s.planId) || (s.planName && p.name === s.planName)) ?? null;
  }, [sub.data, aiPlans.data]);
  return !myAiPlan || isFreeTier(myAiPlan);
}
