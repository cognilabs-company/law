"use client";

import { useMemo, useState } from "react";
import AdminTabs from "@/components/admin/AdminTabs";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { listEditorTemplates, type TemplateRow } from "@/lib/services/templateEditor";
import { updateDocumentTemplate, deleteDocumentTemplate } from "@/lib/services/admin";
import { useResource } from "@/lib/useResource";
import { fmtUzs } from "@/lib/money";
import { notify } from "@/lib/toast";
import { isForbidden } from "@/lib/http";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { useReload } from "@/components/admin/AdminBits";
import "@/components/admin/adminQueue.css";
import Modal from "@/components/admin/Modal";
import TemplateImport from "@/components/admin/TemplateImport";
import CreateDraftModal from "@/components/admin/templateEditor/CreateDraftModal";
import FilterBar from "@/components/filters/FilterBar";
import { IconDocLines, IconPlus, IconSearch, IconEdit, IconTrash, IconUpload, IconPower, IconFileText } from "@/components/icons";
import { aiId } from "@/lib/ai/ids";
import { useAiField, useAiModal } from "@/lib/ai/registry";

import { humanText } from "@/lib/humanText";
const som = (n?: number) => (n ? fmtUzs(n) : "—");
type Seg = "all" | "active" | "draft" | "inactive";
const SEGS: Seg[] = ["all", "active", "draft", "inactive"];
const segOf = (d: TemplateRow): Seg => (d.status === "draft" ? "draft" : d.isActive ? "active" : "inactive");

export default function AdminTemplates() {
  const t = useTranslations("admin");
  const te = useTranslations("admin.templateEditor");
  const router = useRouter();
  const [key, reload] = useReload();
  const tpls = useResource(() => listEditorTemplates(), [key]);
  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [del, setDel] = useState<TemplateRow | null>(null);
  const [q, setQ] = useState("");
  // Owner's PDF 2026-11-27 (S8): a status strip and a category filter beside
  // the search, so a long catalogue is worked in slices.
  const [seg, setSeg] = useState<Seg>("all");
  const [cat, setCat] = useState("");
  const [delBusy, setDelBusy] = useState(false);
  const [toggling, setToggling] = useState("");
  // The page itself needs templates.manage (AdminShell). A 403 on a write
  // still means this account may not change templates now: every write
  // leaves the screen (the toast says why) instead of being offered again.
  const [denied, setDenied] = useState(false);
  const deny = () => {
    setDenied(true);
    setOpen(false);
    setImportOpen(false);
    setDel(null);
  };

  const found = useMemo(() => {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return tpls.data.filter((d) => {
      if (cat && d.category !== cat) return false;
      if (!terms.length) return true;
      const hay = [d.name, d.category, d.slug, d.language, d.sourceFileName].join(" ").toLowerCase();
      return terms.every((w) => hay.includes(w));
    });
  }, [q, cat, tpls.data]);
  const list = useMemo(() => (seg === "all" ? found : found.filter((d) => segOf(d) === seg)), [found, seg]);
  const stats = useMemo(() => {
    const by: Record<Seg, number> = { all: tpls.data.length, active: 0, draft: 0, inactive: 0 };
    const cats = new Map<string, number>();
    const langs = new Map<string, number>();
    let noFile = 0;
    for (const d of tpls.data) {
      by[segOf(d)] += 1;
      if (!d.hasSourceFile) noFile += 1;
      cats.set(d.category || "other", (cats.get(d.category || "other") ?? 0) + 1);
      if (d.language) langs.set(d.language, (langs.get(d.language) ?? 0) + 1);
    }
    return { by, noFile, cats: [...cats.entries()].sort((a, b) => b[1] - a[1]), langs: [...langs.entries()].sort((a, b) => b[1] - a[1]) };
  }, [tpls.data]);
  const segCount = (x: Seg) => (x === "all" ? found.length : found.filter((d) => segOf(d) === x).length);
  const catName = (c: string) => (t.has(`templates.import.cats.${c}`) ? t(`templates.import.cats.${c}`) : humanText(c));
  const langName = (l: string) => (t.has(`templates.import.langs.${l}`) ? t(`templates.import.langs.${l}`) : humanText(l));
  const loading = tpls.status === "loading";
  useAiField("admin.templates.search.input", { get: () => q, set: setQ });
  useAiModal("admin.templates.create-modal", () => {
    if (!denied) setOpen(true);
  });

  const editorHref = (id: string) => `/admin/document-templates/${encodeURIComponent(id)}/editor`;

  async function confirmDelete() {
    if (!del || delBusy) return;
    setDelBusy(true);
    try {
      await deleteDocumentTemplate(del.id);
      setDel(null);
      reload();
      notify.success(t("form.deleted"), { id: `tpl-del-${del.id}`, body: del.name });
    } catch (e) {
      notify.error(t("form.deleteError"), { id: `tpl-del-${del.id}`, error: e });
      if (isForbidden(e)) deny();
    } finally {
      setDelBusy(false);
    }
  }

  async function toggleActive(d: TemplateRow) {
    if (toggling) return;
    setToggling(d.id);
    try {
      await updateDocumentTemplate(d.id, { is_active: !d.isActive });
      tpls.setData((cur) => cur.map((x) => (x.id === d.id ? { ...x, isActive: !d.isActive, status: !d.isActive ? "active" : "inactive" } : x)));
      notify.success(!d.isActive ? te("list.activated") : te("list.deactivated"), { id: `tpl-act-${d.id}`, body: d.name });
      void tpls.refresh();
    } catch (e) {
      notify.error(t("form.updateError"), { id: `tpl-act-${d.id}`, error: e });
      if (isForbidden(e)) deny();
    } finally {
      setToggling("");
    }
  }

  const statusTag = (d: TemplateRow) => {
    const st = d.status || (d.isActive ? "active" : "inactive");
    return { label: te.has(`status.${st}`) ? te(`status.${st}`) : humanText(st, "status"), tone: st === "active" ? "ok" : st === "draft" ? "warn" : "muted" };
  };

  return (
    <>
      <AdminTabs set="documents" />
      <div className="adm-kpis" data-ai-target="templates:stats" data-ai-id="admin.templates.stats" data-ai-type="section" data-ai-label={t("templates.listTitle")}>
        <div className="adm-kpi adm-kpi--pri"><span>{t("templates.kpi.total")}</span><b className="sx-num">{loading ? "…" : tpls.status === "error" ? "—" : stats.by.all}</b></div>
        <div className="adm-kpi"><span>{te("status.active")}</span><b className="sx-num">{loading ? "…" : tpls.status === "error" ? "—" : stats.by.active}</b></div>
        <div className="adm-kpi"><span>{te("status.draft")}</span><b className="sx-num">{loading ? "…" : tpls.status === "error" ? "—" : stats.by.draft}</b></div>
        <div className={`adm-kpi${stats.noFile ? " adm-kpi--warn" : ""}`}><span>{t("templates.kpi.noFile")}</span><b className="sx-num">{loading ? "…" : tpls.status === "error" ? "—" : stats.noFile}</b></div>
      </div>
      <div className="adm-split">
    <div className="ppanel adm-split__main">
      <div className="ppanel__h">
        <b>{t("templates.listTitle")}</b>
        <span className="ahdr">
          {denied ? null : (
            <>
              <button className="btn btn--soft btn--sm" type="button" onClick={() => setImportOpen(true)} data-ai-target="button:import-templates" data-ai-id="admin.templates.import">
                <IconUpload />
                {t("templates.import.cta")}
              </button>
              <button className="btn btn--pri btn--sm" type="button" onClick={() => setOpen(true)} data-ai-target="button:new-template" data-ai-id="admin.templates.create">
                <IconPlus />
                {te("list.newWord")}
              </button>
            </>
          )}
        </span>
      </div>

      <div className="aq-bar">
        <div className="aq-seg" role="tablist" aria-label={t("templates.kpi.filter")} data-ai-target="templates:status-tabs">
          {SEGS.map((x) => (
            <button key={x} type="button" role="tab" aria-selected={seg === x} className={seg === x ? "is-on" : undefined} onClick={() => setSeg(x)}>
              {x === "all" ? t("templates.kpi.all") : te(`status.${x}`)}
              <small className="sx-num">{loading ? "" : segCount(x)}</small>
            </button>
          ))}
        </div>
      </div>
      <FilterBar
        className="tplf"
        fields={[]}
        search={{ value: q, onChange: setQ, placeholder: t("templates.searchPh"), label: t("templates.search"), aiId: "admin.templates.search.input", aiTarget: "templates:search" }}
        count={tpls.status === "ready" ? list.length : undefined}
      />

      {loading ? (
        <Skeleton rows={3} />
      ) : tpls.status === "error" ? (
        <ErrorState error={tpls.error} onRetry={reload} />
      ) : !tpls.data.length ? (
        <EmptyState icon={<IconDocLines />} title={t("templates.empty")} />
      ) : !list.length ? (
        <EmptyState icon={<IconSearch />} title={t("templates.noResults")} />
      ) : (
        <ul className="aq-list" data-ai-target="templates:list" data-ai-id="admin.templates.list" data-ai-type="list" data-ai-label={t("templates.listTitle")}>
          {list.map((d) => {
            const draft = d.status === "draft";
            const tag = statusTag(d);
            return (
              <li
                key={d.id}
                className="aq-row aq-row--tpl"
                data-st={segOf(d)}
                data-ai-id={aiId("admin.templates.item", d.id)}
                data-ai-type="list_item"
                data-ai-entity-type="document_template"
                data-ai-entity-id={d.id}
                data-ai-entity-slug={d.slug || undefined}
                data-ai-label={d.name || d.slug}
              >
                <span className="aq-row__av aq-row__av--doc" aria-hidden="true"><IconFileText /></span>
                <div className="aq-row__m">
                  <div className="aq-row__top">
                    <Link className="aq-row__name" href={editorHref(d.id)}>{d.name || d.slug}</Link>
                    <span className={`atag atag--${tag.tone}`}>{tag.label}</span>
                  </div>
                  <div className="aq-row__meta">
                    {[d.category ? catName(d.category) : "", d.language ? langName(d.language) : "", te("list.counts", { s: d.sectionsCount, f: d.fieldsCount }), d.revision ? te("list.revision", { n: d.revision }) : ""]
                      .filter(Boolean)
                      .map((x, i) => <span key={i}>{x}</span>)}
                  </div>
                  <div className="aq-row__meta">
                    <span className={d.hasSourceFile ? "aq-file" : "aq-file aq-file--none"}>{d.hasSourceFile ? (d.sourceFileName ? te("list.sourceNamed", { name: d.sourceFileName }) : te("list.source")) : te("list.noSource")}</span>
                    {d.slug ? <span className="aq-slug">{d.slug}</span> : null}
                  </div>
                </div>
                <div className="aq-row__acts">
                  <b className="aq-row__price sx-num">{d.price ? som(d.price) : t("templates.kpi.free")}</b>
                  <Link className="aitem__act" href={editorHref(d.id)} aria-label={te("list.edit")} title={te("list.edit")} data-ai-id={aiId("admin.templates.item", d.id, "edit")}>
                    <IconEdit />
                  </Link>
                  {draft || denied ? null : (
                    <button
                      className="aitem__act"
                      type="button"
                      aria-label={d.isActive ? te("list.deactivate") : te("list.activate")}
                      title={d.isActive ? te("list.deactivate") : te("list.activate")}
                      aria-pressed={d.isActive}
                      disabled={toggling === d.id}
                      onClick={() => void toggleActive(d)}
                    >
                      <IconPower />
                    </button>
                  )}
                  {denied ? null : (
                    <button className="aitem__act aitem__act--danger" type="button" aria-label={t("form.delete")} title={t("form.delete")} onClick={() => setDel(d)}>
                      <IconTrash />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <TemplateImport open={importOpen && !denied} onClose={() => setImportOpen(false)} onDone={reload} onForbidden={deny} />

      <CreateDraftModal
        contractFrom={tpls.data[0]?.id ?? ""}
        open={open && !denied}
        onClose={() => setOpen(false)}
        onForbidden={deny}
        onCreated={(s) => {
          setOpen(false);
          reload();
          router.push(editorHref(s.templateId));
        }}
      />

      <Modal open={del !== null} onClose={() => setDel(null)} title={t("form.deleteConfirm")}>
        {del ? (
          <div className="cform" style={{ maxWidth: "none" }} data-ai-id="admin.templates.delete-modal" data-ai-type="modal" data-ai-label={t("form.deleteConfirm")}>
            <p style={{ margin: 0 }}>
              <b>{del.name}</b>
            </p>
            <p className="advmuted" style={{ margin: 0 }}>{t("form.deleteConfirmText")}</p>
            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn btn--ghost" type="button" onClick={() => setDel(null)}>
                {t("form.cancel")}
              </button>
              <button className="btn btn--danger" type="button" onClick={confirmDelete} disabled={delBusy}>
                {delBusy ? t("form.saving") : t("form.delete")}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
        {stats.cats.length ? <aside className="adm-split__side aq-side">
          <div className="ppanel">
            <div className="ppanel__h"><b>{t("templates.kpi.cats")}</b>{cat ? <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCat("")}>{t("templates.kpi.allCats")}</button> : null}</div>
            <ul className="aq-pick">
              {stats.cats.map(([c, n]) => (
                <li key={c}>
                  <button type="button" aria-pressed={cat === c} onClick={() => setCat(cat === c ? "" : c)}>
                    <span>{catName(c)}</span>
                    <b className="sx-num">{n}</b>
                    <i aria-hidden="true"><em style={{ width: `${Math.round((n / Math.max(1, stats.cats[0]?.[1] ?? 1)) * 100)}%` }} /></i>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {stats.langs.length ? (
            <div className="ppanel">
              <div className="ppanel__h"><b>{t("templates.language")}</b></div>
              <ul className="adm-plain aq-plain2">
                {stats.langs.map(([l, n]) => (
                  <li key={l}><span>{langName(l)}</span><b className="sx-num">{n}</b></li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside> : null}
      </div>
    </>
  );
}
