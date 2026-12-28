"use client";

import "@/components/ui/fresh.css";
import "./planPicker.css";
import "@/components/marketplace/purchaseFresh.css";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Sparkles } from "lucide-react";
import type { BackendPlan } from "@/lib/services/backend";
import { periodPrice, sellsPeriod, type BillingPeriod } from "@/lib/planPrice";
import { fmtUzs } from "@/lib/money";
import { planPlate } from "./PlanCard";

const SHOWN = 3;
const TONES = ["teal", "blue", "green", "amber"];
const same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, " ").trim();

// Choosing a tariff inside a dialog: the term first (it decides every price),
// then the plans as radio cards — picture, name, "recommended", the backend's
// price for that term, three features and the rest on demand — and one clear
// "chosen" state. Prices are the backend's own numbers for the term; a plan
// with no price for it is shown but cannot be picked.
export default function PlanPicker({
  plans,
  period,
  periods,
  onPeriod,
  value,
  onChange,
  featuredId,
  disabled,
  aiId,
  errorId,
}: {
  plans: BackendPlan[];
  period: BillingPeriod;
  periods: BillingPeriod[];
  onPeriod: (p: BillingPeriod) => void;
  value: string;
  onChange: (id: string) => void;
  featuredId?: string;
  disabled?: boolean;
  aiId?: string;
  /** The id of an error shown about the term (a refused period). */
  errorId?: string;
}) {
  const t = useTranslations("portal.client.documents");
  const group = useId();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // What only this plan gives comes first; what every plan gives is quieter.
  const common = new Set(plans.length > 1 ? (plans[0].features ?? []).map(same).filter((f) => plans.every((p) => (p.features ?? []).some((x) => same(x) === f))) : []);
  return (
    <div className="ppk" data-ai-id={aiId}>
      {periods.length > 1 ? (
        <div className="ppk__sec">
          <span className="sr-only" id={`${group}-p`}>{t("choosePeriod")}</span>
          <div className="ppk__terms" role="radiogroup" aria-labelledby={`${group}-p`} aria-describedby={errorId}>
            {periods.map((p) => (
              <label key={p} className={`ppk__term${period === p ? " on" : ""}`}>
                <input type="radio" name={`${group}-period`} value={p} checked={period === p} onChange={() => onPeriod(p)} disabled={disabled} />
                <span>{t(`period_${p}`)}</span>
              </label>
            ))}
          </div>
        </div>
      ) : null}

      <div className="ppk__sec">
        <span className="sr-only" id={`${group}-c`}>{t("choosePlan")}</span>
        <div className="ppk__grid" role="radiogroup" aria-labelledby={`${group}-c`}>
          {plans.map((p, n) => {
            const price = periodPrice(p, period);
            const can = sellsPeriod(p, period);
            const on = value === p.id;
            const all = p.features ?? [];
            const feats = [...all.filter((f) => !common.has(same(f))), ...all.filter((f) => common.has(same(f)))];
            const more = feats.length - SHOWN;
            const expanded = !!open[p.id];
            const featured = featuredId === p.id;
            return (
              <div key={p.id} className={`ppk__card t-${TONES[n % TONES.length]}${on ? " on" : ""}${featured ? " ppk__card--feat" : ""}${can ? "" : " is-off"}`} data-ai-target={`plan:${p.slug}`}>
                <label className="ppk__pick">
                  <input type="radio" name={`${group}-plan`} value={p.id} checked={on} disabled={disabled || !can} onChange={() => onChange(p.id)} />
                  <span className="ppk__top">
                    <span className="ppk__art" style={planPlate(p.slug || p.id, true)} aria-hidden />
                    <span className="ppk__radio" aria-hidden>{on ? <Check /> : null}</span>
                    {featured ? (
                      <span className="ppk__badge">
                        <Sparkles aria-hidden />
                        {t("planRecommended")}
                      </span>
                    ) : null}
                  </span>
                  <span className="ppk__head">
                    <b className="ppk__name">{p.name}</b>
                    {price !== null && can ? (
                      <span className="ppk__price">
                        <b>{fmtUzs(price)}</b>
                        <span>{t(`planUnit_${period}`)}</span>
                      </span>
                    ) : (
                      <span className="ppk__noprice">{t("planPeriodNoPrice")}</span>
                    )}
                  </span>
                </label>
                {feats.length ? (
                  <ul className="ppk__feats">
                    {(expanded ? feats : feats.slice(0, SHOWN)).map((f, i) => (
                      <li key={i} className={common.has(same(f)) ? "is-common" : undefined}>
                        <Check aria-hidden />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {more > 0 ? (
                  <button type="button" className="ppk__more" aria-expanded={expanded} onClick={() => setOpen((o) => ({ ...o, [p.id]: !expanded }))}>
                    {expanded ? t("planLessFeatures") : t("planMoreFeatures", { n: more })}
                    <ChevronDown aria-hidden />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// The dialog's footer: what is about to be bought, for how much, and the one
// button. The amount is the backend's price for the chosen term.
export function PlanSummaryBar({ plan, period, busy, label, busyLabel, onSubmit }: { plan?: BackendPlan; period: BillingPeriod; busy?: boolean; label: string; busyLabel: string; onSubmit: () => void }) {
  const t = useTranslations("portal.client.documents");
  const price = plan ? periodPrice(plan, period) : null;
  const ready = !!plan && price !== null;
  return (
    <div className="ppk-sum">
      <div className="ppk-sum__m" aria-live="polite">
        {ready ? (
          <>
            <b className="ppk-sum__v">
              {plan.name} · {t(`period_${period}`)}
            </b>
            <span className="ppk-sum__p">
              {fmtUzs(price)} {t("som")}
            </span>
          </>
        ) : (
          <span className="ppk-sum__k">{t("planNothingChosen")}</span>
        )}
      </div>
      <button className="btn btn--pri btn--lg ppk-sum__go" type="button" onClick={onSubmit} disabled={!ready || busy} aria-busy={busy || undefined}>
        {busy ? busyLabel : label}
      </button>
    </div>
  );
}
