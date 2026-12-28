"use client";

import { useCallback } from "react";
import { useLocale, useTranslations } from "next-intl";
import { fmtDelta, fmtNum } from "@/lib/date";
import { wsText, wsUnit } from "@/lib/workspaceText";
import { changeOf, FUNNELS, hasShares, rowsOf, stagesOf, type Chart, type Column, type Metric, type MetricRow } from "@/lib/services/workspaceReports";

// One metric's numbers in the page's words: a value, its change, a row name.
export function useMetricText() {
  const locale = useLocale();
  const t = useTranslations("ws.reports");
  const te = useTranslations("enums.regions");
  const say = useCallback((m: Pick<Metric, "unit">, v: number | null) => (v === null ? "—" : m.unit === "%" ? `${fmtNum(v, locale, 2)}%` : fmtNum(v, locale, 1)), [locale]);
  const share = useCallback((v: number | null) => (v === null ? "—" : `${fmtNum(v, locale, 1)}%`), [locale]);
  const diff = useCallback(
    (m: Pick<Metric, "unit">, r: Pick<MetricRow, "value" | "previous">) => {
      const c = changeOf({ ...r, unit: m.unit });
      return !c ? "—" : m.unit === "%" ? t("points", { n: fmtDelta(c.diff, locale, 2) }) : fmtDelta(c.diff, locale, 1);
    },
    [locale, t],
  );
  const pct = useCallback(
    (m: Pick<Metric, "unit">, r: Pick<MetricRow, "value" | "previous">) => {
      const c = changeOf({ ...r, unit: m.unit });
      return !c || c.pct === null ? "—" : `${fmtDelta(c.pct, locale, 1)}%`;
    },
    [locale],
  );
  const row = useCallback((m: Pick<Metric, "key">, s: string) => (m.key === "geography" && te.has(s) ? te(s) : wsText(s, locale)), [te, locale]);
  const name = useCallback((m: Pick<Metric, "label">) => wsText(m.label, locale), [locale]);
  const unit = useCallback((m: Pick<Metric, "unit">) => (m.unit === "%" ? "" : wsUnit(m.unit, locale)), [locale]);
  return { say, share, diff, pct, row, name, unit };
}

const SHOWN = 5;
// The charts a metric can honestly be drawn as: stages are never columns,
// and a figure without parts has nothing to draw.
export function chartsOf(m: Pick<Metric, "key" | "rows">): Chart[] {
  if (!m.rows.length) return [];
  return FUNNELS.has(m.key) ? ["bars", "table", "none"] : ["bars", "columns", "table", "none"];
}

// The parts of one metric for both periods. `all`: every row, no folding.
export default function MetricChart({ m, chart, all, rich, open, onOpen }: { m: Metric; chart: Chart; all?: boolean; rich?: boolean; open?: boolean; onOpen?: (v: boolean) => void }) {
  const t = useTranslations("ws.reports");
  const locale = useLocale();
  const txt = useMetricText();
  if (chart === "none" || !m.rows.length) return null;
  const rows = rowsOf(m);
  const funnel = FUNNELS.has(m.key);
  const few = all || funnel || open ? rows : rows.slice(0, SHOWN);
  const more =
    !all && !funnel && rows.length > SHOWN && onOpen ? (
      <button type="button" className="cx-link ws-card__more" onClick={() => onOpen(!open)} aria-expanded={!!open}>{open ? t("less") : t("more", { n: rows.length - SHOWN })}</button>
    ) : null;
  const parts = hasShares(m);
  const shareOf = (r: MetricRow) => (parts && r.value !== null ? txt.share((r.value * 100) / m.value!) : "");

  if (chart === "table") {
    return (
      <>
        <MetricTable m={m} rows={few} columns={parts ? ["now", "before", "diff", "share"] : ["now", "before", "diff"]} />
        {more}
      </>
    );
  }
  const top = Math.max(1, ...rows.flatMap((r) => [r.value ?? 0, r.previous ?? 0]));
  if (chart === "columns" && !funnel) {
    return (
      <>
        <ul className="ws-cols">
          {few.map((r) => (
            <li key={r.label} title={`${txt.row(m, r.label)}: ${txt.say(m, r.value)}, ${t("wasShort", { value: txt.say(m, r.previous) })}`}>
              <b>{txt.say(m, r.value)}</b>
              <span className="ws-cols__b" aria-hidden>
                <u style={{ height: `${((r.previous ?? 0) * 100) / top}%` }} />
                <i style={{ height: `${((r.value ?? 0) * 100) / top}%` }} />
              </span>
              <span className="ws-cols__l">{txt.row(m, r.label)}</span>
              <small>{[shareOf(r), t("wasShort", { value: txt.say(m, r.previous) })].filter(Boolean).join(" · ")}</small>
            </li>
          ))}
        </ul>
        <p className="ws-key" aria-hidden><span><i />{t("colNow")}</span><span><u />{t("colBefore")}</span></p>
        {more}
      </>
    );
  }
  if (funnel) {
    return (
      <ul className="ws-rows ws-rows--funnel">
        {stagesOf(rows).map((s) => (
          <li key={s.row.label} data-worst={s.mostLost || s.worstShare || undefined}>
            <span className="ws-rows__l">{txt.row(m, s.row.label)}</span>
            <span className="ws-rows__n">
              <b>{txt.say(m, s.row.value)}</b>
              <small>{txt.share(s.ofFirst)}</small>
            </span>
            <span className="ws-bar" aria-hidden><i style={{ width: `${s.ofFirst ?? 0}%` }} /></span>
            {s.kept !== null ? (
              <small className="ws-rows__lost">
                <span>{t("kept", { pct: fmtNum(s.kept, locale, 1) })}</span>
                {s.lost > 0 ? <span>{t("lost", { n: fmtNum(s.lost, locale), pct: fmtNum(s.lostPct ?? 0, locale, 1) })}</span> : null}
                {s.mostLost || s.worstShare ? <em>{t(s.mostLost && s.worstShare ? "worstBoth" : s.mostLost ? "worstCount" : "worstShare")}</em> : null}
              </small>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }
  // A few parts of one whole: the whole is drawn once, its parts are named under it.
  const whole = !!rich && parts && rows.length <= 4;
  return (
    <>
      {whole ? <span className="wsr-whole" aria-hidden>{rows.map((r, i) => <i key={r.label} data-p={i} style={{ flexGrow: r.value ?? 0 }} />)}</span> : null}
      <ul className={rich ? `ws-rows wsr-rows${whole ? " is-whole" : ""}` : "ws-rows"}>
        {few.map((r, i) => (
          <li key={r.label} data-p={rich ? i : undefined}>
            <span className="ws-rows__l">{txt.row(m, r.label)}</span>
            <span className="ws-rows__n">
              <b>{txt.say(m, r.value)}</b>
              {parts ? <small className="ws-rows__p">{shareOf(r)}</small> : null}
              <small>{t("wasShort", { value: txt.say(m, r.previous) })}</small>
            </span>
            <span className="ws-bar" aria-hidden>
              <i style={{ width: `${((r.value ?? 0) * 100) / top}%` }} />
              <u style={{ left: `${((r.previous ?? 0) * 100) / top}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {more}
    </>
  );
}

const HEAD = { now: "colNow", before: "colBefore", diff: "colDiff", pct: "colPct", share: "colShare" } as const;
export function useCell() {
  const txt = useMetricText();
  return (m: Metric, r: MetricRow, c: Column, part: boolean) =>
    c === "now" ? txt.say(m, r.value)
    : c === "before" ? txt.say(m, r.previous)
    : c === "diff" ? txt.diff(m, r)
    : c === "pct" ? txt.pct(m, r)
    : part && hasShares(m) && r.value !== null ? txt.share((r.value * 100) / m.value!) : "—";
}
export function HeadCells({ columns }: { columns: readonly Column[] }) {
  const t = useTranslations("ws.reports");
  return columns.map((c) => <th key={c} scope="col">{t(HEAD[c])}</th>);
}

export function MetricTable({ m, rows, columns, total }: { m: Metric; rows: MetricRow[]; columns: readonly Column[]; total?: boolean }) {
  const t = useTranslations("ws.reports");
  const txt = useMetricText();
  const cell = useCell();
  return (
    <div className="ws-tbl" tabIndex={0} role="group" aria-label={txt.name(m)}>
      <table>
        <thead><tr><th scope="col">{t("colPart")}</th><HeadCells columns={columns} /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}><th scope="row">{txt.row(m, r.label)}</th>{columns.map((c) => <td key={c}>{cell(m, r, c, true)}</td>)}</tr>
          ))}
          {total ? <tr className="is-total"><th scope="row">{t("total")}</th>{columns.map((c) => <td key={c}>{cell(m, m, c, false)}</td>)}</tr> : null}
        </tbody>
      </table>
    </div>
  );
}
