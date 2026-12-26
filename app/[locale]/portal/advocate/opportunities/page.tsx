"use client";

import { useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { shortDateTime } from "@/lib/date";
import { listOpenOrders } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import OrderActions from "@/components/portal/OrderActions";
import RespondTimer from "@/components/portal/RespondTimer";
import { useOrderStatusLabel } from "@/lib/orderStatus";
import { regionLabel } from "@/lib/labels";
import { IconBriefcase } from "@/components/icons";
import { aiId } from "@/lib/ai/ids";

export default function AdvocateOpportunities() {
  const t = useTranslations("portal.advocate.opportunities");
  const te = useTranslations("enums");
  const locale = useLocale();
  const res = useResource(listOpenOrders, []);
  const statusLabel = useOrderStatusLabel();
  // Orders another seller took meanwhile (409) leave the list.
  const [gone, setGone] = useState<Set<string>>(new Set());
  const orders = res.data.filter((o) => !gone.has(o.id));

  return (
    <div
      className="pp"
      data-ai-target={orders.length ? undefined : "open-orders:list"}
      data-ai-id={orders.length ? undefined : "advocate.opportunities.list"}
      data-ai-type={orders.length ? undefined : "list"}
      data-ai-label={orders.length ? undefined : t("title")}
    >
      {res.status === "loading" ? (
        <Skeleton rows={3} />
      ) : res.status === "error" ? (
        <ErrorState error={res.error} onRetry={res.refresh} />
      ) : !orders.length ? (
        <EmptyState icon={<IconBriefcase />} title={t("emptyTitle")} text={t("emptyText")} />
      ) : (
        <>
          <p className="pp-note">{t("intro")}</p>
          <div className="pl" data-ai-target="open-orders:list" data-ai-label={t("title")} data-ai-id="advocate.opportunities.list" data-ai-type="list">
            {orders.map((o) => (
              <div
                className="pl-row pl-row--req"
                key={o.id}
                data-ai-id={o.id ? aiId("advocate.opportunities.item", o.id) : undefined}
                data-ai-type="card"
                data-ai-entity-type="order"
                data-ai-entity-id={o.id || undefined}
                data-ai-label={[statusLabel(o.status), o.region, o.budget].filter(Boolean).join(" · ")}
                data-ai-private
              >
                <div className="pl-m">
                  <b className="pl-t">{o.title}</b>
                  <span className="pl-s">{[regionLabel(te, o.region), o.budget, shortDateTime(o.createdAt, locale)].filter(Boolean).join(" · ")}</span>
                </div>
                <div className="pl-end">
                  <RespondTimer deadline={o.confirmationDeadlineAt} />
                  <OrderActions orderId={o.id} onDone={(a) => a === "taken" && setGone((g) => new Set(g).add(o.id))} aiBase={o.id ? aiId("advocate.opportunities.item", o.id) : undefined} />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
