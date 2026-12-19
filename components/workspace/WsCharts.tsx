"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronRight, Minus } from "lucide-react";
import {
  changePct,
  fmtCompact,
  fmtNumber,
  fmtPct,
  fmtValue,
  niceTicks,
  type Metric,
  type Row,
  type WidgetKind,
} from "./wsCore";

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
    <ul className="wsk">
      {metrics.map((m) => (
        <li key={m.key}>
          <button type="button" onClick={() => onOpen(m)} aria-label={`${m.label}: batafsil ko'rish`}>
            <span className="wsk__l">
              <span className="wsk__n">{m.label}</span>
              {fresh.has(m.key) && <span className="wsp-new">Yangi</span>}
              <ChevronRight size={16} aria-hidden="true" className="wsk__go" />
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

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.round(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      setW((p) => (p === next ? p : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const cut = (s: string, n: number) => (n < 2 ? "" : s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);

function barPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export type ChartKind = "bar" | "area";

export function AnalyticsChart({
  metric,
  rows,
  kind,
  locale,
  height = 300,
}: {
  metric: Metric;
  rows: Row[];
  kind: ChartKind;
  locale: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const n = rows.length;
  const hasPrev = rows.some((r) => r.previous > 0);
  const maxV = Math.max(0, ...rows.flatMap((r) => (hasPrev ? [r.value, r.previous] : [r.value])));
  const ticks = niceTicks(maxV, 4);
  const top = ticks[ticks.length - 1] || 1;
  const tickText = ticks.map((t) => fmtCompact(t, locale));
  const padL = clamp(Math.max(...tickText.map((t) => t.length)) * 7 + 16, 34, 68);
  const padR = 8;
  const padT = 14;
  const padB = 34;
  const iw = Math.max(0, width - padL - padR);
  const ih = height - padT - padB;
  const slot = n ? iw / n : 0;
  const y = (v: number) => padT + ih - (v / top) * ih;
  const cx = (i: number) => padL + slot * (i + 0.5);
  const every = Math.max(1, Math.ceil(64 / Math.max(slot, 1)));
  const maxChars = Math.floor(Math.min(slot * every, 120) / 6.4);

  const group = clamp(slot * 0.72, 8, 76);
  const bw = hasPrev ? clamp((group - 4) / 2, 4, 30) : clamp(group, 6, 38);

  const line = (pick: (r: Row) => number) => rows.map((r, i) => `${i ? "L" : "M"}${cx(i)},${y(pick(r))}`).join("");
  const area = n > 1 ? `${line((r) => r.value)}L${cx(n - 1)},${y(0)}L${cx(0)},${y(0)}Z` : "";
  const gid = `wsc-g-${metric.key.replace(/[^a-zA-Z0-9]/g, "")}`;
  const cur = active !== null ? rows[active] : null;
  const tipX = active !== null ? clamp(cx(active), 96, Math.max(96, width - 96)) : 0;

  return (
    <div className="wsc" ref={ref} onMouseLeave={() => setActive(null)}>
      {width > 0 && n > 0 && (
        <svg width={width} height={height} role="group" aria-label={`${metric.label}: diagramma`} className="wsc__svg">
          {kind === "area" && (
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--wsp-s1)" stopOpacity="0.22" />
                <stop offset="100%" stopColor="var(--wsp-s1)" stopOpacity="0" />
              </linearGradient>
            </defs>
          )}
          {ticks.map((t, i) => (
            <g key={t}>
              <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} className={i === 0 ? "wsc__axis" : "wsc__grid"} />
              <text x={padL - 10} y={y(t)} dy="0.32em" textAnchor="end" className="wsc__tick">
                {tickText[i]}
              </text>
            </g>
          ))}

          {active !== null && kind === "bar" && (
            <rect x={padL + slot * active + 2} y={padT} width={Math.max(0, slot - 4)} height={ih} rx={8} className="wsc__hl" />
          )}
          {active !== null && kind === "area" && <line x1={cx(active)} x2={cx(active)} y1={padT} y2={y(0)} className="wsc__cross" />}

          {kind === "bar" &&
            rows.map((r, i) => {
              const left = hasPrev ? cx(i) - bw - 1.5 : cx(i) - bw / 2;
              return (
                <g key={`${r.label}-${i}`}>
                  {hasPrev && (
                    <path
                      d={barPath(cx(i) + 1.5, y(r.previous), bw, Math.max(0, y(0) - y(r.previous)), 5)}
                      className="wsc__bar wsc__bar--prev"
                    />
                  )}
                  <path d={barPath(left, y(r.value), bw, Math.max(0, y(0) - y(r.value)), 5)} className="wsc__bar" />
                </g>
              );
            })}

          {kind === "area" && n > 0 && (
            <g>
              {area && <path d={area} fill={`url(#${gid})`} />}
              {hasPrev && n > 1 && <path d={line((r) => r.previous)} className="wsc__line wsc__line--prev" />}
              {n > 1 && <path d={line((r) => r.value)} className="wsc__line" />}
              {rows.map((r, i) => (
                <circle
                  key={`${r.label}-${i}`}
                  cx={cx(i)}
                  cy={y(r.value)}
                  r={active === i ? 5 : n > 24 ? 0 : 3.5}
                  className="wsc__dot"
                />
              ))}
            </g>
          )}

          {rows.map((r, i) =>
            i % every === 0 ? (
              <text key={`${r.label}-${i}`} x={cx(i)} y={height - 12} textAnchor="middle" className="wsc__x">
                {cut(r.label, maxChars)}
              </text>
            ) : null,
          )}

          {rows.map((r, i) => (
            <rect
              key={`hit-${r.label}-${i}`}
              x={padL + slot * i}
              y={padT}
              width={slot}
              height={ih + padB - 6}
              fill="transparent"
              tabIndex={0}
              role="img"
              aria-label={`${r.label}: ${fmtValue(r.value, metric.unit, locale)}${hasPrev ? `, oldin ${fmtValue(r.previous, metric.unit, locale)}` : ""}`}
              className="wsc__hit"
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            />
          ))}
        </svg>
      )}
      {cur && (
        <div className="wsc__tip" style={{ left: tipX, top: padT }} role="presentation">
          <b>{cur.label}</b>
          <span>
            <i className="wsc__sw" />
            Hozir
            <em>{fmtValue(cur.value, metric.unit, locale)}</em>
          </span>
          {hasPrev && (
            <span>
              <i className="wsc__sw wsc__sw--prev" />
              Oldin
              <em>{fmtValue(cur.previous, metric.unit, locale)}</em>
            </span>
          )}
          {hasPrev && <Delta value={cur.value} previous={cur.previous} locale={locale} />}
        </div>
      )}
    </div>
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
  const [kind, setKind] = useState<ChartKind>("bar");
  const rows = metric.rows.slice(0, 14);
  const hasPrev = rows.some((r) => r.previous > 0);
  return (
    <section className="wsc-card" aria-labelledby="wsh-t">
      <header className="wsc-card__h">
        <div className="wsc-card__t">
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
        <div className="wsc-card__a">
          <div className="wsh__key" aria-hidden="true">
            <span>
              <i /> Hozirgi davr
            </span>
            {hasPrev && (
              <span>
                <b /> Oldingi davr
              </span>
            )}
          </div>
          <div className="wsp-seg" role="group" aria-label="Diagramma turi">
            <button type="button" aria-pressed={kind === "bar"} onClick={() => setKind("bar")}>
              Ustunlar
            </button>
            <button type="button" aria-pressed={kind === "area"} onClick={() => setKind("area")}>
              Chiziq
            </button>
          </div>
        </div>
      </header>
      <AnalyticsChart metric={metric} rows={rows} kind={kind} locale={locale} />
      <footer className="wsc-card__f">
        <span>
          {metric.rows.length > rows.length
            ? `Diagrammada dastlabki ${rows.length} ta, yana ${metric.rows.length - rows.length} ta qator jadvalda`
            : `${rows.length} ta qator`}
        </span>
        <button type="button" className="wsp-link" onClick={() => onOpen(metric)}>
          Jadval va yuklab olish
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </footer>
    </section>
  );
}

type Slice = { label: string; value: number };

function slicesOf(rows: Row[], limit: number): Slice[] {
  const pos = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const head = pos.slice(0, limit).map((r) => ({ label: r.label, value: r.value }));
  const rest = pos.slice(limit).reduce((a, r) => a + r.value, 0);
  return rest > 0 ? [...head, { label: "Boshqalar", value: rest }] : head;
}

function DonutSvg({
  slices,
  total,
  size,
  centre,
  active,
  label,
}: {
  slices: Slice[];
  total: number;
  size: number;
  centre: string;
  active: number | null;
  label: string;
}) {
  const stroke = Math.round(size * 0.13);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="wsd__svg">
      <circle cx={size / 2} cy={size / 2} r={r} className="wsd__track" strokeWidth={stroke} fill="none" />
      {slices.map((s, i) => {
        const len = (s.value / total) * c;
        const gap = slices.length > 1 ? Math.min(3, len * 0.3) : 0;
        const el = (
          <circle
            key={`${s.label}-${i}`}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            stroke={`var(--wsp-s${(i % 6) + 1})`}
            strokeDasharray={`${Math.max(0, len - gap)} ${c - Math.max(0, len - gap)}`}
            strokeDashoffset={-acc}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            opacity={active === null || active === i ? 1 : 0.3}
            className="wsd__arc"
          />
        );
        acc += len;
        return el;
      })}
      <text x="50%" y="50%" textAnchor="middle" dy="0.34em" className="wsd__c">
        {centre}
      </text>
    </svg>
  );
}

export function ShareCard({ metric, locale }: { metric: Metric; locale: string }) {
  const [active, setActive] = useState<number | null>(null);
  const slices = slicesOf(metric.rows, 5);
  const total = slices.reduce((a, s) => a + s.value, 0);
  return (
    <section className="wsc-card wsc-card--share" aria-labelledby="wsd-t">
      <header className="wsc-card__h">
        <div className="wsc-card__t">
          <h2 id="wsd-t">Ulushlar</h2>
          <p className="wsc-card__s">{`${metric.label}: hozirgi davr taqsimoti`}</p>
        </div>
      </header>
      {total > 0 ? (
        <div className="wsd">
          <DonutSvg
            slices={slices}
            total={total}
            size={188}
            centre={fmtCompact(total, locale)}
            active={active}
            label={`${metric.label}: ulushlar`}
          />
          <ul className="wsd__list">
            {slices.map((s, i) => (
              <li
                key={`${s.label}-${i}`}
                tabIndex={0}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              >
                <i style={{ background: `var(--wsp-s${(i % 6) + 1})` }} aria-hidden="true" />
                <span className="wsd__n">{s.label}</span>
                <span className="wsd__v">{fmtValue(s.value, metric.unit, locale)}</span>
                <b>{`${fmtNumber((s.value / total) * 100, locale)}%`}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="wsp-empty">Tanlangan davr uchun ma&apos;lumot yo&apos;q.</p>
      )}
    </section>
  );
}

function rowsOf(m: Metric): Row[] {
  if (m.rows.length) return m.rows;
  if (m.value === null) return [];
  return [{ label: "Hozirgi davr", value: m.value, previous: m.previous ?? 0 }];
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
  const slices = slicesOf(rowsOf(metric), Math.min(limit, 5));
  const total = slices.reduce((a, s) => a + s.value, 0);
  const [active, setActive] = useState<number | null>(null);
  if (!slices.length || total <= 0) return <Empty />;
  return (
    <div className="wsd wsd--sm">
      <DonutSvg slices={slices} total={total} size={132} centre={fmtCompact(total, locale)} active={active} label={`${metric.label}: ulushlar`} />
      <ul className="wsd__list">
        {slices.map((s, i) => (
          <li
            key={`${s.label}-${i}`}
            tabIndex={0}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          >
            <i style={{ background: `var(--wsp-s${(i % 6) + 1})` }} aria-hidden="true" />
            <span className="wsd__n">{s.label}</span>
            <b>{`${fmtNumber((s.value / total) * 100, locale)}%`}</b>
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
