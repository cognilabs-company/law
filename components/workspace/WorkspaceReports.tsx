"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, ChartNoAxesColumn, CloudOff, Columns2, Eye, EyeOff, FileSpreadsheet, Info, MessageSquarePlus, RotateCcw, SlidersHorizontal, TrendingDown, TrendingUp } from "lucide-react";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import DatePicker from "@/components/DatePicker";
import CheckBox from "@/components/CheckBox";
import Segmented from "@/components/ui/Segmented";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { IconCalendar, IconClock, IconMapPin } from "@/components/icons";
import { fmtDate, fmtDelta, fmtNum, timeOnly } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { REGION_KEYS } from "@/lib/lawyers";
import { notify } from "@/lib/toast";
import { wsText, wsUnit } from "@/lib/workspaceText";
import {
  arrange,
  arrangementOf,
  BACKDROPS,
  PLAIN,
  TONES,
  type Backdrop,
  type Tone,
  before,
  changeOf,
  exportReport,
  FUNNELS,
  getOverview,
  getSpaces,
  PERIODS,
  rangeOf,
  saveLayout,
  SPACE_FILTERS,
  todayTk,
  toneOf,
  type Arrangement,
  type Metric,
  type Overview,
  type Period,
  type ReportQuery,
  type ReportSpace,
} from "@/lib/services/workspaceReports";
import MetricRequests from "./MetricRequests";

const PLATFORMS = ["web", "android", "ios"];
const ROLES = ["client", "advokat", "yurist", "advokat_tashkiloti"];
const EMPTY = { region: "", platform: "", source: "", role: "" };
type Loaded = { key: string; data: Overview; at: string };

// Reports by department: every figure of a space for a period against another
// one, what is worth opening further, an Excel file of the same figures, and
// a personal arrangement of the cards kept on the server.
export default function WorkspaceReports() {
  const t = useTranslations("ws.reports");
  const locale = useLocale();
  const te = useTranslations("enums.regions");
  const [spaces, setSpaces] = useState<ReportSpace[] | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const [space, setSpace] = useState<ReportSpace | "">("");
  const [period, setPeriod] = useState<Period>("d30");
  const [custom, setCustom] = useState(() => rangeOf("d30"));
  const [filters, setFilters] = useState(EMPTY);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tries, setTries] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [draft, setDraft] = useState<Arrangement | null>(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sources, setSources] = useState<string[]>([]);

  useEffect(() => {
    const ctl = new AbortController();
    getSpaces(ctl.signal)
      .then((list) => {
        setSpaces(list);
        setSpace((cur) => (cur && list.includes(cur) ? cur : (list[0] ?? "")));
        setFailed("");
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("workspace.spaces", e);
        setFailed(e instanceof ApiError && e.status === 403 ? "denied" : "load");
      });
    return () => ctl.abort();
  }, [tries]);

  const query: ReportQuery = useMemo(() => ({ ...(period === "custom" ? custom : rangeOf(period)), ...filters }), [period, custom, filters]);
  const wrong = period === "custom" && (!custom.from || !custom.to || !custom.prevFrom || !custom.prevTo || custom.from > custom.to || custom.prevFrom > custom.prevTo);
  const key = JSON.stringify([space, query]);

  useEffect(() => {
    if (!space || wrong) return;
    const ctl = new AbortController();
    getOverview(space, query, ctl.signal)
      .then((data) => {
        setLoaded({ key, data, at: new Date().toISOString() });
        setFailed("");
        // The sources seen so far stay in the list: a filtered answer names
        // only the one it was filtered by.
        const seen = data.metrics.filter((m) => m.key === "order_source" || m.key === "leads").flatMap((m) => m.rows.map((r) => r.label)).filter((s) => /^[a-z][a-z0-9_-]*$/.test(s));
        setSources((old) => (seen.every((s) => old.includes(s)) ? old : [...new Set([...old, ...seen])].sort()));
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("workspace.overview", e);
        setFailed(e instanceof ApiError && e.status === 403 ? "denied" : "load");
        // A right taken away: nothing of that space stays on screen.
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setLoaded(null);
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds the space and the query
  }, [key, wrong, tries]);

  const here = loaded && loaded.key.startsWith(JSON.stringify([space]).slice(0, -1) + ",") ? loaded : null;
  const busy = !!space && !wrong && !failed && here?.key !== key;
  const saved = useMemo(() => arrangementOf(here?.data.layout.config ?? {}), [here]);
  const plan = draft ?? saved;
  const cards = useMemo(() => arrange(here?.data.metrics ?? [], plan), [here, plan]);
  const shown = cards.filter((m) => draft || !plan.hidden.includes(m.key));
  const sections = useMemo(() => {
    const out: { name: string; items: Metric[] }[] = [];
    for (const m of shown) {
      const at = out.find((s) => s.name === m.section);
      if (at) at.items.push(m);
      else out.push({ name: m.section, items: [m] });
    }
    return out;
  }, [shown]);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);

  async function openSpace(next: ReportSpace) {
    if (next === space) return;
    if (dirty && !(await confirmDialog({ title: t("leaveTitle"), text: t("leaveText"), confirmLabel: t("leaveOk"), cancelLabel: t("back"), tone: "danger" }))) return;
    setDraft(null);
    setPicked([]);
    setAsking(false);
    setFilters(EMPTY);
    setFailed("");
    setSpace(next);
  }

  async function download() {
    if (!space || exporting) return;
    setExporting(true);
    try {
      const f = await exportReport(space, query, picked);
      saveBlob(f.blob, f.name);
      notify.success(t("exported"));
    } catch (e) {
      logApiError("workspace.export", e);
      notify.error(t("exportFailed"));
    } finally {
      setExporting(false);
    }
  }

  async function store() {
    if (!space || !here || !draft || saving) return;
    setSaving(true);
    try {
      const layout = await saveLayout(space, { revision: here.data.layout.revision, config: { ...here.data.layout.config, ...draft } });
      setLoaded({ ...here, data: { ...here.data, layout } });
      setDraft(null);
      notify.success(t("layoutSaved"));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Changed in another window. The draft stays; the newer revision is
        // read, and pressing save again is then a decision made knowingly.
        notify.error(t("layoutConflict"));
        try {
          const fresh = await getOverview(space, query);
          setLoaded({ key, data: fresh, at: new Date().toISOString() });
        } catch (err) {
          logApiError("workspace.overview", err);
        }
      } else notify.error(t("layoutFailed"));
    } finally {
      setSaving(false);
    }
  }
  const flip = (list: string[], k: string) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  // Moves a card past its neighbour of the same section.
  function move(m: Metric, by: -1 | 1) {
    if (!draft) return;
    const mates = cards.filter((x) => x.section === m.section);
    const other = mates[mates.indexOf(m) + by];
    if (!other) return;
    const order = cards.map((x) => x.key);
    const a = order.indexOf(m.key);
    const b = order.indexOf(other.key);
    [order[a], order[b]] = [order[b], order[a]];
    setDraft({ ...draft, order });
  }

  const can = space ? SPACE_FILTERS[space] : [];
  const day = (iso: string) => (iso ? fmtDate(iso, locale) : "—");
  const stretch = (a: string, b: string) => (a === b ? day(a) : `${day(a)} – ${day(b)}`);
  const pickDate = (k: keyof typeof custom) => (v: string) =>
    setCustom((c) => {
      const n = { ...c, [k]: v };
      // A new period moves its comparison along, until that is set by hand.
      return (k === "from" || k === "to") && n.from && n.to && n.from <= n.to ? { ...n, ...before(n.from, n.to) } : n;
    });
  const dates: { k: keyof typeof custom; label: string }[] = [
    { k: "from", label: t("from") },
    { k: "to", label: t("to") },
    { k: "prevFrom", label: t("prevFrom") },
    { k: "prevTo", label: t("prevTo") },
  ];
  const fields: FilterField[] = [
    {
      key: "period",
      label: t("period"),
      icon: IconClock,
      value: period,
      onChange: (v) => {
        if (v === "custom" && period !== "custom") setCustom(rangeOf(period));
        setPeriod(v as Period);
      },
      options: PERIODS.map((p) => ({ value: p, label: t(`periods.${p}`) })),
      chip: null,
    },
    ...dates.map(({ k, label }): FilterField => ({
      key: k,
      label,
      icon: IconCalendar,
      hidden: period !== "custom",
      chip: null,
      node: <DatePicker value={custom[k]} onChange={pickDate(k)} placeholder={label} ariaLabel={label} max={todayTk()} />,
    })),
    { key: "region", label: t("region"), icon: IconMapPin, hidden: !can.includes("region"), value: filters.region, onChange: (region) => setFilters({ ...filters, region }), options: [{ value: "", label: te("all") }, ...REGION_KEYS.map((k) => ({ value: k, label: te(k) }))] },
    { key: "platform", label: t("platform"), hidden: !can.includes("platform"), value: filters.platform, onChange: (platform) => setFilters({ ...filters, platform }), options: [{ value: "", label: t("allPlatforms") }, ...PLATFORMS.map((k) => ({ value: k, label: wsText(k, locale) }))] },
    { key: "role", label: t("role"), hidden: !can.includes("role"), more: true, value: filters.role, onChange: (role) => setFilters({ ...filters, role }), options: [{ value: "", label: t("allRoles") }, ...ROLES.map((k) => ({ value: k, label: t(`roles.${k}`) }))] },
    { key: "source", label: t("source"), hidden: !can.includes("source") || !sources.length, more: true, value: filters.source, onChange: (source) => setFilters({ ...filters, source }), options: [{ value: "", label: t("allSources") }, ...sources.map((k) => ({ value: k, label: wsText(k, locale) }))] },
  ];

  const head = (
    <header className="wsx-ahead ws-head">
      <span className="wsx-ahead__ic" aria-hidden><ChartNoAxesColumn /></span>
      <div className="wsx-ahead__m">
        <h1 className="wsx-ahead__t">{t("title")}</h1>
        <p className="wsx-lead">{t("lead")}</p>
      </div>
      {here ? (
        <div className="ws-head__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => setDraft(draft ? null : saved)} aria-pressed={!!draft} data-ai-id="admin.reports.customize">
            <SlidersHorizontal />
            {t("customize")}
          </button>
          <button type="button" className="btn btn--pri btn--sm" onClick={() => void download()} disabled={exporting || busy || !here.data.metrics.length} aria-busy={exporting} data-ai-id="admin.reports.export">
            <FileSpreadsheet />
            {exporting ? t("exporting") : picked.length ? t("exportPicked", { n: picked.length }) : t("export")}
          </button>
        </div>
      ) : null}
    </header>
  );
  const retry = (
    <button type="button" className="btn btn--line btn--sm" onClick={() => { setFailed(""); setTries((n) => n + 1); }}>
      <RotateCcw />
      {t("retry")}
    </button>
  );

  if (!spaces) {
    return (
      <div className="wsx-admin ws" data-ai-id="admin.reports">
        {head}
        {failed ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : retry}</WsxEmpty> : <WsxSkeleton label={t("loading")} rows={4} />}
      </div>
    );
  }
  if (!spaces.length) {
    return (
      <div className="wsx-admin ws" data-ai-id="admin.reports">
        {head}
        <WsxEmpty icon={<ChartNoAxesColumn />} title={t("noSpaces")} text={t("noSpacesText")} />
      </div>
    );
  }

  return (
    <div className="wsx-admin ws" data-ai-id="admin.reports" data-unsaved={dirty}>
      {head}
      {spaces.length > 1 ? (
        <Segmented value={space || null} options={spaces.map((s) => ({ value: s, label: t(`spaces.${s}`) }))} onChange={(s) => void openSpace(s)} label={t("spacesLabel")} aiId="admin.reports.space" />
      ) : null}

      <FilterBar
        fields={fields}
        onReset={() => {
          setPeriod("d30");
          setFilters(EMPTY);
        }}
        aiTarget="workspace-reports:filters"
        aiLabel={t("title")}
      />
      {wrong ? <p className="wsx-err" role="alert">{t("badRange")}</p> : null}
      <p className="ws-span" aria-live="polite">
        <span>{t("spanNow", { span: stretch(query.from, query.to) })}</span>
        <span>{t("spanBefore", { span: stretch(query.prevFrom, query.prevTo) })}</span>
        {here ? <span>{busy ? t("updating") : t("updatedAt", { time: timeOnly(here.at, locale) })}</span> : null}
      </p>
      {filters.platform ? <p className="wsx-info"><Info aria-hidden /><span>{t("platformNote")}</span></p> : null}

      {draft ? (
        <div className="ws-edit" role="region" aria-label={t("customize")}>
          <span>{t("customizeHint")}</span>
          <Swatches kind="back" label={t("backdrop")} value={draft.backdrop} options={["", ...BACKDROPS]} name={(b) => t(`backdrops.${b || "none"}`)} onPick={(b) => setDraft({ ...draft, backdrop: b as Backdrop | "" })} />
          <div className="ws-edit__acts">
            <button type="button" className="btn btn--line btn--sm" onClick={() => setAsking(true)}><MessageSquarePlus />{t("ask")}</button>
            <button type="button" className="btn btn--line btn--sm" onClick={() => setDraft(PLAIN)} disabled={saving}>{t("reset")}</button>
            <button type="button" className="btn btn--line btn--sm" onClick={() => setDraft(null)} disabled={saving}>{t("cancel")}</button>
            <button type="button" className="btn btn--pri btn--sm" onClick={() => void store()} disabled={saving || !dirty}>{t("save")}</button>
          </div>
        </div>
      ) : null}

      {failed ? (
        here && failed === "load" ? (
          <div className="wsx-warn wsx-warn--row" role="alert"><span>{t("stale")}</span>{retry}</div>
        ) : (
          <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : retry}</WsxEmpty>
        )
      ) : null}
      {!here && !failed && !wrong ? <WsxSkeleton label={t("loading")} rows={4} /> : null}
      {here && !here.data.metrics.length ? <WsxEmpty icon={<ChartNoAxesColumn />} title={t("noMetrics")} text={t("noMetricsText")} /> : null}
      {here && here.data.metrics.length && !shown.length ? <WsxEmpty icon={<EyeOff />} title={t("allHidden")} text={t("allHiddenText")} /> : null}

      <div className="ws-sections" data-backdrop={plan.backdrop || undefined} aria-busy={busy}>
        {sections.map((s) => (
          <section key={s.name} className="wsx-asec ws-sec">
            <h2 className="cx-h3">{wsText(s.name, locale)}</h2>
            <div className="ws-grid">
              {s.items.map((m, i) => (
                <MetricCard
                  key={m.key}
                  m={m}
                  wide={plan.wide.includes(m.key) || FUNNELS.has(m.key)}
                  hidden={plan.hidden.includes(m.key)}
                  tone={plan.tones[m.key] ?? ""}
                  picked={picked.includes(m.key)}
                  onPick={() => setPicked(flip(picked, m.key))}
                  edit={
                    draft
                      ? {
                          first: i === 0,
                          last: i === s.items.length - 1,
                          move: (by) => move(m, by),
                          hide: () => setDraft({ ...draft, hidden: flip(draft.hidden, m.key) }),
                          paint: (tone) => {
                            const { [m.key]: _was, ...rest } = draft.tones;
                            void _was;
                            setDraft({ ...draft, tones: tone ? { ...rest, [m.key]: tone } : rest });
                          },
                          widen: FUNNELS.has(m.key) ? undefined : () => setDraft({ ...draft, wide: flip(draft.wide, m.key) }),
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      {here && space ? (
        <MetricRequests
          key={space}
          space={space}
          items={here.data.requests}
          developer={here.data.developer}
          metrics={here.data.metrics}
          asking={asking}
          onAsk={setAsking}
          onChanged={() => setTries((n) => n + 1)}
        />
      ) : null}
    </div>
  );
}

type Edit = { first: boolean; last: boolean; move: (by: -1 | 1) => void; hide: () => void; paint: (tone: Tone | "") => void; widen?: () => void };
const SHOWN = 5;

// A row of samples to choose one from: a card's colour, the page's backdrop.
function Swatches({ kind, label, value, options, name, onPick }: { kind: "tone" | "back"; label: string; value: string; options: string[]; name: (v: string) => string; onPick: (v: string) => void }) {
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

function MetricCard({ m, wide, hidden, tone: paint, picked, onPick, edit }: { m: Metric; wide: boolean; hidden: boolean; tone: Tone | ""; picked: boolean; onPick: () => void; edit?: Edit }) {
  const t = useTranslations("ws.reports");
  const te = useTranslations("enums.regions");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const unit = wsUnit(m.unit, locale);
  const name = wsText(m.label, locale);
  const say = (v: number | null) => (v === null ? "—" : m.unit === "%" ? `${fmtNum(v, locale, 2)}%` : fmtNum(v, locale, 1));
  const change = changeOf(m);
  const tone = change ? toneOf(m.key, change.diff) : "flat";
  const label = (s: string) => (m.key === "geography" && te.has(s) ? te(s) : wsText(s, locale));
  const funnel = FUNNELS.has(m.key);
  // Stages keep their order; anything else goes largest first.
  const rows = funnel || /^\d\. /.test(m.rows[0]?.label ?? "") ? m.rows : [...m.rows].sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const few = funnel || open ? rows : rows.slice(0, SHOWN);
  const top = Math.max(1, ...rows.flatMap((r) => [r.value ?? 0, r.previous ?? 0]));
  const first = rows[0]?.value ?? 0;

  return (
    <article className={`ws-card${wide ? " is-wide" : ""}${hidden ? " is-hidden" : ""}`} data-metric={m.key} data-tone={paint || undefined}>
      <div className="ws-card__h">
        <h3 className="ws-card__t">{name}</h3>
        {edit ? null : (
          <span className="ws-card__pick" title={t("pick")}>
            <CheckBox checked={picked} onChange={onPick}><span className="sr-only">{t("pickOne", { name })}</span></CheckBox>
          </span>
        )}
      </div>
      <p className="ws-card__v">
        <b>{say(m.value)}</b>
        {m.value !== null && unit && m.unit !== "%" ? <span>{unit}</span> : null}
      </p>
      {m.value === null ? (
        <p className="ws-card__c">{t("noData")}</p>
      ) : change ? (
        <p className={`ws-card__c is-${tone}`}>
          {change.diff > 0 ? <TrendingUp aria-hidden /> : change.diff < 0 ? <TrendingDown aria-hidden /> : null}
          <span>
            {!change.diff ? t("same") : m.unit === "%" ? t("points", { n: fmtDelta(change.diff, locale, 2) }) : `${fmtDelta(change.diff, locale, 1)}${change.pct === null ? "" : ` (${fmtDelta(change.pct, locale, 1)}%)`}`}
          </span>
          <small>{t("was", { value: say(m.previous) })}</small>
        </p>
      ) : (
        <p className="ws-card__c">{t("noBefore")}</p>
      )}

      {few.length ? (
        <ul className={`ws-rows${funnel ? " ws-rows--funnel" : ""}`}>
          {few.map((r, i) => {
            const prior = funnel && i ? rows[i - 1].value : null;
            const lost = prior !== null && r.value !== null ? prior - r.value : 0;
            return (
              <li key={r.label}>
                <span className="ws-rows__l">{label(r.label)}</span>
                <span className="ws-rows__n">
                  <b>{say(r.value)}</b>
                  <small>{funnel ? (first ? `${fmtNum(((r.value ?? 0) * 100) / first, locale, 1)}%` : "—") : t("wasShort", { value: say(r.previous) })}</small>
                </span>
                <span className="ws-bar" aria-hidden>
                  <i style={{ width: `${((r.value ?? 0) * 100) / (funnel ? Math.max(1, first) : top)}%` }} />
                  {funnel ? null : <u style={{ left: `${((r.previous ?? 0) * 100) / top}%` }} />}
                </span>
                {funnel && lost > 0 ? <small className="ws-rows__lost">{t("lost", { n: fmtNum(lost, locale), pct: fmtNum((lost * 100) / (prior || 1), locale, 1) })}</small> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {!funnel && rows.length > SHOWN ? (
        <button type="button" className="cx-link ws-card__more" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? t("less") : t("more", { n: rows.length - SHOWN })}</button>
      ) : null}

      {edit ? (
        <div className="ws-card__edit" role="group" aria-label={name}>
          <button type="button" className="ws-ico" onClick={() => edit.move(-1)} disabled={edit.first} aria-label={t("up", { name })} title={t("upShort")}><ArrowUp /></button>
          <button type="button" className="ws-ico" onClick={() => edit.move(1)} disabled={edit.last} aria-label={t("down", { name })} title={t("downShort")}><ArrowDown /></button>
          {edit.widen ? <button type="button" className="ws-ico" onClick={edit.widen} aria-pressed={wide} aria-label={t("wide", { name })} title={t("wideShort")}><Columns2 /></button> : null}
          <button type="button" className="ws-ico" onClick={edit.hide} aria-pressed={hidden} aria-label={t(hidden ? "show" : "hide", { name })} title={t(hidden ? "showShort" : "hideShort")}>{hidden ? <EyeOff /> : <Eye />}</button>
          <Swatches kind="tone" label={t("toneOf", { name })} value={paint} options={["", ...TONES]} name={(x) => t(`tones.${x || "blue"}`)} onPick={(x) => edit.paint(x as Tone | "")} />
        </div>
      ) : null}
    </article>
  );
}
