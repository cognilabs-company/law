"use client";

import { useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";
import type { AccountType } from "@/lib/types";

const TYPES: { type: AccountType; tone: string; art: string }[] = [
  { type: "client", tone: "blue", art: "Onlayn_konsultatsiya" },
  { type: "lawyer", tone: "teal", art: "Yakka_advokat_fikri" },
  { type: "advocate", tone: "green", art: "Tasdiqlangan_mutaxassis" },
];

export default function AccountTypeCards({ onChoose }: { onChoose: (t: AccountType) => void }) {
  const t = useTranslations("register.accountTypes");
  return (
    <div className="atypes fx-in">
      {TYPES.map(({ type, tone, art }) => (
        <button key={type} type="button" className={`atype t-${tone} fx-lift`} onClick={() => onChoose(type)}>
          <span className="atype__art" style={{ backgroundImage: `url(/img/xizmatlar/${art}.webp)` }} aria-hidden />
          <span className="atype__tx">
            <b className="atype__name">{t(`${type}.name`)}</b>
            <span className="atype__tag">{t(`${type}.tagline`)}</span>
          </span>
          <span className="atype__go" aria-hidden><ArrowRight /></span>
        </button>
      ))}
    </div>
  );
}
