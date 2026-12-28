"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { fmtNumber } from "@/lib/lexai";
import { useAuth } from "@/lib/auth";
import { canGiftPlan, getSubscriptionPlans, type BackendPlan } from "@/lib/services/backend";
import { giftPrice, giftTerms, offeredPeriods, periodPrice, sellsPeriod, type BillingPeriod } from "@/lib/planPrice";
import { isTopPlanSlug, plansForRole } from "@/lib/planOffers";
import { useResource } from "@/lib/useResource";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconInfo } from "../icons";

// The client's tariffs on the public pages. Names, features, terms and prices
// are the backend's (GET /subscription-plans answers without signing in); with
// no answer the section says so instead of showing a price of its own.
export default function SubscriptionSection({ heading = "h2" }: { heading?: "h1" | "h2" } = {}) {
  const Heading = heading;
  const t = useTranslations("subscription");
  const tp = useTranslations("plans");
  const locale = useLocale();
  const { session } = useAuth();
  const res = useResource<BackendPlan>(() => getSubscriptionPlans(locale), [locale]);
  const [pick, setPick] = useState<BillingPeriod>("monthly");

  const plans = plansForRole(res.data, "client");
  const periods = offeredPeriods(plans);
  const period = periods.includes(pick) ? pick : (periods[0] ?? "monthly");
  const buyHref = session ? `/portal/${session.role}/subscription` : "/register";
  const giftHref = session?.role === "client" ? "/portal/client/subscription?tab=gifts" : buyHref;

  // Render helper (not a component), so the cards aren't remounted on every render.
  function renderPlan(plan: BackendPlan) {
    const hot = plans.length > 1 && isTopPlanSlug(plan.slug);
    const price = sellsPeriod(plan, period) ? periodPrice(plan, period) : null;
    return (
      <article key={plan.id} className={`plan${hot ? " plan--hot" : ""}`} data-badge={hot ? t("mostChosen") : undefined}>
        <h3 className="plan__h">{plan.name}</h3>
        <div className="plan__p">
          <b>{price === null ? "—" : fmtNumber(price)}</b>
          {price === null ? null : <em>{tp(`per.${period}`)}</em>}
        </div>
        {price === null ? <p className="plan__t">{tp("priceUnavailable")}</p> : null}
        <ul>
          {plan.features.map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ul>
        <Link href={buyHref} className={`btn ${hot ? "btn--grad" : "btn--line"} btn--full`}>
          {tp("choose")}
        </Link>
      </article>
    );
  }

  // The cheapest gift on sale: a giftable plan's own price for one of its terms.
  const giftable = plans.filter(canGiftPlan);
  const terms = Array.from(new Set(giftable.flatMap(giftTerms))).sort((a, b) => a - b);
  const cheapest = giftable
    .flatMap((p) => giftTerms(p).map((months) => ({ months, price: giftPrice(p, months) ?? 0 })))
    .sort((a, b) => a.price - b.price)[0];
  const gift = t.raw("plans.gift.features") as string[];

  return (
    <section className="sec" id="obuna" style={{ background: "var(--b50)" }}>
      <div className="wrap">
        <div className="head">
          <span className="kick">{t("kicker")}</span>
          <Heading className="h2">{t("title")}</Heading>
          <p className="lead">{t("lead")}</p>
        </div>

        {periods.length > 1 ? (
          <div className="switch switch--terms" role="group" aria-label={tp("ai.term")}>
            {periods.map((p) => (
              <button key={p} type="button" aria-pressed={period === p} onClick={() => setPick(p)}>{tp(`periods.${p}`)}</button>
            ))}
          </div>
        ) : null}

        {res.status === "loading" ? <Skeleton rows={3} /> : res.status === "error" ? <ErrorState error={res.error} onRetry={res.refresh} /> : null}

        {/* rvseq: the plans reveal in child order, and the gift card gets
            its own transform transition back afterwards, so the hover lift
            stays at .45s — see the wp-landingb block in globals.css. */}
        {plans.length ? (
        <div className="plans rvseq">
          {plans.map(renderPlan)}

          {cheapest ? (
          <article className="plan plan--card">
            <div className="mcard">
              <span className="mcard__chip" />
              <span>
                <b>{t("plans.gift.badge")}</b>
                <span>{t("plans.gift.badgeTerms", { terms: terms.join(" / ") })}</span>
              </span>
            </div>
            <h3 className="plan__h" style={{ color: "#fff" }}>{t("plans.gift.name")}</h3>
            <p className="plan__for">{t("plans.gift.for")}</p>
            <div className="plan__p">
              <b style={{ color: "#fff" }}>{fmtNumber(cheapest.price)}</b>
              <em style={{ color: "#A8C3E8" }}>{t("plans.gift.priceFrom", { n: cheapest.months })}</em>
            </div>
            <p className="plan__t">{t("plans.gift.payNote")}</p>
            <ul style={{ color: "#DCE8FA" }}>
              {gift.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
            <Link href={giftHref} className="btn btn--grad btn--full">
              {t("plans.gift.cta")}
            </Link>
            <p className="quote">{t("plans.gift.quote")}</p>
          </article>
          ) : null}
        </div>
        ) : null}

        <div className="info">
          <IconInfo />
          <span>{t("ratingInfo")}</span>
        </div>
      </div>
    </section>
  );
}
