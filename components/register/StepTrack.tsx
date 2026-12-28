"use client";

import { useTranslations } from "next-intl";
import { BriefcaseBusiness, Check, FileCheck2, Phone, Scale, ShieldCheck, UserRound, UsersRound, Wallet, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  phone: Phone,
  type: UsersRound,
  clientInfo: UserRound,
  lawyerBasic: UserRound,
  personal: UserRound,
  professional: BriefcaseBusiness,
  expertise: Scale,
  pricing: Wallet,
  review: FileCheck2,
  verify: ShieldCheck,
};

/** The one progress of the sign-up: an icon per step, the open one with its name.
    Before a role is picked the steps every role has are drawn. */
export default function StepTrack({ steps, idx, label }: { steps: string[]; idx: number; label?: string }) {
  const t = useTranslations("register");
  const all = steps.length > 2 ? steps : [...steps, "clientInfo", "verify"];
  const nameOf = (s: string) =>
    s === "phone" ? t("fields.phone") : s === "type" ? t("stepType") : s === "verify" ? t("stepCode") : t.has(`advocate.steps.${s}`) ? t(`advocate.steps.${s}`) : t("advocate.steps.personal");
  return (
    <ol className="rfx-track" aria-label={label} data-n={all.length}>
      {all.map((s, i) => {
        const Icon = i < idx ? Check : (ICONS[s] ?? UserRound);
        return (
          <li key={s} className={i < idx ? "is-done" : i === idx ? "is-on" : undefined} aria-current={i === idx ? "step" : undefined}>
            <span><Icon aria-hidden /><b>{nameOf(s)}</b></span>
          </li>
        );
      })}
    </ol>
  );
}
