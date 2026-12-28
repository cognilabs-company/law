"use client";

import { useTranslations, useLocale } from "next-intl";
import { BriefcaseBusiness, Clock3, Hourglass, Languages, MapPin, Wallet } from "lucide-react";
import { Face } from "@/components/ui/fresh";
import { humanizeSlug } from "@/lib/lawyers";
import { fmtInt } from "@/lib/date";
import { humanText } from "@/lib/humanText";
import { legalServiceLabel, type CatalogLocale } from "@/lib/legalServices";
import type { ProfessionalProfile } from "@/lib/types";

/** The profile as clients will meet it. Only what was filled in is drawn:
    a new account has no rating, cases or checked licence to show. */
export default function ProfilePreview({ p }: { p: ProfessionalProfile }) {
  const t = useTranslations("register.advocate.review");
  const te = useTranslations("enums");
  const ta = useTranslations("register.advocate");
  const tl = useTranslations("register.languages");
  const locale = useLocale() as CatalogLocale;
  const years = p.advocateActiveYears ?? p.experienceYears ?? 0;
  const spec = p.specialization ? (ta.has(`specOptions.${p.specialization}`) ? ta(`specOptions.${p.specialization}`) : humanText(p.specialization)) : "";

  return (
    <div className="ppv" data-ai-target="profile:preview">
      <span className="fx-pill t-amber ppv__wait"><Hourglass aria-hidden />{t("verifyPending")}</span>
      <Face name={p.name} src={p.photo} px={92} className="ppv__face" />
      <div className="ppv__id">
        <b className="ppv__name">{p.name || "—"}</b>
        {spec ? <span className="ppv__spec">{spec}</span> : null}
      </div>
      <ul className="ppv__facts">
        {p.hourlyPrice ? <li><Wallet aria-hidden />{ta("pricing.perHour", { price: fmtInt(p.hourlyPrice, locale) })}</li> : null}
        {p.region ? <li><MapPin aria-hidden />{te.has(`regions.${p.region}`) ? te(`regions.${p.region}`) : humanizeSlug(p.region)}</li> : null}
        {years ? <li><BriefcaseBusiness aria-hidden />{years} {t("yrs")}</li> : null}
        {p.workFrom && p.workTo ? <li><Clock3 aria-hidden />{p.workFrom}–{p.workTo}</li> : null}
        {p.languages.length ? <li><Languages aria-hidden />{p.languages.map((l) => tl(l)).join(", ")}</li> : null}
      </ul>
      {p.practiceAreas.length ? (
        <ul className="ppv__areas" aria-label={t("areas")}>
          {p.practiceAreas.map((a) => <li key={a}>{legalServiceLabel(a, locale)}</li>)}
        </ul>
      ) : null}
      {p.bio ? <p className="ppv__bio">{p.bio}</p> : null}
    </div>
  );
}
