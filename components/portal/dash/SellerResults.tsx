"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChartColumn, CircleCheck, Clock3, Eye, Inbox, Users, Wallet, type LucideIcon } from "lucide-react";
import { isAborted } from "@/lib/http";
import { fmtUzs, fmtUzsShort } from "@/lib/money";
import { fmtDuration, fmtInt, shortDate } from "@/lib/date";
import {
  RESULT_WEEKS,
  barHeights,
  gain,
  getMySellerResults,
  resultsEmpty,
  sumWeeks,
  type ResultWeeks,
  type ResultsAnswer,
  type ResultsWeek,
  type SellerResults as Results,
} from "@/lib/services/sellerResults";

// «Natijalarim» on the advocate's and the lawyer's dashboard: clients,
// orders, completed orders, net income, response time and profile views,
// each with its weekly bars, from one call (GET /marketplace/me/stats). The
// backend decides what counts; nothing is summed from the order list here.

type Want = { weeks: ResultWeeks; nonce: number };
type Got = Want & ({ answer: ResultsAnswer } | { failed: true });

type Tile = {
  key: "clients" | "orders" | "completed" | "income" | "response" | "views";
  Icon: LucideIcon;
  value: string;
  unit?: string;
  title?: string;
  note: string;
  series: (number | null)[];
  fmt: (v: number | null) => string;
};

export default function SellerResults() {
  const t = useTranslations("lxSeller.results");
  const locale = useLocale();
  const [want, setWant] = useState<Want>({ weeks: 8, nonce: 0 });
  const [got, setGot] = useState<Got | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    getMySellerResults(want.weeks, ctl.signal)
      .then((answer) => setGot({ ...want, answer }))
      .catch((e: unknown) => {
        if (!isAborted(e) && !ctl.signal.aborted) setGot({ ...want, failed: true });
      });
    return () => ctl.abort();
  }, [want]);

  // An older backend without the route, or an account the backend does not
  // count as a seller: the block is not there at all.
  if (got && "answer" in got && (got.answer.state === "missing" || got.answer.state === "role")) return null;

  const pending = !got || got.weeks !== want.weeks || got.nonce !== want.nonce;
  const results = got && "answer" in got && got.answer.state === "ok" ? got.answer.results : null;
  const limited = !!got && "answer" in got && got.answer.state === "limited";
  const failed = !!got && "failed" in got && !pending;

  return (
    <section className={`lx-card lxs-money lxs-res${pending && results ? " is-busy" : ""}`} aria-labelledby="lxs-res-h" aria-busy={pending} data-ai-target="seller-dashboard:results">
      <div className="lxs-row-h lxs-res__head">
        <div className="lxs-h lxs-h--flat">
          <span className="lxs-h__ic"><ChartColumn /></span>
          <div className="lxs-h__t">
            <h2 id="lxs-res-h">{t("title")}</h2>
            <small>{t("sub")}</small>
          </div>
        </div>
        {limited ? null : (
          <div className="lxs-seg lxs-res__seg" role="group" aria-label={t("period")}>
            {RESULT_WEEKS.map((n) => (
              <button key={n} type="button" className={want.weeks === n ? "on" : ""} aria-pressed={want.weeks === n} onClick={() => setWant((w) => (w.weeks === n ? w : { weeks: n, nonce: w.nonce }))}>
                {t("weeks", { n })}
              </button>
            ))}
          </div>
        )}
      </div>
      {limited ? (
        <p className="lxs-muted">{t("limited")}</p>
      ) : failed ? (
        <div className="cx-empty">
          <b>{t("error")}</b>
          <button type="button" className="btn btn--line btn--sm" onClick={() => setWant((w) => ({ ...w, nonce: w.nonce + 1 }))}>{t("retry")}</button>
        </div>
      ) : !results ? (
        <div className="lxs-res__grid" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="cx-skel lxs-res__skel" />)}
        </div>
      ) : (
        <Body results={results} weeks={got?.weeks ?? want.weeks} locale={locale} />
      )}
    </section>
  );
}

function Body({ results, weeks, locale }: { results: Results; weeks: number; locale: string }) {
  const t = useTranslations("lxSeller.results");
  const w = results.weeks;
  const som = t("som");
  const units = { mln: t("mln"), mlrd: t("mlrd") };
  const int = (v: number | null) => fmtInt(v ?? 0, locale);
  const money = (v: number | null) => `${fmtUzsShort(v ?? 0, units, locale)} ${som}`;
  const time = (v: number | null) => (v === null ? t("noAnswers") : fmtDuration(v, locale) || t("min0"));
  const added = (n: number) => t("added", { weeks, n: gain(fmtInt(n, locale), n) });
  const last = w[w.length - 1];
  const tot = results.totals;

  const tiles: Tile[] = [
    { key: "clients", Icon: Users, value: int(tot.clients), note: added(sumWeeks(w, "newClients")), series: w.map((x) => x.newClients), fmt: int },
    { key: "orders", Icon: Inbox, value: int(tot.orders), note: added(sumWeeks(w, "newOrders")), series: w.map((x) => x.newOrders), fmt: int },
    { key: "completed", Icon: CircleCheck, value: int(tot.completedOrders), note: added(sumWeeks(w, "completedOrders")), series: w.map((x) => x.completedOrders), fmt: int },
    {
      key: "income",
      Icon: Wallet,
      value: fmtUzsShort(tot.netAmount, units, locale),
      unit: som,
      // The exact sums: the seller's share and what clients paid.
      title: t("incomeTitle", { net: `${fmtUzs(tot.netAmount)} ${som}`, gross: `${fmtUzs(tot.grossAmount)} ${som}` }),
      note: t("addedMoney", { weeks, sum: gain(money(sumWeeks(w, "netAmount")), sumWeeks(w, "netAmount")) }),
      series: w.map((x) => x.netAmount),
      fmt: money,
    },
    {
      key: "response",
      Icon: Clock3,
      value: tot.responseSeconds === null ? "—" : fmtDuration(tot.responseSeconds, locale) || t("min0"),
      note: !last || last.responseSeconds === null ? t("thisWeekNone") : t("thisWeekValue", { v: time(last.responseSeconds) }),
      series: w.map((x) => x.responseSeconds),
      fmt: time,
    },
    { key: "views", Icon: Eye, value: int(tot.profileViews), note: added(sumWeeks(w, "profileViews")), series: w.map((x) => x.profileViews), fmt: int },
  ];

  return (
    <>
      {resultsEmpty(results) ? <p className="lxs-muted lxs-res__empty">{t("empty")}</p> : null}
      <ul className="lxs-res__grid">
        {tiles.map((x) => (
          <li key={x.key} className={`lxs-res__tile lxs-res__tile--${x.key}`} title={x.title}>
            <div className="lxs-res__info">
              <span className="lxs-res__l"><x.Icon aria-hidden="true" />{t(`tiles.${x.key}`)}</span>
              <b className="lxs-res__v">{x.value}{x.unit ? <small> {x.unit}</small> : null}</b>
              <span className="lxs-res__note">{x.note}</span>
            </div>
            <Bars weeks={w} series={x.series} fmt={x.fmt} label={t(`tiles.${x.key}`)} locale={locale} />
          </li>
        ))}
      </ul>
      <p className="lxs-muted lxs-res__foot">{t("foot")}</p>
    </>
  );
}

function Bars({ weeks, series, fmt, label, locale }: { weeks: ResultsWeek[]; series: (number | null)[]; fmt: (v: number | null) => string; label: string; locale: string }) {
  const t = useTranslations("lxSeller.results");
  const h = barHeights(series);
  const first = weeks[0];
  if (!first) return null;
  const now = series[series.length - 1] ?? null;
  return (
    <div className="lxs-res__chart">
      <div className={`lxs-res__bars${h.length > 12 ? " is-dense" : ""}`} role="img" aria-label={t("barsLabel", { what: label, from: shortDate(first.weekStart, locale), now: fmt(now) })}>
        {h.map((p, i) => (
          <span
            key={weeks[i].weekStart}
            className={`lxs-res__bar${i === h.length - 1 ? " is-now" : ""}${p === null ? " is-gap" : ""}`}
            title={`${t("weekOf", { date: shortDate(weeks[i].weekStart, locale) })}: ${fmt(series[i])}`}
          >
            <i style={{ height: `${p ?? 0}%` }} />
          </span>
        ))}
      </div>
      <span className="lxs-res__axis" aria-hidden="true">
        <span>{shortDate(first.weekStart, locale)}</span>
        <span>{t("thisWeek")}</span>
      </span>
    </div>
  );
}
