"use client";

import "./lawyerAi.css";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ClipboardList, Copy, FolderInput, History, Pencil, Play, RefreshCw, Save, ShieldCheck, Trash2 } from "lucide-react";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { Skeleton, ErrorState } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import { fmtDuration, shortDateTime } from "@/lib/date";
import { getWorkspaceFileBlob, getLawyerClients } from "@/lib/services/backend";
import {
  acceptRecording,
  attachRecording,
  deleteRecording,
  getRecording,
  getTranscript,
  getTranscriptVersion,
  giveConsent,
  renameRecording,
  retranscribe,
  saveTranscript,
  summarizeRecording,
  type Recording,
  type RecordingSummary,
  type TranscriptVersion,
} from "@/lib/lawyerAi/api";
import { laiErrorKind, noteLaiError } from "@/lib/lawyerAi/gate";
import { draftDirty, draftEdit, draftOf, draftReload, draftSaved, type TranscriptDraft } from "@/lib/lawyerAi/text";
import { LaiNote, RecStatus, useLaiErrorText } from "./bits";

import { humanText } from "@/lib/humanText";
const POLL_MS = 15_000;

// One recording: listen, read and correct the transcript (saved as a new
// version; a newer version saved elsewhere is caught and reloaded), the AI
// summary with action items and facts, retranscribe, rename, attach to a
// client, delete the audio only or everything.
export default function RecordingDetail({ id, reloadKey, onClose, onChanged }: { id: string; reloadKey: number; onClose: () => void; onChanged: (r: Recording | null) => void }): ReactElement {
  const t = useTranslations("lawyerAi.rec");
  const locale = useLocale();
  const errText = useLaiErrorText();
  const [rec, setRec] = useState<Recording | null>(null);
  const [fail, setFail] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<TranscriptDraft | null>(null);
  const [versions, setVersions] = useState<TranscriptVersion[]>([]);
  const [conflict, setConflict] = useState(false);
  // Shown above the text, while Save is under it: brought into view.
  const conflictRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (conflict) conflictRef.current?.scrollIntoView({ block: "center" });
  }, [conflict]);
  const [lost, setLost] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState("");
  const [summary, setSummary] = useState<RecordingSummary | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [audio, setAudio] = useState<{ url: string } | { error: true } | null>(null);
  const [opening, setOpening] = useState(false);
  const [viewing, setViewing] = useState<{ version: number; text: string } | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = !!draft && draftDirty(draft);
  }, [draft]);

  const got = useRef(false);
  const load = useCallback(async () => {
    const r = await getRecording(id, true);
    got.current = true;
    setRec(r);
    setFail(null);
    if (r.summary) setSummary(r.summary);
    setVersions(r.versions);
    if (r.status === "done") {
      // The text may come with the recording or on its own route.
      let text = r.text;
      let version = r.version;
      let vs = r.versions;
      if (text === null) {
        const tr = await getTranscript(id);
        text = tr.text;
        version = tr.version || version;
        vs = tr.versions.length ? tr.versions : vs;
      }
      setVersions(vs);
      // Never overwrite the lawyer's unsaved edit on a background refresh.
      if (!dirtyRef.current) setDraft(draftOf(text ?? "", version));
    }
    return r;
  }, [id]);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(load)
      .catch((e) => {
        if (!alive) return;
        if (noteLaiError("recordings", e)) return onClose();
        // A background refresh that fails must not take the text being
        // edited off the screen: the next event or poll tries again.
        if (!got.current) setFail(e);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, attempt, reloadKey]);

  // While it is being transcribed, look again now and then: the realtime
  // event may be missed (a dropped connection).
  const working = rec?.status === "queued" || rec?.status === "processing";
  useEffect(() => {
    if (!working) return;
    const h = setInterval(() => setAttempt((n) => n + 1), POLL_MS);
    return () => clearInterval(h);
  }, [working]);

  useEffect(() => () => {
    if (audio && "url" in audio) URL.revokeObjectURL(audio.url);
  }, [audio]);

  async function listen() {
    if (!rec?.audioFileId || opening) return;
    setOpening(true);
    setAudio(null);
    try {
      const blob = await getWorkspaceFileBlob(rec.audioFileId);
      setAudio({ url: URL.createObjectURL(blob) });
    } catch {
      setAudio({ error: true });
    } finally {
      setOpening(false);
    }
  }

  async function save() {
    if (!draft || !rec || saving) return;
    setSaving(true);
    try {
      const tr = await saveTranscript(rec.id, draft.text, draft.base);
      setDraft(draftSaved(draft, tr.version, tr.text));
      if (tr.versions.length) setVersions(tr.versions);
      else setVersions((v) => [{ version: tr.version, createdAt: new Date().toISOString(), source: "edit" }, ...v.filter((x) => x.version !== tr.version)]);
      setConflict(false);
      notify.success(t("textSaved"));
    } catch (e) {
      if (laiErrorKind(e) === "conflict") setConflict(true);
      else if (!noteLaiError("recordings", e)) notify.error(errText(e));
    } finally {
      setSaving(false);
    }
  }
  async function reloadAfterConflict() {
    if (!draft || !rec) return;
    try {
      const tr = await getTranscript(rec.id);
      const r = draftReload(draft, tr.text, tr.version);
      setDraft(r.draft);
      setLost(r.lost);
      if (tr.versions.length) setVersions(tr.versions);
      setConflict(false);
    } catch (e) {
      notify.error(errText(e));
    }
  }
  async function act(key: string, fn: () => Promise<unknown>, ok?: string) {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
      if (ok) notify.success(ok);
    } catch (e) {
      if (noteLaiError("recordings", e)) onClose();
      else notify.error(errText(e));
    } finally {
      setBusy("");
    }
  }
  async function showVersion(n: number) {
    await act(`v${n}`, async () => {
      const v = await getTranscriptVersion(id, n);
      setViewing({ version: n, text: v.text });
    });
  }
  async function remove(keepTranscript: boolean) {
    const ok = await confirmDialog({
      title: keepTranscript ? t("deleteAudioTitle") : t("deleteAllTitle"),
      text: keepTranscript ? t("deleteAudioText") : t("deleteAllText"),
      tone: "danger",
      confirmLabel: keepTranscript ? t("deleteAudio") : t("deleteAll"),
    });
    if (!ok) return;
    await act("del", async () => {
      await deleteRecording(id, keepTranscript);
      notify.success(keepTranscript ? t("audioDeleted") : t("deleted"));
      if (keepTranscript) {
        setAudio(null);
        onChanged(await load());
      } else {
        onChanged(null);
        onClose();
      }
    });
  }

  async function consent() {
    const ok = await confirmDialog({ title: t("consentAskTitle"), text: t("consentAskText"), confirmLabel: t("consentAskYes") });
    if (!ok) return;
    await act("consent", async () => { await giveConsent(id); onChanged(await load()); }, t("consentSaved"));
  }

  const fmt = (v: string) => (v ? shortDateTime(v, locale) : "");
  const dirty = !!draft && draftDirty(draft);

  return (
    <Modal open onClose={onClose} title={rec?.title || t("detailTitle")} size="xl" dirty={dirty}>
      {fail ? (
        <ErrorState error={fail} title={t("loadFailed")} onRetry={() => setAttempt((n) => n + 1)} compact />
      ) : !rec ? (
        <Skeleton rows={4} />
      ) : (
        <div className="lai-det" data-ai-id="lawyer-ai.recording" data-ai-private>
          <div className="lai-det__head">
            <RecStatus status={rec.status} />
            <span className="lai-det__meta">{[rec.clientName, fmt(rec.recordedAt || rec.createdAt), fmtDuration(rec.durationSec, locale), t.has(`lang.${rec.language}`) ? t(`lang.${rec.language}`) : ""].filter(Boolean).join(" · ")}</span>
          </div>
          {renaming !== null ? (
            <form
              className="lai-rename"
              onSubmit={(e) => {
                e.preventDefault();
                const v = renaming.trim();
                if (!v) return;
                void act("rename", async () => {
                  const r = await renameRecording(id, v);
                  const next = { ...rec, ...(r.id ? r : {}), title: r.title || v };
                  setRec(next);
                  onChanged(next);
                  setRenaming(null);
                }, t("renamed"));
              }}
            >
              <input type="text" value={renaming} maxLength={160} onChange={(e) => setRenaming(e.target.value)} aria-label={t("titleLabel")} autoFocus />
              <button type="submit" className="btn btn--pri btn--sm" disabled={!renaming.trim() || busy === "rename"}>
                <Check aria-hidden />
                {t("save")}
              </button>
              <button type="button" className="btn btn--line btn--sm" onClick={() => setRenaming(null)} disabled={busy === "rename"}>
                {t("cancel")}
              </button>
            </form>
          ) : null}

          {rec.status === "failed" ? <p className="lai-err" role="alert">{t("failedText")}</p> : null}
          {rec.consent === false && rec.status !== "done" ? <p className="lai-conflict lai-conflict--soft">{t("noConsentText")}</p> : null}
          {working && rec.consent !== false ? (
            <p className="lai-wait" role="status">
              <span className="rf__spinner" aria-hidden />
              {t("processingText")}
            </p>
          ) : null}
          {rec.status === "offered" ? <p className="lai-lead">{t("offeredText")}</p> : null}

          <div className="lai-det__acts">
            {rec.status === "offered" ? (
              <button type="button" className="btn btn--pri btn--sm" onClick={() => void act("accept", async () => { const r = await acceptRecording(id); onChanged(r); await load(); }, t("accepted"))} disabled={!!busy}>
                <Check aria-hidden />
                {t("accept")}
              </button>
            ) : null}
            {rec.audioFileId && !(audio && "url" in audio) ? (
              <button type="button" className="btn btn--soft btn--sm" onClick={() => void listen()} disabled={opening} aria-busy={opening || undefined}>
                {opening ? <span className="rf__spinner" aria-hidden /> : <Play aria-hidden />}
                {opening ? t("opening") : t("listen")}
              </button>
            ) : null}
            {rec.consent === false ? (
              <button type="button" className="btn btn--soft btn--sm" onClick={() => void consent()} disabled={!!busy}>
                <ShieldCheck aria-hidden />
                {t("giveConsent")}
              </button>
            ) : null}
            <button type="button" className="btn btn--line btn--sm" onClick={() => setRenaming(rec.title)} disabled={!!busy || renaming !== null}>
              <Pencil aria-hidden />
              {t("rename")}
            </button>
            <button type="button" className="btn btn--line btn--sm" onClick={() => setAttachOpen(true)} disabled={!!busy}>
              <FolderInput aria-hidden />
              {t("attach")}
            </button>
            {rec.status === "done" || rec.status === "failed" ? (
              <button type="button" className="btn btn--line btn--sm" onClick={() => void act("re", async () => { const r = await retranscribe(id); onChanged(r.id ? r : { ...rec, status: "queued" }); await load(); }, t("retranscribing"))} disabled={!!busy}>
                <RefreshCw aria-hidden />
                {t("retranscribe")}
              </button>
            ) : null}
            {rec.audioFileId ? (
              <button type="button" className="btn btn--line btn--sm lai-danger" onClick={() => void remove(true)} disabled={!!busy}>
                <Trash2 aria-hidden />
                {t("deleteAudio")}
              </button>
            ) : null}
            <button type="button" className="btn btn--line btn--sm lai-danger" onClick={() => void remove(false)} disabled={!!busy}>
              <Trash2 aria-hidden />
              {t("deleteAll")}
            </button>
          </div>

          {rec.audioFileId && audio ? (
            <div className="lai-audio">
              {"url" in audio ? (
                <audio controls autoPlay src={audio.url} aria-label={t("audio")} />
              ) : (
                <p className="lai-err" role="alert">
                  {t("audioFailed")}
                </p>
              )}
            </div>
          ) : null}

          {draft ? (
            <div className="lai-det__grid">
              <section className="lai-trans">
                <div className="lai-trans__h">
                  <h3 className="lai-h3">{t("transcript")}</h3>
                  <small>{draft.base ? t("versionN", { n: draft.base }) : ""}</small>
                </div>
                {conflict ? (
                  <div ref={conflictRef} className="lai-conflict" role="alert">
                    <span>{t("conflict")}</span>
                    <button type="button" className="btn btn--pri btn--sm" onClick={() => void reloadAfterConflict()}>
                      <RefreshCw aria-hidden />
                      {t("reload")}
                    </button>
                  </div>
                ) : null}
                {lost ? (
                  <div className="lai-conflict lai-conflict--soft">
                    <span>{t("lostEdit")}</span>
                    <button type="button" className="btn btn--line btn--sm" onClick={() => navigator.clipboard.writeText(lost).then(() => notify.success(t("copied")), () => undefined)}>
                      <Copy aria-hidden />
                      {t("copyMine")}
                    </button>
                    <button type="button" className="btn btn--line btn--sm" onClick={() => setLost("")}>
                      {t("dismiss")}
                    </button>
                  </div>
                ) : null}
                <textarea rows={12} value={draft.text} onChange={(e) => setDraft(draftEdit(draft, e.target.value))} aria-label={t("transcript")} placeholder={t("transcriptEmpty")} />
                <div className="lai-go">
                  <button type="button" className="btn btn--pri btn--sm" onClick={() => void save()} disabled={!dirty || saving || conflict}>
                    <Save aria-hidden />
                    {saving ? t("saving") : t("saveText")}
                  </button>
                  {dirty ? <small className="lai-hint">{t("unsaved")}</small> : null}
                </div>
                {versions.length ? (
                  <details className="lai-hist">
                    <summary>
                      <History aria-hidden />
                      {t("versions", { n: versions.length })}
                    </summary>
                    <ul className="lai-vers">
                      {versions.map((v) => (
                        <li key={v.version}>
                          <span>
                            {t("versionN", { n: v.version })}
                            {v.createdAt ? ` · ${fmt(v.createdAt)}` : ""}
                            {v.source ? ` · ${t.has(`vsource.${v.source}`) ? t(`vsource.${v.source}`) : humanText(v.source)}` : ""}
                          </span>
                          {v.version !== draft.base ? (
                            <button type="button" className="btn btn--line btn--sm" onClick={() => void showVersion(v.version)} disabled={busy === `v${v.version}`}>
                              {t("view")}
                            </button>
                          ) : (
                            <em className="lai-tag">{t("current")}</em>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {viewing ? (
                  <div className="lai-oldv">
                    <b>{t("versionN", { n: viewing.version })}</b>
                    <p>{viewing.text}</p>
                    <div className="lai-go">
                      <button type="button" className="btn btn--soft btn--sm" onClick={() => { setDraft(draftEdit(draft, viewing.text)); setViewing(null); }}>
                        {t("useVersion")}
                      </button>
                      <button type="button" className="btn btn--line btn--sm" onClick={() => setViewing(null)}>
                        {t("close")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>

              <section className="lai-sumbox">
                <h3 className="lai-sec__t">
                  <ClipboardList aria-hidden />
                  {t("summary")}
                </h3>
                {summary ? (
                  <>
                    {summary.summary ? <p className="lai-sum__text">{summary.summary}</p> : null}
                    {summary.actionItems.length ? (
                      <>
                        <small className="lai-sec__s">{t("actionItems")}</small>
                        <ul>
                          {summary.actionItems.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    {summary.keyFacts.length ? (
                      <>
                        <small className="lai-sec__s">{t("keyFacts")}</small>
                        <ul>
                          {summary.keyFacts.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    <LaiNote />
                  </>
                ) : (
                  <p className="lai-hint">{t("summaryHint")}</p>
                )}
                <button type="button" className="btn btn--soft btn--sm lai-self-start" onClick={() => void act("sum", async () => setSummary(await summarizeRecording(id)))} disabled={!!busy} aria-busy={busy === "sum" || undefined}>
                  <ClipboardList aria-hidden />
                  {busy === "sum" ? t("summing") : summary ? t("summaryAgain") : t("makeSummary")}
                </button>
              </section>
            </div>
          ) : null}
        </div>
      )}
      {attachOpen && rec ? (
        <AttachDialog
          current={rec.clientId}
          onClose={() => setAttachOpen(false)}
          busy={busy === "attach"}
          onPick={(clientId) =>
            act("attach", async () => {
              await attachRecording(id, { client_id: clientId });
              setAttachOpen(false);
              onChanged(await load());
            }, t("attached"))
          }
        />
      ) : null}
    </Modal>
  );
}

function AttachDialog({ current, busy, onClose, onPick }: { current: string; busy: boolean; onClose: () => void; onPick: (clientId: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.rec");
  const [opts, setOpts] = useState<{ value: string; label: string }[] | null>(null);
  const [v, setV] = useState(current);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    getLawyerClients()
      .then((xs) => alive && setOpts(xs.map((c) => ({ value: c.id, label: c.name || c.phone || c.id }))))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [attempt]);
  return (
    <Modal
      open
      onClose={onClose}
      title={t("attachTitle")}
      busy={busy}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn--pri" onClick={() => onPick(v)} disabled={!v || v === current || busy} aria-busy={busy || undefined}>
            {t("attachDo")}
          </button>
        </>
      }
    >
      <div className="lai-form">
        <p className="lai-hint">{t("attachText")}</p>
        {failed ? <ErrorState title={t("clientsFailed")} compact onRetry={() => { setFailed(false); setAttempt((n) => n + 1); }} /> : (
        <Select value={v} onChange={setV} options={opts ?? []} ariaLabel={t("linkClient")} placeholder={opts === null ? t("loading") : opts.length ? t("choose") : t("nothing")} search disabled={!opts?.length} />
        )}
      </div>
    </Modal>
  );
}
