"use client";

import { useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, ChartNoAxesColumn, ChartNoAxesGantt, Columns2, Eye, EyeOff, Hash, Info, Table2, TrendingDown, TrendingUp } from "lucide-react";
import CheckBox from "@/components/CheckBox";
import { fmtDelta } from "@/lib/date";
import { changeOf, FUNNELS, TONES, toneOf, type Chart, type FilterKey, type Metric, type Tone } from "@/lib/services/workspaceReports";
import { Tile } from "@/components/ui/fresh";
import { lookOf } from "./metricLook";
import MetricChart, { chartsOf, useMetricText } from "./MetricChart";

// A total the server withholds because a part of the period is not known yet:
// the parts that are known stay under it.
const isPartial = (m: Metric) => m.value === null && m.rows.some((r) => r.value !== null);
export type CardEdit = { first: boolean; last: boolean; move: (by: -1 | 1) => void; hide: () => void; paint: (tone: Tone | "") => void; draw: (chart: Chart) => void; widen?: () => void };
const CHART_ICON = { bars: ChartNoAxesGantt, columns: ChartNoAxesColumn, table: Table2, none: Hash } as const;

// A row of samples to choose one from: a card's colour, the page's backdrop.
export function Swatches({ kind, label, value, options, name, onPick }: { kind: "tone" | "back"; label: string; value: string; options: string[]; name: (v: string) => string; onPick: (v: string) => void }) {
  return (
    <span className="ws-sw" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o} type="button" className={`ws-sw__b is-${kind}`} data-tone={kind === "tone" ? o || "blue" : undefined} data-backdrop={kind === "back" ? o || "none" : undefined} aria-pressed={value === o} aria-label={name(o)} title={name(o)} onClick={() => onPick(o)}>
          <i aria-hidden />
        </button>
      ))}
    </span>
  );
}

// The change against the period before, and whether it is a good one.
export function MetricChange({ m }: { m: Metric }) {
  const t = useTranslations("ws.reports");
  const locale = useLocale();
  const { say } = useMetricText();
  const change = changeOf(m);
  if (m.value === null) return <p className="ws-card__c">{t(isPartial(m) ? "partial" : "noData")}</p>;
  if (!change) return <p className="ws-card__c">{t("noBefore")}</p>;
  return (
    <p className={`ws-card__c is-${toneOf(m.key, change.diff)}`}>
      {change.diff > 0 ? <TrendingUp aria-hidden /> : change.diff < 0 ? <TrendingDown aria-hidden /> : null}
      <span>
        {!change.diff ? t("same") : m.unit === "%" ? t("points", { n: fmtDelta(change.diff, locale, 2) }) : `${fmtDelta(change.diff, locale, 1)}${change.pct === null ? "" : ` (${fmtDelta(change.pct, locale, 1)}%)`}`}
      </span>
      <small>{t("was", { value: say(m, m.previous) })}</small>
    </p>
  );
}

export default function MetricCard({ m, wide, hidden, tone, chart, picked, ignored, rich, onPick, onOpen, edit, action }: { m: Metric; wide: boolean; hidden: boolean; tone: Tone | ""; chart: Chart; picked: boolean; ignored: FilterKey[]; rich?: boolean; onPick: () => void; onOpen: () => void; edit?: CardEdit; action?: ReactNode }) {
  const t = useTranslations("ws.reports");
  const td = useTranslations("ws.reports.defs");
  const { say, name: nameOf, unit: unitOf } = useMetricText();
  const [open, setOpen] = useState(false);
  const [about, setAbout] = useState(false);
  const aboutId = useId();
  const name = nameOf(m);
  const unit = unitOf(m);
  const charts = chartsOf(m);
  const known = td.has(m.key);
  const look = rich ? lookOf(m) : null;

  return (
    <article className={`ws-card${look ? ` wsr-card t-${look.tone}` : ""}${wide ? " is-wide" : ""}${hidden ? " is-hidden" : ""}`} data-metric={m.key} data-tone={tone || undefined}>
      <div className="ws-card__h">
        {look ? <Tile tone={look.tone} px={42}><look.Icon /></Tile> : null}
        <h3 className="ws-card__t">{edit ? name : <button type="button" className="ws-card__open" onClick={onOpen} aria-haspopup="dialog">{name}</button>}</h3>
        {known ? (
          <button type="button" className="ws-card__i" aria-expanded={about} aria-controls={aboutId} aria-label={t("aboutOf", { name })} title={t("about")} onClick={() => setAbout(!about)}><Info /></button>
        ) : null}
        {edit ? null : (
          <span className="ws-card__pick" title={t("pick")}>
            <CheckBox checked={picked} onChange={onPick}><span className="sr-only">{t("pickOne", { name })}</span></CheckBox>
          </span>
        )}
      </div>
      {known ? <p className="ws-card__d" id={aboutId} hidden={!about}>{td(m.key)}</p> : null}
      <p className="ws-card__v">
        <b>{say(m, m.value)}</b>
        {m.value !== null && unit ? <span>{unit}</span> : null}
      </p>
      <MetricChange m={m} />
      {ignored.length ? <p className="ws-card__n">{t("ignores", { list: ignored.map((f) => t(f)).join(", ") })}</p> : null}
      {rich && m.value !== null && m.previous !== null && !m.rows.length && m.unit !== "%" ? (
        <div className="wsr-pair" aria-hidden>
          {([m.value, m.previous] as const).map((v, i) => <span key={i}><i><u style={{ width: `${(v * 100) / Math.max(1, m.value ?? 0, m.previous ?? 0)}%` }} /></i><small>{t(i ? "colBefore" : "colNow")}</small></span>)}
        </div>
      ) : null}
      <MetricChart m={m} chart={chart} rich={rich} open={open} onOpen={setOpen} />
      {edit ? null : action}

      {edit ? (
        <div className="ws-card__edit" role="group" aria-label={name}>
          <button type="button" className="ws-ico" onClick={() => edit.move(-1)} disabled={edit.first} aria-label={t("up", { name })} title={t("upShort")}><ArrowUp /></button>
          <button type="button" className="ws-ico" onClick={() => edit.move(1)} disabled={edit.last} aria-label={t("down", { name })} title={t("downShort")}><ArrowDown /></button>
          {edit.widen ? <button type="button" className="ws-ico" onClick={edit.widen} aria-pressed={wide} aria-label={t("wide", { name })} title={t("wideShort")}><Columns2 /></button> : null}
          <button type="button" className="ws-ico" onClick={edit.hide} aria-pressed={hidden} aria-label={t(hidden ? "show" : "hide", { name })} title={t(hidden ? "showShort" : "hideShort")}>{hidden ? <EyeOff /> : <Eye />}</button>
          {charts.length ? (
            <span className="ws-sw" role="group" aria-label={t("chartOf", { name })}>
              {charts.map((c) => {
                const Icon = CHART_ICON[c];
                return <button key={c} type="button" className="ws-ico" aria-pressed={chart === c} aria-label={t(`charts.${c}`)} title={t(`charts.${c}`)} onClick={() => edit.draw(c)}><Icon /></button>;
              })}
            </span>
          ) : null}
          <Swatches kind="tone" label={t("toneOf", { name })} value={tone} options={["", ...TONES]} name={(x) => t(`tones.${x || "blue"}`)} onPick={(x) => edit.paint(x as Tone | "")} />
        </div>
      ) : null}
    </article>
  );
}

export const wideOf = (key: string, wide: readonly string[]) => wide.includes(key) || FUNNELS.has(key);
