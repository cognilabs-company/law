"use client";

import "./recordingPlayer.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import AiRating from "@/components/ai/AiRating";
import { IconAlert, IconCopy, IconDownload, IconMic, IconRefresh } from "@/components/icons";
import { notify } from "@/lib/toast";
import { dateTimeFull } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { getWorkspaceFileBlob } from "@/lib/services/backend";
import { clock, getFileTranscript, requestTranscript, segmentAt, transcriptBusy, type CallRecordingRef, type Transcript } from "@/lib/services/callRecordings";

const POLL_MS = 15_000;

export type RecordingItem = { id: string; name: string; createdAt: string; callRecording: CallRecordingRef | null; transcript: Transcript | null };

// A filed call recording (part 2 contract 2026-12-03 §3.3): the audio, then
// its one-time transcript underneath — status while it is queued or being
// made (roughly as long as the call), the text by segments once ready, each
// timestamp seeking the player. A failed run can be retried by the lawyer.
export default function RecordingPlayer({ item, onClose }: { item: RecordingItem | null; onClose: () => void }) {
  const t = useTranslations("callRecording.player");
  return (
    <Modal open={!!item} onClose={onClose} title={item?.name || t("title")} size="lg" aiId="files.recording">
      {item ? <PlayerBody key={item.id} item={item} /> : null}
    </Modal>
  );
}

function PlayerBody({ item }: { item: RecordingItem }) {
  const t = useTranslations("callRecording.player");
  const locale = useLocale();
  const audio = useRef<HTMLAudioElement>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [src, setSrc] = useState("");
  const [audioErr, setAudioErr] = useState(false);
  const [loadTry, setLoadTry] = useState(0);
  const [tr, setTr] = useState<Transcript | null>(item.transcript);
  const [starting, setStarting] = useState(false);
  const [now, setNow] = useState(0);
  const rec = item.callRecording;
  const canRun = !!(rec?.roomId && rec.callId);

  // The bytes through the authed proxy, played from a blob URL.
  useEffect(() => {
    let alive = true;
    let url = "";
    getWorkspaceFileBlob(item.id)
      .then((b) => {
        if (!alive) return;
        url = URL.createObjectURL(b);
        setBlob(b);
        setSrc(url);
        setAudioErr(false);
      })
      .catch(() => alive && setAudioErr(true));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item.id, loadTry]);

  // The stored transcript on open, then every 15 s while it is being made.
  const busy = transcriptBusy(tr);
  useEffect(() => {
    const ctl = new AbortController();
    const load = () =>
      getFileTranscript(item.id, ctl.signal)
        .then((x) => x && setTr(x))
        .catch(() => undefined);
    void load();
    if (!busy) return () => ctl.abort();
    const iv = window.setInterval(load, POLL_MS);
    return () => {
      ctl.abort();
      window.clearInterval(iv);
    };
  }, [item.id, busy]);

  async function start() {
    if (!rec || starting) return;
    setStarting(true);
    try {
      const x = await requestTranscript(rec.roomId, rec.callId);
      setTr(x && x.status !== "none" ? x : { ...(x ?? emptyTranscript()), status: "queued" });
    } catch (e) {
      notify.error(t("startFailed"), { id: `rec-tr:${item.id}`, error: e });
    } finally {
      setStarting(false);
    }
  }

  function seek(sec: number) {
    const el = audio.current;
    if (!el) return;
    el.currentTime = sec;
    setNow(sec);
    void el.play().catch(() => undefined);
  }

  async function copy() {
    const text = tr?.text || tr?.segments.map((s) => s.text).join("\n") || "";
    try {
      await navigator.clipboard.writeText(text);
      notify.success(t("copied"), { id: `rec-copy:${item.id}` });
    } catch {
      notify.error(t("copyFailed"), { id: `rec-copy:${item.id}` });
    }
  }

  const duration = rec?.durationSeconds || tr?.durationSeconds || 0;
  const at = rec?.startedAt || item.createdAt;
  const meta = [rec?.clientName ? t("client", { name: rec.clientName }) : "", duration ? t("duration", { time: clock(duration) }) : "", at ? dateTimeFull(at, locale) : ""].filter(Boolean);
  const status = tr?.status ?? "none";
  const segs = tr?.segments ?? [];
  const playing = segmentAt(segs, now);

  return (
    <div className="rcp" data-transcript={status}>
      <div className="rcp__head">
        <span className="rcp__ic" aria-hidden>
          <IconMic />
        </span>
        <p className="rcp__meta">
          {meta.map((m, i) => (
            <span key={i}>{m}</span>
          ))}
        </p>
      </div>

      <div className="rcp__audio">
        {src ? (
          <audio ref={audio} src={src} controls preload="metadata" aria-label={t("audio")} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} />
        ) : audioErr ? (
          <p className="rcp__err" role="alert">
            <IconAlert aria-hidden />
            <span>{t("loadFailed")}</span>
            <button type="button" className="btn btn--line btn--sm" onClick={() => setLoadTry((n) => n + 1)}>
              {t("retry")}
            </button>
          </p>
        ) : (
          <p className="rcp__wait" role="status">
            <span className="rcp__spin" aria-hidden />
            {t("loading")}
          </p>
        )}
      </div>

      <section className="rcp__tr" aria-labelledby={`rcp-h-${item.id}`}>
        <header className="rcp__trh">
          <h3 id={`rcp-h-${item.id}`}>{t("transcript")}</h3>
          <span className="rcp__badge" data-status={status}>
            {t(`status.${status}`)}
          </span>
        </header>

        {status === "ready" ? (
          segs.length ? (
            <ol className="rcp__segs">
              {segs.map((s, i) => (
                <li key={i} className={i === playing ? "is-on" : undefined}>
                  <button type="button" className="rcp__ts sx-num" onClick={() => seek(s.start)} aria-label={t("seek", { time: clock(s.start) })} disabled={!src}>
                    {clock(s.start)}
                  </button>
                  <span>{s.text}</span>
                </li>
              ))}
            </ol>
          ) : tr?.text ? (
            <p className="rcp__text">{tr.text}</p>
          ) : (
            <p className="rcp__note">{t("emptyText")}</p>
          )
        ) : (
          <div className="rcp__state" role="status">
            {busy ? <span className="rcp__spin" aria-hidden /> : null}
            <p>{status === "failed" && tr?.errorCode && t.has(`error.${tr.errorCode}`) ? t(`error.${tr.errorCode}`) : t(`statusText.${status}`)}</p>
            {(status === "none" || status === "failed") && canRun ? (
              <button type="button" className="btn btn--pri btn--sm" onClick={() => void start()} disabled={starting}>
                <IconRefresh aria-hidden />
                {starting ? t("starting") : status === "failed" ? t("retryRun") : t("start")}
              </button>
            ) : null}
          </div>
        )}

        {status === "ready" ? <AiRating hint={tr?.feedback} compact askKey="askTranscript" className="rcp__rate" /> : null}
      </section>

      <div className="rcp__acts">
        {status === "ready" && (segs.length || tr?.text) ? (
          <button type="button" className="btn btn--line btn--sm" onClick={() => void copy()}>
            <IconCopy aria-hidden />
            {t("copy")}
          </button>
        ) : null}
        <button type="button" className="btn btn--line btn--sm" onClick={() => blob && saveBlob(blob, item.name)} disabled={!blob}>
          <IconDownload aria-hidden />
          {t("download")}
        </button>
      </div>
    </div>
  );
}

const emptyTranscript = (): Transcript => ({ status: "none", text: "", language: "", segments: [], durationSeconds: 0, completedAt: "", errorCode: "", retryAfter: 0, feedback: null });
