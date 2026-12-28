"use client";

import "./work1228.css";
import "./sosDesk.css";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { Check, Copy, Download, FileText, FileType2, PenLine, Save, SendHorizontal, Sparkles, X } from "lucide-react";
import { useOnlyOffice } from "@/components/admin/templateEditor/useOnlyOffice";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { shortDateTime } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { logApiError } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { notify } from "@/lib/toast";
import { docFileName, getDocTemplate, isBareTemplate, openDocEditor, openPlaces, releaseDocEditor, type EditorOpen } from "@/lib/services/sosDocWork";
import { DOC_TEXT_MAX, faultOf, saveUrgentDocResult, type UrgentDocItem } from "@/lib/services/workspaceSos";
import { docTitle, faultText } from "./format";
import SosContact from "./SosContact";
import { useDocWork } from "./useDocWork";
import { WsxSkeleton } from "./WsxState";

const TABS = ["template", "agent", "mine"] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON = { template: FileText, agent: Sparkles, mine: PenLine };
// Word hands its text over some seconds after its window closes; past this
// the advocate is offered the window again.
const SAVE_WAIT_MS = 40_000;

// Writing an urgent document (web guide 2026-12-28 §2–5). The sample is there
// at once, the assistant's draft when it is ready, and both reach the
// advocate's own text only by a press. Drafts stay private; a document goes
// to the client on an explicit confirmation, from the last saved revision.
export default function DocDesk({ it, templateUrl, onChanged }: { it: UrgentDocItem; templateUrl: string; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const { ws, fault, read } = useDocWork(it.key, it.status === "assigned");
  const [picked, setTab] = useState<Tab | null>(null);
  const [text, setText] = useState(it.draft);
  const [base, setBase] = useState(it.draft);
  const [rev, setRev] = useState(it.revision);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [note, setNote] = useState("");
  // Saved elsewhere while this text was being written: both are shown.
  const [theirs, setTheirs] = useState<string | null>(null);
  // The advocate agreed to give up Word's formatting.
  const [plain, setPlain] = useState(false);
  const [word, setWord] = useState<EditorOpen | null>(null);
  const [opening, setOpening] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [copied, setCopied] = useState("");
  const lock = useRef(false);

  const now = ws?.item ?? it;
  if (!busy && now.revision > rev) {
    setRev(now.revision);
    setBase(now.draft);
    if (text === base) setText(now.draft);
    else if (now.draft !== text) setTheirs(now.draft);
  }
  const title = docTitle(t, it.code, it.title);
  const template = ws?.template ?? "";
  const locked = fault === "denied" || fault === "gone";
  const session = ws?.editorSession ?? "";
  // Word holds the document until its save has come back.
  const held = !!session && !word;
  const wordly = !!ws?.hasDocx && !plain;
  const dirty = text !== base;
  const tab: Tab = picked ?? (ws && !text.trim() && template ? "template" : "mine");
  const editable = !locked && !session && !wordly && theirs === null;
  const places = tab === "mine" && text.trim() ? openPlaces(template, text) : [];
  const bare = isBareTemplate(template, text);

  useEffect(() => {
    if (!held) return;
    const id = window.setTimeout(() => setStuck(true), SAVE_WAIT_MS);
    return () => {
      window.clearTimeout(id);
      setStuck(false);
    };
  }, [held]);
  useEffect(() => {
    if (!dirty && !word) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [dirty, word]);

  /** The saved revision, or null when it was not saved. */
  async function put(body: string, deliver: boolean): Promise<number | null> {
    try {
      const saved = await saveUrgentDocResult(it.key, { revision: rev, text: body, deliver });
      const next = saved.revision || rev + 1;
      setRev(next);
      setBase(body);
      setSavedAt(new Date().toISOString());
      return next;
    } catch (e) {
      const f = faultOf(e);
      logApiError("sos.save", e);
      // The answer was lost, not necessarily the save: the case is read
      // before anything is sent again.
      const w = await read();
      if (deliver && w?.item.status === "completed") return w.item.revision;
      setNote(f === "conflict" ? t("work.conflict") : f === "invalid" ? t(bare ? "desk.bare" : places.length ? "desk.places" : "common.invalid") : f === "denied" || f === "gone" ? t("work.locked") : faultText(t, e));
      return null;
    }
  }
  async function guarded(run: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      await run();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const tooLong = text.length > DOC_TEXT_MAX;
  const saveDraft = () =>
    guarded(async () => {
      if (tooLong) return setNote(t("work.textLong", { max: fmtUzs(DOC_TEXT_MAX) }));
      if ((await put(text, false)) !== null) {
        setPlain(false);
        await read();
      }
    });
  const deliver = () =>
    guarded(async () => {
      setTab("mine");
      if (!text.trim()) return setNote(t("work.textEmpty"));
      if (tooLong) return setNote(t("work.textLong", { max: fmtUzs(DOC_TEXT_MAX) }));
      if (bare) return setNote(t("desk.bare"));
      if (openPlaces(template, text).length) return setNote(t("desk.places"));
      if (!(await confirmDialog({ title: t("work.deliverTitle"), text: t("work.deliverText"), confirmLabel: t("work.deliver"), cancelLabel: t("common.back"), tone: "primary" }))) return;
      // What Word saved goes exactly as the server read it.
      if ((await put(wordly ? base : text, true)) === null) return;
      notify.success(t("work.delivered"));
      await onChanged();
    });
  const openWord = () =>
    guarded(async () => {
      setOpening(true);
      try {
        let at: number | null = rev;
        if (dirty) at = await put(text, false);
        if (at === null) return;
        setWord(await openDocEditor(it.key, at));
      } catch (e) {
        logApiError("sos.word", e);
        await read();
        setNote(faultOf(e) === "conflict" ? t("work.conflict") : t("desk.wordFail"));
      } finally {
        setOpening(false);
      }
    });
  const dropWord = () =>
    guarded(async () => {
      if (!(await confirmDialog({ title: t("desk.wordDropTitle"), text: t("desk.wordDropText"), confirmLabel: t("desk.wordDrop"), cancelLabel: t("common.back"), tone: "danger" }))) return;
      try {
        await releaseDocEditor(it.key, session, rev);
      } catch (e) {
        setNote(faultText(t, e));
      }
      await read();
    });
  async function use(source: string) {
    if (text.trim() && text !== source && !(await confirmDialog({ title: t("desk.replaceTitle"), text: t(wordly ? "desk.toPlainText" : "desk.replaceText"), confirmLabel: t("desk.replace"), cancelLabel: t("common.back"), tone: "primary" }))) return;
    if (wordly) setPlain(true);
    setText(source);
    setTab("mine");
  }
  async function toPlain() {
    if (await confirmDialog({ title: t("desk.toPlainTitle"), text: t("desk.toPlainText"), confirmLabel: t("desk.toPlain"), cancelLabel: t("common.back"), tone: "danger" })) setPlain(true);
  }
  async function copy(source: string) {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(source);
      window.setTimeout(() => setCopied(""), 1800);
    } catch {
      notify.error(t("common.error"));
    }
  }
  async function getTemplate() {
    try {
      saveBlob(await getDocTemplate(templateUrl), docFileName(title, "docx"));
    } catch (e) {
      logApiError("sos.template", e);
      notify.error(t("doc.fileFail"));
    }
  }
  function move(e: KeyboardEvent) {
    const i = TABS.indexOf(tab);
    const to = e.key === "ArrowRight" ? (i + 1) % 3 : e.key === "ArrowLeft" ? (i + 2) % 3 : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(TABS[to]);
    document.getElementById(`dd-${it.key}-${TABS[to]}`)?.focus();
  }

  const source = tab === "agent" ? (ws?.agentText ?? "") : template;
  const state = locked ? t("work.locked") : opening ? t("desk.wordOpening") : held && !stuck ? t("desk.wordSaving") : dirty ? t("common.unsaved") : savedAt ? t("work.savedAt", { time: shortDateTime(savedAt, locale) }) : t("work.draftHidden");

  return (
    <>
      {now.roomId ? <SosContact roomId={now.roomId} peer="client" name={it.client} subject={title} /> : null}
      <div className="swk-desk dd" data-ai-id="sos.desk">
        <div className="dd-tabs" role="tablist" aria-label={t("desk.tabs")} onKeyDown={move}>
          {TABS.map((k) => {
            const Icon = TAB_ICON[k];
            return (
              <button key={k} type="button" role="tab" id={`dd-${it.key}-${k}`} aria-selected={tab === k} aria-controls={`dd-${it.key}-p`} tabIndex={tab === k ? 0 : -1} className={k === "agent" && ws?.agent === "writing" ? "is-busy" : undefined} onClick={() => setTab(k)} data-ai-id={`sos.desk.${k}`}>
                <Icon aria-hidden />
                {t(`desk.${k}`)}
              </button>
            );
          })}
        </div>

        <div id={`dd-${it.key}-p`} role="tabpanel" aria-labelledby={`dd-${it.key}-${tab}`} className="dd-panel">
          {tab === "mine" ? (
            <>
              {theirs !== null ? (
                <div className="dd-diff" role="alert" data-ai-id="sos.desk.conflict">
                  <b>{t("desk.conflict")}</b>
                  <div>
                    <section>
                      <h4>{t("desk.theirs")}</h4>
                      <pre>{theirs}</pre>
                      <button type="button" className="btn btn--line" onClick={() => (setText(theirs), setTheirs(null))}>{t("desk.takeTheirs")}</button>
                    </section>
                    <section>
                      <h4>{t("desk.ours")}</h4>
                      <pre>{text}</pre>
                      <button type="button" className="btn btn--pri" onClick={() => setTheirs(null)}>{t("desk.keepOurs")}</button>
                    </section>
                  </div>
                </div>
              ) : (
                <label className="swk-paper">
                  <span className="sr-only">{t("work.editor")}</span>
                  <textarea rows={14} value={text} onChange={(e) => setText(e.target.value)} readOnly={!editable} disabled={busy} placeholder={t("work.editor")} data-ai-id="sos.work.editor" />
                </label>
              )}
              {wordly && !held ? (
                <p className="dd-line t-blue" data-ai-id="sos.desk.docx">
                  <FileType2 aria-hidden />
                  <span>{t("desk.docx")}</span>
                  <button type="button" onClick={() => void toPlain()}>{t("desk.toPlain")}</button>
                </p>
              ) : null}
              {places.length ? (
                <div className="dd-places" data-ai-id="sos.desk.places">
                  <b>{t("desk.places")}</b>
                  {places.map((p) => <span key={p}>{p.slice(1, -1)}</span>)}
                </div>
              ) : null}
            </>
          ) : !ws ? (
            fault ? (
              <p className="dd-line t-amber" role="alert">
                <span>{t("desk.fail")}</span>
                <button type="button" onClick={() => void read()}>{t("common.retry")}</button>
              </p>
            ) : (
              <WsxSkeleton label={t("common.loading")} />
            )
          ) : tab === "agent" && ws.agent !== "ready" ? (
            <p className={`dd-wait${ws.agent === "writing" ? " is-busy" : ""}`} role="status" data-ai-id="sos.desk.agent-state">
              <Sparkles aria-hidden />
              {t(ws.agent === "writing" ? "desk.writing" : "desk.none")}
            </p>
          ) : (
            <>
              <div className="swk-paper dd-source"><pre tabIndex={0} aria-label={t(`desk.${tab}`)}>{source}</pre></div>
              <div className="dd-source__a">
                <button type="button" className="btn btn--pri" onClick={() => void use(source)} disabled={locked || !!session || busy || theirs !== null} data-ai-id="sos.desk.use">
                  <PenLine aria-hidden />
                  {t("desk.use")}
                </button>
                <button type="button" className="btn btn--line" onClick={() => void copy(source)}>
                  {copied === source ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {t(copied === source ? "desk.copied" : "desk.copy")}
                </button>
                {tab === "template" && templateUrl ? (
                  <button type="button" className="btn btn--line" onClick={() => void getTemplate()} data-ai-id="sos.desk.file">
                    <Download aria-hidden />
                    {t("desk.file")}
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>

        {held && stuck ? (
          <p className="dd-line t-amber" role="alert" data-ai-id="sos.desk.stuck">
            <span>{t("desk.wordStuck")}</span>
            <button type="button" onClick={() => void openWord()} disabled={busy}>{t("desk.wordAgain")}</button>
            <button type="button" onClick={() => void dropWord()} disabled={busy}>{t("desk.wordDrop")}</button>
          </p>
        ) : null}
        {note ? <p className="wsx-err" role="alert">{note}</p> : null}
        <div className="swk-bar">
          <span className={`swk-state${dirty || held ? " is-dirty" : ""}`}>
            <span aria-live="polite" data-ai-id="sos.work.saved">{state}</span>
            {text.length > DOC_TEXT_MAX * 0.8 ? <small className="sx-num">{fmtUzs(text.length)} / {fmtUzs(DOC_TEXT_MAX)}</small> : null}
          </span>
          {ws ? (
            <button type="button" className="btn btn--line" onClick={() => void openWord()} disabled={locked || busy || held || theirs !== null} aria-busy={opening || undefined} data-ai-id="sos.desk.word">
              <FileType2 aria-hidden />
              {t("desk.word")}
            </button>
          ) : null}
          {dirty ? (
            <button type="button" className="btn btn--line" onClick={() => void saveDraft()} disabled={!editable || busy} data-ai-id="sos.work.save">
              <Save aria-hidden />
              {busy && !opening ? t("common.saving") : t("work.saveDraft")}
            </button>
          ) : null}
          <button type="button" className="btn btn--pri" onClick={() => void deliver()} disabled={locked || busy || !!session || theirs !== null} data-ai-id="sos.work.deliver">
            <SendHorizontal aria-hidden />
            {t("desk.deliver")}
          </button>
        </div>
      </div>
      {word ? (
        <WordWindow
          ed={word}
          title={title}
          onClose={() => {
            setWord(null);
            void read();
          }}
          onFail={() => {
            setWord(null);
            setNote(t("desk.wordFail"));
            void read();
          }}
        />
      ) : null}
    </>
  );
}

// Word over the whole screen. Closing it hands the text to the server; the
// desk waits for that before the document can be sent.
function WordWindow({ ed, title, onClose, onFail }: { ed: EditorOpen; title: string; onClose: () => void; onFail: () => void }) {
  const t = useTranslations("wsos");
  const host = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const { status } = useOnlyOffice({ hostRef: host, config: ed.config, serverUrl: ed.serverUrl, mountKey: ed.sessionId, onDocState: setPending, onDocError: () => notify.error(t("common.error"), { id: "sos-word" }) });
  const fail = useRef(onFail);
  useEffect(() => {
    fail.current = onFail;
  });
  useEffect(() => {
    if (status === "error") fail.current();
  }, [status]);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const flow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    close.current?.focus();
    return () => {
      document.body.style.overflow = flow;
      back?.focus?.();
    };
  }, []);
  return createPortal(
    <div className="dd-word" role="dialog" aria-modal="true" aria-label={title} data-ai-id="sos.desk.word-window">
      <header>
        <FileType2 aria-hidden />
        <b>{title}</b>
        <small aria-live="polite">{status === "loading" ? t("desk.wordOpening") : pending ? t("common.unsaved") : t("desk.wordHint")}</small>
        <button ref={close} type="button" className="btn btn--pri" onClick={onClose}>
          <X aria-hidden />
          {t("desk.wordClose")}
        </button>
      </header>
      <div ref={host} className="dd-word__host" />
    </div>,
    document.body,
  );
}
