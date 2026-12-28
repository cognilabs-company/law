"use client";

import { useLocale, useTranslations } from "next-intl";
import { fmtInt } from "@/lib/date";

/** The hourly price: one big figure and where it stands in the recommended range. */
export default function PriceField({ value, range, onChange }: { value?: number; range: [number, number]; onChange: (n: number) => void }) {
  const t = useTranslations("register.advocate.pricing");
  const locale = useLocale();
  const [min, max] = range;
  // The scale runs half a range past both ends, so a price outside still shows.
  const lo = Math.max(0, min - (max - min) / 2);
  const hi = max + (max - min) / 2;
  const at = (n: number) => `${Math.min(100, Math.max(0, ((n - lo) / (hi - lo)) * 100))}%`;
  const inside = !!value && value >= min && value <= max;
  return (
    <div className="rfx-price">
      <label htmlFor="rf-price">{t("price")}</label>
      <input
        id="rf-price"
        inputMode="numeric"
        value={value ? fmtInt(value, locale) : ""}
        onChange={(e) => onChange(parseInt(e.target.value.replace(/\D/g, "") || "0", 10) || 0)}
        placeholder={fmtInt(min, locale)}
      />
      <div className={`rfx-price__bar${inside ? " is-in" : ""}`} aria-hidden>
        <i style={{ left: at(min), right: `calc(100% - ${at(max)})` }} />
        {value ? <u style={{ left: at(value) }} /> : null}
      </div>
      <div className="rfx-price__opts" role="group" aria-label={t("recommended")}>
        <span>{t("recommended")}</span>
        {[min, Math.round((min + max) / 2 / 10_000) * 10_000, max].map((n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => onChange(n)}>{fmtInt(n, locale)}</button>
        ))}
      </div>
    </div>
  );
}
