"use client";

import "@/components/chat/messenger/messenger.css";
import "./sosDesk.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Mic, Phone } from "lucide-react";
import { VoiceBar } from "@/components/chat/messenger/ComposerParts";
import { VoiceNotePlayer } from "@/components/portal/AttachmentPreview";
import { Face } from "@/components/ui/fresh";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { openCallRoom } from "@/lib/callEvents";
import { shortDateTime } from "@/lib/date";
import { ApiError, isConflict, logApiError } from "@/lib/http";
import { getSecureMessageFile, getSecureMessages, listCalls, startCall, uploadSecureMessage, type SecureMessage } from "@/lib/services/backend";
import { notify } from "@/lib/toast";
import { usePoll } from "@/lib/useSupportEvents";
import { subscribeUserEvents } from "@/lib/userSocket";
import { VoiceRecorder, type VoiceNote } from "@/lib/voiceRecorder";
import { faultText } from "./format";

const MAX_BYTES = 10 * 1024 * 1024;
const SHOWN = 3;

// Talking to the other side from the SOS case itself (web guide §4): an audio
// call and voice notes through the case's room, without opening the chat.
export default function SosContact({ roomId, peer, name, subject }: { roomId: string; peer: "advocate" | "client"; name: string; subject: string }) {
  const t = useTranslations("wsos");
  const tc = useTranslations("secureChat");
  const locale = useLocale();
  const router = useRouter();
  const { session } = useAuth();
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState<VoiceRecorder | null>(null);
  const [sending, setSending] = useState(false);
  const [notes, setNotes] = useState<SecureMessage[]>([]);
  const lock = useRef(false);

  const read = useCallback(async () => {
    try {
      setNotes((await getSecureMessages(roomId)).filter((m) => m.messageType === "voice"));
    } catch (e) {
      logApiError("sos.notes", e);
    }
  }, [roomId]);
  useEffect(() => {
    void Promise.resolve().then(read);
    return subscribeUserEvents((ev) => String(ev.room_id ?? "") === roomId && void read());
  }, [read, roomId]);
  usePoll(() => void read(), 15_000, true);
  // The microphone is let go when the case leaves the screen mid-recording.
  const live = useRef<VoiceRecorder | null>(null);
  useEffect(() => {
    live.current = rec;
  }, [rec]);
  useEffect(() => () => live.current?.cancel(), []);

  function open(callId: string, caller: boolean) {
    const took = openCallRoom({ roomId, callId, callType: "audio", caller, sos: {}, replace: true });
    if (!took) router.push(`/portal/chat/${roomId}?join=${encodeURIComponent(callId)}`);
  }
  async function call() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      open((await startCall(roomId, "audio", t("contact.title", { name: subject }))).id, true);
    } catch (e) {
      // The other side is calling already: that call is joined.
      const on = isConflict(e) ? (await listCalls(roomId).catch(() => [])).find((c) => c.status === "active") : undefined;
      if (on) open(on.id, false);
      else notify.error(isConflict(e) ? t("contact.closed") : faultText(t, e), { id: "sos-contact" });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  // Inside the press: some browsers refuse the microphone after an await.
  async function record() {
    if (rec || sending) return;
    const next = new VoiceRecorder();
    try {
      await next.start();
    } catch {
      notify.error(t("contact.mic"), { id: "sos-contact" });
      return;
    }
    if (next.active) setRec(next);
  }
  async function send(note: VoiceNote) {
    setRec(null);
    if (note.blob.size > MAX_BYTES) return void notify.error(t("contact.big"), { id: "sos-contact" });
    const ext = /mp4|aac/.test(note.mime) ? "m4a" : note.mime.includes("ogg") ? "ogg" : "webm";
    setSending(true);
    try {
      await uploadSecureMessage(roomId, { file: note.blob, messageType: "voice", fileName: `voice-${Date.now()}.${ext}` });
      notify.success(t("contact.sent"), { id: "sos-contact" });
      await read();
    } catch (e) {
      const st = e instanceof ApiError ? e.status : 0;
      // The recording is not thrown away with the failed send.
      notify.error(st === 413 ? t("contact.big") : st === 415 ? t("contact.format") : faultText(t, e), {
        id: "sos-contact",
        action: st === 413 || st === 415 ? undefined : { label: t("common.retry"), onClick: () => void send(note) },
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="soc" aria-label={t(`contact.${peer}`)} data-ai-id="sos.contact">
      {rec ? (
        <VoiceBar rec={rec} onSend={(n) => void send(n)} onClose={() => setRec(null)} />
      ) : (
        <div className="soc__top">
          {name ? <Face name={name} px={46} badge={<Phone />} badgeTone="green" /> : null}
          <span className="soc__n">
            <small>{t(`contact.${peer}`)}</small>
            {name ? <b>{name}</b> : null}
          </span>
          <button type="button" className="soc__b soc__b--call" onClick={() => void call()} disabled={busy} aria-busy={busy || undefined} data-ai-id="sos.contact.call">
            <Phone aria-hidden />
            {t("contact.call")}
          </button>
          <button type="button" className="soc__b" onClick={() => void record()} disabled={sending} aria-busy={sending || undefined} data-ai-id="sos.contact.voice">
            <Mic aria-hidden />
            {sending ? t("contact.sending") : t("contact.voice")}
          </button>
        </div>
      )}
      {notes.length ? (
        <ul className="soc__notes" aria-label={t("contact.notes")}>
          {notes.slice(-SHOWN).map((m) => (
            <li key={m.id} className={m.senderId === session?.id ? "is-mine" : undefined}>
              <Note roomId={roomId} id={m.id} labels={[tc("voicePlay"), tc("voicePause"), tc("voiceSeek"), tc("voiceSpeed")]} />
              <small>
                {m.senderId === session?.id ? t("contact.mine") : m.sender?.name || t(`case.${peer === "client" ? "client" : "advocate"}`)} · {shortDateTime(m.createdAt, locale)}
              </small>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

// The bytes come with the session, on the first press only.
function Note({ roomId, id, labels }: { roomId: string; id: string; labels: [string, string, string, string] }) {
  const t = useTranslations("wsos");
  const [src, setSrc] = useState("");
  const asked = useRef(false);
  const url = useRef("");
  useEffect(() => () => {
    if (url.current) URL.revokeObjectURL(url.current);
  }, []);
  async function load() {
    if (asked.current) return;
    asked.current = true;
    try {
      url.current = URL.createObjectURL(await getSecureMessageFile(roomId, id));
      setSrc(url.current);
    } catch (e) {
      asked.current = false;
      notify.error(faultText(t, e), { id: "sos-contact" });
    }
  }
  return <VoiceNotePlayer src={src} onNeedSrc={() => void load()} className="vnote--bub" playLabel={labels[0]} pauseLabel={labels[1]} seekLabel={labels[2]} speedLabel={labels[3]} seed={id} />;
}
