"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useId, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CloudOff, FilePlus2, FileStack, RotateCcw, SearchX } from "lucide-react";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import ListPager, { PAGE_STEP } from "@/components/ui/ListPager";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { WsxEmpty, WsxSkeleton } from "@/components/sos/WsxState";
import { fmtDateTime } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { matchesSearch } from "@/lib/searchText";
import { notify } from "@/lib/toast";
import { useCan } from "@/lib/useCan";
import { BODY_MAX, createDoc, DOC_KINDS, DOC_STATES, getDocs, TITLE_MAX, type DocKind, type InternalDoc } from "@/lib/services/workspaceDocuments";
import DocumentDesk, { STATE_TONE } from "./DocumentDesk";
import { LoadText } from "./DocumentTools";

const EMPTY = { kind: "", status: "" };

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
  const [openId, setOpenId] = useState("");
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getDocs(ctl.signal)
      .then((d) => {
        setDocs(d);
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
    if (id === openId) return;
    if (dirty && !(await confirmDialog({ title: t("leaveTitle"), text: t("leaveText"), confirmLabel: t("leaveOk"), cancelLabel: t("stay"), tone: "danger" }))) return;
    setDirty(false);
    setOpenId(id);
  }

  const narrow = (patch: Partial<typeof EMPTY>) => {
    setF({ ...f, ...patch });
    setCount(PAGE_STEP);
  };
  const fields: FilterField[] = [
    { key: "kind", label: t("kind"), value: f.kind, onChange: (v) => narrow({ kind: v }), options: [{ value: "", label: t("any") }, ...DOC_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))] },
    { key: "status", label: t("state"), value: f.status, onChange: (v) => narrow({ status: v }), options: [{ value: "", label: t("any") }, ...DOC_STATES.map((k) => ({ value: k, label: t(`states.${k}`) }))] },
  ];
  const add = legal ? <button type="button" className="btn btn--pri btn--sm" onClick={() => setAdding(true)} data-ai-id="admin.documents.add"><FilePlus2 />{t("add")}</button> : null;

  return (
    <div className="wsx-admin ws" data-ai-id="admin.documents">
      <header className="wsx-ahead">
        <h2 className="sr-only">{t("title")}</h2>
        <p className="wsx-lead">{t("lead")}</p>
        {docs && add ? <div className="ws-head__acts">{add}</div> : null}
      </header>
      {failed && !docs ? (
        <WsxEmpty icon={<CloudOff />} tone="err" title={t(failed === "denied" ? "denied" : "failed")}>
          {failed === "denied" ? null : <button type="button" className="btn btn--line btn--sm" onClick={() => { setFailed(""); setTries((n) => n + 1); }}><RotateCcw />{t("retry")}</button>}
        </WsxEmpty>
      ) : null}
      {!docs && !failed ? <WsxSkeleton label={t("loading")} rows={4} /> : null}
      {docs && !docs.length ? <WsxEmpty icon={<FileStack />} title={t("none")} text={t(legal ? "noneText" : "noneRead")}>{add}</WsxEmpty> : null}
      {docs?.length ? (
        <div className={`ws-desk${open ? " is-open" : ""}`}>
          <div className="ws-desk__list">
            <FilterBar fields={fields} search={{ value: q, onChange: (v) => { setQ(v); setCount(PAGE_STEP); }, placeholder: t("search") }} onReset={() => { setF(EMPTY); setQ(""); }} aiTarget="workspace-documents:filters" aiLabel={t("title")} />
            {shown.length ? (
              <ul className="ws-list">
                {shown.slice(0, count).map((d) => (
                  <li key={d.id}>
                    <button type="button" className="ws-row" aria-current={d.id === openId || undefined} onClick={() => void choose(d.id)} data-doc={d.id}>
                      <span className="ws-row__m">
                        <b>{d.title}</b>
                        <span className="ws-row__s">{t(`kinds.${d.kind}`)} · {t("version", { n: d.revision })}</span>
                        <span className="ws-row__s">{[d.author, d.updatedAt ? fmtDateTime(d.updatedAt, locale) : ""].filter(Boolean).join(" · ")}</span>
                      </span>
                      <span className={`wsx-pill wsx-pill--${STATE_TONE[d.status]}`}>{t(`states.${d.status}`)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <WsxEmpty icon={<SearchX />} title={t("noMatch")} text={t("noMatchText")} />
            )}
            <ListPager count={Math.min(count, shown.length)} total={shown.length} onMore={() => setCount(count + PAGE_STEP)} onLess={() => setCount(PAGE_STEP)} />
          </div>
          <div className="ws-desk__doc">
            {open ? (
              <>
                <button type="button" className="btn btn--line btn--sm ws-desk__back" onClick={() => void choose("")}><ArrowLeft />{t("toList")}</button>
                <DocumentDesk key={open.id} doc={open} legal={legal} publish={publish} onSaved={put} onDirty={setDirty} />
              </>
            ) : (
              <WsxEmpty icon={<FileStack />} title={t("pick")} text={t("pickText")} />
            )}
          </div>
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
        <div className="ws-two">
          <div className="wsx-field">
            <label className="wsx-field__l" htmlFor={`${uid}t`}>{t("name")}</label>
            <input id={`${uid}t`} className="wsx-input" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="wsx-field">
            <span className="wsx-field__l">{t("kind")}</span>
            <Select value={kind} onChange={(v) => setKind(v as DocKind)} ariaLabel={t("kind")} options={DOC_KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))} />
          </div>
        </div>
        <label className="wsx-field">
          <span className="wsx-field__l">{t("text")}</span>
          <textarea className="wsx-input wsx-input--area ws-text" rows={12} value={body} maxLength={BODY_MAX} onChange={(e) => setBody(e.target.value)} />
        </label>
        <div className="ws-doc__tools"><LoadText filled={!!body.trim()} disabled={busy} onText={setBody} /></div>
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
