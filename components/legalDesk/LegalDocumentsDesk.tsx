"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { ArrowLeft, Plus, Upload } from "lucide-react";
import DeskFrame from "@/components/deskFrame/DeskFrame";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { errDetail, isAborted, isConflict, isForbidden } from "@/lib/http";
import { toast } from "@/lib/toast";
import ConfirmDialog, { type Ask } from "./ConfirmDialog";
import HistoryPanel, { fmtDate } from "./HistoryPanel";
import { copyFor } from "./copy";
import {
  KINDS,
  STATUSES,
  createDocument,
  fetchDocumentRights,
  foldText,
  listDocuments,
  updateDocument,
  type Kind,
  type LegalDoc,
  type Status,
  type Version,
} from "./model";
import { MAX_IMPORT_BYTES, copyText, downloadText, isTextFile, printText } from "./textTools";
import "./legalDesk.css";

type Draft = { title: string; body: string; kind: Kind };
type Tab = "text" | "history";
type Conflict = { server: LegalDoc; status: Status; title: string; body: string };

const EMPTY: Draft = { title: "", body: "", kind: "offer" };

const countWords = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const snippetOf = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 120);

export default function LegalDocumentsDesk() {
  const { session } = useAuth();
  return <LegalSession key={session?.id || "signed-out"} />;
}

function LegalSession() {
  const locale = useLocale();
  const t = copyFor(locale);
  const { session, ready } = useAuth();
  const signedIn = Boolean(session);

  const [docs, setDocs] = useState<LegalDoc[]>([]);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [failure, setFailure] = useState<"load" | "forbidden">("load");
  const [attempt, setAttempt] = useState(0);
  const [canEdit, setCanEdit] = useState(false);
  const [canPublish, setCanPublish] = useState(false);

  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [syncKey, setSyncKey] = useState("");
  const [tab, setTab] = useState<Tab>("text");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [cmpFrom, setCmpFrom] = useState<string | null>(null);
  const [cmpTo, setCmpTo] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);

  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<Kind | "all">("all");
  const [statusFilter, setStatusFilter] = useState<Status | "all">("all");

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!ready || !signedIn) return;
    const ctl = new AbortController();
    listDocuments(ctl.signal).then(
      (list) => {
        if (ctl.signal.aborted) return;
        setDocs(list);
        setPhase("ready");
      },
      (e: unknown) => {
        if (ctl.signal.aborted || isAborted(e)) return;
        setFailure(isForbidden(e) ? "forbidden" : "load");
        setPhase("error");
      },
    );
    fetchDocumentRights(ctl.signal).then(
      (v) => {
        if (!ctl.signal.aborted) {
          setCanPublish(v.publish);
          setCanEdit(v.edit);
        }
      },
      () => {},
    );
    return () => ctl.abort();
  }, [ready, signedIn, attempt]);

  const refetch = useCallback(async () => {
    const list = await listDocuments();
    setDocs(list);
    return list;
  }, []);

  const isNew = sel === "new";
  const doc = sel && !isNew ? (docs.find((d) => d.id === sel) ?? null) : null;

  const key = isNew ? "new" : doc ? `${doc.id}:${doc.revision}` : "";
  if (key !== syncKey) {
    setSyncKey(key);
    if (doc) setDraft({ title: doc.title, body: doc.body, kind: doc.kind });
  }

  const dirty = isNew
    ? Boolean(draft.title.trim() || draft.body.trim())
    : doc
      ? draft.title !== doc.title || draft.body !== doc.body
      : false;

  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [dirty]);

  const q = foldText(query.trim());
  const visible = useMemo(
    () =>
      docs.filter(
        (d) =>
          (kindFilter === "all" || d.kind === kindFilter) &&
          (statusFilter === "all" || d.status === statusFilter) &&
          (!q || foldText(`${d.title}\n${t.kinds[d.kind]}\n${d.body}`).includes(q)),
      ),
    [docs, kindFilter, statusFilter, q, t],
  );
  const kindCount = (k: Kind) => docs.filter((d) => d.kind === k).length;

  const guard = (go: () => void) => {
    if (!dirty) return go();
    setAsk({ title: t.discardTitle, body: t.discardBody, action: t.discard, cancel: t.keepEditing, run: go });
  };

  const resetView = () => {
    setTab("text");
    setConflict(null);
    setCmpFrom(null);
    setCmpTo(null);
  };

  const openDoc = (id: string) => {
    if (id === sel) return;
    guard(() => {
      setSel(id);
      resetView();
    });
  };

  const startNew = (initial?: Partial<Draft>) => {
    setSel("new");
    setSyncKey("new");
    setDraft({ ...EMPTY, ...initial });
    resetView();
  };

  const closeDoc = () =>
    guard(() => {
      setSel(null);
      resetView();
    });

  const failWith = (e: unknown) => {
    toast(isForbidden(e) ? t.forbidden : errDetail(e) || t.saveFail, { tone: "err" });
  };

  const save = async (status: Status, ok: string, over?: { title?: string; body?: string; revision?: number; toText?: boolean; source?: number }) => {
    if (!doc || busy) return;
    const title = (over?.title ?? draft.title).trim();
    const body = over?.body ?? draft.body;
    if (!title) return toast(t.titleRequired, { tone: "err" });
    if (!body.trim()) return toast(t.bodyRequired, { tone: "err" });
    setBusy(true);
    try {
      await updateDocument(doc.id, { title, body, revision: over?.revision ?? doc.revision, status, restore_revision: over?.source });
      await refetch();
      setConflict(null);
      if (over?.toText) setTab("text");
      toast(ok, { tone: "ok" });
    } catch (e) {
      if (isConflict(e)) {
        try {
          const fresh = (await listDocuments()).find((d) => d.id === doc.id);
          if (fresh) setConflict({ server: fresh, status, title, body });
          else toast(t.saveFail, { tone: "err" });
        } catch {
          toast(t.saveFail, { tone: "err" });
        }
      } else failWith(e);
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (busy) return;
    const title = draft.title.trim();
    if (!title) return toast(t.titleRequired, { tone: "err" });
    if (!draft.body.trim()) return toast(t.bodyRequired, { tone: "err" });
    setBusy(true);
    try {
      const made = await createDocument({ title, kind: draft.kind, body: draft.body });
      const list = await refetch();
      const id = made.id || list.find((d) => d.title === title && d.kind === draft.kind)?.id || null;
      setSel(id);
      resetView();
      toast(t.created, { tone: "ok" });
    } catch (e) {
      failWith(e);
    } finally {
      setBusy(false);
    }
  };

  const askPublish = () => {
    if (!doc) return;
    setAsk({
      title: t.publishTitle,
      body: t.publishBody,
      action: t.publish,
      run: () => void save("published", t.publishedOk),
    });
  };

  const askUnpublish = () =>
    setAsk({ title: t.unpublishTitle, body: t.unpublishBody, action: t.unpublish, run: () => void save("draft", t.draftOk) });

  const askArchive = () =>
    setAsk({ title: t.archiveTitle, body: t.archiveBody, action: t.archive, tone: "danger", run: () => void save("archived", t.archivedOk) });

  const askRestore = (v: Version) =>
    setAsk({
      title: t.restoreTitle,
      body: t.restoreBody(v.revision) + (dirty ? t.restoreDirty : ""),
      action: t.restore,
      run: () => void save("draft", t.restoredOk, { title: v.title || draft.title, body: v.body, toText: true, source: v.revision }),
    });

  const askForce = () => {
    if (!conflict) return;
    const c = conflict;
    setAsk({
      title: t.forceTitle,
      body: t.forceBody,
      action: t.conflictForce,
      run: () => void save(c.status, t.saved, { title: c.title, body: c.body, revision: c.server.revision }),
    });
  };

  const showConflictDiff = () => {
    setTab("history");
    setCmpFrom("server");
    setCmpTo("draft");
  };

  const loadLatest = async () => {
    try {
      await refetch();
      setConflict(null);
    } catch (e) {
      failWith(e);
    }
  };

  const onCopy = async () => {
    const ok = await copyText(draft.body);
    toast(ok ? t.copiedOk : t.copyFail, { tone: ok ? "ok" : "err" });
  };

  const metaLine = () =>
    [t.kinds[doc?.kind ?? draft.kind], doc ? t.statuses[doc.status] : "", doc ? t.rev(doc.revision) : ""].filter(Boolean).join(" · ");

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!isTextFile(file)) return toast(t.importBad, { tone: "err" });
    if (file.size > MAX_IMPORT_BYTES) return toast(t.importBig, { tone: "err" });
    let text: string;
    try {
      text = (await file.text()).replace(/^﻿/, "");
    } catch {
      return toast(t.importFail, { tone: "err" });
    }
    const name = file.name.replace(/\.[^.]+$/, "");
    const apply = () => {
      if (sel === null) startNew({ title: name, body: text });
      else setDraft((d) => ({ ...d, title: d.title.trim() ? d.title : name, body: text }));
      setTab("text");
      toast(t.importDone, { tone: "ok" });
    };
    const hasText = sel !== null && draft.body.trim() && draft.body !== text;
    if (hasText) setAsk({ title: t.importTitle, body: t.importBody, action: t.confirm, run: apply });
    else apply();
  };

  const onKeys = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (isNew) void create();
      else if (doc && dirty && (doc.status === "draft" || doc.status === "review")) void save(doc.status, t.saved);
    }
  };

  const archived = doc?.status === "archived";
  const status = doc?.status;
  const readOnly = !canEdit || archived || status === "published";
  const words = countWords(draft.body);

  let side: ReactNode;
  if (phase === "loading") {
    side = (
      <div className="ld-skel" role="status" aria-label={t.loading}>
        <i />
        <i />
        <i />
        <i />
      </div>
    );
  } else if (phase === "error") {
    side = (
      <div className="ld-note" role="alert">
        <p>{failure === "forbidden" ? t.noAccess : t.loadError}</p>
        {failure === "load" && (
          <button
            type="button"
            className="ld-btn ld-btn--line"
            onClick={() => {
              setPhase("loading");
              setAttempt((n) => n + 1);
            }}
          >
            {t.retry}
          </button>
        )}
      </div>
    );
  } else if (docs.length === 0) {
    side = (
      <div className="ld-note">
        <p>{t.emptyList}</p>
      </div>
    );
  } else if (visible.length === 0) {
    side = (
      <div className="ld-note">
        <p>{t.emptyFilter}</p>
        <button
          type="button"
          className="ld-btn ld-btn--line"
          onClick={() => {
            setQuery("");
            setKindFilter("all");
            setStatusFilter("all");
          }}
        >
          {t.clearFilters}
        </button>
      </div>
    );
  } else {
    side = (
      <ul className="ld-list" aria-label={t.listLabel}>
        {visible.map((d) => (
          <li key={d.id}>
            <button type="button" className={`ld-item${d.id === sel ? " is-on" : ""}`} aria-current={d.id === sel ? "true" : undefined} onClick={() => openDoc(d.id)}>
              <span className="ld-item__top">
                <b>{d.title || t.noTitle}</b>
              </span>
              <span className="ld-item__meta">
                <span className={`ld-pill ld-pill--${d.status}`}>{t.statuses[d.status]}</span>
                <span>{t.kinds[d.kind]}</span>
                <span>{t.rev(d.revision)}</span>
              </span>
              {d.body && <span className="ld-item__snip">{snippetOf(d.body)}</span>}
              {d.updatedAt && <span className="ld-item__date">{fmtDate(d.updatedAt, locale)}</span>}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  let main: ReactNode;
  if (!ready) {
    main = (
      <div className="ld-skel" role="status" aria-label={t.loading}>
        <i />
        <i />
      </div>
    );
  } else if (!signedIn) {
    main = (
      <div className="ld-empty">
        <h2>{t.signIn}</h2>
        <Link href="/login" className="ld-btn ld-btn--solid">
          {t.signInBtn}
        </Link>
      </div>
    );
  } else if (!isNew && !doc) {
    main = (
      <div className="ld-empty">
        <h2>{t.pickTitle}</h2>
        <p>{t.pickLead}</p>
        <button type="button" className="ld-btn ld-btn--solid" disabled={!canEdit} onClick={() => guard(() => startNew())}>
          {t.newDoc}
        </button>
      </div>
    );
  } else {
    main = (
      <div className="ld-editor" onKeyDown={onKeys}>
        <div className="ld-editor__bar">
          <button type="button" className="ld-tolist" onClick={closeDoc}>
            <ArrowLeft size={16} aria-hidden="true" /> {t.toList}
          </button>
          <div className="ld-editor__badges">
            {doc ? (
              <>
                <span className={`ld-pill ld-pill--${doc.status}`}>{t.statuses[doc.status]}</span>
                <span className="ld-chip">{t.kinds[doc.kind]}</span>
                <span className="ld-chip">{t.rev(doc.revision)}</span>
                {doc.updatedAt && (
                  <span className="ld-muted">
                    {t.updated}: {fmtDate(doc.updatedAt, locale)}
                  </span>
                )}
              </>
            ) : (
              <span className="ld-pill ld-pill--draft">{t.newBadge}</span>
            )}
          </div>
        </div>

        {conflict && (
          <div className="ld-conflict" role="alert">
            <h3>{t.conflictTitle}</h3>
            <p>{t.conflictBody}</p>
            <div className="ld-row">
              <button type="button" className="ld-btn ld-btn--line" onClick={showConflictDiff}>
                {t.conflictDiff}
              </button>
              <button type="button" className="ld-btn ld-btn--line" onClick={() => void loadLatest()}>
                {t.conflictLoad}
              </button>
              <button type="button" className="ld-btn ld-btn--solid" disabled={busy || !canEdit || !dirty || conflict.server.status === "published" || conflict.server.status === "archived"} onClick={askForce}>
                {t.conflictForce}
              </button>
            </div>
          </div>
        )}

        <div className="ld-fields">
          <label className="ld-field ld-field--grow">
            <span>{t.titleLabel}</span>
            <input
              className="ld-title"
              value={draft.title}
              placeholder={t.titlePh}
              readOnly={readOnly}
              maxLength={200}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            />
          </label>
          {isNew && (
            <label className="ld-field">
              <span>{t.kindLabel}</span>
              <select value={draft.kind} onChange={(e) => setDraft((d) => ({ ...d, kind: e.target.value as Kind }))}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t.kinds[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {doc && (
          <div className="ld-tabs" role="tablist" aria-label={t.title}>
            {(["text", "history"] as Tab[]).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`ld-tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`ld-panel-${id}`}
                tabIndex={tab === id ? 0 : -1}
                className={`ld-tab${tab === id ? " is-on" : ""}`}
                onClick={() => setTab(id)}
              >
                {id === "text" ? t.tabText : `${t.tabHistory} (${doc.versions.length})`}
              </button>
            ))}
          </div>
        )}

        {(!doc || tab === "text") && (
          <div id="ld-panel-text" role={doc ? "tabpanel" : undefined} aria-labelledby={doc ? "ld-tab-text" : undefined}>
            <label className="ld-field">
              <span className="ld-sr">{t.bodyLabel}</span>
              <textarea
                className="ld-body"
                value={draft.body}
                placeholder={t.bodyPh}
                readOnly={readOnly}
                spellCheck
                onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              />
            </label>
            <div className="ld-foot">
              <span className="ld-muted">
                {t.words(words)} · {t.chars(draft.body.length)}
              </span>
              <span className={`ld-state${dirty ? " is-dirty" : ""}`} role="status">
                {archived ? t.archivedHint : dirty ? t.unsaved : doc ? t.clean : ""}
              </span>
            </div>
          </div>
        )}

        {doc && tab === "history" && (
          <div id="ld-panel-history" role="tabpanel" aria-labelledby="ld-tab-history">
            <HistoryPanel
              doc={doc}
              draftBody={draft.body}
              dirty={dirty}
              serverBody={conflict ? conflict.server.body : null}
              serverRevision={conflict ? conflict.server.revision : 0}
              from={cmpFrom}
              to={cmpTo}
              onFrom={setCmpFrom}
              onTo={setCmpTo}
              locale={locale}
              t={t}
              busy={busy}
              canRestore={canEdit && status !== "published"}
              onRestore={askRestore}
            />
          </div>
        )}

        <div className="ld-actions" role="group" aria-label={t.actions}>
          <div className="ld-row">
            {isNew && (
              <button type="button" className="ld-btn ld-btn--solid" disabled={busy} onClick={() => void create()}>
                {busy ? t.saving : t.create}
              </button>
            )}
            {doc && canEdit && (status === "draft" || status === "review") && (
              <button type="button" className="ld-btn ld-btn--solid" disabled={busy || !dirty} onClick={() => void save(status, t.saved)}>
                {busy ? t.saving : t.save}
              </button>
            )}
            {doc && canEdit && status === "draft" && (
              <button type="button" className="ld-btn ld-btn--line" disabled={busy} onClick={() => void save("review", t.toReviewOk)}>
                {t.toReview}
              </button>
            )}
            {doc && (status === "review" || (canEdit && status === "archived")) && (
              <button type="button" className={`ld-btn ${status === "archived" ? "ld-btn--solid" : "ld-btn--line"}`} disabled={busy} onClick={() => void save("draft", t.draftOk)}>
                {t.toDraft}
              </button>
            )}
            {doc && status === "review" && !dirty && canPublish && (
              <button type="button" className="ld-btn ld-btn--line" disabled={busy} onClick={askPublish}>
                {t.publish}
              </button>
            )}
            {doc && canPublish && status === "published" && (
              <button type="button" className="ld-btn ld-btn--line" disabled={busy} onClick={askUnpublish}>
                {t.unpublish}
              </button>
            )}
            {doc && canPublish && status !== "archived" && (
              <button type="button" className="ld-btn ld-btn--ghost" disabled={busy || dirty} onClick={askArchive}>
                {t.archive}
              </button>
            )}
          </div>
          <div className="ld-row">
            <button type="button" className="ld-btn ld-btn--ghost" onClick={() => void onCopy()} disabled={!draft.body}>
              {t.copy}
            </button>
            <button type="button" className="ld-btn ld-btn--ghost" onClick={() => printText(draft.title || t.noTitle, metaLine(), draft.body)} disabled={!draft.body}>
              {t.print}
            </button>
            <button type="button" className="ld-btn ld-btn--ghost" onClick={() => downloadText(draft.title || t.noTitle, draft.body)} disabled={!draft.body}>
              {t.download}
            </button>
          </div>
        </div>
        {doc && !canPublish && (status === "draft" || status === "review") && <p className="ld-muted ld-hint">{t.noPublishRight}</p>}
      </div>
    );
  }

  return (
    <DeskFrame
      title={t.title}
      lead={t.lead}
      back={{ href: "/workspace/legal", label: t.back }}
      className={`ld${sel !== null ? " ld--detail" : ""}`}
      wide
      actions={
        <>
          <button type="button" className="ld-btn ld-btn--line" disabled={!signedIn || readOnly} onClick={() => fileRef.current?.click()}>
            <Upload size={16} aria-hidden="true" />
            {t.importFile}
          </button>
          <button type="button" className="ld-btn ld-btn--solid" disabled={!signedIn || !canEdit} onClick={() => guard(() => startNew())}>
            <Plus size={16} aria-hidden="true" />
            {t.newDoc}
          </button>
        </>
      }
    >
      <div className="ld-grid">
        <aside className="ld-side" aria-label={t.listLabel}>
          <div className="ld-filters">
            <label className="ld-field">
              <span className="ld-sr">{t.search}</span>
              <input type="search" className="ld-search" value={query} placeholder={t.searchPh} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <div className="ld-chips" role="group" aria-label={t.kindLabel}>
              <button type="button" className="ld-chipbtn" aria-pressed={kindFilter === "all"} onClick={() => setKindFilter("all")}>
                {t.all} <small>{docs.length}</small>
              </button>
              {KINDS.map((k) => (
                <button key={k} type="button" className="ld-chipbtn" aria-pressed={kindFilter === k} onClick={() => setKindFilter(kindFilter === k ? "all" : k)}>
                  {t.kinds[k]} <small>{kindCount(k)}</small>
                </button>
              ))}
            </div>
            <label className="ld-field">
              <span>{t.statusFilter}</span>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as Status | "all")}>
                <option value="all">{t.all}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t.statuses[s]}
                  </option>
                ))}
              </select>
            </label>
            {phase === "ready" && docs.length > 0 && (
              <p className="ld-muted" aria-live="polite">
                {t.shown(visible.length, docs.length)}
              </p>
            )}
          </div>
          {side}
        </aside>
        <section className="ld-main" aria-live="off">
          {main}
        </section>
      </div>

      <ConfirmDialog ask={ask} cancelLabel={t.cancel} onClose={() => setAsk(null)} />
      <input ref={fileRef} type="file" accept=".txt,.md,.markdown,.text,text/plain,text/markdown" hidden onChange={(e) => void onFile(e)} />
    </DeskFrame>
  );
}
