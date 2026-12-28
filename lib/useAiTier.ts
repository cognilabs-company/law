"use client";

import { useLocale } from "next-intl";
import { isFreeAiSlug } from "@/lib/aiPlans";
import { getMySubscription, getSubscriptionPlans } from "@/lib/services/backend";
import { useMyFeatures } from "@/lib/useMyFeatures";
import { useResource, useResourceOne } from "@/lib/useResource";

// Whether a raw template download is still closed to this user: the plan's own
// template_download feature decides (both "Shaxsiy advokat" plans have it,
// YuridikAI does not); with no feature list from the backend, any running
// subscription other than the retired free AI tier counts as paid. Shared by
// the catalog's download button and DocPaper's toolbar.
export function useIsFreeAiTier(): boolean {
  const locale = useLocale();
  const { features, feature } = useMyFeatures();
  const sub = useResourceOne(getMySubscription, []);
  const plans = useResource(() => getSubscriptionPlans(locale), [locale]);
  const download = features?.subscriptionId ? feature("template_download") : null;
  if (download) return !download.allowed;
  if (!sub.data) return true;
  const planId = sub.data.planId;
  return isFreeAiSlug(plans.data.find((p) => p.id === planId)?.slug);
}
