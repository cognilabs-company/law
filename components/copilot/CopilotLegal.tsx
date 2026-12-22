"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { dateOnly } from "@/lib/date";
import { BadgeCheckIcon, CircleHelpIcon, ExternalLinkIcon, InfoIcon, ScaleIcon, TriangleAlertIcon } from "lucide-react";
import { isOutOfForce, legalStateOf, uncheckedMentions, type CopilotLegal, type LegalSource, type LegalState } from "@/lib/services/aiLegal";

const ICON = { size: 14, strokeWidth: 1.75, "aria-hidden": true } as const;

// The verification label of a legal answer (handoff 2026-12-06 §12.4).
export function LegalBadge({ state }: { state: LegalState }) {
  const t = useTranslations("copilot.legal");
  if (!state) return null;
  const Icon = state === "verified" ? BadgeCheckIcon : state === "warning" ? TriangleAlertIcon : InfoIcon;
  return (
    <span className={`cpl-lg__badge cpl-lg__badge--${state}`} data-ai-id={`copilot.legal.${state}`}>
      <Icon {...ICON} />
      {t(state)}
    </span>
  );
}

function SourceCard({ s, base }: { s: LegalSource; base: string }) {
  const t = useTranslations("copilot.legal");
  const locale = useLocale();
  const out = isOutOfForce(s);
  const [all, setAll] = useState(false);
  const long = s.excerpt.length > 160;
  const head = (
    <>
      {s.n !== null ? <span className="cpl-lg__n">{s.n}</span> : null}
      <span className="cpl-lg__title">{s.title}</span>
      {s.url ? <ExternalLinkIcon {...ICON} size={13} className="cpl-lg__ext" /> : null}
    </>
  );
  return (
    <li className={`cpl-lg__card${out ? " is-out" : ""}`}>
      {/* An empty url is never a link: the card is plain text (§12.4). */}
      {s.url ? (
        <a className="cpl-lg__head" href={s.url} target="_blank" rel="noopener noreferrer" aria-label={t("openAt", { title: s.title })} data-ai-id={`${base}.open`}>
          {head}
        </a>
      ) : (
        <span className="cpl-lg__head">{head}</span>
      )}
      {s.articleTitle && s.articleTitle !== s.title ? <span className="cpl-lg__sub">{s.articleTitle}</span> : null}
      {out || s.versionDate ? (
        <span className="cpl-lg__meta">
          {out ? (
            <span className="cpl-lg__out" title={t("outOfForceNote")}>
              <TriangleAlertIcon {...ICON} size={12} />
              {t("outOfForce")}
            </span>
          ) : null}
          {s.versionDate ? <span>{t("edition", { date: dateOnly(s.versionDate, locale) || s.versionDate })}</span> : null}
        </span>
      ) : null}
      {s.excerpt ? <span className={`cpl-lg__ex${long && !all ? " is-short" : ""}`}>{s.excerpt}</span> : null}
      {long ? (
        <button type="button" className="cpl-lg__more" aria-expanded={all} onClick={() => setAll((v) => !v)} data-ai-id={`${base}.more`}>
          {t(all ? "less" : "more")}
        </button>
      ) : null}
    </li>
  );
}

type Props = {
  legal: Pick<CopilotLegal, "sources" | "missingFacts" | "sourceless"> & Partial<Pick<CopilotLegal, "route" | "grounded" | "verification">>;
  base: string;
  // While the answer is still streaming: no badge yet, sources as they come.
  live?: boolean;
};

// Source cards, the verification label and the facts still needed.
export default function CopilotLegalBlock({ legal, base, live = false }: Props) {
  const t = useTranslations("copilot.legal");
  const full: CopilotLegal = { route: "", grounded: null, verification: null, ...legal };
  const state = live ? (legal.sourceless ? "sourceless" : "") : legalStateOf(full);
  const unchecked = state === "warning" ? uncheckedMentions(full.verification) : [];
  // No citation chips on an answer without sources (§12.4).
  const sources = state === "sourceless" ? [] : legal.sources.slice(0, 8);
  if (!state && !sources.length && !legal.missingFacts.length) return null;
  return (
    <div className="cpl-lg" data-state={state || undefined} data-ai-id={`${base}.legal`}>
      {state ? (
        <div className="cpl-lg__row">
          <LegalBadge state={state} />
        </div>
      ) : null}
      {state === "warning" ? (
        <p className="cpl-note cpl-note--warn">
          <TriangleAlertIcon {...ICON} />
          <span>{unchecked.length ? t("warningLead", { list: unchecked.join(", ") }) : t("warningPlain")}</span>
        </p>
      ) : state === "sourceless" ? (
        <p className="cpl-note">
          <InfoIcon {...ICON} />
          <span>{t("sourcelessLead")}</span>
        </p>
      ) : null}
      {sources.length ? (
        <div className="cpl-lg__src">
          <span className="cpl-src__t">
            <ScaleIcon {...ICON} size={13} />
            {t("sources")}
          </span>
          <ul>
            {sources.map((s, j) => (
              <SourceCard key={`${s.id}-${s.n ?? j}`} s={s} base={`${base}.legal.source.${j}`} />
            ))}
          </ul>
        </div>
      ) : null}
      {legal.missingFacts.length ? (
        <div className="cpl-lg__facts">
          <span className="cpl-lg__ft">
            <CircleHelpIcon {...ICON} />
            {t("missing")}
          </span>
          <ul>
            {legal.missingFacts.map((q, j) => (
              <li key={j}>{q}</li>
            ))}
          </ul>
          <small>{t("missingLead")}</small>
        </div>
      ) : null}
    </div>
  );
}
