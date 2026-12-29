"use client";

import { useTranslations } from "next-intl";
import { Check, Phone, Send, ShieldCheck, UserRound, UsersRound, type LucideIcon } from "lucide-react";

// The sign-up's five stages (owner, 2026-12-28): the role, the role's own
// form, the phone, how the code is sent, the code.
const STAGES = ["type", "details", "phone", "method", "verify"] as const;
export type Stage = (typeof STAGES)[number];
const ICONS: Record<Stage, LucideIcon> = { type: UsersRound, details: UserRound, phone: Phone, method: Send, verify: ShieldCheck };

/** The one progress of the sign-up: an icon per stage, the open one with its
    name. A form of several pages counts them inside its stage (`part`). */
export default function StepTrack({ stage, part }: { stage: Stage; part?: { n: number; of: number } }) {
  const t = useTranslations("register");
  const at = STAGES.indexOf(stage);
  const inner = stage === "details" && part && part.of > 1 ? part : null;
  return (
    <ol className="rfx-track" aria-label={t("progress", { n: at + 1, total: STAGES.length })}>
      {STAGES.map((s, i) => {
        const Icon = i < at ? Check : ICONS[s];
        return (
          <li key={s} className={i < at ? "is-done" : i === at ? "is-on" : undefined} aria-current={i === at ? "step" : undefined}>
            <span>
              <Icon aria-hidden />
              <b>{t(`stages.${s}`)}</b>
              {i === at && inner ? <i>{`${inner.n}/${inner.of}`}</i> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
