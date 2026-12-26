"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { codeLabel } from "@/lib/humanText";

// An urgent request's cancel reason as a sentence. The backend sends a code
// ("caller_cancelled", "missed", "pending_expired") or a person's own words;
// the code is translated, words pass through, an unknown code reads
// "Boshqa sabab" — never the code itself.
export function useCancelReason(): (reason: string) => string {
  const t = useTranslations("portal.client.urgent");
  return useCallback((reason: string) => codeLabel(t, "cancelReasons", reason, "reason"), [t]);
}
