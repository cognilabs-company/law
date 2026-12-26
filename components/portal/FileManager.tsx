"use client";

// "File Manager" page for the lawyer/advocate portals — backed by the real
// workspace storage API (LEXGO_WORKSPACE_STORAGE_FRONTEND.md, 2026-09-20):
// GET /workspace/tree for folders+files+quota, PATCH for rename/star/archive,
// POST /workspace/files/upload, DELETE for both. Gated server-side to
// approved advokat/yurist/advokat_tashkiloti (403 for pending sellers and
// clients) — PortalShell already keeps a *pending* seller off this route,
// but the 403 is still handled here as a defensive fallback.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations, useLocale } from "next-intl";
import { shortDateTime } from "@/lib/date";
import { ApiError } from "@/lib/http";
import { preopenTab, showBlob, saveBlob, closeTab } from "@/lib/download";
import { useAiField } from "@/lib/ai/registry";
import { aiId } from "@/lib/ai/ids";
import { useAiReveal } from "@/lib/guide/targets";
import { fileParams, fileTypeMatches, type FileParams } from "@/lib/agent/params";
import { dropAgentQuery, useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters, useAgentSelection } from "@/lib/agent/selection";
import FilterBar from "@/components/filters/FilterBar";
import {
  getWorkspaceTree,
  createFolder,
  updateFolder,
  deleteFolder,
  uploadWorkspaceFile,
  updateFile,
  deleteFile,
  getWorkspaceFileBlob,
  type WorkspaceFolder,
  type WorkspaceFile,
} from "@/lib/services/backend";
import Modal from "@/components/admin/Modal";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import {
  IconFolder,
  IconFileText,
  IconImage,
  IconClock,
  IconStar,
  IconLock,
  IconGrid,
  IconList,
  IconUpload,
  IconChevronRight,
  IconMoreHorizontal,
  IconEdit,
  IconTrash,
  IconDownload,
  IconExternal,
  IconFolderPlus,
  IconClose,
  IconSparkle,
} from "@/components/icons";

type Filter = "all" | "recent" | "starred";

// What an agent navigation may carry (LexGo Agent web guide §F, files).
const AGENT_KEYS = ["folder", "case", "client", "file", "q", "type", "page", "range"] as const;
type View = "grid" | "list";

const FILTERS: Filter[] = ["all", "recent", "starred"];
const isFilter = (v: string): v is Filter => (FILTERS as string[]).includes(v);

const NARROW = "(max-width: 900px)";
function onNarrowChange(cb: () => void) {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
const narrowNow = () => window.matchMedia(NARROW).matches;
const narrowOnServer = () => false;

type FMItem = {
  id: string;
  type: "folder" | "file";
  name: string;
  parentId: string | null;
  starred: boolean;
  updatedAt: number;
  size?: number;
  ext?: string;
};

function toItem(f: WorkspaceFolder): FMItem {
  return { id: f.id, type: "folder", name: f.name, parentId: f.parentId ?? null, starred: f.starred, updatedAt: Date.parse(f.createdAt) || 0, size: f.size };
}
function toFileItem(f: WorkspaceFile): FMItem {
  return { id: f.id, type: "file", name: f.fileName, parentId: f.folderId ?? null, starred: f.starred, updatedAt: Date.parse(f.createdAt) || 0, size: f.size, ext: f.extension.replace(/^\./, "") };
}

function fmtSize(n?: number): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// Which folder colour a card wears. The grid draws every item as the same
// 3D folder (see .ffold in globals.css) — the type only decides the accent
// and the tag on the front flap, so a page of files still reads as one set.
type FMKind = "folder" | "pdf" | "doc" | "sheet" | "image" | "file";
function kindOf(item: FMItem): FMKind {
  if (item.type === "folder") return "folder";
  const e = (item.ext || "").toLowerCase();
  if (e === "pdf") return "pdf";
  if (/^(docx?|rtf|odt|txt)$/.test(e)) return "doc";
  if (/^(xlsx?|csv|ods)$/.test(e)) return "sheet";
  if (isImageExt(e)) return "image";
  return "file";
}

function isImageExt(ext?: string): boolean {
  return !!ext && /^(png|jpe?g|gif|webp|heic)$/i.test(ext);
}

const errStatus = (e: unknown) => (e instanceof ApiError ? e.status : 0);

export default function FileManager() {
  const t = useTranslations("portal.files");
  const tfb = useTranslations("filterBar");
  const ta = useTranslations("common.a11y");
  const tn = useTranslations("common.notify");
  const tag = useTranslations("agent");
  const locale = useLocale();
  const [status, setStatus] = useState<"loading" | "ready" | "forbidden" | "error">("loading");
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [quota, setQuota] = useState<{ usedBytes: number; quotaBytes: number; limitGb: number } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let alive = true;
    getWorkspaceTree()
      .then((tree) => {
        if (!alive) return;
        setFolders(tree.folders);
        setFiles(tree.files);
        setQuota(tree.quota);
        setStatus("ready");
      })
      .catch((e) => {
        if (!alive) return;
        setLoadErr(e);
        setStatus(errStatus(e) === 403 ? "forbidden" : "error");
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<View>("list");
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renameItem, setRenameItem] = useState<FMItem | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  // From an agent navigation: a file type filter (with its chip), and the
  // page / passage the agent pointed to inside one file.
  const [typeFilter, setTypeFilter] = useState("");
  const [pending, setPending] = useState<FileParams | null>(null);
  const [docHint, setDocHint] = useState<{ file: string; page: number | null; range: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenuFor(null);
    }
    document.addEventListener("click", onDocClick);
    return () => document.removeEventListener("click", onDocClick);
  }, []);

  const items = useMemo<FMItem[]>(() => [...folders.map(toItem), ...files.map(toFileItem)], [folders, files]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const childCount = (folderId: string) => items.filter((i) => i.parentId === folderId).length;

  const crumbs = useMemo(() => {
    const chain: FMItem[] = [];
    let cur = currentFolderId ? byId.get(currentFolderId) : undefined;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  }, [currentFolderId, byId]);

  const baseList = useMemo(() => {
    if (filter === "recent") return [...items].filter((i) => i.type === "file").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10);
    if (filter === "starred") return items.filter((i) => i.starred);
    return items.filter((i) => i.parentId === currentFolderId);
  }, [items, filter, currentFolderId]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = baseList.filter((i) => (!q || i.name.toLowerCase().includes(q)) && (!typeFilter || (i.type === "file" && fileTypeMatches(i.ext ?? "", typeFilter))));
    return [...list].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));
  }, [baseList, search, typeFilter]);

  const usedPct = quota && quota.quotaBytes ? Math.min(100, (quota.usedBytes / quota.quotaBytes) * 100) : 0;

  function openFolder(id: string) {
    setFilter("all");
    setCurrentFolderId(id);
    setSearch("");
    setMenuFor(null);
  }
  function goToCrumb(id: string | null) {
    setFilter("all");
    setCurrentFolderId(id);
    setMenuFor(null);
  }
  function selectFilter(f: Filter) {
    setFilter(f);
    setSearch("");
    setMenuFor(null);
  }

  // ?folder=&client=&file=&q=&type=&page=&range= from the agent: kept until
  // the tree is here, then applied once.
  useAgentQuery(AGENT_KEYS, (sp) => setPending(fileParams(sp)));
  useEffect(() => {
    if (!pending || status !== "ready") return;
    const p = pending;
    const file = p.file ? files.find((f) => f.id === p.file) : undefined;
    const folder =
      (p.folder && folders.some((f) => f.id === p.folder) ? p.folder : "") ||
      (p.client ? (folders.find((f) => f.clientId === p.client)?.id ?? "") : "") ||
      (file?.folderId ?? "");
    /* eslint-disable react-hooks/set-state-in-effect -- applied once per agent link */
    setPending(null);
    setFilter("all");
    setMenuFor(null);
    if (folder || p.folder || p.client || p.file) setCurrentFolderId(folder || null);
    setSearch(p.q);
    setTypeFilter(p.type);
    setDocHint(p.file && (p.page || p.range) ? { file: p.file, page: p.page, range: Boolean(p.range) } : null);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [pending, status, files, folders]);
  // The agent wants a file or folder that is not on screen: open where it is.
  useAiReveal(/^advocate\.files\.(item|folder)\./, (id) => {
    const parts = id.split(".");
    const target = byId.get(parts.slice(3).join("."));
    if (!target) return;
    setFilter("all");
    setSearch("");
    setTypeFilter("");
    setCurrentFolderId(target.parentId);
  });
  useAgentSelection("folder", currentFolderId);
  useAgentFilters({ folder: currentFolderId, q: search.trim(), type: typeFilter, section: filter === "all" ? "" : filter });
  const clearType = () => {
    setTypeFilter("");
    dropAgentQuery(["type"]);
  };

  const narrow = useSyncExternalStore(onNarrowChange, narrowNow, narrowOnServer);
  useAiField("advocate.files.search.input", { get: () => search, set: setSearch, sensitive: true });
  useAiField("advocate.files.filters.section", {
    get: () => filter,
    set: (v) => {
      if (isFilter(v)) selectFilter(v);
    },
  });

  async function toggleStar(item: FMItem) {
    setMenuFor(null);
    const nid = `fm-star:${item.id}`;
    try {
      if (item.type === "folder") await updateFolder(item.id, { starred: !item.starred });
      else await updateFile(item.id, { starred: !item.starred });
      notify.dismiss(nid);
      reload();
    } catch (e) {
      notify.error(t("starFailed"), { id: nid, error: e, action: { label: tn("retry"), onClick: () => void toggleStar(item) } });
    }
  }

  async function removeItem(item: FMItem) {
    setMenuFor(null);
    const nid = `fm-delete:${item.id}`;
    await confirmDialog({
      tone: "danger",
      title: t("deleteConfirm", { name: item.name }),
      confirmLabel: t("menuDelete"),
      busyLabel: t("deleting"),
      onConfirm: async () => {
        try {
          if (item.type === "folder") await deleteFolder(item.id);
          else await deleteFile(item.id);
        } catch (e) {
          notify.error(t("deleteFailed"), { id: nid, error: e });
          return false;
        }
        notify.success(t("deleted"), { id: nid, body: item.name });
        reload();
        return true;
      },
    });
  }

  function startRename(item: FMItem) {
    setRenameItem(item);
    setRenameValue(item.name);
    setMenuFor(null);
  }
  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renameItem || !renameValue.trim() || busy) return;
    setBusy(true);
    try {
      if (renameItem.type === "folder") await updateFolder(renameItem.id, { name: renameValue.trim() });
      else await updateFile(renameItem.id, { file_name: renameValue.trim() });
      notify.dismiss("fm-rename");
      setRenameItem(null);
      reload();
    } catch (e) {
      notify.error(t("renameFailed"), { id: "fm-rename", error: e });
    } finally {
      setBusy(false);
    }
  }

  async function submitNewFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim() || busy) return;
    setBusy(true);
    try {
      await createFolder({ name: newFolderName.trim(), parent_id: currentFolderId ?? undefined });
      notify.dismiss("fm-folder");
      setNewFolderName("");
      setNewFolderOpen(false);
      setFilter("all");
      reload();
    } catch (e) {
      notify.error(t("folderFailed"), { id: "fm-folder", error: e });
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(list: FileList | File[] | null) {
    if (!list || !list.length || busy) return;
    setBusy(true);
    const failed: File[] = [];
    let overQuota = false;
    let lastErr: unknown;
    for (const file of Array.from(list)) {
      try {
        await uploadWorkspaceFile(file, { folderId: currentFolderId ?? undefined });
      } catch (e) {
        failed.push(file);
        lastErr = e;
        if (errStatus(e) === 413) overQuota = true;
      }
    }
    if (!failed.length) notify.dismiss("fm-upload");
    else if (overQuota) notify.error(t("uploadError", { n: failed.length }), { id: "fm-upload", body: t("quotaExceeded") });
    else notify.error(t("uploadError", { n: failed.length }), { id: "fm-upload", error: lastErr, action: { label: tn("retry"), onClick: () => void onUpload(failed) } });
    setFilter("all");
    if (fileInputRef.current) fileInputRef.current.value = "";
    setBusy(false);
    reload();
  }

  // Clicking a file opens/previews it; downloading is its own separate
  // action (menu). Both fetch the same bytes through the authed proxy — a
  // plain navigation to the file's URL always forces a download server-side,
  // regardless of which of these two the frontend meant.
  async function openFile(item: FMItem) {
    setMenuFor(null);
    const win = preopenTab();
    const nid = `fm-file:${item.id}`;
    try {
      const blob = await getWorkspaceFileBlob(item.id);
      // Opened from the agent's pointer: a PDF starts at that page.
      const page = docHint?.file === item.id && docHint.page && (item.ext ?? "").toLowerCase() === "pdf" ? `#page=${docHint.page}` : "";
      showBlob(blob, item.name, win, page);
      notify.dismiss(nid);
    } catch (e) {
      closeTab(win);
      notify.error(t("openFailed"), { id: nid, error: e, action: { label: tn("retry"), onClick: () => void openFile(item) } });
    }
  }
  async function downloadFile(item: FMItem) {
    setMenuFor(null);
    const nid = `fm-file:${item.id}`;
    try {
      const blob = await getWorkspaceFileBlob(item.id);
      saveBlob(blob, item.name);
      notify.dismiss(nid);
    } catch (e) {
      notify.error(t("downloadFailed"), { id: nid, error: e, action: { label: tn("retry"), onClick: () => void downloadFile(item) } });
    }
  }

  function iconFor(item: FMItem) {
    if (item.type === "folder") return <IconFolder />;
    if (isImageExt(item.ext)) return <IconImage />;
    return <IconFileText />;
  }

  const emptyText = filter === "recent" ? t("recentEmpty") : filter === "starred" ? t("starredEmpty") : t("emptyText");

  if (status === "loading") {
    return (
      <div className="fmgr-page">
        <div className="fmgr-page__head">
          <h2>{t("title")}</h2>
          <p>{t("subtitle")}</p>
        </div>
        <Skeleton rows={4} />
      </div>
    );
  }

  if (status === "forbidden") {
    return (
      <div className="fmgr-page">
        <div className="fmgr-page__head">
          <h2>{t("title")}</h2>
          <p>{t("subtitle")}</p>
        </div>
        <div className="fmgr__empty">
          <IconLock />
          <b>{t("forbiddenTitle")}</b>
          <span>{t("forbiddenText")}</span>
        </div>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="fmgr-page">
        <div className="fmgr-page__head">
          <h2>{t("title")}</h2>
          <p>{t("subtitle")}</p>
        </div>
        <div className="ppanel">
          <ErrorState
            title={t("loadError")}
            error={loadErr}
            onRetry={() => {
              setStatus("loading");
              reload();
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="fmgr-page" ref={rootRef}>
      <div className="fmgr-page__head">
        <h2>{t("title")}</h2>
        <p>{t("subtitle")}</p>
      </div>

      <div className="fmgr">
        <aside className="fmgr__side">
          <nav className="fmgr__nav" data-ai-target="files:sections">
            <button type="button" className={`fmgr__navbtn${filter === "all" ? " on" : ""}`} onClick={() => selectFilter("all")}>
              <IconFolder />
              {t("navAll")}
            </button>
            <button type="button" className={`fmgr__navbtn${filter === "recent" ? " on" : ""}`} onClick={() => selectFilter("recent")}>
              <IconClock />
              {t("navRecent")}
            </button>
            <button type="button" className={`fmgr__navbtn${filter === "starred" ? " on" : ""}`} onClick={() => selectFilter("starred")}>
              <IconStar />
              {t("navStarred")}
            </button>
          </nav>
          {quota ? (
            <div className="fmgr__storage" data-ai-target="files:storage">
              <span className="fmgr__storage-l">{t("storageLabel")}</span>
              <div className="fmgr__storage-bar">
                <div className="fmgr__storage-fill" style={{ width: `${usedPct}%` }} />
              </div>
              <span className="fmgr__storage-t">{t("storageUsed", { used: fmtSize(quota.usedBytes) || "0 B", total: `${quota.limitGb} GB` })}</span>
            </div>
          ) : null}
        </aside>

        <div className="fmgr__main">
          <div className="fmgr__toolbar">
            <FilterBar
              className="fmgr__filters"
              fields={
                narrow
                  ? [
                      {
                        key: "section",
                        label: t("sectionLabel"),
                        icon: IconFolder,
                        value: filter,
                        empty: "all",
                        onChange: (v) => {
                          if (isFilter(v)) selectFilter(v);
                        },
                        options: [
                          { value: "all", label: t("navAll") },
                          { value: "recent", label: t("navRecent") },
                          { value: "starred", label: t("navStarred") },
                        ],
                        aiId: "advocate.files.filters.section",
                        aiTarget: "files:sections",
                      },
                    ]
                  : []
              }
              search={{ value: search, onChange: setSearch, placeholder: t("searchPh"), aiId: "advocate.files.search.input", aiTarget: "files:search", aiLabel: t("searchPh") }}
              aiId="advocate.files.filters"
              aiLabel={tfb("title")}
            />
            <div className="fmgr__viewtoggle" role="group">
              <button type="button" className={`fmgr__viewbtn${view === "grid" ? " on" : ""}`} aria-label={t("gridView")} title={t("gridView")} onClick={() => setView("grid")}>
                <IconGrid />
              </button>
              <button type="button" className={`fmgr__viewbtn${view === "list" ? " on" : ""}`} aria-label={t("listView")} title={t("listView")} onClick={() => setView("list")}>
                <IconList />
              </button>
            </div>
            <button type="button" className="fmgr__btn" onClick={() => setNewFolderOpen(true)} disabled={busy} data-ai-target="button:new-folder">
              <IconFolderPlus />
              {t("newFolder")}
            </button>
            <button type="button" className="fmgr__btn fmgr__btn--upload" onClick={() => fileInputRef.current?.click()} disabled={busy} data-ai-target="button:upload-file">
              <IconUpload />
              {busy ? t("uploading") : t("upload")}
            </button>
            <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => void onUpload(e.target.files)} />
          </div>

          {filter === "all" ? (
            <div className="fmgr__crumbs">
              <button type="button" className="fmgr__crumb" onClick={() => goToCrumb(null)}>
                {t("breadcrumbRoot")}
              </button>
              {crumbs.map((c) => (
                <span key={c.id} className="fmgr__crumb-w">
                  <IconChevronRight />
                  <button type="button" className="fmgr__crumb" onClick={() => goToCrumb(c.id)}>
                    {c.name}
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <div className="fmgr__crumbs">
              <span className="fmgr__crumb fmgr__crumb--static">{filter === "recent" ? t("navRecent") : t("navStarred")}</span>
            </div>
          )}

          {typeFilter || docHint ? (
            <div className="agt-chips" role="group" aria-label={tag("filter.label")}>
              {typeFilter ? (
                <span className="agt-chip" data-ai-id="advocate.files.filters.type">
                  <IconFileText aria-hidden="true" />
                  <span>{tag("filter.type", { type: typeFilter.toUpperCase() })}</span>
                  <button type="button" onClick={clearType} aria-label={tag("filter.clear")} title={tag("filter.clear")}>
                    <IconClose aria-hidden="true" />
                  </button>
                </span>
              ) : null}
              {docHint ? (
                <span className="agt-chip" data-ai-id="advocate.files.agent-pointer">
                  <IconSparkle aria-hidden="true" />
                  <span>
                    {byId.get(docHint.file)?.name ? `${byId.get(docHint.file)?.name}: ` : ""}
                    {docHint.page ? tag("doc.at", { page: docHint.page }) : tag("doc.range")}
                  </span>
                  <button type="button" onClick={() => setDocHint(null)} aria-label={tag("filter.clear")} title={tag("filter.clear")}>
                    <IconClose aria-hidden="true" />
                  </button>
                </span>
              ) : null}
            </div>
          ) : null}

          {!visible.length ? (
            <div className="fmgr__empty" data-ai-target="files:list">
              <IconFolder />
              <b>{t("emptyTitle")}</b>
              <span>{emptyText}</span>
            </div>
          ) : view === "grid" ? (
            <div className="fmgr__grid" data-ai-target="files:list" data-ai-label={t("title")}>
              {visible.map((item) => {
                const kind = kindOf(item);
                return (
                  <div key={item.id} className={`ffcard ffcard--${kind}`} data-ai-id={aiId(item.type === "folder" ? "advocate.files.folder" : "advocate.files.item", item.id)} data-ai-type="card" data-ai-label={item.name}>
                    {/* One hit area for the whole folder: a single click opens
                        it, which is what people try first — the old card only
                        responded to a double click on the tile itself. */}
                    <button
                      type="button"
                      className="ffcard__hit"
                      onClick={() => (item.type === "folder" ? openFolder(item.id) : void openFile(item))}
                      aria-label={item.name}
                    >
                      <span className="ffold" aria-hidden>
                        <span className="ffold__back" />
                        <span className="ffold__s ffold__s--3" />
                        <span className="ffold__s ffold__s--2" />
                        <span className="ffold__s ffold__s--1" />
                        <span className="ffold__front">
                          <span className="ffold__tag">
                            {iconFor(item)}
                            {item.type === "folder" ? null : <i>{(item.ext || "").toUpperCase().slice(0, 4)}</i>}
                          </span>
                        </span>
                      </span>
                    </button>

                    {item.starred ? (
                      <span className="ffcard__star" aria-label={t("navStarred")}>
                        <IconStar />
                      </span>
                    ) : null}
                    <button type="button" className="ffcard__more" aria-label={ta("menu")} onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === item.id ? null : item.id); }}>
                      <IconMoreHorizontal />
                    </button>
                    {menuFor === item.id ? <ItemMenu item={item} t={t} onOpen={openFolder} onOpenFile={openFile} onRename={startRename} onStar={toggleStar} onDelete={removeItem} onDownload={downloadFile} /> : null}

                    <b className="ffcard__name" title={item.name}>{item.name}</b>
                    <small className="ffcard__meta">
                      {item.type === "folder" ? t("items", { n: childCount(item.id) }) : fmtSize(item.size)}
                    </small>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="fmgr__list" data-ai-target="files:list" data-ai-label={t("title")}>
              {visible.map((item) => (
                <div key={item.id} className="fmgr__lrow" onDoubleClick={() => item.type === "folder" && openFolder(item.id)} data-ai-id={aiId(item.type === "folder" ? "advocate.files.folder" : "advocate.files.item", item.id)} data-ai-type="list_item" data-ai-label={item.name}>
                  <span className={`fmgr__ic fmgr__ic--${item.type === "folder" ? "folder" : "file"} fmgr__ic--sm`}>
                    {iconFor(item)}
                    {item.starred ? (
                      <span className="fmgr__star">
                        <IconStar />
                      </span>
                    ) : null}
                  </span>
                  <button type="button" className="fmgr__lrow-name" onClick={() => (item.type === "folder" ? openFolder(item.id) : void openFile(item))}>
                    {item.name}
                  </button>
                  <span className="fmgr__lrow-meta">{item.type === "folder" ? t("items", { n: childCount(item.id) }) : fmtSize(item.size)}</span>
                  <span className="fmgr__lrow-meta">{item.updatedAt ? shortDateTime(new Date(item.updatedAt).toISOString(), locale) : ""}</span>
                  <span className="fmgr__lrow-menu">
                    <button type="button" className="fmgr__more" aria-label={ta("menu")} onClick={(e) => { e.stopPropagation(); setMenuFor(menuFor === item.id ? null : item.id); }}>
                      <IconMoreHorizontal />
                    </button>
                    {menuFor === item.id ? <ItemMenu item={item} t={t} onOpen={openFolder} onOpenFile={openFile} onRename={startRename} onStar={toggleStar} onDelete={removeItem} onDownload={downloadFile} /> : null}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal open={newFolderOpen} onClose={() => setNewFolderOpen(false)} title={t("newFolderTitle")}>
        <form className="cform" style={{ maxWidth: "none" }} onSubmit={submitNewFolder}>
          <div>
            <label>{t("newFolderPh")}</label>
            <input value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder={t("newFolderPh")} autoFocus />
          </div>
          <button className="btn btn--pri btn--full" type="submit" disabled={busy || !newFolderName.trim()}>
            {busy ? t("saving") : t("create")}
          </button>
        </form>
      </Modal>

      <Modal open={!!renameItem} onClose={() => setRenameItem(null)} title={t("renameTitle")}>
        <form className="cform" style={{ maxWidth: "none" }} onSubmit={submitRename}>
          <div>
            <label>{t("renameTitle")}</label>
            <input value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus />
          </div>
          <button className="btn btn--pri btn--full" type="submit" disabled={busy || !renameValue.trim()}>
            {busy ? t("saving") : t("save")}
          </button>
        </form>
      </Modal>
    </div>
  );
}

function ItemMenu({
  item,
  t,
  onOpen,
  onOpenFile,
  onRename,
  onStar,
  onDelete,
  onDownload,
}: {
  item: FMItem;
  t: ReturnType<typeof useTranslations>;
  onOpen: (id: string) => void;
  onOpenFile: (item: FMItem) => void;
  onRename: (item: FMItem) => void;
  onStar: (item: FMItem) => void;
  onDelete: (item: FMItem) => void;
  onDownload: (item: FMItem) => void;
}) {
  return (
    <div className="fmgr__menu" onClick={(e) => e.stopPropagation()}>
      {item.type === "folder" ? (
        <button type="button" onClick={() => onOpen(item.id)}>
          <IconFolder />
          {t("menuOpen")}
        </button>
      ) : (
        <>
          <button type="button" onClick={() => void onOpenFile(item)}>
            <IconExternal />
            {t("menuOpen")}
          </button>
          <button type="button" onClick={() => void onDownload(item)}>
            <IconDownload />
            {t("menuDownload")}
          </button>
        </>
      )}
      <button type="button" onClick={() => onRename(item)}>
        <IconEdit />
        {t("menuRename")}
      </button>
      <button type="button" onClick={() => void onStar(item)}>
        <IconStar />
        {item.starred ? t("menuUnstar") : t("menuStar")}
      </button>
      <button type="button" className="fmgr__menu-danger" onClick={() => void onDelete(item)}>
        <IconTrash />
        {t("menuDelete")}
      </button>
    </div>
  );
}
