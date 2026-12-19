"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { ApiError, errDetail, isAborted, isConflict } from "@/lib/http";
import { toast } from "@/lib/toast";
import WsGrid from "./WsGrid";
import WsDetail from "./WsDetail";
import WsChooser from "./WsChooser";
import WsFilters from "./WsFilters";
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
  const [detailId, setDetailId] = useState<string | null>(null);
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

  const detailWidget = widgets.find((w) => w.id === detailId) ?? null;
  const detailMetric = detailWidget ? metricMap.get(detailWidget.metric) : undefined;

  const askAbout = (m: Metric) => {
    setDetailId(null);
    setPrefill(`«${m.label}» ko'rsatkichini o'zgartirish`);
    setView("requests");
  };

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
          <div className="wsp-skel" aria-busy="true" aria-label="Yuklanmoqda" />
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="wsp">
        <div className="wsp-wrap">
          <section className="wsp-panel wsp-gate">
            <h1>Ish maydoni</h1>
            <p>Ko&apos;rsatkichlarni ko&apos;rish uchun tizimga kiring.</p>
            <Link className="wsp-btn wsp-btn--pri" href="/login">
              Tizimga kirish
            </Link>
          </section>
        </div>
      </div>
    );
  }

  const tabs: { id: View; label: string; badge?: string }[] = [
    { id: "panel", label: "Panel" },
    { id: "reports", label: "Hisobotlar" },
    { id: "requests", label: "So'rovlar", badge: freshCount ? String(freshCount) : undefined },
    ...(developer ? [{ id: "queue" as View, label: "Dasturchi navbati", badge: openQueue ? String(openQueue) : undefined }] : []),
  ];

  return (
    <div className="wsp" data-bg={bg ? "" : undefined}>
      <div className="wsp-canvas" style={canvasStyle} aria-hidden="true" />
      <div className="wsp-wrap">
        <header className="wsp-head">
          <div>
            <p className="wsp-eyebrow">Ish maydoni</p>
            <h1>{SPACE_LABEL[space]}</h1>
            <p className="wsp-lead">{SPACE_LEAD[space]}</p>
          </div>
          {links.length > 0 && (
            <details className="wsp-shortcuts">
              <summary>Tez o‘tish</summary>
            <nav className="wsp-quick" aria-label="Tez o'tish">
              {links.map((l) => (
                <Link key={l.href} href={l.href} title={l.hint}>
                  {l.label}
                </Link>
              ))}
            </nav>
            </details>
          )}
        </header>

        <nav className="wsp-spaces" aria-label="Ish maydonlari">
          {spaces.map((s) => (
            <Link key={s} href={`/workspace/${s}`} aria-current={s === space ? "page" : undefined}>
              {SPACE_LABEL[s]}
            </Link>
          ))}
        </nav>

        <div className="wsp-views" role="group" aria-label="Bo'lim">
          {tabs.map((t) => (
            <button key={t.id} type="button" aria-pressed={view === t.id} onClick={() => setView(t.id)}>
              {t.label}
              {t.badge && (
                <span className="wsp-count">
                  {t.badge}
                  <span className="sr-only"> ta yangi</span>
                </span>
              )}
            </button>
          ))}
        </div>

        {res.error && (
          <div className="wsp-alert" role="alert">
            <span>{res.error}</span>
            <button type="button" className="wsp-btn" onClick={refresh}>
              Qayta urinish
            </button>
          </div>
        )}

        {(view === "panel" || view === "reports") && (
          <WsFilters key={JSON.stringify(filters)} applied={filters} loading={loading} onApply={setFilters} />
        )}

        <div aria-busy={loading || undefined} className="wsp-main">
          {!data && !res.error && <div className="wsp-skel" aria-label="Yuklanmoqda" />}

          {data && view === "panel" && (
            <>
              <div className="wsp-bar" role="toolbar" aria-label="Panel sozlamalari">
                {mode === "view" && (
                  <>
                    <p className="wsp-bar__t">{`Ko'rsatkichlar: ${widgets.length} ta`}</p>
                    <button type="button" className="wsp-btn wsp-btn--pri" onClick={startEdit}>
                      Panelni sozlash
                    </button>
                  </>
                )}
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

              <WsGrid
                widgets={widgets}
                metrics={metricMap}
                editing={editing}
                locale={locale}
                freshKeys={freshKeys}
                onOpen={(w) => setDetailId(w.id)}
                onChange={setWidgets}
              />
            </>
          )}

          {data && view === "reports" && (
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

          {data && view === "requests" && (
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

      {detailWidget && detailMetric && (
        <WsDetail
          key={detailWidget.id}
          metric={detailMetric}
          initial={detailWidget.detail}
          locale={locale}
          busy={busy}
          onClose={() => setDetailId(null)}
          onExport={(k) => void exportKeys([k])}
          onRequest={askAbout}
        />
      )}
    </div>
  );
}
