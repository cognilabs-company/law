"use client";

import { useTranslations, useLocale } from "next-intl";
import { listMyPayouts } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { fmtUzs } from "@/lib/money";
import { Skeleton, EmptyState, ErrorState } from "./DataState";
import ScrollCue from "@/components/ui/ScrollCue";
import { IconCard, IconClock, IconCheck } from "@/components/icons";
import { dateOnly } from "@/lib/date";

import { humanText } from "@/lib/humanText";
export const MIN_PAYOUT = 100000; // so'm (S-30)
export const PAYOUT_PAID = new Set(["paid", "released", "completed", "done"]);
const PAID = PAYOUT_PAID;

// Next Thursday (S-30: weekly payout on Thursdays), as a date string.
export function nextThursday(locale: string, from = new Date()): string {
  const d = new Date(from);
  const diff = (4 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + diff);
  return dateOnly(d.toISOString(), locale);
}

// T2-06: the seller's payout ledger — balance waiting for the weekly payout,
// what was paid, and each payout row from /payouts/me (payment_split records).
export default function SellerPayouts() {
  const t = useTranslations("portal.sellerDash.payouts");
  const locale = useLocale();
  const res = useResource(listMyPayouts, []);
  const rows = res.data;
  const pending = rows.filter((p) => !PAID.has(p.status.toLowerCase())).reduce((s, p) => s + p.amount, 0);
  const paid = rows.filter((p) => PAID.has(p.status.toLowerCase())).reduce((s, p) => s + p.amount, 0);
  const label = (s: string) => (t.has(`status.${s}`) ? t(`status.${s}`) : humanText(s, "status"));
  const fmt = (s: string) => dateOnly(s, locale);

  return (
    <div className="ppanel" data-ai-target="seller-dashboard:payouts">
      <div className="ppanel__h">
        <b>{t("title")}</b>
        <span className="advmuted">{t("nextPayout", { date: nextThursday(locale) })}</span>
      </div>
      {res.status === "loading" ? (
        <Skeleton rows={2} />
      ) : res.status === "error" ? (
        <ErrorState error={res.error} onRetry={res.refresh} />
      ) : (
        <>
          <div className="amet">
            <div className="amet__c"><span className="amet__i"><IconClock /></span><b>{fmtUzs(pending)} {t("som")}</b><span className="amet__l">{t("pending")}</span></div>
            <div className="amet__c"><span className="amet__i"><IconCheck /></span><b>{fmtUzs(paid)} {t("som")}</b><span className="amet__l">{t("paid")}</span></div>
            <div className="amet__c"><span className="amet__i"><IconCard /></span><b>{rows.length}</b><span className="amet__l">{t("count")}</span></div>
          </div>
          <p className="advmuted" style={{ marginTop: 10, fontSize: ".82rem" }}>
            {pending > 0 && pending < MIN_PAYOUT ? t("belowMin", { min: fmtUzs(MIN_PAYOUT) }) : t("rule", { min: fmtUzs(MIN_PAYOUT) })}
          </p>
          {!rows.length ? (
            <EmptyState icon={<IconCard />} title={t("empty")} text={t("emptyText")} />
          ) : (
            <ScrollCue style={{ overflowX: "auto", marginTop: 8 }}>
              <table className="ptable">
                <thead><tr><th>{t("date")}</th><th>{t("period")}</th><th>{t("amount")}</th><th>{t("statusCol")}</th></tr></thead>
                <tbody>
                  {rows.slice(0, 12).map((p) => (
                    <tr key={p.id}>
                      <td>{fmt(p.createdAt)}</td>
                      <td>{p.period || "—"}</td>
                      <td><b>{fmtUzs(p.amount)} {p.currency}</b></td>
                      <td><span className={`creq__badge${PAID.has(p.status.toLowerCase()) ? " creq__badge--ok" : ""}`}>{label(p.status.toLowerCase())}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollCue>
          )}
        </>
      )}
    </div>
  );
}
