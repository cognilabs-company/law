"use client";

import type { CSSProperties } from "react";
import { changePct, fmtNumber, fmtPct, fmtValue, type Metric, type Row, type WidgetKind } from "./wsCore";

export function Delta({ value, previous, locale }: { value: number | null; previous: number | null; locale: string }) {
  const p = changePct(value, previous);
  if (p === null) return <span className="wsp-delta wsp-delta--none">Solishtirib bo&apos;lmaydi</span>;
  const dir = p > 0.05 ? "up" : p < -0.05 ? "down" : "flat";
  const word = dir === "up" ? "oshgan" : dir === "down" ? "kamaygan" : "o'zgarmagan";
  return (
    <span className={`wsp-delta wsp-delta--${dir}`}>
      <span aria-hidden="true">{dir === "up" ? "▲" : dir === "down" ? "▼" : "•"}</span>
      <span>{fmtPct(p, locale)}</span>
      <span className="sr-only">{`, oldingi davrga nisbatan ${word}`}</span>
    </span>
  );
}

function rowsOf(m: Metric): Row[] {
  if (m.rows.length) return m.rows;
  if (m.value === null) return [];
  return [
    { label: "Hozirgi davr", value: m.value, previous: m.previous ?? 0 },
  ];
}

function Bars({ metric, locale, limit }: { metric: Metric; locale: string; limit: number }) {
  const rows = rowsOf(metric).slice(0, limit);
  if (!rows.length) return <Empty />;
  const max = Math.max(1, ...rows.flatMap((r) => [r.value, r.previous]));
  return (
    <ul className="wsp-bars">
      {rows.map((r, i) => (
        <li key={`${r.label}-${i}`}>
          <span className="wsp-bars__l">{r.label}</span>
          <span className="wsp-bars__v">{fmtValue(r.value, metric.unit, locale)}</span>
          <span className="wsp-bars__t" aria-hidden="true">
            <i style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
            <b style={{ width: `${Math.max(2, (r.previous / max) * 100)}%` }} />
          </span>
          <span className="sr-only">{`Oldingi davr: ${fmtValue(r.previous, metric.unit, locale)}`}</span>
        </li>
      ))}
    </ul>
  );
}

function Donut({ metric, locale, limit }: { metric: Metric; locale: string; limit: number }) {
  const rows = rowsOf(metric)
    .filter((r) => r.value > 0)
    .slice(0, limit);
  const total = rows.reduce((a, r) => a + r.value, 0);
  if (!rows.length || total <= 0) return <Empty />;
  let acc = 0;
  const stops = rows
    .map((r, i) => {
      const from = (acc / total) * 100;
      acc += r.value;
      const to = (acc / total) * 100;
      return `var(--wsp-s${(i % 6) + 1}) ${from}% ${to}%`;
    })
    .join(",");
  const style: CSSProperties = { background: `conic-gradient(${stops})` };
  return (
    <div className="wsp-donut">
      <span className="wsp-donut__ring" style={style} role="img" aria-label={`${metric.label}: ulushlar`}>
        <span>{fmtNumber(total, locale)}</span>
      </span>
      <ul>
        {rows.map((r, i) => (
          <li key={`${r.label}-${i}`}>
            <i style={{ background: `var(--wsp-s${(i % 6) + 1})` }} aria-hidden="true" />
            <span>{r.label}</span>
            <b>{`${fmtNumber((r.value / total) * 100, locale)}%`}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DataTable({ metric, locale, limit }: { metric: Metric; locale: string; limit: number }) {
  const rows = rowsOf(metric).slice(0, limit);
  if (!rows.length) return <Empty />;
  return (
    <div className="wsp-tablewrap">
      <table className="wsp-table">
        <caption className="sr-only">{metric.label}</caption>
        <thead>
          <tr>
            <th scope="col">Nomi</th>
            <th scope="col" className="is-num">Hozir</th>
            <th scope="col" className="is-num">Oldin</th>
            <th scope="col" className="is-num">O&apos;zgarish</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.label}-${i}`}>
              <th scope="row">{r.label}</th>
              <td className="is-num">{fmtValue(r.value, metric.unit, locale)}</td>
              <td className="is-num">{fmtValue(r.previous, metric.unit, locale)}</td>
              <td className="is-num">
                <Delta value={r.value} previous={r.previous} locale={locale} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Empty() {
  return <p className="wsp-empty">Tanlangan davr uchun ma&apos;lumot yo&apos;q.</p>;
}

export function Kpi({ metric, locale }: { metric: Metric; locale: string }) {
  if (metric.value === null) return <Empty />;
  return (
    <div className="wsp-kpi">
      <p className="wsp-kpi__v">{fmtValue(metric.value, metric.unit, locale)}</p>
      <p className="wsp-kpi__c">
        <Delta value={metric.value} previous={metric.previous} locale={locale} />
        <span className="wsp-kpi__p">{`Oldin: ${fmtValue(metric.previous, metric.unit, locale)}`}</span>
      </p>
    </div>
  );
}

export function MetricView({
  metric,
  kind,
  locale,
  limit = 6,
}: {
  metric: Metric;
  kind: WidgetKind;
  locale: string;
  limit?: number;
}) {
  if (kind === "bars") return <Bars metric={metric} locale={locale} limit={limit} />;
  if (kind === "donut") return <Donut metric={metric} locale={locale} limit={limit} />;
  if (kind === "table") return <DataTable metric={metric} locale={locale} limit={limit} />;
  return <Kpi metric={metric} locale={locale} />;
}
