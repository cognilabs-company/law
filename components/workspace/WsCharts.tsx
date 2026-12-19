"use client";

import type { CSSProperties } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { changePct, fmtNumber, fmtPct, fmtValue, type Metric, type Row, type WidgetKind } from "./wsCore";

export function Delta({ value, previous, locale }: { value: number | null; previous: number | null; locale: string }) {
  const p = changePct(value, previous);
  if (p === null) return <span className="wsp-delta wsp-delta--none">Solishtirib bo&apos;lmaydi</span>;
  const dir = p > 0.05 ? "up" : p < -0.05 ? "down" : "flat";
  const word = dir === "up" ? "oshgan" : dir === "down" ? "kamaygan" : "o'zgarmagan";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus;
  return (
    <span className={`wsp-delta wsp-delta--${dir}`}>
      <Icon size={14} aria-hidden="true" />
      <span>{fmtPct(p, locale)}</span>
      <span className="sr-only">{`, oldingi davrga nisbatan ${word}`}</span>
    </span>
  );
}

export function KpiStrip({
  metrics,
  locale,
  fresh,
  onOpen,
}: {
  metrics: Metric[];
  locale: string;
  fresh: Set<string>;
  onOpen: (m: Metric) => void;
}) {
  if (!metrics.length) return null;
  return (
    <ul className="wsk" style={{ ["--n" as string]: metrics.length } as CSSProperties}>
      {metrics.map((m) => (
        <li key={m.key}>
          <button type="button" onClick={() => onOpen(m)} aria-label={`${m.label}: batafsil ko'rish`}>
            <span className="wsk__l">
              {m.label}
              {fresh.has(m.key) && <span className="wsp-new">Yangi</span>}
            </span>
            <span className="wsk__v">{fmtValue(m.value, m.unit, locale)}</span>
            <span className="wsk__c">
              <Delta value={m.value} previous={m.previous} locale={locale} />
              {m.previous !== null && <span className="wsk__p">{`oldin ${fmtValue(m.previous, m.unit, locale)}`}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function HeroChart({
  metric,
  options,
  locale,
  onPick,
  onOpen,
}: {
  metric: Metric;
  options: Metric[];
  locale: string;
  onPick: (key: string) => void;
  onOpen: (m: Metric) => void;
}) {
  const rows = metric.rows.slice(0, 8);
  const max = Math.max(1, ...rows.flatMap((r) => [r.value, r.previous]));
  return (
    <section className="wsh" aria-labelledby="wsh-t">
      <header className="wsh__h">
        <div>
          <p className="wsp-eyebrow">{metric.section}</p>
          {options.length > 1 ? (
            <h2 id="wsh-t" className="wsh__sel">
              <label>
                <span className="sr-only">Diagramma ko&apos;rsatkichi</span>
                <select value={metric.key} onChange={(e) => onPick(e.target.value)}>
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </h2>
          ) : (
            <h2 id="wsh-t">{metric.label}</h2>
          )}
        </div>
        <div className="wsh__key" aria-hidden="true">
          <span>
            <i /> Hozirgi davr
          </span>
          <span>
            <b /> Oldingi davr
          </span>
        </div>
      </header>
      <ul className="wsh__rows">
        {rows.map((r, i) => (
          <li key={`${r.label}-${i}`}>
            <button type="button" onClick={() => onOpen(metric)} aria-label={`${r.label}: ${fmtValue(r.value, metric.unit, locale)}. Batafsil ko'rish`}>
              <span className="wsh__lab">{r.label}</span>
              <span className="wsh__track" aria-hidden="true">
                <i style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%` }} />
                <b style={{ width: `${Math.max(1.5, (r.previous / max) * 100)}%` }} />
              </span>
              <span className="wsh__val">{fmtValue(r.value, metric.unit, locale)}</span>
              <span className="wsh__d">
                <Delta value={r.value} previous={r.previous} locale={locale} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      <footer className="wsh__f">
        <span>{metric.rows.length > rows.length ? `Yana ${metric.rows.length - rows.length} ta qator jadvalda` : `${rows.length} ta qator`}</span>
        <button type="button" className="wsp-link" onClick={() => onOpen(metric)}>
          Jadval va yuklab olish
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </footer>
    </section>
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
