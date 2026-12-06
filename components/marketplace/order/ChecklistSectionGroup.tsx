"use client";

import "./checklist-stages.css";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { IconAlert, IconCheck, IconClock, IconCoins, IconFlag, IconInfo, IconLock, IconSparkle } from "@/components/icons";
import { fmtUzs } from "@/lib/money";
import { shortDateTime } from "@/lib/date";
import { sectionMarks, sectionsJustReleased, type SectionGroup, type SectionState } from "./payStages";
import type { StageState } from "./payStages";

// One payout section of the seller's checklist on the 40% + sections
// schedule (part 2 contract 2026-12-03 §1): its items, its progress, what
// it pays and when — on completing its required items, or 15 minutes after
// the service is completed — and where that money is, from the backend's
// ledger row only. Shares the look of the old two-stage groups (.cps).
const CHEER_MS = 8000;

// The old groups' colours: a released section reads like a paid stage, a
// window like money on its way, a cancelled one like an issue.
const TONE: Readonly<Record<SectionState, StageState>> = { open: "open", reached: "recording", window: "sending", releasable: "sending", released: "paid", held: "held", cancelled: "issue" };
const BADGE_ICON: Readonly<Record<SectionState, typeof IconCheck>> = { open: IconClock, reached: IconCheck, window: IconClock, releasable: IconClock, released: IconCheck, held: IconLock, cancelled: IconAlert };

/** The keys of the sections that reached their release in front of the seller, for a while. */
export function useSectionCheer(groups: readonly SectionGroup[]): string[] {
  const marks = sectionMarks(groups);
  const sig = JSON.stringify(marks);
  const [prev, setPrev] = useState<{ sig: string; marks: Record<string, SectionState> } | null>(groups.length ? { sig, marks } : null);
  const [cheer, setCheer] = useState<string[]>([]);
  if ((prev?.sig ?? "") !== sig && groups.length) {
    const fresh = sectionsJustReleased(prev?.marks ?? null, marks);
    setPrev({ sig, marks });
    if (fresh.length) setCheer(fresh);
  }
  useEffect(() => {
    if (!cheer.length) return;
    const tm = window.setTimeout(() => setCheer([]), CHEER_MS);
    return () => window.clearTimeout(tm);
  }, [cheer]);
  return cheer;
}

export default function ChecklistSectionGroup({ group: g, index, idBase, celebrate, ai, children }: { group: SectionGroup; index: number; idBase: string; celebrate: boolean; ai: string; children: ReactNode }): ReactElement {
  const t = useTranslations("payoutV2.section");
  const locale = useLocale();
  const cheerRef = useRef<HTMLDivElement>(null);
  const delayed = g.release === "after_completion_window";
  const money = g.row && g.row.payable > 0 ? t("som", { amount: fmtUzs(g.row.payable) }) : "";
  const share = money ? t("shareWith", { percent: g.percent, amount: money }) : t("share", { percent: g.percent });
  const title = g.title || t("untitled", { n: index + 1 });
  const headId = `${idBase}-h`;
  const pct = g.total ? Math.round((g.done / g.total) * 100) : 0;
  const BadgeIcon = BADGE_ICON[g.state];
  const reached = g.state !== "open";
  const at = g.row?.releasedAt || g.row?.releaseAt || "";

  useEffect(() => {
    if (!celebrate) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cheerRef.current?.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
  }, [celebrate]);

  return (
    <section className="cps cps--sec" data-stage={g.key} data-section={g.key} data-release={g.release} data-state={TONE[g.state]} data-section-state={g.state} data-complete={g.complete ? "" : undefined} aria-labelledby={headId} data-ai-id={ai} data-ai-type="section" data-ai-private>
      <header className="cps__h">
        <span className="cps__ic" aria-hidden="true">
          {delayed ? <IconFlag /> : <IconCoins />}
        </span>
        <span className="cps__t">
          <b id={headId}>{title}</b>
          <small>{t(`lead.${g.release}`)}</small>
        </span>
        <span className="cps__pay">
          <b className="cps__amt" data-known={money ? "" : undefined}>
            {money ? (
              <>
                <em>{t("share", { percent: g.percent })}</em>
                <span className="sx-num">{money}</span>
              </>
            ) : (
              <span>{t("share", { percent: g.percent })}</span>
            )}
          </b>
          <span className="cps__badge" data-state={TONE[g.state]}>
            <BadgeIcon aria-hidden />
            {t(`badge.${g.state === "open" && delayed ? "openFinal" : g.state}`)}
          </span>
        </span>
      </header>
      <div className="cps__bar">
        <span className="cps__track" role="progressbar" aria-valuemin={0} aria-valuemax={g.total} aria-valuenow={g.done} aria-label={t("progressAria", { section: title })}>
          <i style={{ width: `${pct}%` }} />
        </span>
        <span className="cps__count sx-num">
          {t("progress", { done: g.done, total: g.total })}
          {g.skipped ? <small className="cps__skip">{t("skipped", { n: g.skipped })}</small> : null}
        </span>
      </div>
      {!reached && !delayed && g.left > 0 ? (
        <p className="cps__hint">
          <IconCoins aria-hidden />
          <span>{t("todo", { n: g.left, share })}</span>
        </p>
      ) : null}
      {!reached && delayed ? (
        <p className="cps__hint" data-tone="calm">
          <IconFlag aria-hidden />
          <span>{g.row && g.row.commission > 0 ? t("finalWhenFee", { share, fee: t("som", { amount: fmtUzs(g.row.commission) }) }) : t("finalWhen", { share })}</span>
        </p>
      ) : null}
      {g.unsectioned > 0 ? (
        <p className="cps__hint" data-tone="calm" data-unstaged="">
          <IconInfo aria-hidden />
          <span>{t("unsectioned", { n: g.unsectioned })}</span>
        </p>
      ) : null}
      {children}
      {reached ? (
        <div ref={cheerRef} className="cps__cheer" data-state={TONE[g.state]} data-celebrate={celebrate ? "" : undefined} role="status" aria-live="polite">
          <span className="cps__cheer-ic" aria-hidden="true">
            {g.state === "released" || g.state === "releasable" ? <IconCoins /> : g.state === "cancelled" ? <IconAlert /> : g.state === "held" ? <IconLock /> : g.state === "window" ? <IconClock /> : <IconCheck />}
            {celebrate && (g.state === "released" || g.state === "releasable" || g.state === "reached") ? (
              <span className="cps__spark">
                <IconSparkle />
                <IconSparkle />
                <IconSparkle />
              </span>
            ) : null}
          </span>
          <span className="cps__cheer-t">
            <b>{t(`cheer.${g.state}.title`, { title, share })}</b>
            <small>
              {t(`cheer.${g.state}.text`, { share })}
              {at && (g.state === "released" || g.state === "releasable") ? ` ${t("at", { at: shortDateTime(at, locale) })}` : ""}
            </small>
          </span>
        </div>
      ) : null}
    </section>
  );
}
