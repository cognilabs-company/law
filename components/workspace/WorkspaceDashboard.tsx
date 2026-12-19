"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useLocale } from "next-intl";
import {
  ChevronRight,
  Download,
  FileSpreadsheet,
  Gauge,
  MessageSquarePlus,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { ApiError, errDetail, isAborted, isConflict } from "@/lib/http";
import { toast } from "@/lib/toast";
import WsGrid from "./WsGrid";
import WsDetail from "./WsDetail";
import WsChooser from "./WsChooser";
import WsFilters from "./WsFilters";
import WsHeader, { type SearchItem } from "./WsHeader";
import WsRail, { SPACE_ICON, VIEW_META, linkIcon } from "./WsRail";
import { HeroChart, KpiStrip, ShareCard } from "./WsCharts";
import WsReports from "./WsReports";
import WsRequests, { WsDevQueue } from "./WsRequests";
import {
  EMPTY_FILTERS,
  MAX_CONFIG_BYTES,
  QUICK_LINKS,
  SPACES,
  SPACE_LABEL,
  SPACE_LEAD,
  compressImage,
  configBytes,
  defaultWidgets,
  downloadXlsx,
  fetchOverview,
  isFresh,
  newId,
  parseConfig,
  patchRequest,
  postRequest,
  putLayout,
  sameConfig,
  type Config,
  type Filters,
  type Metric,
  type Overview,
  type Space,
  type Template,
  type Widget,
} from "./wsCore";
import "./workspace.css";

type View = "panel" | "reports" | "requests" | "queue";
type Mode = "view" | "edit" | "preview";
type Res = { key: string; space: Space | null; data: Overview | null; error: string };

const failText = (e: unknown, fallback: string): string => {
  if (e instanceof ApiError && e.status === 403) return "Bu bo'limni ko'rishga ruxsatingiz yo'q.";
  return errDetail(e) || fallback;
};

function Skeleton() {
  return (
    <div className="wsp-skels" aria-busy="true" aria-label="Yuklanmoqda" role="status">
      <div className="wsp-skels__k">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="wsp-skel wsp-skel--k" />
        ))}
      </div>
      <div className="wsp-skel wsp-skel--c" />
    </div>
  );
}

type Quick = { id: string; label: string; hint: string; Icon: LucideIcon; run?: () => void; href?: string };

function QuickRow({ q }: { q: Quick }) {
  const body = (
    <>
      <span className="wsp-quick__i" aria-hidden="true">
        <q.Icon size={18} />
      </span>
      <span className="wsp-quick__t">
        <b>{q.label}</b>
        <small>{q.hint}</small>
      </span>
      <ChevronRight size={16} aria-hidden="true" className="wsp-quick__go" />
    </>
  );
  return q.href ? (
    <Link href={q.href} className="wsp-quick">
      {body}
    </Link>
  ) : (
    <button type="button" className="wsp-quick" onClick={q.run}>
      {body}
    </button>
  );
}

export default function WorkspaceDashboard({ space }: { space: Space }) {
  const { session, ready } = useAuth();
  const locale = useLocale();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [tick, setTick] = useState(0);
  const [res, setRes] = useState<Res>({ key: "", space: null, data: null, error: "" });
  const [view, setView] = useState<View>("panel");
  const [mode, setMode] = useState<Mode>("view");
  const [draft, setDraft] = useState<Config | null>(null);
  const [chooser, setChooser] = useState(false);
  const [detail, setDetail] = useState<{ key: string; mode: "table" | "bars" } | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [heroKey, setHeroKey] = useState("");
  const [prefill, setPrefill] = useState("");
  const [busy, setBusy] = useState(false);
  const [imgBusy, setImgBusy] = useState(false);

  const signedIn = ready && !!session;
  const key = `${space}|${JSON.stringify(filters)}|${tick}`;

  useEffect(() => {
    if (!signedIn) return;
    const ac = new AbortController();
    fetchOverview(space, filters, ac.signal)
      .then((data) => setRes({ key, space, data, error: "" }))
      .catch((e) => {
        if (isAborted(e)) return;
        setRes((p) => ({
          key,
          space,
          data: p.space === space ? p.data : null,
          error: failText(e, "Ma'lumotlarni yuklab bo'lmadi. Birozdan so'ng qayta urinib ko'ring."),
        }));
      });
    return () => ac.abort();
  }, [signedIn, key, space, filters]);

  const data = res.space === space ? res.data : null;
  const loading = signedIn && res.key !== key;
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const metrics = useMemo(() => data?.metrics ?? [], [data]);
  const metricMap = useMemo(() => new Map(metrics.map((m) => [m.key, m])), [metrics]);
  const saved = useMemo(() => parseConfig(data?.config), [data]);
  const savedWidgets = useMemo(() => saved.widgets ?? defaultWidgets(metrics), [saved, metrics]);
  const config: Config = draft ?? saved;
  const widgets: Widget[] = draft ? (draft.widgets ?? savedWidgets) : savedWidgets;
  const editing = mode === "edit" && !!draft;
  const dirty = !!draft && !sameConfig({ ...saved, widgets: savedWidgets }, { ...draft, widgets });

  const spaceRequests = useMemo(() => (data?.requests ?? []).filter((r) => r.space === space), [data, space]);
  const freshKeys = useMemo(
    () => new Set(spaceRequests.filter((r) => isFresh(r) && r.metricKey).map((r) => r.metricKey)),
    [spaceRequests],
  );
  const freshCount = spaceRequests.filter(isFresh).length;
  const openQueue = (data?.requests ?? []).filter((r) => r.status !== "done" && r.status !== "seen").length;
  const developer = data?.developer === true;

  const spaces = useMemo(() => {
    const list = data?.spaces ?? [];
    const ok = SPACES.filter((s) => list.includes(s));
    return ok.length ? ok : [space];
  }, [data, space]);
  const links = QUICK_LINKS.filter((l) => spaces.includes(l.space));
  if (data?.canRouteDocuments) {
    links.push({ space, href: "/workspace/admin/document-routing", label: "Hujjatlar yo‘nalishi", hint: "Yo‘nalishi aniqlanmagan arizalarni taqsimlash" });
  }

  const summary = useMemo(() => {
    const seen = new Set<string>();
    const list: Metric[] = [];
    for (const w of widgets) {
      const m = metricMap.get(w.metric);
      if (!m || seen.has(m.key) || m.rows.length > 1 || m.value === null) continue;
      seen.add(m.key);
      list.push(m);
      if (list.length === 4) break;
    }
    const opts: Metric[] = [];
    const taken = new Set<string>();
    for (const w of widgets) {
      const m = metricMap.get(w.metric);
      if (m && m.rows.length > 1 && !taken.has(m.key)) {
        taken.add(m.key);
        opts.push(m);
      }
    }
    const hero = opts.find((o) => o.key === heroKey) ?? opts[0] ?? null;
    return { kpis: list, options: opts, hero };
  }, [widgets, metricMap, heroKey]);

  const restWidgets = useMemo(() => {
    const used = new Set(summary.kpis.map((m) => m.key));
    if (summary.hero) used.add(summary.hero.key);
    return widgets.filter((w) => !used.has(w.metric));
  }, [widgets, summary]);

  const setWidgets = (next: Widget[]) => setDraft((d) => (d ? { ...d, widgets: next } : d));

  const startEdit = () => {
    setDraft({ ...saved, widgets: savedWidgets });
    setMode("edit");
    setView("panel");
  };
  const cancelEdit = () => {
    setDraft(null);
    setMode("view");
    setChooser(false);
  };
  const revert = () => {
    setDraft({ ...saved, widgets: savedWidgets });
    toast("O'zgarishlar bekor qilindi", { tone: "info" });
  };
  const useDefaults = () => {
    setDraft((d) => (d ? { ...d, widgets: defaultWidgets(metrics), bg: null } : d));
  };

  const save = async () => {
    if (!draft || !data || busy) return;
    const next: Config = { ...draft, widgets };
    if (configBytes(next) > MAX_CONFIG_BYTES) {
      toast("Sozlamalar juda katta. Fon rasmini kichikroq tanlang.", { tone: "err" });
      return;
    }
    setBusy(true);
    try {
      await putLayout(space, data.revision, next);
      toast("Ko'rinish saqlandi", { tone: "ok" });
      setDraft(null);
      setMode("view");
      setChooser(false);
      refresh();
    } catch (e) {
      if (isConflict(e)) {
        toast("Ko'rinish boshqa joyda o'zgartirilgan. Yangi holati yuklandi, qayta urinib ko'ring.", { tone: "err" });
        setDraft(null);
        setMode("view");
        refresh();
      } else {
        toast(failText(e, "Saqlab bo'lmadi. Qayta urinib ko'ring."), { tone: "err" });
      }
    } finally {
      setBusy(false);
    }
  };

  const saveTemplates = async (templates: Template[]) => {
    if (!data || busy) return;
    const next: Config = { ...saved, templates };
    setBusy(true);
    try {
      await putLayout(space, data.revision, next);
      setDraft((d) => (d ? { ...d, templates } : d));
      toast("Shablonlar yangilandi", { tone: "ok" });
      refresh();
    } catch (e) {
      if (isConflict(e)) refresh();
      toast(failText(e, "Shablonni saqlab bo'lmadi."), { tone: "err" });
    } finally {
      setBusy(false);
    }
  };

  const exportKeys = async (keys: string[] | null) => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadXlsx(space, filters, keys);
    } catch (e) {
      toast(failText(e, "Faylni yuklab bo'lmadi. Qayta urinib ko'ring."), { tone: "err" });
    } finally {
      setBusy(false);
    }
  };

  const createRequest = async (title: string, description: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await postRequest(space, title, description);
      toast("So'rov yuborildi", { tone: "ok" });
      setPrefill("");
      refresh();
      return true;
    } catch (e) {
      toast(failText(e, "So'rovni yuborib bo'lmadi."), { tone: "err" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const markSeen = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await patchRequest(id, "seen");
      refresh();
    } catch (e) {
      toast(failText(e, "Belgilab bo'lmadi."), { tone: "err" });
    } finally {
      setBusy(false);
    }
  };

  const devAct = async (id: string, status: "doing" | "done", metricKey: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await patchRequest(id, status, metricKey);
      toast(status === "done" ? "So'rov tayyor deb belgilandi" : "So'rov jarayonga olindi", { tone: "ok" });
      refresh();
    } catch (e) {
      toast(failText(e, "Holatni o'zgartirib bo'lmadi."), { tone: "err" });
    } finally {
      setBusy(false);
    }
  };

  const pickImage = async (file: File | undefined) => {
    if (!file || !draft) return;
    if (!file.type.startsWith("image/")) {
      toast("Faqat rasm faylini tanlang.", { tone: "err" });
      return;
    }
    setImgBusy(true);
    try {
      const image = await compressImage(file);
      setDraft((d) => (d ? { ...d, bg: { image, veil: d.bg?.veil ?? 55 } } : d));
    } catch {
      toast("Rasmni qayta ishlab bo'lmadi. Boshqa rasm tanlang.", { tone: "err" });
    } finally {
      setImgBusy(false);
    }
  };

  const detailMetric = detail ? metricMap.get(detail.key) : undefined;
  const openMetric = (m: Metric, mode: "table" | "bars" = "table") => setDetail({ key: m.key, mode });
  const closeRail = useCallback(() => setRailOpen(false), []);

  const askAbout = (m: Metric) => {
    setDetail(null);
    setPrefill(`«${m.label}» ko'rsatkichini o'zgartirish`);
    setView("requests");
  };

  const searchItems: SearchItem[] = [
    ...VIEW_META.filter((v) => v.id !== "queue" || developer).map(
      (v): SearchItem => ({
        id: `view-${v.id}`,
        group: "Bo'limlar",
        label: v.label,
        hint: SPACE_LABEL[space],
        Icon: v.Icon,
        run: () => setView(v.id),
      }),
    ),
    {
      id: "act-export",
      group: "Amallar",
      label: "Hammasini Excel (XLSX) qilib yuklash",
      hint: "Joriy davr va filtrlar bo'yicha",
      Icon: Download,
      run: () => void exportKeys(null),
    },
    ...(data
      ? [
          {
            id: "act-edit",
            group: "Amallar",
            label: "Panelni sozlash",
            hint: "Ko'rsatkichlarni qo'shish, tartiblash, rang tanlash",
            Icon: SlidersHorizontal,
            run: startEdit,
          } satisfies SearchItem,
        ]
      : []),
    {
      id: "act-request",
      group: "Amallar",
      label: "Dasturchiga so'rov yuborish",
      hint: "Yangi ko'rsatkich yoki hisobot uchun",
      Icon: MessageSquarePlus,
      run: () => setView("requests"),
    },
    ...spaces.map(
      (s): SearchItem => ({
        id: `space-${s}`,
        group: "Maydonlar",
        label: SPACE_LABEL[s],
        hint: SPACE_LEAD[s],
        Icon: SPACE_ICON[s],
        href: `/workspace/${s}`,
      }),
    ),
    ...links.map(
      (l): SearchItem => ({
        id: `tool-${l.href}`,
        group: "Vositalar",
        label: l.label,
        hint: `${SPACE_LABEL[l.space]}: ${l.hint}`,
        Icon: linkIcon(l.href),
        href: l.href,
      }),
    ),
    ...metrics.map(
      (m): SearchItem => ({
        id: `metric-${m.key}`,
        group: "Ko'rsatkichlar",
        label: m.label,
        hint: m.section,
        Icon: Gauge,
        run: () => {
          setView("panel");
          openMetric(m);
        },
      }),
    ),
  ];

  const spaceTools = links.filter((l) => l.space === space);
  const quick: Quick[] = [
    { id: "reports", label: "Hisobot markazi", hint: "Ko'rsatkichlarni tanlab, Excelga yuklash", Icon: FileSpreadsheet, run: () => setView("reports") },
    { id: "export", label: "Hammasini yuklash", hint: "Joriy davr uchun XLSX fayl", Icon: Download, run: () => void exportKeys(null) },
    { id: "edit", label: "Panelni sozlash", hint: "Kartochkalar, tartib va ranglar", Icon: SlidersHorizontal, run: startEdit },
    { id: "request", label: "Dasturchiga so'rov", hint: "Yangi ko'rsatkich kerak bo'lsa", Icon: MessageSquarePlus, run: () => setView("requests") },
  ];

  const bg = config.bg;
  const canvasStyle = bg
    ? ({
        backgroundImage: `url("${bg.image}")`,
        ["--wsp-veil" as string]: String(bg.veil / 100),
      } as CSSProperties)
    : undefined;

  if (!ready) {
    return (
      <div className="wsp">
        <div className="wsp-wrap">
          <div className="wsp-body">
            <Skeleton />
          </div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="wsp">
        <div className="wsp-wrap">
          <div className="wsp-body">
            <section className="wsp-panel wsp-gate">
              <h1>Ish maydoni</h1>
              <p>Ko&apos;rsatkichlarni ko&apos;rish uchun tizimga kiring.</p>
              <Link className="wsp-btn wsp-btn--pri" href="/login">
                Tizimga kirish
              </Link>
            </section>
          </div>
        </div>
      </div>
    );
  }

  const activeView: View = view === "queue" && !developer ? "panel" : view;
  const viewTitle: Record<View, string> = {
    panel: `${SPACE_LABEL[space]} paneli`,
    reports: "Hisobot markazi",
    requests: "Dasturchiga so'rovlar",
    queue: "Dasturchi navbati",
  };
  const viewLead: Record<View, string> = {
    panel: SPACE_LEAD[space],
    reports: `${SPACE_LABEL[space]}: ko'rsatkichlarni tanlang va Excel faylga yuklab oling.`,
    requests: "Yangi ko'rsatkich yoki hisobot kerak bo'lsa, shu yerda yozing.",
    queue: "Ochiq so'rovlarni jarayonga oling va tayyor ko'rsatkich biriktiring.",
  };

  return (
    <div className="wsp" data-bg={bg ? "" : undefined}>
      <div className="wsp-canvas" style={canvasStyle} aria-hidden="true" />
      <WsRail
        space={space}
        spaces={spaces}
        links={links}
        view={activeView}
        developer={developer}
        freshCount={freshCount}
        openQueue={openQueue}
        name={session.name}
        roleLine={session.role}
        open={railOpen}
        onView={setView}
        onClose={closeRail}
      />
      <div className="wsp-wrap">
        <WsHeader
          items={searchItems}
          loading={loading}
          railOpen={railOpen}
          name={session.name}
          roleLine={session.role}
          onMenu={() => setRailOpen(true)}
          onRefresh={refresh}
        />

        <div className="wsp-body">
          <div className="wsp-page">
            <div className="wsp-page__t">
              <nav className="wsp-crumb" aria-label="Joriy sahifa">
                <span>Ish maydoni</span>
                <ChevronRight size={14} aria-hidden="true" />
                <span>{SPACE_LABEL[space]}</span>
              </nav>
              <h1>{viewTitle[activeView]}</h1>
              <p className="wsp-lead">{viewLead[activeView]}</p>
            </div>
            <div className="wsp-page__a">
              {(activeView === "panel" || activeView === "reports") && (
                <WsFilters key={JSON.stringify(filters)} applied={filters} loading={loading} onApply={setFilters} />
              )}
              {activeView === "panel" && mode === "view" && !!data && (
                <button type="button" className="wsp-btn wsp-btn--pri" onClick={startEdit}>
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  <span>Panelni sozlash</span>
                </button>
              )}
            </div>
          </div>

          <nav className="wsp-tabs" aria-label="Maydon bo'limlari">
            {VIEW_META.filter((v) => v.id !== "queue" || developer).map(({ id, label, Icon }) => (
              <button key={id} type="button" aria-current={activeView === id ? "page" : undefined} onClick={() => setView(id)}>
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
                {id === "requests" && freshCount > 0 && <em className="wsr__badge">{freshCount}</em>}
                {id === "queue" && openQueue > 0 && <em className="wsr__badge">{openQueue}</em>}
              </button>
            ))}
          </nav>

        {res.error && (
          <div className="wsp-alert" role="alert">
            <span>{res.error}</span>
            <button type="button" className="wsp-btn" onClick={refresh}>
              Qayta urinish
            </button>
          </div>
        )}

        <div aria-busy={loading || undefined} className="wsp-main" data-loading={loading || undefined}>
          {!data && !res.error && <Skeleton />}

          {data && activeView === "panel" && (
            <>
              {mode === "view" && (
                <>
                  <KpiStrip metrics={summary.kpis} locale={locale} fresh={freshKeys} onOpen={(m) => openMetric(m)} />
                  {summary.hero && (
                    <div className="wsp-hero">
                      <HeroChart
                        metric={summary.hero}
                        options={summary.options}
                        locale={locale}
                        onPick={setHeroKey}
                        onOpen={(m) => openMetric(m, "bars")}
                      />
                      <ShareCard metric={summary.hero} locale={locale} />
                    </div>
                  )}
                </>
              )}
              <div className="wsp-bar" role="toolbar" aria-label="Panel sozlamalari" hidden={mode === "view"}>
                {mode !== "view" && (
                  <>
                    <p className="wsp-bar__t">
                      {mode === "preview" ? "Ko'rib chiqish: hali saqlanmagan" : dirty ? "O'zgarishlar saqlanmagan" : "Sozlash rejimi"}
                    </p>
                    <div className="wsp-bar__a">
                      {mode === "edit" ? (
                        <>
                          <button type="button" className="wsp-btn" onClick={() => setChooser((v) => !v)} aria-expanded={chooser}>
                            Ko&apos;rsatkich qo&apos;shish
                          </button>
                          <button type="button" className="wsp-btn" onClick={() => setMode("preview")}>
                            Ko&apos;rib chiqish
                          </button>
                        </>
                      ) : (
                        <button type="button" className="wsp-btn" onClick={() => setMode("edit")}>
                          Tahrirga qaytish
                        </button>
                      )}
                      <button type="button" className="wsp-btn wsp-btn--quiet" onClick={revert} disabled={!dirty}>
                        Qaytarish
                      </button>
                      <button type="button" className="wsp-btn wsp-btn--quiet" onClick={cancelEdit}>
                        Bekor qilish
                      </button>
                      <button type="button" className="wsp-btn wsp-btn--pri" onClick={save} disabled={busy || !dirty}>
                        {busy ? "Saqlanmoqda…" : "Saqlash"}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {editing && (
                <section className="wsp-panel wsp-look" aria-labelledby="wsp-look-t">
                  <header className="wsp-panel__h">
                    <div>
                      <h2 id="wsp-look-t">Ko&apos;rinish</h2>
                      <p>Fon rasmi saqlashdan oldin avtomatik kichraytiriladi.</p>
                    </div>
                    <button type="button" className="wsp-btn wsp-btn--quiet" onClick={useDefaults}>
                      Standart ko&apos;rinish
                    </button>
                  </header>
                  <div className="wsp-look__row">
                    <label className="wsp-field">
                      <span>Fon rasmi</span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={imgBusy}
                        onChange={(e) => {
                          void pickImage(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {config.bg && (
                      <>
                        <label className="wsp-field">
                          <span>{`Rasm xiraligi: ${config.bg.veil}%`}</span>
                          <input
                            type="range"
                            min={20}
                            max={90}
                            step={5}
                            value={config.bg.veil}
                            onChange={(e) => {
                              const veil = Number(e.target.value);
                              setDraft((d) => (d && d.bg ? { ...d, bg: { ...d.bg, veil } } : d));
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          className="wsp-btn wsp-btn--quiet"
                          onClick={() => setDraft((d) => (d ? { ...d, bg: null } : d))}
                        >
                          Rasmni olib tashlash
                        </button>
                      </>
                    )}
                    {imgBusy && <p className="wsp-note">Rasm tayyorlanmoqda…</p>}
                  </div>
                </section>
              )}

              {editing && chooser && (
                <WsChooser
                  metrics={metrics}
                  widgets={widgets}
                  freshKeys={freshKeys}
                  onClose={() => setChooser(false)}
                  onAdd={(m) =>
                    setWidgets([
                      ...widgets,
                      {
                        id: newId("w"),
                        metric: m.key,
                        kind: m.rows.length > 1 ? "bars" : "kpi",
                        size: m.rows.length > 1 ? "m" : "s",
                        color: "teal",
                        detail: "table",
                      },
                    ])
                  }
                  onRemove={(k) => setWidgets(widgets.filter((w) => w.metric !== k))}
                />
              )}

              <div className="wsp-cols" data-edit={mode !== "view" || undefined}>
                <div className="wsp-cols__main">
                  {(mode !== "view" || widgets.length === 0 || restWidgets.length > 0) && (
                    <>
                      {mode === "view" && widgets.length > 0 && <h2 className="wsp-sub">Boshqa ko&apos;rsatkichlar</h2>}
                      <WsGrid
                        widgets={mode === "view" ? restWidgets : widgets}
                        metrics={metricMap}
                        editing={editing}
                        locale={locale}
                        freshKeys={freshKeys}
                        onOpen={(w) => setDetail({ key: w.metric, mode: w.detail })}
                        onChange={setWidgets}
                      />
                    </>
                  )}
                </div>
                {mode === "view" && (
                  <aside className="wsp-aside" aria-label="Tezkor amallar">
                    <section className="wsp-box" aria-labelledby="wsp-quick-t">
                      <h2 id="wsp-quick-t" className="wsp-box__t">
                        Tezkor amallar
                      </h2>
                      <div className="wsp-quicks">
                        {quick.map((q) => (
                          <QuickRow key={q.id} q={q} />
                        ))}
                      </div>
                    </section>
                    {spaceTools.length > 0 && (
                      <section className="wsp-box" aria-labelledby="wsp-tools-t">
                        <h2 id="wsp-tools-t" className="wsp-box__t">
                          {`${SPACE_LABEL[space]} vositalari`}
                        </h2>
                        <div className="wsp-quicks">
                          {spaceTools.map((l) => (
                            <QuickRow key={l.href} q={{ id: l.href, label: l.label, hint: l.hint, Icon: linkIcon(l.href), href: l.href }} />
                          ))}
                        </div>
                      </section>
                    )}
                  </aside>
                )}
              </div>
            </>
          )}

          {data && activeView === "reports" && (
            <WsReports
              metrics={metrics}
              filters={filters}
              locale={locale}
              templates={saved.templates}
              busy={busy}
              onExport={exportKeys}
              onSaveTemplates={saveTemplates}
              onApplyFilters={setFilters}
            />
          )}

          {data && activeView === "requests" && (
            <WsRequests
              requests={spaceRequests}
              metrics={metricMap}
              prefill={prefill}
              busy={busy}
              onCreate={createRequest}
              onSeen={markSeen}
            />
          )}

          {data && view === "queue" && developer && (
            <WsDevQueue requests={data.requests} metrics={metrics} busy={busy} onAct={devAct} />
          )}
        </div>
        </div>
      </div>

      {detail && detailMetric && (
        <WsDetail
          key={detail.key}
          metric={detailMetric}
          initial={detail.mode}
          locale={locale}
          busy={busy}
          onClose={() => setDetail(null)}
          onExport={(k) => void exportKeys([k])}
          onRequest={askAbout}
        />
      )}
    </div>
  );
}
