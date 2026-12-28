"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import "./reports.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChartNoAxesColumn, CloudOff, EyeOff, FileSpreadsheet, Info, LayoutGrid, MessageSquarePlus, RotateCcw, SlidersHorizontal, Store, Table2 } from "lucide-react";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import DatePicker from "@/components/DatePicker";
import Select from "@/components/Select";
import Segmented from "@/components/ui/Segmented";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { IconCalendar, IconClock, IconMapPin } from "@/components/icons";
import { fmtDate, timeOnly } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { REGION_KEYS } from "@/lib/lawyers";
import { notify } from "@/lib/toast";
import { useUrlState } from "@/lib/useUrlState";
import { useAuth } from "@/lib/auth";
import { canImportStores } from "@/lib/permissions";
import type { Department } from "@/lib/spaces";
import { unheeded } from "@/lib/workspaceMetrics";
import { wsText } from "@/lib/workspaceText";
import { getAllServices } from "@/lib/services/backend";
import {
  arrange,
  arrangementOf,
  BACKDROPS,
  before,
  BUILD_PARAMS,
  buildOf,
  buildParams,
  exportReport,
  FILTER_KEYS,
  fitsLayout,
  getOverview,
  getSpaces,
  ORDER_STATES,
  PERIODS,
  PHOTOS,
  PLAIN,
  rangeOf,
  saveLayout,
  SPACE_FILTERS,
  todayTk,
  type Arrangement,
  type Backdrop,
  type Build,
  type FilterKey,
  type Metric,
  type Overview,
  type Period,
  type Preset,
  type ReportQuery,
  type ReportSpace,
  type SavedPeriod,
} from "@/lib/services/workspaceReports";
import MetricCard, { Swatches, wideOf } from "./MetricCard";
import MetricDrawer from "./MetricDrawer";
import MetricRequests from "./MetricRequests";
import ReportBuilder from "./ReportBuilder";
import StoreImport from "./StoreImport";

const PLATFORMS = ["web", "android", "ios"];
const ROLES = ["client", "advokat", "yurist", "advokat_tashkiloti"];
const DAY = /^\d{4}-\d\d-\d\d$/;
const CODE = /^[\w-]{1,80}$/;
const DATES = { from: "from", to: "to", prevFrom: "pfrom", prevTo: "pto" } as const;
const NO_FILTERS = Object.fromEntries(FILTER_KEYS.map((k) => [k, ""]));
type Loaded = { key: string; data: Overview; at: string };
type Look = Omit<Arrangement, "presets">;
const lookOf = ({ presets: _presets, ...look }: Arrangement): Look => {
  void _presets;
  return look;
};

// A filter from the address counts only if it is one the page could have set.
function filterOf(k: FilterKey, v: string): string {
  if (k === "region") return REGION_KEYS.some((x) => x === v) ? v : "";
  if (k === "platform") return PLATFORMS.includes(v) ? v : "";
  if (k === "role") return ROLES.includes(v) ? v : "";
  if (k === "status") return Object.hasOwn(ORDER_STATES, v) ? v : "";
  return CODE.test(v) ? v : "";
}

// Reports by department: every figure of a space for a period against another
// one, what is worth opening further, an Excel file of the same figures, and
// a personal arrangement of the cards kept on the server. `only`: opened at a
// department's own address, where the others have no place.
export default function WorkspaceReports({ only = "" }: { only?: Department | "" }) {
  const t = useTranslations("ws.reports");
  const locale = useLocale();
  const te = useTranslations("enums.regions");
  const [spaces, setSpaces] = useState<ReportSpace[] | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const [params, put] = useUrlState();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tries, setTries] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [draft, setDraft] = useState<Look | null>(null);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [importing, setImporting] = useState(false);
  const { session } = useAuth();
  const [sources, setSources] = useState<string[]>([]);
  const [services, setServices] = useState<{ value: string; label: string }[] | null>(null);
  const page = useRef<HTMLDivElement>(null);
  // CRM and HRM keep the look of their own cabinets.
  const rich = only !== "crm" && only !== "hrm";
  const box = `wsx-admin ws${rich ? " wsr" : ""}`;

  useEffect(() => {
    const ctl = new AbortController();
    getSpaces(ctl.signal)
      .then((list) => {
        setSpaces(only ? list.filter((s) => s === only) : list);
        setFailed("");
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("workspace.spaces", e);
        setFailed(e instanceof ApiError && e.status === 403 ? "denied" : "load");
      });
    return () => ctl.abort();
  }, [tries, only]);

  // Department, period and filters live in the address: Back brings the
  // same report again.
  const space: ReportSpace | "" = spaces?.find((x) => x === params.get("space")) ?? spaces?.[0] ?? "";
  const here = space && loaded?.key.startsWith(`["${space}",`) ? loaded : null;
  const saved = useMemo(() => arrangementOf(here?.data.layout.config ?? {}), [here]);
  const plan: Look = draft ?? saved;
  const editing = !!draft && !preview;
  const [was, setWas] = useState(space);
  if (was !== space) {
    // Another department: nothing chosen or half-arranged comes along.
    setWas(space);
    setLoaded(null);
    setDraft(null);
    setPreview(false);
    setPicked([]);
    setAsking(false);
    setFailed("");
  }

  const period: Period = PERIODS.find((p) => p === params.get("period")) ?? (plan.period || "d30");
  const custom = useMemo(() => {
    const usual = rangeOf("d30");
    const read = (k: keyof typeof DATES) => { const v = params.get(DATES[k]); return v === null ? usual[k] : DAY.test(v) ? v : ""; };
    return { from: read("from"), to: read("to"), prevFrom: read("prevFrom"), prevTo: read("prevTo") };
  }, [params]);
  const can = useMemo<readonly FilterKey[]>(() => (space ? SPACE_FILTERS[space] : []), [space]);
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, can.includes(k) ? filterOf(k, params.get(k) ?? "") : ""])) as Record<FilterKey, string>, [params, can]);
  const building = params.get("view") === "build";
  const build = useMemo(() => buildOf(params), [params]);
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
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) shut(e.status === 403);
        else setFailed("load");
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds the space and the query
  }, [key, wrong, tries]);

  // A right taken away: nothing of that space stays on screen, whichever
  // request was the one to say so.
  function shut(denied = true) {
    setLoaded(null);
    setDraft(null);
    setPicked([]);
    setImporting(false);
    setFailed(denied ? "denied" : "load");
  }
  const refused = (e: unknown) => e instanceof ApiError && e.status === 403;
  const busy = !!space && !wrong && !failed && here?.key !== key;
  const cards = useMemo(() => arrange(here?.data.metrics ?? [], plan), [here, plan]);
  const shown = cards.filter((m) => editing || !plan.hidden.includes(m.key));
  const sections = useMemo(() => {
    const out: { name: string; items: Metric[] }[] = [];
    for (const m of shown) {
      const at = out.find((s) => s.name === m.section);
      if (at) at.items.push(m);
      else out.push({ name: m.section, items: [m] });
    }
    return out;
  }, [shown]);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(lookOf(saved));

  // The catalogue is long, so it is read once a department that can be
  // narrowed by a service is on screen.
  const wantsServices = can.includes("service") && !!here && !services;
  useEffect(() => {
    if (!wantsServices) return;
    let live = true;
    getAllServices(undefined, locale)
      .then((rows) => { if (live) setServices(rows.filter((x) => x.id && x.name).map((x) => ({ value: x.id, label: x.name }))); })
      .catch((e) => {
        logApiError("workspace.services", e);
        if (live) setServices([]);
      });
    return () => { live = false; };
  }, [wantsServices, locale]);

  const clear: Record<string, null> = Object.fromEntries([...BUILD_PARAMS, ...Object.values(DATES)].map((k) => [k, null]));
  async function openSpace(next: ReportSpace) {
    if (next === space) return;
    if (dirty && !(await confirmDialog({ title: t("leaveTitle"), text: t("leaveText"), confirmLabel: t("leaveOk"), cancelLabel: t("back"), tone: "danger" }))) return;
    put({ ...clear, ...NO_FILTERS, space: next, period: null, card: null, view: null });
  }

  async function download(keys: string[]) {
    if (!space || exporting) return;
    setExporting(true);
    try {
      const f = await exportReport(space, query, keys);
      saveBlob(f.blob, f.name);
      notify.success(t("exported"));
    } catch (e) {
      logApiError("workspace.export", e);
      if (refused(e)) shut();
      else notify.error(t("exportFailed"));
    } finally {
      setExporting(false);
    }
  }

  // One way for everything the person keeps: their cards and their reports.
  // Whatever else the saved layout holds stays as it was.
  async function store(make: (now: Arrangement) => Partial<Arrangement>, said: string): Promise<boolean> {
    if (!space || !here || saving) return false;
    const config = { ...here.data.layout.config, ...make(saved) };
    if (!fitsLayout(config)) {
      notify.error(t("layoutBig"));
      return false;
    }
    setSaving(true);
    try {
      const layout = await saveLayout(space, { revision: here.data.layout.revision, config });
      setLoaded({ ...here, data: { ...here.data, layout } });
      notify.success(said);
      return true;
    } catch (e) {
      logApiError("workspace.layout", e);
      if (e instanceof ApiError && e.status === 409) {
        // Changed in another window. The draft stays; the newer revision is
        // read, and pressing save again is then a decision made knowingly.
        notify.error(t("layoutConflict"));
        try {
          const fresh = await getOverview(space, query);
          setLoaded({ key, data: fresh, at: new Date().toISOString() });
        } catch (err) {
          logApiError("workspace.overview", err);
          if (refused(err)) shut();
        }
      } else if (refused(e)) shut();
      else notify.error(t("layoutFailed"));
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function storeLook() {
    if (!draft || !(await store(() => draft, t("layoutSaved")))) return;
    setDraft(null);
    setPreview(false);
  }
  const setBuild = (b: Build) => put(buildParams(b));
  function applyPreset(p: Preset) {
    const kept = Object.fromEntries(can.map((k) => [k, filterOf(k, p.filters[k] ?? "")]));
    put({ ...clear, ...NO_FILTERS, ...buildParams(p), ...kept, period: p.period || null });
  }
  // A new name keeps what is on the page now: the figures, their look, the
  // filters, and the period unless it is two hand-picked stretches.
  const storePresets = (make: (now: Preset[]) => Preset[], name?: string) =>
    store((now) => ({ presets: name ? [...make(now.presets), { ...build, name, period: period === "custom" ? "" : period, filters: Object.fromEntries(can.flatMap((k) => (filters[k] ? [[k, filters[k]]] : []))) }] : make(now.presets) }), t(name ? "build.kept" : "build.dropped"));

  // A figure the developer delivered: put back if it is hidden, then shown.
  async function reveal(k: string) {
    if (saved.hidden.includes(k) && !(await store((now) => ({ hidden: now.hidden.filter((x) => x !== k) }), t("cardAdded")))) return;
    window.requestAnimationFrame(() => {
      const card = page.current?.querySelector<HTMLElement>(`[data-metric="${CSS.escape(k)}"]`);
      card?.scrollIntoView({ block: "center" });
      card?.querySelector<HTMLElement>(".ws-card__open")?.focus({ preventScroll: true });
    });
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

  const day = (iso: string) => (iso ? fmtDate(iso, locale) : "—");
  const stretch = (a: string, b: string) => (a === b ? day(a) : `${day(a)} – ${day(b)}`);
  const putDates = (d: typeof custom) => put(Object.fromEntries((Object.keys(DATES) as (keyof typeof DATES)[]).map((k) => [DATES[k], d[k] || "-"])));
  const pickDate = (k: keyof typeof custom) => (v: string) => {
    const n = { ...custom, [k]: v };
    // A new period moves its comparison along, until that is set by hand.
    putDates((k === "from" || k === "to") && n.from && n.to && n.from <= n.to ? { ...n, ...before(n.from, n.to) } : n);
  };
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
        if (v === "custom" && period !== "custom") putDates(rangeOf(period));
        put({ period: v });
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
    { key: "region", label: t("region"), icon: IconMapPin, hidden: !can.includes("region"), value: filters.region, onChange: (region) => put({ region }), options: [{ value: "", label: te("all") }, ...REGION_KEYS.map((k) => ({ value: k, label: te(k) }))] },
    { key: "platform", label: t("platform"), hidden: !can.includes("platform"), value: filters.platform, onChange: (platform) => put({ platform }), options: [{ value: "", label: t("allPlatforms") }, ...PLATFORMS.map((k) => ({ value: k, label: wsText(k, locale) }))] },
    { key: "role", label: t("role"), hidden: !can.includes("role"), more: true, value: filters.role, onChange: (role) => put({ role }), options: [{ value: "", label: t("allRoles") }, ...ROLES.map((k) => ({ value: k, label: t(`roles.${k}`) }))] },
    { key: "source", label: t("source"), hidden: !can.includes("source") || (!sources.length && !filters.source), more: true, value: filters.source, onChange: (source) => put({ source }), options: [{ value: "", label: t("allSources") }, ...[...new Set([...sources, filters.source])].filter(Boolean).map((k) => ({ value: k, label: wsText(k, locale) }))] },
    { key: "status", label: t("status"), hidden: !can.includes("status"), more: true, value: filters.status, onChange: (status) => put({ status }), options: [{ value: "", label: t("allStatuses") }, ...Object.entries(ORDER_STATES).map(([value, uz]) => ({ value, label: wsText(uz, locale) }))] },
    { key: "service", label: t("service"), hidden: !can.includes("service") || (!services?.length && !filters.service), more: true, value: filters.service, onChange: (service) => put({ service }), options: [{ value: "", label: t("allServices") }, ...(services ?? []), ...(filters.service && !services?.some((x) => x.value === filters.service) ? [{ value: filters.service, label: t("chosenService") }] : [])] },
  ];
  const chosen = FILTER_KEYS.filter((k) => filters[k]);
  const said = (k: FilterKey) =>
    k === "region" ? te(filters[k]) : k === "role" ? t(`roles.${filters[k]}`) : k === "status" ? wsText(ORDER_STATES[filters[k]], locale) : k === "service" ? (services?.find((x) => x.value === filters[k])?.label ?? t("chosenService")) : wsText(filters[k], locale);
  const opened = here?.data.metrics.find((m) => m.key === params.get("card"));
  const stores = space === "admin" && canImportStores(session);
  const savedPeriods = PERIODS.filter((p): p is SavedPeriod => p !== "custom");

  const tabs =
    spaces && spaces.length > 1 ? (
      <Segmented value={space || null} options={spaces.map((s) => ({ value: s, label: t(`spaces.${s}`) }))} onChange={(s) => void openSpace(s)} label={t("spacesLabel")} aiId="admin.reports.space" />
    ) : null;
  const head = (
    <header className="wsx-ahead">
      <h2 className="sr-only">{t("title")}</h2>
      {tabs || (rich ? null : <p className="wsx-lead">{t("lead")}</p>)}
      {here ? (
        <div className="ws-head__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => put({ view: building ? null : "build" })} disabled={!!draft} data-ai-id="admin.reports.build">
            {building ? <LayoutGrid /> : <Table2 />}
            <span>{t(building ? "toCards" : "toBuild")}</span>
          </button>
          {stores ? (
            <button type="button" className="btn btn--line btn--sm" onClick={() => setImporting(true)} disabled={!!draft} title={t("stores")} data-ai-id="admin.reports.stores.open">
              <Store />
              <span>{t("stores")}</span>
            </button>
          ) : null}
          {building ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => { setDraft(draft ? null : lookOf(saved)); setPreview(false); }} aria-pressed={!!draft} data-ai-id="admin.reports.customize">
            <SlidersHorizontal />
            <span>{t("customize")}</span>
          </button>}
          {building ? null : <button type="button" className="btn btn--pri btn--sm" onClick={() => void download(picked)} disabled={exporting || busy || !here.data.metrics.length} aria-busy={exporting} data-ai-id="admin.reports.export">
            <FileSpreadsheet />
            {exporting ? t("exporting") : picked.length ? t("exportPicked", { n: picked.length }) : t("export")}
          </button>}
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
      <div className={box} data-ai-id="admin.reports">
        {head}
        {failed ? <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>{failed === "denied" ? null : retry}</WsxEmpty> : <WsxSkeleton label={t("loading")} rows={4} />}
      </div>
    );
  }
  if (!spaces.length) {
    return (
      <div className={box} data-ai-id="admin.reports">
        {head}
        <WsxEmpty icon={<ChartNoAxesColumn />} title={t("noSpaces")} text={t("noSpacesText")} />
      </div>
    );
  }

  return (
    <div className={box} data-ai-id="admin.reports" data-unsaved={dirty} ref={page}>
      {head}
      <FilterBar
        fields={fields}
        onReset={() => put({ ...NO_FILTERS, period: null })}
        className={rich ? "wsr-filters" : undefined}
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

      {draft && !building ? (
        <div className="ws-edit" role="region" aria-label={t("customize")}>
          <span>{t(preview ? "previewHint" : "customizeHint")}</span>
          {preview ? null : (
            <>
              <Swatches kind="back" label={t("backdrop")} value={draft.backdrop} options={["", ...BACKDROPS, ...PHOTOS]} name={(b) => t(`backdrops.${b || "none"}`)} onPick={(b) => setDraft({ ...draft, backdrop: b as Backdrop | "" })} />
              <div className="ws-edit__p">
                <Select value={draft.period} onChange={(v) => { setDraft({ ...draft, period: v as SavedPeriod | "" }); put({ period: null }); }} ariaLabel={t("openWith")} options={[{ value: "", label: t("openUsual") }, ...savedPeriods.map((p) => ({ value: p, label: t("openWithPeriod", { period: t(`periods.${p}`) }) }))]} />
              </div>
            </>
          )}
          <div className="ws-edit__acts">
            {preview ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => setAsking(true)}><MessageSquarePlus />{t("ask")}</button>}
            <button type="button" className="btn btn--line btn--sm" onClick={() => setPreview(!preview)} aria-pressed={preview}>{t(preview ? "previewOff" : "preview")}</button>
            {preview ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => setDraft(lookOf(PLAIN))} disabled={saving}>{t("reset")}</button>}
            <button type="button" className="btn btn--line btn--sm" onClick={() => setDraft(null)} disabled={saving}>{t("cancel")}</button>
            <button type="button" className="btn btn--pri btn--sm" onClick={() => void storeLook()} disabled={saving || !dirty}>{t("save")}</button>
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
      {here && here.data.metrics.length && !shown.length && !building ? <WsxEmpty icon={<EyeOff />} title={t("allHidden")} text={t("allHiddenText")} /> : null}

      {here && building ? (
        <ReportBuilder metrics={here.data.metrics} build={build} presets={saved.presets} busy={busy} exporting={exporting} saving={saving} onBuild={setBuild} onApply={applyPreset} onPresets={storePresets} onExport={() => void download(build.keys.filter((k) => here.data.metrics.some((m) => m.key === k)))} />
      ) : null}
      {building ? null : <div className="ws-sections" data-backdrop={plan.backdrop || undefined} aria-busy={busy}>
        {sections.map((s) => (
          <section key={s.name} className="wsx-asec ws-sec">
            <h2 className="cx-h3">{wsText(s.name, locale)}</h2>
            <div className="ws-grid">
              {s.items.map((m, i) => (
                <MetricCard
                  key={m.key}
                  m={m}
                  wide={wideOf(m.key, plan.wide)}
                  hidden={plan.hidden.includes(m.key)}
                  rich={rich}
                  tone={plan.tones[m.key] ?? ""}
                  chart={plan.charts[m.key] ?? "bars"}
                  ignored={unheeded(m.key, chosen)}
                  onOpen={() => put({ card: m.key })}
                  action={stores && (m.key === "installs" || m.key === "uninstalls") && m.value === null ? <button type="button" className="cx-link ws-card__more" onClick={() => setImporting(true)}>{t("storesAdd")}</button> : undefined}
                  picked={picked.includes(m.key)}
                  onPick={() => setPicked(flip(picked, m.key))}
                  edit={
                    draft && editing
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
                          draw: (chart) => setDraft({ ...draft, charts: { ...draft.charts, [m.key]: chart } }),
                          widen: wideOf(m.key, []) ? undefined : () => setDraft({ ...draft, wide: flip(draft.wide, m.key) }),
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </section>
        ))}
      </div>}

      {opened && !editing ? (
        <MetricDrawer
          m={opened}
          now={stretch(query.from, query.to)}
          before={stretch(query.prevFrom, query.prevTo)}
          filters={chosen.map((k) => ({ key: k, label: t(k), value: said(k) }))}
          ignored={unheeded(opened.key, chosen)}
          onClose={() => put({ card: null })}
        />
      ) : null}

      {stores && importing ? <StoreImport onClose={() => setImporting(false)} onSaved={() => { setImporting(false); setTries((n) => n + 1); }} onDenied={() => setTries((n) => n + 1)} /> : null}

      {here && space && !building ? (
        <MetricRequests
          key={space}
          space={space}
          items={here.data.requests}
          developer={here.data.developer}
          spaces={spaces}
          metrics={here.data.metrics}
          hidden={saved.hidden}
          onReveal={reveal}
          asking={asking}
          onAsk={setAsking}
          onChanged={() => setTries((n) => n + 1)}
        />
      ) : null}
    </div>
  );
}
