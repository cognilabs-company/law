"use client";

import { useTranslations } from "next-intl";

// A trial case and a trial price say so themselves: nothing is charged.
export default function TrialPill() {
  const t = useTranslations("wsos");
  return <span className="fx-pill t-teal" data-ai-id="sos.trial">{t("common.trial")}</span>;
}
