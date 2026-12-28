"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import "./internalDocs.css";
import { useEffect, useId, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CloudOff, FilePlus2, FileStack, RotateCcw, Search, SearchX, X } from "lucide-react";
import Modal from "@/components/admin/Modal";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { fmtAge } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { matchesSearch } from "@/lib/searchText";
import { notify } from "@/lib/toast";
import { useCan } from "@/lib/useCan";
import { BODY_MAX, createDoc, DOC_KINDS, DOC_STATES, getDocs, TITLE_MAX, type DocKind, type InternalDoc } from "@/lib/services/workspaceDocuments";
import DocumentDesk, { DocIcon, STATE_TONE } from "./DocumentDesk";
import { LoadText } from "./DocumentTools";

const EMPTY = { kind: "", status: "" };
// The kinds and states that are in the list, in their own order.
const seen = <T extends string>(all: readonly T[], used: T[]) => all.filter((k) => used.includes(k));

// The company's own legal texts: offers, contracts, applications and
// integration agreements, each with its versions and its way to publication.
export default function InternalDocuments() {
  const t = useTranslations("ws.docs");
  const locale = useLocale();
  const can = useCan();
  const legal = can("workspace.legal");
  const publish = can("workspace.publish");
  const [docs, setDocs] = useState<InternalDoc[] | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const [tries, setTries] = useState(0);
  const [q, setQ] = useState("");
  const [f, setF] = useState(EMPTY);
  const [count, setCount] = useState(PAGE_STEP);
  // The first text is open from the start; a phone shows it once it is chosen.
  const [openId, setOpenId] = useState("");
  const [inside, setInside] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getDocs(ctl.signal)
      .then((d) => {
        setDocs(d);
        setOpenId((id) => id || (d[0]?.id ?? ""));
        setFailed("");
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("workspace.documents", e);
        setFailed(e instanceof ApiError && (e.status === 401 || e.status === 403) ? "denied" : "load");
      });
    return () => ctl.abort();
  }, [tries]);

  const shown = useMemo(() => (docs ?? []).filter((d) => (!f.kind || d.kind === f.kind) && (!f.status || d.status === f.status) && (!q.trim() || matchesSearch(`${d.title} ${d.body}`, q))), [docs, f, q]);
  const open = docs?.find((d) => d.id === openId) ?? null;
  const put = (d: InternalDoc) => setDocs((list) => [d, ...(list ?? []).filter((x) => x.id !== d.id)]);

  async function choose(id: string) {
    if (id === openId) return setInside(true);
    if (dirty && !(await confirmDialog({ title: t("leaveTitle"), text: t("leaveText"), confirmLabel: t("leaveOk"), cancelLabel: t("stay"), tone: "danger" }))) return;
    setDirty(false);
    setOpenId(id);
    setInside(true);
  }

  const narrow = (patch: Partial<typeof EMPTY>) => {
    setF({ ...f, ...patch });
    setCount(PAGE_STEP);
  };
  const kinds = seen(DOC_KINDS, (docs ?? []).map((d) => d.kind));
  const states = seen(DOC_STATES, (docs ?? []).map((d) => d.status));
  const add = legal ? <button type="button" className="btn btn--pri btn--sm" onClick={() => setAdding(true)} data-ai-id="admin.documents.add"><FilePlus2 />{t("add")}</button> : null;

  return (
    <div className="wsx-admin ws" data-ai-id="admin.documents">
      <h2 className="sr-only">{t("title")}</h2>
      {docs?.length ? (
        <header className="idoc-top">
          <label className="idoc-find">
            <Search aria-hidden />
            <input type="text" inputMode="search" value={q} onChange={(e) => { setQ(e.target.value); setCount(PAGE_STEP); }} placeholder={t("search")} aria-label={t("search")} />
            {q ? <button type="button" onClick={() => setQ("")} aria-label={t("clear")}><X /></button> : null}
          </label>
          <div className="idoc-chips">
            {kinds.length > 1 ? (
              <span role="group" aria-label={t("kind")}>
                {kinds.map((k) => <button key={k} type="button" aria-pressed={f.kind === k} onClick={() => narrow({ kind: f.kind === k ? "" : k })}><DocIcon kind={k} px={26} />{t(`kinds.${k}`)}</button>)}
              </span>
            ) : null}
            {states.length > 1 ? (
              <span role="group" aria-label={t("state")}>
                {states.map((k) => <button key={k} type="button" className="is-state" data-tone={STATE_TONE[k]} aria-pressed={f.status === k} onClick={() => narrow({ status: f.status === k ? "" : k })}><i aria-hidden />{t(`states.${k}`)}</button>)}
              </span>
            ) : null}
          </div>
          {add}
        </header>
      ) : null}
      {failed && !docs ? (
        <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>
          {failed === "denied" ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => { setFailed(""); setTries((n) => n + 1); }}><RotateCcw />{t("retry")}</button>}
        </WsxEmpty>
      ) : null}
      {!docs && !failed ? <WsxSkeleton label={t("loading")} rows={4} /> : null}
      {docs && !docs.length ? <WsxEmpty icon={<FileStack />} title={t("none")} text={legal ? undefined : t("noneRead")}>{add}</WsxEmpty> : null}
      {docs?.length ? (
        <div className={`idoc${inside ? " is-open" : ""}`}>
          <div className="idoc__list">
            {shown.length ? (
              <ul>
                {shown.slice(0, count).map((d) => (
                  <li key={d.id}>
                    <button type="button" className="idoc-file" aria-current={d.id === openId || undefined} onClick={() => void choose(d.id)} data-doc={d.id}>
                      <DocIcon kind={d.kind} px={44} />
                      <span className="idoc-file__m">
                        <b>{d.title}</b>
                        <span>{[t(`kinds.${d.kind}`), t("version", { n: d.revision }), d.updatedAt ? fmtAge(d.updatedAt, locale) : ""].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className={`wsx-pill wsx-pill--${STATE_TONE[d.status]}`}>{t(`states.${d.status}`)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <WsxEmpty icon={<SearchX />} title={t("noMatch")}><button type="button" className="btn btn--line btn--sm" onClick={() => { setF(EMPTY); setQ(""); }}>{t("clear")}</button></WsxEmpty>
            )}
            <ListPager count={Math.min(count, shown.length)} total={shown.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} />
          </div>
          {open ? (
            <div className="idoc__doc ws-desk__doc">
              <DocumentDesk key={open.id} doc={open} legal={legal} publish={publish} onSaved={put} onDirty={setDirty} back={<button type="button" className="idoc-back" onClick={() => setInside(false)} aria-label={t("toList")} title={t("toList")}><ArrowLeft /></button>} />
            </div>
          ) : null}
        </div>
      ) : null}
      {adding ? <NewDocument onClose={() => setAdding(false)} onSaved={(d) => { setAdding(false); put(d); void choose(d.id); }} /> : null}
    </div>
  );
}

function NewDocument({ onClose, onSaved }: { onClose: () => void; onSaved: (d: InternalDoc) => void }) {
  const t = useTranslations("ws.docs");
  const uid = useId();
  const [kind, setKind] = useState<DocKind>("contract");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [sentAt, setSentAt] = useState("");

  async function save() {
    if (busy || !title.trim() || !body.trim()) return;
    setBusy(true);
    setErr("");
    try {
      // A first try whose answer was lost may have been kept: look before
      // writing the same text a second time.
      if (sentAt) {
        const kept = (await getDocs()).find((d) => d.revision === 1 && d.kind === kind && d.title === title.trim() && d.body === body.trim() && Date.parse(d.at) >= Date.parse(sentAt) - 60_000);
        if (kept) return onSaved(kept);
      }
      setSentAt(new Date().toISOString());
      const doc = await createDoc(kind, title.trim(), body.trim());
      notify.success(t("added"));
      onSaved(doc);
    } catch (e) {
      logApiError("workspace.document.create", e);
      setErr(t(e instanceof ApiError && e.status === 403 ? "denied" : "saveFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("add")}
      size="lg"
      busy={busy}
      dirty={!!title.trim() || !!body.trim()}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("back")}</button>
          <button type="button" className="btn btn--pri" onClick={() => void save()} disabled={busy || !title.trim() || !body.trim()}>{t(busy ? "saving" : "create")}</button>
        </>
      }
    >
      <div className="ws-form">
        <div className="idoc-kinds" role="radiogroup" aria-label={t("kind")}>
          {DOC_KINDS.map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}><DocIcon kind={k} px={38} /><b>{t(`kinds.${k}`)}</b></button>)}
        </div>
        <div className="wsx-field">
          <label className="wsx-field__l" htmlFor={`${uid}t`}>{t("name")}</label>
          <input id={`${uid}t`} className="wsx-input" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <label className="wsx-field">
          <span className="wsx-field__l">{t("text")}</span>
          <textarea className="wsx-input wsx-input--area ws-text" rows={12} value={body} maxLength={BODY_MAX} onChange={(e) => setBody(e.target.value)} />
        </label>
        <div className="idoc-load"><LoadText filled={!!body.trim()} disabled={busy} onText={setBody} /></div>
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
