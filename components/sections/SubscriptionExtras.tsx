"use client";

import { useLocale, useTranslations } from "next-intl";
import ScrollCue from "@/components/ui/ScrollCue";
import { usePlanText } from "@/components/portal/usePlanText";
import { plansForRole } from "@/lib/planOffers";
import { getSubscriptionPlans, type BackendPlan } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";

// The client's tariffs side by side: every feature with the limit the backend
// enforces for it. No table when it sent none.
export default function SubscriptionExtras() {
  const t = useTranslations("subscription.compare");
  const locale = useLocale();
  const words = usePlanText();
  const res = useResource<BackendPlan>(() => getSubscriptionPlans(locale), [locale]);
  const plans = plansForRole(res.data, "client");
  const keys = Array.from(new Set(plans.flatMap((p) => (p.contract ?? []).map((e) => e.key))));
  if (plans.length < 2 || !keys.length) return null;

  return (
    <section className="sec">
      <div className="wrap">
        <div className="head">
          <h2 className="h2">{t("title")}</h2>
        </div>
        <ScrollCue className="ctable__wrap">
          <table className="ctable">
            <thead>
              <tr>
                <th>{t("feature")}</th>
                {plans.map((p) => (
                  <th key={p.id}>{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key}>
                  <td>{words.name(key)}</td>
                  {plans.map((p) => (
                    <td key={p.id}>{words.terms(p.contract?.find((e) => e.key === key))}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollCue>
        {/* No subscriber quotes: the ones here were written for the page, not
            given by real subscribers, so they are not shown. */}
      </div>
    </section>
  );
}
