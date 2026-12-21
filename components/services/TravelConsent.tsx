"use client";

import { useEffect, useRef, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { IconAlert, IconCheck, IconMapPin } from "@/components/icons";
import { useRegionOptions } from "@/lib/useRegions";
import type { ServiceTravel } from "@/lib/services/serviceWorkflow";

// The seller's own consent to travel for this service (contract 2026-12-15
// §4), with the regions they will go to as /regions keys. Shown only to the
// seller personally — never filled in by an organization manager. Drawn as
// the form's other sections: an icon label, a checkbox card like the price
// policy's, and the regions as choice chips with a count and "select all".
export default function TravelConsent({ value, onChange, error, id }: { value: ServiceTravel; onChange: (v: ServiceTravel) => void; error?: boolean; id: string }): ReactElement {
  const t = useTranslations("swf.travel");
  const regions = useRegionOptions();
  const box = useRef<HTMLElement>(null);
  const toggle = (k: string) => onChange({ ...value, regions: value.regions.includes(k) ? value.regions.filter((x) => x !== k) : [...value.regions, k] });
  const picked = regions.filter((r) => value.regions.includes(r.value)).length;
  const all = regions.length > 0 && picked === regions.length;
  // The send was refused for this section: bring it into view.
  useEffect(() => {
    if (error) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  return (
    <section ref={box} className="svform__sec svtravel" aria-labelledby={`${id}-tr`}>
      <span className="svform__lbl" id={`${id}-tr`}>
        <span className="svform__n" aria-hidden="true">
          <IconMapPin />
        </span>
        {t("title")}
      </span>
      <label className={`svtravel__consent${value.consent ? " is-on" : ""}`}>
        <input type="checkbox" checked={value.consent} onChange={(e) => onChange({ consent: e.target.checked, regions: e.target.checked ? value.regions : [] })} aria-describedby={`${id}-trh`} />
        <span className="svform__box" aria-hidden="true">
          <IconCheck />
        </span>
        <span className="svtravel__ct">
          <b>{t("consent")}</b>
          <small id={`${id}-trh`}>{t("consentHint")}</small>
        </span>
      </label>
      {value.consent ? (
        <div className={`svtravel__pick${error ? " is-bad" : ""}`}>
          <div className="svtravel__bar">
            <span className="svtravel__q" id={`${id}-trg`}>
              {t("regions")}
            </span>
            <span className="svtravel__cnt" aria-live="polite">
              {t("picked", { n: picked })}
            </span>
            {regions.length > 1 ? (
              <button type="button" className="svtravel__all" onClick={() => onChange({ ...value, regions: all ? [] : regions.map((r) => r.value) })}>
                {all ? t("clear") : t("all")}
              </button>
            ) : null}
          </div>
          <div className="svtravel__regions" role="group" aria-labelledby={`${id}-trg`} aria-describedby={error ? `${id}-tre` : undefined}>
            {regions.map((r) => {
              const on = value.regions.includes(r.value);
              return (
                <button key={r.value} type="button" className={`svtravel__r${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggle(r.value)}>
                  <span className="svtravel__rb" aria-hidden="true">
                    {on ? <IconCheck /> : null}
                  </span>
                  <span>{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="svcfg-err" id={`${id}-tre`} role="alert">
          <IconAlert aria-hidden="true" />
          <span>{t("regionsRequired")}</span>
        </p>
      ) : null}
      <p className="svform__hint">{t("costsNote")}</p>
    </section>
  );
}
