"use client";

import { useTranslations } from "next-intl";
import { BadgeCheck, Hourglass, Lock, PenLine } from "lucide-react";
import { fmtUzs } from "@/lib/money";
import { useResourceOne } from "@/lib/useResource";
import { getPayoutTotals } from "@/lib/services/payouts";

// The seller's staged payouts on the 40% + sections schedule (part 2
// contract 2026-12-03 §1.4, GET /marketplace/me/stats totals): sent for
// transfer, still to come, held by a complaint — and the 2% author share
// of a service the seller created, once there is any. Nothing shows until
// the backend sends these totals.
export default function StagedPayouts() {
  const t = useTranslations("payoutV2.totals");
  const res = useResourceOne(() => getPayoutTotals().catch(() => null), []);
  const d = res.data;
  if (!d) return null;
  const author = d.authorReleased > 0 || d.authorPending > 0;
  return (
    <div className="lxs-staged" data-ai-id="seller.dashboard.money.staged" data-ai-type="section" data-ai-private>
      <span className="lxs-staged__h">{t("title")}</span>
      <div className="lxs-money__tiles lxs-staged__tiles">
        <div data-k="released">
          <span><BadgeCheck />{t("released")}</span>
          <b>{fmtUzs(d.released)} <small>{t("som")}</small></b>
        </div>
        <div data-k="pending">
          <span><Hourglass />{t("pending")}</span>
          <b>{fmtUzs(d.pending)} <small>{t("som")}</small></b>
        </div>
        <div data-k="held">
          <span><Lock />{t("held")}</span>
          <b>{fmtUzs(d.held)} <small>{t("som")}</small></b>
        </div>
      </div>
      {author ? (
        <p className="lxs-staged__author">
          <PenLine aria-hidden="true" />
          <span>{t("author", { released: fmtUzs(d.authorReleased), pending: fmtUzs(d.authorPending) })}</span>
        </p>
      ) : null}
    </div>
  );
}
