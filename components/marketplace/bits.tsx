"use client";

import { useTranslations } from "next-intl";
import { humanizeSlug, initials } from "@/lib/lawyers";
import type { MarketSeller } from "@/lib/services/marketplace";
import { categoryName } from "@/lib/categoryNames";
import "./directory1920.css";

import { humanText } from "@/lib/humanText";
type TFn = ReturnType<typeof useTranslations>;

export const SELLER_TYPES = ["advokat", "yurist", "advokat_tashkiloti"] as const;

export function sellerTypeLabel(t: TFn, type: string): string {
  return t.has(`roles.${type}`) ? t(`roles.${type}`) : humanizeSlug(type);
}

// A seller's free specialization slug ("labor-disputes", "civil-cases",
// "realestate-lease-contract") read as the practice area it starts with, so
// the reader sees "Mehnat nizolari" rather than the English slug.
const SPEC_AREAS: readonly (readonly [RegExp, string])[] = [
  [/^(labou?r|employ|mehnat)/, "labor"],
  [/^(family|oila|marriage|divorce|aliment)/, "family"],
  [/^(civil|fuqarolik|фуқаро|граждан)/, "civil"],
  [/^(criminal|jinoy|жиноя|уголов)/, "criminal"],
  [/^(real-?estate|property|housing|ko.?chmas|uy-joy)/, "realEstate"],
  [/^(tax|soliq)/, "tax"],
  [/^(admin|ma.?muriy)/, "administrative"],
  [/^(ip|intellectual|brand|patent)([-_]|$)/, "ip"],
  [/^(migration|immigration|visa)/, "migration"],
  [/^(econom|business|corporate|biznes|iqtisod|иқтисод|эконом)/, "economic"],
  [/^(inherit|meros)/, "meros"],
  [/^(consumer|iste.?molchi)/, "zarar-va-istemolchi-huquqlari"],
];

// The area key ("criminal", "civil", …) a specialization belongs to, whatever
// language the backend wrote it in ("Jinoyat huquqi" → "criminal"); "" if none.
export function specArea(value: string): string {
  const k = value.trim().toLowerCase();
  return SPEC_AREAS.find(([re]) => re.test(k))?.[1] ?? "";
}

export function specLabel(te: TFn, value: string): string {
  const k = value.trim().toLowerCase();
  if (te.has(`areas.${k}`)) return te(`areas.${k}`);
  const area = SPEC_AREAS.find(([re]) => re.test(k))?.[1];
  if (area && te.has(`areas.${area}`)) return te(`areas.${area}`);
  return humanizeSlug(value);
}

// A service's category, sent as a slug or as the backend's own (often
// Cyrillic) title, in the reader's language (lib/categoryNames).
export function categoryLabel(te: TFn, value: string, locale: string): string {
  const k = value.trim().toLowerCase();
  if (te.has(`areas.${k}`)) return te(`areas.${k}`);
  const named = categoryName({ slug: k, title: value }, locale);
  return named && named !== value.trim() ? named : /^[a-z0-9_-]+$/.test(k) ? humanizeSlug(value) : value.trim();
}

export function langLabel(t: TFn, value: string): string {
  const k = value.trim().toLowerCase();
  return t.has(`langs.${k}`) ? t(`langs.${k}`) : humanText(value);
}

export function deliveryLabel(t: TFn, minutes: number): string {
  if (!minutes || minutes <= 0) return "";
  if (minutes >= 1440) return t("detail.deliveryDays", { n: Math.max(1, Math.round(minutes / 1440)) });
  return t("detail.deliveryHours", { n: Math.max(1, Math.round(minutes / 60)) });
}

export function hasRating(s: Pick<MarketSeller, "rated">): boolean {
  return s.rated;
}

export function hasSuccess(s: Pick<MarketSeller, "totalCases">): boolean {
  return s.totalCases >= 5;
}

export function Monogram({ name, rating, size = "md", showRing }: { name: string; rating: number; size?: "md" | "lg"; showRing: boolean }) {
  const sweep = showRing ? Math.max(0, Math.min(5, rating)) / 5 : 0;
  return (
    <span className={`mk-mono mk-mono--${size}`} style={{ ["--mk-sweep" as string]: `${Math.round(sweep * 360)}deg` }} aria-hidden="true">
      <span className="mk-mono__in">{initials(name) || "LG"}</span>
    </span>
  );
}

export function Stars({ value }: { value: number }) {
  const full = Math.round(Math.max(0, Math.min(5, value)));
  return (
    <span className="mk-stars" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className={i < full ? "on" : ""}>
          <path d="M12 2.8l2.8 5.7 6.3.9-4.55 4.43 1.07 6.27L12 17.13l-5.62 2.97 1.07-6.27L2.9 9.4l6.3-.9z" />
        </svg>
      ))}
    </span>
  );
}
