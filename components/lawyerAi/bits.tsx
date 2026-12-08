"use client";

import "@/components/ui/aiLabel.css";
import "./lawyerAi.css";
import type { ReactElement } from "react";
import { useTranslations } from "next-intl";
import { Sparkles } from "lucide-react";
import { splitPlaceholders } from "@/lib/lawyerAi/text";
import { laiErrorKind, laiRetrySeconds } from "@/lib/lawyerAi/gate";
import { errDetail } from "@/lib/http";

// "AI qoralamasi, yuridik xulosa emas" under every AI result (the guide's
// own words; the server's `disclaimer` says the same in Uzbek only).
export function LaiNote({ className = "" }: { className?: string }): ReactElement {
  const t = useTranslations("lawyerAi");
  return (
    <p className={`ailbl ailbl--compact lai-note${className ? ` ${className}` : ""}`} role="note" data-ai-generated="">
      <span className="ailbl__b">
        <Sparkles aria-hidden />
        {t("note")}
      </span>
    </p>
  );
}

// Text with its unresolved {{placeholders}} marked for the lawyer to fill.
export function PhText({ text, className = "" }: { text: string; className?: string }): ReactElement {
  return (
    <span className={className}>
      {splitPlaceholders(text).map((p, i) =>
        p.placeholder ? (
          <mark key={i} className="lai-ph">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

// One sentence for a failed lawyer-AI request (pilot/disabled are hidden by
// the caller before this is ever shown).
export function useLaiErrorText(): (e: unknown) => string {
  const t = useTranslations("lawyerAi.errors");
  return (e: unknown) => {
    const k = laiErrorKind(e);
    if (k === "rate") return t("rate", { n: laiRetrySeconds(e) });
    if (k === "consent") return t("consent");
    if (k === "conflict") return t("conflict");
    if (k === "limit") return t("limit");
    if (k === "notFound") return t("notFound");
    if (k === "validation") return errDetail(e) || t("validation");
    return errDetail(e) || t("generic");
  };
}

// A recording's status as a coloured pill; queued/processing pulse.
export function RecStatus({ status }: { status: string }): ReactElement {
  const t = useTranslations("lawyerAi.rec.status");
  const busy = status === "queued" || status === "processing";
  return (
    <em className="lai-st" data-s={status}>
      {busy ? <span className="lai-st__dot" aria-hidden /> : null}
      {t.has(status) ? t(status) : status}
    </em>
  );
}
