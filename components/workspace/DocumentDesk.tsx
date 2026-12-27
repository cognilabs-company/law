"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Segmented from "@/components/ui/Segmented";
import Select from "@/components/Select";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { useLeaveGuard } from "@/components/admin/studio/sx/editor/useLeaveGuard";
import { fmtDateTime } from "@/lib/date";
import { ApiError, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import DocumentTools, { LoadText } from "./DocumentTools";
import { BODY_MAX, getDocs, MOVE_TO, movesOf, saveDoc, sideBySide, TITLE_MAX, type DocMove, type DocState, type DocVersion, type InternalDoc } from "@/lib/services/workspaceDocuments";

export const STATE_TONE = { draft: "gray", review: "warn", published: "ok", archived: "gray" } as const;
const MAIN: DocMove[] = ["submit", "publish", "reopen"];

// One text: written as a draft, read by the reviewer unchanged, published.
// Every save is a new version; two people's edits are shown to each other
// instead of one silently replacing the other.
export default function DocumentDesk({ doc, legal, publish, onSaved, onDirty }: { doc: InternalDoc; legal: boolean; publish: boolean; onSaved: (d: InternalDoc) => void; onDirty: (v: boolean) => void }) {
  const t = useTranslations("ws.docs");
  const locale = useLocale();
  const uid = useId();
  const [chosen, setView] = useState<"text" | "preview" | "compare" | "history">("text");
  const [title, setTitle] = useState(doc.title);
  const [body, setBody] = useState(doc.body);
  const [other, setOther] = useState(0);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  // Someone else's newer version, met while saving ours.
  const [theirs, setTheirs] = useState<InternalDoc | null>(null);
  const editable = legal && doc.status === "draft";
  const view = chosen === "preview" && !editable ? "text" : chosen;
  const dirty = title.trim() !== doc.title || body.trim() !== doc.body;
  const empty = !title.trim() || !body.trim();
  const older = doc.versions.filter((v) => v.revision < doc.revision);
  const picked = older.find((v) => v.revision === other) ?? older[0];

  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  useLeaveGuard(dirty, { title: t("leaveTitle"), text: t("leaveText"), confirmLabel: t("leaveOk"), cancelLabel: t("stay") });

  function take(d: InternalDoc) {
    onSaved(d);
    setTitle(d.title);
    setBody(d.body);
    setTheirs(null);
    setErr("");
  }
  async function put(what: string, status: DocState, text: { title: string; body: string }, done: string, restore?: number) {
    if (busy) return;
    setBusy(what);
    setErr("");
    try {
      take(await saveDoc(doc.id, { revision: doc.revision, ...text, status, restore }));
      notify.success(done);
    } catch (e) {
      logApiError("workspace.document.save", e);
      const code = e instanceof ApiError ? e.status : 0;
      if (code !== 409) setErr(t(code === 403 ? "denied" : "saveFailed"));
      else {
        try {
          const now = (await getDocs()).find((d) => d.id === doc.id);
          if (!now) setErr(t("gone"));
          // Our own earlier save, whose answer never came back.
          else if (now.revision === doc.revision + 1 && now.status === status && now.title === text.title && now.body === text.body) take(now);
          else if (now.revision !== doc.revision) setTheirs(now);
          else setErr(t("refused"));
        } catch (err2) {
          logApiError("workspace.documents", err2);
          setErr(t("saveFailed"));
        }
      }
    } finally {
      setBusy("");
    }
  }
  const mine = { title: title.trim(), body: body.trim() };
  async function move(m: DocMove) {
    if (m === "publish" || m === "archive" || m === "unpublish") {
      if (!(await confirmDialog({ title: t(`ask.${m}`), text: t(`askText.${m}`), confirmLabel: t(`moves.${m}`), cancelLabel: t("back"), tone: m === "archive" ? "danger" : "primary" }))) return;
    }
    // Only sending for review may carry new text along.
    await put(m, MOVE_TO[m], m === "submit" ? mine : { title: doc.title, body: doc.body }, t(`done.${m}`));
  }
  async function restore(v: DocVersion) {
    if (!(await confirmDialog({ title: t("restoreAsk", { n: v.revision }), text: t(dirty ? "restoreLose" : "restoreText"), confirmLabel: t("restore"), cancelLabel: t("back"), tone: dirty ? "danger" : "primary" }))) return;
    await put("restore", "draft", { title: v.title, body: v.body }, t("restored", { n: v.revision }), v.revision);
    setView("text");
  }

  if (theirs) {
    const canKeep = theirs.status === "draft";
    return (
      <section className="wsx-asec" aria-label={t("conflict")}>
        <div className="wsx-warn" role="alert">
          <b>{t("conflict")}</b>
          <span>{t(canKeep ? "conflictText" : "conflictLocked", { name: theirs.author || "—", state: t(`states.${theirs.status}`) })}</span>
        </div>
        <Compare a={{ name: t("theirVersion", { n: theirs.revision }), title: theirs.title, body: theirs.body }} b={{ name: t("myVersion"), ...mine }} />
        <div className="ws-edit__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => take(theirs)}>{t("takeTheirs")}</button>
          {canKeep ? <button type="button" className="btn btn--pri btn--sm" onClick={() => { onSaved(theirs); setTheirs(null); }}>{t("keepMine")}</button> : null}
        </div>
      </section>
    );
  }

  const moves = movesOf(doc.status, legal, publish);
  return (
    <section className="wsx-asec" data-unsaved={dirty} aria-label={doc.title}>
      <div className="ws-doc__h">
        <div className="ws-doc__t">
          <h2 className="cx-h3">{doc.title}</h2>
          <p className="wsx-note">{[t(`kinds.${doc.kind}`), t("version", { n: doc.revision }), doc.author, doc.at ? fmtDateTime(doc.at, locale) : ""].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={`wsx-pill wsx-pill--${STATE_TONE[doc.status]}`}>{t(`states.${doc.status}`)}</span>
      </div>
      <Segmented value={view} onChange={setView} label={t("views")} options={[{ value: "text", label: t("text") }, ...(editable ? [{ value: "preview" as const, label: t("preview") }] : []), ...(older.length ? [{ value: "compare" as const, label: t("compare") }] : []), { value: "history", label: t("history", { n: doc.versions.length }) }]} />

      {view === "text" || view === "preview" ? (
        <div className="ws-doc__tools" role="group" aria-label={t("text")}>
          <DocumentTools title={title.trim() || doc.title} note={[t(`kinds.${doc.kind}`), t(`states.${doc.status}`), t("version", { n: doc.revision })].join(" · ")} body={editable ? body.trim() : doc.body} />
          {editable && view === "text" ? <LoadText filled={!!body.trim()} disabled={!!busy} onText={setBody} /> : null}
        </div>
      ) : null}
      {view === "text" ? (
        editable ? (
          <div className="ws-form">
            <div className="wsx-field">
              <label className="wsx-field__l" htmlFor={`${uid}t`}>{t("name")}</label>
              <input id={`${uid}t`} className="wsx-input" value={title} maxLength={TITLE_MAX} disabled={!!busy} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="wsx-field">
              <label className="wsx-field__l" htmlFor={`${uid}b`}>{t("text")}</label>
              <textarea id={`${uid}b`} className="wsx-input wsx-input--area ws-text" rows={18} value={body} maxLength={BODY_MAX} disabled={!!busy} onChange={(e) => setBody(e.target.value)} />
            </div>
          </div>
        ) : (
          <>
            {legal && doc.status !== "draft" ? <p className="wsx-note">{t(`locked.${doc.status}`)}</p> : null}
            <article className="ws-paper">{doc.body}</article>
          </>
        )
      ) : null}
      {/* The draft as its readers will see it, unsaved words included. */}
      {view === "preview" ? (
        <article className="ws-paper" aria-label={t("preview")}>
          <h3>{title.trim() || doc.title}</h3>
          {body.trim() || t("noBody")}
        </article>
      ) : null}
      {view === "compare" && picked ? (
        <div className="ws-form">
          <Select value={String(picked.revision)} onChange={(v) => setOther(Number(v))} ariaLabel={t("compareWith")} options={older.map((v) => ({ value: String(v.revision), label: `${t("version", { n: v.revision })} · ${t(`states.${v.status}`)}`, hint: v.at ? fmtDateTime(v.at, locale) : undefined }))} />
          <Compare a={{ name: t("version", { n: picked.revision }), title: picked.title, body: picked.body }} b={{ name: dirty ? t("myVersion") : t("version", { n: doc.revision }), ...mine }} />
        </div>
      ) : null}
      {view === "history" ? (
        <ol className="ws-vers">
          {doc.versions.map((v) => (
            <li key={v.revision}>
              <div>
                <b>{t("version", { n: v.revision })}</b> <span className={`wsx-pill wsx-pill--${STATE_TONE[v.status]}`}>{t(`states.${v.status}`)}</span>
                <p className="wsx-note">{[v.author, v.at ? fmtDateTime(v.at, locale) : "", v.restoredFrom ? t("from", { n: v.restoredFrom }) : ""].filter(Boolean).join(" · ")}</p>
              </div>
              {v.revision < doc.revision ? (
                <div className="ws-edit__acts">
                  <button type="button" className="btn btn--line btn--sm" onClick={() => { setOther(v.revision); setView("compare"); }}>{t("compare")}</button>
                  {legal && doc.status !== "published" ? <button type="button" className="btn btn--line btn--sm" disabled={!!busy} onClick={() => void restore(v)}>{t("restore")}</button> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}

      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      {moves.length || editable ? (
        <div className="ws-doc__acts">
          {dirty ? <span className="wsx-note">{t("unsaved")}</span> : null}
          {moves.filter((m) => !MAIN.includes(m)).map((m) => <button key={m} type="button" className="btn btn--line btn--sm" disabled={!!busy || dirty} onClick={() => void move(m)}>{t(`moves.${m}`)}</button>)}
          {editable ? <button type="button" className="btn btn--line btn--sm" disabled={!!busy || !dirty || empty} onClick={() => void put("save", "draft", mine, t("saved"))}>{t(busy === "save" ? "saving" : "save")}</button> : null}
          {moves.filter((m) => MAIN.includes(m)).map((m) => <button key={m} type="button" className="btn btn--pri btn--sm" disabled={!!busy || empty} onClick={() => void move(m)}>{t(`moves.${m}`)}</button>)}
        </div>
      ) : null}
    </section>
  );
}

type Side = { name: string; title: string; body: string };
const AROUND = 2;
export function Compare({ a, b }: { a: Side; b: Side }) {
  const t = useTranslations("ws.docs");
  const [all, setAll] = useState(false);
  const left = a.title ? `${a.title}\n${a.body}` : a.body;
  const right = b.title ? `${b.title}\n${b.body}` : b.body;
  const rows = useMemo(() => sideBySide(left, right), [left, right]);
  const changed = rows.filter((r) => !r.same).length;
  // Long unchanged stretches are folded until asked for.
  const near = useMemo(() => {
    const keep = new Uint8Array(rows.length);
    rows.forEach((r, i) => {
      if (!r.same) for (let k = Math.max(0, i - AROUND); k <= Math.min(rows.length - 1, i + AROUND); k += 1) keep[k] = 1;
    });
    return keep;
  }, [rows]);
  if (!changed) return <p className="wsx-note">{t("same")}</p>;
  const out: ReactNode[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (all || near[i]) {
      const r = rows[i];
      out.push(
        <div key={i} className={`ws-diff__r${r.same ? "" : " is-new"}`}>
          <span data-side="a">{r.left === null ? null : r.same ? r.left : <del>{r.left || " "}</del>}</span>
          <span data-side="b">{r.right === null ? null : r.same ? r.right : <ins>{r.right || " "}</ins>}</span>
        </div>,
      );
    } else {
      let n = 0;
      while (i + n < rows.length && !near[i + n]) n += 1;
      out.push(<button key={i} type="button" className="ws-diff__more" onClick={() => setAll(true)}>{t("folded", { n })}</button>);
      i += n - 1;
    }
  }
  return (
    <div className="ws-diff">
      <div className="ws-diff__h"><b>{a.name}</b><b>{b.name}</b></div>
      {out}
    </div>
  );
}
