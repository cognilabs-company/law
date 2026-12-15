"use client";

import type { ReactElement } from "react";
import { useTranslations } from "next-intl";
import CheckBox from "@/components/CheckBox";
import { useRegionOptions } from "@/lib/useRegions";
import type { ServiceTravel } from "@/lib/services/serviceWorkflow";

// The seller's own consent to travel for this service (contract 2026-12-15
// §4), with the regions they will go to as /regions keys. Shown only to the
// seller personally — never filled in by an organization manager.
export default function TravelConsent({ value, onChange, error, id }: { value: ServiceTravel; onChange: (v: ServiceTravel) => void; error?: boolean; id: string }): ReactElement {
  const t = useTranslations("swf.travel");
  const regions = useRegionOptions();
  const toggle = (k: string) => onChange({ ...value, regions: value.regions.includes(k) ? value.regions.filter((x) => x !== k) : [...value.regions, k] });
  return (
    <section className="svform__sec svtravel" aria-labelledby={`${id}-tr`}>
      <span className="svform__lbl" id={`${id}-tr`}>
        {t("title")}
      </span>
      <CheckBox checked={value.consent} onChange={(on) => onChange({ consent: on, regions: on ? value.regions : [] })} hint={t("consentHint")}>
        {t("consent")}
      </CheckBox>
      {value.consent ? (
        <div className="svtravel__regions" role="group" aria-label={t("regions")}>
          {regions.map((r) => {
            const on = value.regions.includes(r.value);
            return (
              <button key={r.value} type="button" className={`svtravel__r${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggle(r.value)}>
                {r.label}
              </button>
            );
          })}
        </div>
      ) : null}
      {error ? (
        <p className="svcfg-err" role="alert">
          <span>{t("regionsRequired")}</span>
        </p>
      ) : null}
      <p className="svform__hint">{t("costsNote")}</p>
    </section>
  );
}
