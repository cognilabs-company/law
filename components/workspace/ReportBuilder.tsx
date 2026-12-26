"use client";

import { Fragment, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, FileSpreadsheet, ListChecks, Save, Trash2, X } from "lucide-react";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import Segmented from "@/components/ui/Segmented";
import Select from "@/components/Select";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty } from "@/components/sos/WsxState";
import { matchesSearch } from "@/lib/searchText";
import { wsText } from "@/lib/workspaceText";
import { built, COLUMNS, GROUPS, hasShares, ORDERS, PRESET_MAX, PRESET_NAME_MAX, rowsOf, type Build, type Metric, type MetricRow, type Preset } from "@/lib/services/workspaceReports";
import MetricChart, { HeadCells, useCell, useMetricText } from "./MetricChart";

const VIEWS = ["table", "bars", "columns"] as const;

// A report put together by hand: which figures, how they are grouped, drawn
// and ordered, and the result on the page before it is downloaded. Kept
// under a name in the person's own layout.
export default function ReportBuilder({ metrics, build, presets, busy, exporting, saving, onBuild, onApply, onPresets, onExport }: { metrics: Metric[]; build: Build; presets: Preset[]; busy: boolean; exporting: boolean; saving: boolean; onBuild: (b: Build) => void; onApply: (p: Preset) => void; onPresets: (make: (now: Preset[]) => Preset[], name?: string) => Promise<boolean>; onExport: () => void }) {
  const t = useTranslations("ws.reports");
  const tb = useTranslations("ws.reports.build");
  const locale = useLocale();
  const txt = useMetricText();
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const list = useMemo(() => built(metrics, build, (m) => txt.name(m)), [metrics, build, txt]);
  const chosen = build.keys.flatMap((k) => metrics.find((m) => m.key === k) ?? []);
  // Chosen, but not in this answer: a platform filter leaves orders out.
  const absent = build.keys.length - chosen.length;
  const sections = [...new Set(metrics.map((m) => m.section))];
  const clean = name.trim();
  const taken = presets.some((p) => p.name.toLowerCase() === clean.toLowerCase());
  const full = presets.length >= PRESET_MAX && !taken;

  const flip = (k: string) => onBuild({ ...build, keys: build.keys.includes(k) ? build.keys.filter((x) => x !== k) : [...build.keys, k] });
  function move(k: string, by: -1 | 1) {
    const mates = chosen.map((m) => m.key);
    const other = mates[mates.indexOf(k) + by];
    if (!other) return;
    const keys = [...build.keys];
    const a = keys.indexOf(k);
    const b = keys.indexOf(other);
    [keys[a], keys[b]] = [keys[b], keys[a]];
    onBuild({ ...build, keys, order: "own" });
  }
  async function keep() {
    if (!clean || full || saving) return;
    if (taken && !(await confirmDialog({ title: tb("replaceAsk", { name: clean }), text: tb("replaceText"), confirmLabel: tb("replace"), cancelLabel: t("back"), tone: "primary" }))) return;
    if (await onPresets((now) => now.filter((p) => p.name.toLowerCase() !== clean.toLowerCase()), clean)) {
      setNaming(false);
      setName("");
    }
  }
  async function drop(p: Preset) {
    if (!(await confirmDialog({ title: tb("dropAsk", { name: p.name }), confirmLabel: tb("drop"), cancelLabel: t("back"), tone: "danger" }))) return;
    await onPresets((now) => now.filter((x) => x.name !== p.name));
  }

  return (
    <>
      <section className="wsx-asec ws-build" aria-label={tb("title")}>
        {presets.length ? (
          <div className="ws-build__f">
            <span className="wsx-field__l">{tb("saved")}</span>
            <ul className="ws-presets">
              {presets.map((p) => (
                <li key={p.name}>
                  <button type="button" className="ws-presets__o" onClick={() => onApply(p)}>{p.name}</button>
                  <button type="button" className="ws-presets__x" onClick={() => void drop(p)} disabled={saving} aria-label={tb("dropOne", { name: p.name })} title={tb("drop")}><Trash2 /></button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="ws-build__f">
          <span className="wsx-field__l">{tb("metrics", { n: chosen.length })}</span>
          {chosen.length ? (
            <ol className="ws-chosen">
              {chosen.map((m, i) => (
                <li key={m.key}>
                  <span>{txt.name(m)}</span>
                  <button type="button" className="ws-mini" onClick={() => move(m.key, -1)} disabled={!i} aria-label={t("up", { name: txt.name(m) })}><ArrowUp /></button>
                  <button type="button" className="ws-mini" onClick={() => move(m.key, 1)} disabled={i === chosen.length - 1} aria-label={t("down", { name: txt.name(m) })}><ArrowDown /></button>
                  <button type="button" className="ws-mini" onClick={() => flip(m.key)} aria-label={tb("remove", { name: txt.name(m) })}><X /></button>
                </li>
              ))}
            </ol>
          ) : null}
          {absent > 0 ? <p className="wsx-note">{tb("absent", { n: absent })}</p> : null}
          <button type="button" className="btn btn--line btn--sm ws-build__pick" onClick={() => setPicking(true)}><ListChecks />{tb("pick")}</button>
        </div>

        <div className="ws-build__row">
          <div className="ws-build__f">
            <span className="wsx-field__l">{tb("group")}</span>
            <Segmented value={build.group} options={GROUPS.map((g) => ({ value: g, label: tb(`groups.${g}`) }))} onChange={(group) => onBuild({ ...build, group })} label={tb("group")} size="sm" />
          </div>
          <div className="ws-build__f">
            <span className="wsx-field__l">{tb("view")}</span>
            <Segmented value={build.view} options={VIEWS.map((v) => ({ value: v, label: t(`charts.${v}`) }))} onChange={(view) => onBuild({ ...build, view })} label={tb("view")} size="sm" />
          </div>
          <div className="ws-build__f">
            <span className="wsx-field__l">{tb("order")}</span>
            <Select value={build.order} onChange={(v) => onBuild({ ...build, order: v as Build["order"] })} ariaLabel={tb("order")} options={ORDERS.map((o) => ({ value: o, label: tb(`orders.${o}`) }))} />
          </div>
        </div>
        {build.view === "table" ? (
          <div className="ws-build__f" role="group" aria-label={tb("columns")}>
            <span className="wsx-field__l">{tb("columns")}</span>
            <div className="ws-checks">
              {COLUMNS.map((c) => {
                const on = build.columns.includes(c);
                return (
                  <CheckBox key={c} checked={on} disabled={on && build.columns.length === 1} onChange={() => onBuild({ ...build, columns: COLUMNS.filter((x) => (x === c ? !on : build.columns.includes(x))) })}>
                    {tb(`cols.${c}`)}
                  </CheckBox>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="ws-doc__acts">
          <p className="wsx-note">{tb("excelNote")}</p>
          <button type="button" className="btn btn--line btn--sm" onClick={() => setNaming(true)} disabled={!chosen.length || saving}><Save />{tb("keep")}</button>
          <button type="button" className="btn btn--pri btn--sm" onClick={onExport} disabled={!chosen.length || busy || exporting} aria-busy={exporting}><FileSpreadsheet />{t(exporting ? "exporting" : "export")}</button>
        </div>
      </section>

      {list.length ? <Result list={list} build={build} busy={busy} /> : <WsxEmpty icon={<ListChecks />} title={tb("empty")} text={tb("emptyText")} />}

      <Modal open={picking} onClose={() => { setPicking(false); setQ(""); }} variant="drawer" title={tb("pick")} footer={<button type="button" className="btn btn--pri" onClick={() => { setPicking(false); setQ(""); }}>{tb("done", { n: chosen.length })}</button>}>
        <div className="ws-form">
          <input type="search" className="wsx-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tb("search")} aria-label={tb("search")} />
          {sections.map((s) => {
            const items = metrics.filter((m) => m.section === s && (!q.trim() || matchesSearch(txt.name(m), q)));
            return items.length ? (
              <fieldset key={s} className="ws-pick">
                <legend>{wsText(s, locale)}</legend>
                {items.map((m) => <CheckBox key={m.key} checked={build.keys.includes(m.key)} onChange={() => flip(m.key)}>{txt.name(m)}</CheckBox>)}
              </fieldset>
            ) : null;
          })}
        </div>
      </Modal>
      <Modal
        open={naming}
        onClose={() => setNaming(false)}
        title={tb("keep")}
        description={tb("keepText")}
        size="sm"
        busy={saving}
        footer={
          <>
            <button type="button" className="btn btn--line" onClick={() => setNaming(false)} disabled={saving}>{t("cancel")}</button>
            <button type="button" className="btn btn--pri" onClick={() => void keep()} disabled={!clean || full || saving}>{t("save")}</button>
          </>
        }
      >
        <div className="ws-form">
          <label className="wsx-field">
            <span className="wsx-field__l">{tb("name")}</span>
            <input className="wsx-input" value={name} maxLength={PRESET_NAME_MAX} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void keep(); }} placeholder={tb("namePh")} />
          </label>
          {full ? <p className="wsx-err" role="alert">{tb("full", { n: PRESET_MAX })}</p> : null}
        </div>
      </Modal>
    </>
  );
}

function Result({ list, build, busy }: { list: Metric[]; build: Build; busy: boolean }) {
  const t = useTranslations("ws.reports");
  const tb = useTranslations("ws.reports.build");
  const locale = useLocale();
  const txt = useMetricText();
  const cell = useCell();
  const drawn = build.view === "columns" ? "columns" : "bars";
  const groups = build.group === "section" ? [...new Set(list.map((m) => m.section))].map((s) => ({ name: s, items: list.filter((m) => m.section === s) })) : [{ name: "", items: list }];
  const line = (m: Metric, r: MetricRow, part: boolean) => (
    <tr key={part ? `${m.key}:${r.label}` : m.key} className={part ? "is-part" : undefined}>
      <th scope="row">{part ? txt.row(m, r.label) : [txt.name(m), txt.unit(m)].filter(Boolean).join(", ")}</th>
      {build.columns.map((c) => <td key={c}>{cell(m, r, c, part)}</td>)}
    </tr>
  );
  return (
    <section className="wsx-asec ws-result" aria-label={tb("result")} aria-busy={busy}>
      <h2 className="cx-h3">{tb("result")}</h2>
      {build.view === "table" ? (
        <div className="ws-tbl" tabIndex={0} role="group" aria-label={tb("result")}>
          <table>
            <thead><tr><th scope="col">{tb("metric")}</th><HeadCells columns={build.columns} /></tr></thead>
            {groups.map((g) => (
              <tbody key={g.name || "all"}>
                {g.name ? <tr className="is-group"><th colSpan={build.columns.length + 1} scope="rowgroup">{wsText(g.name, locale)}</th></tr> : null}
                {g.items.map((m) => (
                  <Fragment key={m.key}>
                    {line(m, m, false)}
                    {build.group === "rows" ? rowsOf(m).map((r) => line(m, r, true)) : null}
                  </Fragment>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.name || "all"} className="ws-result__g">
            {g.name ? <h3>{wsText(g.name, locale)}</h3> : null}
            <div className="ws-grid">
              {g.items.map((m) => (
                <article key={m.key} className="ws-block" data-block={m.key}>
                  <h4>{[txt.name(m), txt.unit(m)].filter(Boolean).join(", ")}</h4>
                  {build.group === "rows" && m.rows.length ? <MetricChart m={m} chart={drawn} all /> : m.value === null && m.previous === null ? <p className="wsx-note">{t("noData")}</p> : <Pair m={m} view={drawn} />}
                  {build.group === "rows" && hasShares(m) ? <p className="wsx-note">{t("total")}: {txt.say(m, m.value)}</p> : null}
                </article>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

// The two periods of one figure, drawn on a scale of their own: figures of
// different units never share one.
function Pair({ m, view }: { m: Metric; view: "bars" | "columns" }) {
  const t = useTranslations("ws.reports");
  const txt = useMetricText();
  const pair = [{ now: true, name: t("colNow"), value: m.value }, { now: false, name: t("colBefore"), value: m.previous }];
  const top = Math.max(1, ...pair.map((r) => r.value ?? 0));
  return view === "bars" ? (
    <ul className="ws-rows ws-rows--pair">
      {pair.map((r) => (
        <li key={r.name} data-before={!r.now || undefined}>
          <span className="ws-rows__l">{r.name}</span>
          <span className="ws-rows__n"><b>{txt.say(m, r.value)}</b></span>
          <span className="ws-bar" aria-hidden><i style={{ width: `${((r.value ?? 0) * 100) / top}%` }} /></span>
        </li>
      ))}
    </ul>
  ) : (
    <ul className="ws-cols ws-cols--pair">
      {pair.map((r) => (
        <li key={r.name}>
          <b>{txt.say(m, r.value)}</b>
          <span className="ws-cols__b" aria-hidden>{r.now ? <i style={{ height: `${((r.value ?? 0) * 100) / top}%` }} /> : <u style={{ height: `${((r.value ?? 0) * 100) / top}%` }} />}</span>
          <span className="ws-cols__l">{r.name}</span>
        </li>
      ))}
    </ul>
  );
}
