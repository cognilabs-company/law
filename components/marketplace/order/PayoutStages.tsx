"use client";

import "./payout-stages.css";
import type { ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { IconAlert, IconCheck, IconClock, IconCoins, IconLock, IconMinus } from "@/components/icons";
import { shortDateTime } from "@/lib/date";
import { fmtUzs } from "@/lib/money";
import type { ChecklistItem } from "@/lib/services/marketRuntime";
import { isAcceptanceRow, type LedgerRow, type LedgerStatus, type PayoutSection } from "@/lib/services/payouts";
import { planSteps, type PlanState } from "./payStages";
import type { OrderPayouts } from "./useOrderPayouts";

// TSK-906326 — the seller's own payout stages for this order (contract
// 2026-10-27 §9; backend answers 2026-10-31 §1.10): the three planned
// stages of the snapshot — on acceptance, after the first checklist stage,
// after completion once the 15-minute window closes with no hold — each
// with its planned percent and the real status of the payout row the
// backend created for it. A stage with no row yet only says what it waits
// for; never an amount the backend has not set. Seller and staff only — the
// client view never mounts this. The data is read once for the page
// (useOrderPayouts) and shared with the checklist's stage groups.
const DOT: Readonly<Record<PlanState, typeof IconCheck>> = { paid: IconCheck, sending: IconCoins, due: IconClock, issue: IconAlert, held: IconLock, waiting: IconClock, manual: IconMinus };

const LEDGER_DOT: Readonly<Record<LedgerStatus, typeof IconCheck>> = { released: IconCoins, releasable: IconClock, scheduled: IconClock, held: IconLock, cancelled: IconMinus };

// The 40% + sections schedule (part 2 contract 2026-12-03 §1.4): the
// seller's payout ledger as it is — acceptance, then each section with its
// share, the commission taken off it, what is payable, its status and its
// release time. "Released" goes to the operator for transfer; it is not
// called paid.
function LedgerCard({ rows, sections, aiBase }: { rows: readonly LedgerRow[]; sections: readonly PayoutSection[]; aiBase: string }): ReactElement {
  const t = useTranslations("payoutV2.ledger");
  const locale = useLocale();
  return (
    <section className="pst pst--ledger" aria-labelledby="pst-h" data-ai-id={`${aiBase}.payouts`} data-ai-type="section" data-ai-private>
      <h3 id="pst-h" className="pst__h">
        {t("title")}
      </h3>
      <ol className="pst__list">
        {rows.map((r, i) => {
          const Dot = LEDGER_DOT[r.status];
          const accept = isAcceptanceRow(r);
          const sec = sections.find((x) => x.key === r.sectionKey);
          const title = accept ? t("acceptance") : r.title || sec?.title || t("section", { n: i });
          const when = accept ? t("when.acceptance") : sec?.release === "after_completion_window" || (!sec && r.commission > 0) ? t("when.after_completion_window") : t("when.on_section_complete");
          const at = r.releasedAt || r.releaseAt;
          return (
            <li key={r.id || `${r.stage}-${r.sectionKey}-${i}`} className="pst__step" data-stage={accept ? "accept" : r.sectionKey || r.stage} data-ledger={r.status}>
              <span className="pst__dot" aria-hidden="true">
                <Dot />
              </span>
              <span className="pst__m">
                <b>
                  {title}
                  {r.percent > 0 ? <em>{r.percent}%</em> : null}
                </b>
                <small>{when}</small>
                {r.commission > 0 ? <small className="pst__fee">{t("fee", { amount: fmtUzs(r.commission) })}</small> : null}
              </span>
              <span className="pst__amt">
                <b>{r.payable > 0 ? `${fmtUzs(r.payable)} ${t("som")}` : t("planned")}</b>
                <small data-ledger={r.status}>{at && (r.status === "released" || r.status === "releasable") ? t("statusAt", { status: t(`status.${r.status}`), at: shortDateTime(at, locale) }) : t(`status.${r.status}`)}</small>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="pst__note" data-tone="info">
        {t("note")}
      </p>
    </section>
  );
}

export default function PayoutStages({ data, items, sections = [], aiBase }: { data: OrderPayouts; items: readonly ChecklistItem[] | null; sections?: readonly PayoutSection[]; aiBase: string }): ReactElement | null {
  const t = useTranslations("marketplace.orderDetail.payouts");
  const locale = useLocale();
  const hold = data.settlement?.held ? data.settlement : null;

  if (!data.ready || data.failed) return null;
  if (data.ledger?.length) return <LedgerCard rows={data.ledger} sections={sections} aiBase={aiBase} />;
  // The plan is the snapshot's own (payment.payout_stages, backend answers
  // 2026-11-01 Q1). An older snapshot without it shows only the payouts the
  // backend created, and says the plan is not recorded.
  const fromRows = data.plan.length ? [] : data.rows.flatMap((r) => (r.stage !== "other" && r.percent !== null ? [{ stage: r.stage, percent: r.percent }] : []));
  if (!data.plan.length && !fromRows.length) return null;
  const steps = planSteps(data.plan.length ? data.plan : fromRows, data.rows, items, data.settlement);
  const manual = steps.some((s) => s.state === "manual");
  return (
    <section className="pst" aria-labelledby="pst-h" data-ai-id={`${aiBase}.payouts`} data-ai-type="section" data-ai-private>
      <h3 id="pst-h" className="pst__h">
        {t("title")}
      </h3>
      <ol className="pst__list">
        {steps.map((s) => {
          const Dot = DOT[s.state];
          const p = s.payout;
          return (
            <li key={s.stage} className="pst__step" data-stage={s.stage} data-status={p ? p.status : s.state} data-planned={p ? undefined : ""}>
              <span className="pst__dot" aria-hidden="true">
                <Dot />
              </span>
              <span className="pst__m">
                <b>
                  {t(`stage.${s.stage}`)}
                  <em>{s.percent}%</em>
                </b>
                <small>{t(`when.${s.stage}`)}</small>
              </span>
              <span className="pst__amt">
                {p ? <b>{`${fmtUzs(p.amount)} ${t("som")}`}</b> : <b className="pst__pct">{t("planned")}</b>}
                <small data-status={p ? p.status : s.state}>{p ? (p.status === "paid" && p.paidAt ? t("paidAt", { at: shortDateTime(p.paidAt, locale) }) : t(`status.${p.status}`)) : t(`plan.${s.state}`)}</small>
              </span>
            </li>
          );
        })}
      </ol>
      {manual ? <p className="pst__note" data-tone="info">{t("manualNote")}</p> : null}
      {fromRows.length ? (
        <p className="pst__note" data-tone="info" data-noplan="">
          {t("noPlan")}
        </p>
      ) : null}
      {hold ? (
        <p className="pst__note">
          {t(hold.status === "rework_hold" ? "heldRework" : hold.status === "complaint_hold" || hold.holdReason === "complaint_open" ? "heldComplaint" : "heldWindow")}
          {hold.releaseAfter && hold.status === "held" ? ` ${t("releaseAfter", { at: shortDateTime(hold.releaseAfter, locale) })}` : ""}
        </p>
      ) : null}
    </section>
  );
}
