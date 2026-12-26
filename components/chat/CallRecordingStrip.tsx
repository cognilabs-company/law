"use client";

import "./callRecordingStrip.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { fmtDateTime } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { ApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { subscribeRoomCallEvents } from "@/lib/callEvents";
import { getCallRecordingFile, listCalls, type CallSession } from "@/lib/services/backend";
import { IconClose, IconDownload, IconRecord } from "@/components/icons";

// The newest call of this chat whose recording was made on the server (the
// mobile app starts those) can be downloaded here (2026-11-21 §11). Closing
// the strip hides that recording until the page is opened again.
const LIVE = new Set(["active", "ringing", "scheduled"]);
// The file is written a moment after the recording stops.
const REREAD_MS = [4000, 20000];

export default function CallRecordingStrip({ roomId }: { roomId: string }) {
  const t = useTranslations("call.serverRec");
  const locale = useLocale();
  const [call, setCall] = useState<CallSession | null>(null);
  const [busy, setBusy] = useState(false);
  const hidden = useRef<Set<string>>(new Set());

  const read = useCallback(
    () =>
      listCalls(roomId)
        .then((calls) => {
          const done = calls.filter((c) => c.recording.ready && !LIVE.has(c.status) && !hidden.current.has(c.id));
          setCall(done.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0] ?? null);
        })
        .catch(() => undefined),
    [roomId],
  );
  useEffect(() => {
    void read();
    let timers: ReturnType<typeof setTimeout>[] = [];
    const off = subscribeRoomCallEvents(roomId, (e) => {
      if (e.event !== "call.ended" && e.event !== "call.recording_stopped") return;
      timers.forEach(clearTimeout);
      timers = REREAD_MS.map((ms) => setTimeout(() => void read(), ms));
    });
    return () => { off(); timers.forEach(clearTimeout); };
  }, [roomId, read]);

  if (!call) return null;
  const when = fmtDateTime(call.startedAt, locale);
  async function download() {
    if (!call || busy) return;
    setBusy(true);
    try {
      const { blob, name } = await getCallRecordingFile(roomId, call.id);
      saveBlob(blob, name || "tezkor-himoya-call.mp4");
    } catch (e) {
      const wait = e instanceof ApiError && e.code === "recording_file_not_ready";
      if (wait) notify.info(t("notReady"), { id: "call-server-rec" });
      else notify.error(t("failed"), { id: "call-server-rec", error: e });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="crstrip" aria-label={t("title")}>
      <span className="crstrip__ic" aria-hidden><IconRecord /></span>
      <span className="crstrip__tx">
        <b>{t("title")}</b>
        <small>{when}</small>
      </span>
      <button type="button" className="crstrip__go" onClick={() => void download()} disabled={busy} aria-busy={busy}>
        <IconDownload />
        {busy ? t("loading") : t("download")}
      </button>
      <button type="button" className="crstrip__x" aria-label={t("hide")} title={t("hide")} onClick={() => { hidden.current.add(call.id); void read(); }}><IconClose /></button>
    </section>
  );
}
