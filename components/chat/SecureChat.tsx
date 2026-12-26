"use client";

import "./messenger/messenger.css";
import "./messenger/comms1920.css";
import { useCallback, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { useAuth, canMakeCalls, isExternalSeller, sessionRoles, type Session } from "@/lib/auth";
import { emitRoomCallEvent, isCallEvent, subscribeRoomCallEvents } from "@/lib/callEvents";
import { CALL_LINK_RE, chatContacts, isMachineFileName, maskContacts } from "@/lib/chatFilter";
import { getToken } from "@/lib/client";
import { ApiError, backoffMs, contactBlockedOf, errDetail, isConflict, isForbidden, logApiError, refreshAccessToken } from "@/lib/http";
import { secureUploadProblem, secureUploadRefusal } from "@/lib/secureUpload";
import { useSecureUploadText } from "./useSecureUploadText";
import { primeCallAudio } from "@/lib/callSounds";
import { announceSettled, onSettled, ringOnce } from "@/lib/ringTab";
import {
  getSecureMessages,
  sendSecureMessage,
  uploadSecureMessage,
  getSecureMessageFile,
  normSecureMsgCore,
  normSecureMsgFile,
  secureSocketUrl,
  startCall,
  listCalls,
  setChatAutoDelete,
  deleteSecureChat,
  completeUrgentChat,
  getUrgentRequest,
  rateUrgentRequest,
  isLegacyReaction,
  ratingOpen,
  isRatingClosed,
  type SecureMessage,
  type SecureReply,
  type LiveKitJoin,
  type CallSession,
  type UrgentRequest,
} from "@/lib/services/backend";
import { ArrowDown, ArrowLeft, Bot, Copy, EllipsisVertical, Lock as LockIcon, Reply, RotateCw, Trash2, UploadCloud, Users as UsersIcon } from "lucide-react";
import { dropRoom, noteRoomMessage, useRoom } from "./messenger/rooms";
import { AttachMenu, AttachTray, EmojiPicker, VoiceBar, type PendingFile } from "./messenger/ComposerParts";
import { DictateButton, DictationMirror, DictationPanel, DictationStrip, useDictation } from "./messenger/Dictation";
import { VoiceTranscriptBox } from "./messenger/VoiceTranscript";
import { emitVtEvent, parseVtEvent } from "@/lib/stt/voiceTranscript";
import { breakName, dayLabel, excerpt, initialsOf, peerOf, roleLabel as peerRole, toneOf } from "./messenger/format";
import ChatFilePreview, { canPreviewFile } from "./ChatFilePreview";
import { roomOrderLock, subscribeOrderLock, type OrderLock } from "@/components/marketplace/order/lock";
import { statusLabel } from "@/lib/labels";
// The star is imported, not re-drawn: it needs pathLength on its path for the
// dashed-outline animation, and DocRatingBox is where that one widget lives —
// the same import UrgentAdvocatePanel makes for the very same reason.
import { RateStar } from "@/components/portal/DocRatingBox";
import { VoiceRecorder, canRecordVoice, type VoiceNote } from "@/lib/voiceRecorder";
// The same player the order form's "listen back before you send" row uses.
// It lives beside that row because the chat file is already thirteen hundred
// lines of sockets and calls and a media control is presentation — but there
// is deliberately only one of it: the part that is hard to get right (a
// MediaRecorder blob whose duration is Infinity until it is probed) is the
// part you do not want two copies of.
import { VoiceNotePlayer } from "@/components/portal/AttachmentPreview";
import { fetchAndDeliver } from "@/lib/download";
import ImageLightbox from "./ImageLightbox";
import CallRecordingStrip from "@/components/chat/CallRecordingStrip";
import CallRoom from "./CallRoom";
import ChatReplyAssist from "@/components/lawyerAi/ChatReplyAssist";
import { subscribeComposerPrefill, takeComposerPrefill } from "@/lib/lawyerAi/composerBus";
import { copilotChatSurface, openCopilot, useCopilotAvailable } from "@/components/copilot/store";
import {
  IconSparkle,
  IconSend,
  IconShieldCheck,
  IconClose,
  IconAlert,
  IconLock,
  IconCheck,
  IconCheckDouble,
  IconClock,
  IconUser,
  IconPhone,
  IconVideo,
  IconMic,
  IconFileText,
  IconDownload,
  IconEye,
  IconClipboardCheck,
  IconInfo,
  IconPackage,
} from "../icons";
import { orderDetailHref, sellerListHref } from "@/lib/services/marketplace";
import { dateOnly, timeOnly } from "@/lib/date";
import { sosCallLimitOf } from "@/lib/planGate";
import { localizeApiDetail } from "@/lib/apiMessage";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorState } from "@/components/portal/DataState";
import { openInstructor } from "@/lib/guide/panel";
import { isPong, keepAlive } from "@/lib/socketKeepalive";

// `localUrl` is the picked file itself, so a photo shows while it uploads.
type LocalMsg = SecureMessage & { pending?: boolean; failed?: boolean; localUrl?: string };
type Conn = "connecting" | "online" | "offline";

function fmtTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return timeOnly(iso, "uz");
}
function dayKey(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toDateString();
}

// Optimistic ids. Two files dropped in the same millisecond must not share one.
let tmpSeq = 0;
const tmpId = () => `tmp-${Date.now()}-${++tmpSeq}`;
// Two bubbles in a row from one person within this window read as one turn:
// one name, one avatar, tighter spacing.
const GROUP_MS = 5 * 60 * 1000;
// Whether this browser can record is only known in the browser; the server
// render says "no" so the first client render matches it (the mic used to
// swap in for Send during hydration and fail the whole tree).
const noSub = () => () => {};
const noVoice = () => false;

const INCOMING_CALL_MAX_AGE_MS = 2 * 60 * 1000;
const TERMINAL_CALL_STATUSES = new Set(["ended", "cancelled", "expired", "completed"]);

function isFreshIncomingCall(call: CallSession, userId: string): boolean {
  const status = call.status.trim().toLowerCase();
  if (!call.id || call.callerUserId === userId || !["active", "ringing"].includes(status) || call.endedAt) return false;
  const startedAt = Date.parse(call.startedAt);
  if (!Number.isFinite(startedAt)) return false;
  const age = Date.now() - startedAt;
  return age >= -30_000 && age <= INCOMING_CALL_MAX_AGE_MS;
}

// A call link posted by the backend when a call starts (a zoom.us URL or the
// in-app /secure-chats/.../join path). The real call happens through the
// incoming-call banner (LiveKit), and the posted zoom.us links are demo/invalid,
// so show a plain "call" note instead of a broken external link.
const METADATA_ONLY = "[metadata_only]";
// Everything below renders `text` as a JSX text child, so emoji reach the DOM
// as the characters the sender typed: nothing here escapes or transliterates
// them, and maskContacts only matches links, @handles and digit runs.
function bodyTextOf(m: { filteredContent?: string; messageType?: string; file?: { fileName?: string } | null }): string {
  const text = m.filteredContent || "";
  if (!text || m.messageType === "voice") return "";
  return text.trim() === (m.file?.fileName || "").trim() ? "" : text;
}

function MsgBody({ text, label }: { text: string; label: string }) {
  if (text === METADATA_ONLY) return <em className="sbub__hidden">🔒</em>;
  const m = text.match(CALL_LINK_RE);
  if (!m) return <>{text}</>;
  const i = m.index ?? 0;
  const before = text.slice(0, i).trim();
  const after = text.slice(i + m[0].length).trim();
  return (
    <>
      {before ? `${before} ` : null}
      <span className="sbub__callnote">
        <IconVideo />
        {label}
      </span>
      {after ? ` ${after}` : null}
    </>
  );
}

// `sender.role` is the backend's own word. Captured live in a Tezkor Advokat
// room: "client", "advokat", "call_center" — and the auth layer knows about
// "yurist", "call_center_lawyer" and "advokat_tashkiloti" as well. An operator
// only differs from an advocate by this field, so the chip is what tells the
// three parties apart.
// The two call-centre roles carry their own label instead of sharing
// "roleOperator": the person a client meets in a Tezkor Advokat room is the
// advocate on duty, and "Operator" both sold them short and used wording the
// platform no longer uses. The generic "operator" role keeps roleOperator, so
// repurposing that key would have relabelled it too.
const ROLE_KEYS: Record<string, string> = {
  client: "roleClient",
  advokat: "roleAdvokat",
  advokat_tashkiloti: "roleAdvokat",
  yurist: "roleYurist",
  call_center: "roleDuty",
  call_center_lawyer: "roleDuty",
  operator: "roleOperator",
};
// A role we have no wording for is shown as the backend spelled it, tidied —
// guessing would label a new staff role as something it is not.
function roleLabel(role: string, t: ReturnType<typeof useTranslations>): string {
  const key = ROLE_KEYS[role.trim().toLowerCase()];
  if (key) return t(key);
  return role.replace(/[_-]+/g, " ").replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

// "Group chatni mijoz yakunlay olmaydi" — the backend answers a client 403, so
// the action is hidden instead of refused after the fact. Session.role maps
// every staff role to "client" (see lib/auth.tsx), so the decision is taken on
// the backend role list, the way canMakeCalls/hasAdminAccess take theirs.
// There is no ready-made "is staff" predicate: a client's role list holds
// nothing but "client", so any other entry in it means staff.
function isStaffSession(s: Session | null): boolean {
  return sessionRoles(s).some((r) => r !== "client");
}

// Is the Tezkor Advokat record behind this room over? R17 (MD L203-207):
// completion flips the request to `completed`, the room with it, and every
// further send answers 409. `lifecycle.final_statuses` is the backend's own
// word for "nothing follows this" — captured live it is
// ["cancelled","completed","expired"] — so it is read rather than a list of
// statuses hard-coded here; the literal is only the fallback for a payload
// that carries no lifecycle at all (the list endpoints omit it).
function urgentFinished(r: UrgentRequest | null): boolean {
  if (!r || !r.status) return false;
  return r.finalStatuses.length ? r.finalStatuses.includes(r.status) : r.status === "completed";
}

// R30/R2 (MD L255 + L10-15): "participantlar soni" — client, call-centre
// operator and the selected advocates. The room itself cannot answer this:
// probed read-only on production, /secure-chats rows carry only
// client_user_id/seller_user_id (no participants array) and
// GET /secure-chats/{id}/participants is 404, so the count is computed from
// the urgent record.
//
// A Set of user ids, not a sum, because the live records overlap: on
// 77ada6f5 (second_opinion_group, completed) `operator` and `claimed_by` are
// both "Tezkor Himoya Superadmin", so adding the two would have said 5 people where
// there are 4 — client + operator + 2 group advocates. `assigned_lawyer` is
// in the seed because a single-advocate chat consultation (eba06e95) carries
// the advocate there with `operator` null, and that room has two people in it
// however the group fields read.
function countParticipants(r: UrgentRequest | null): number {
  if (!r) return 0;
  const ids = new Set<string>();
  for (const id of [r.clientUserId, r.operatorUserId, r.claimedByUserId, r.assignedLawyerUserId, ...r.groupLawyerUserIds]) {
    if (id) ids.add(id);
  }
  return ids.size;
}

// R24 (MD L247): "message type" has to be visible on every message. A `system`
// or `result` message is not somebody talking — live they are the backend's
// own "Tezkor Advokat so'rovi qabul qilindi" and the advocate's closing
// "Chat konsultatsiya yakunlandi" — so they are drawn as a centred notice
// instead of a bubble with an avatar and a reply handle.
const NOTICE_TYPES = new Set(["system", "result"]);

// The quote an optimistic bubble shows before the server echoes its own back,
// so a reply does not lose its context for the second it is in flight.
function quotePreview(m: LocalMsg | null): SecureReply | null {
  if (!m) return null;
  return { id: m.id, sender: m.sender, messageType: m.messageType, content: m.filteredContent, isBlocked: m.isBlocked };
}

const KB = 1024;
function fmtSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < KB) return `${bytes} B`;
  if (bytes < KB * KB) return `${Math.round(bytes / KB)} KB`;
  return `${(bytes / (KB * KB)).toFixed(1)} MB`;
}

// True for anything the browser can show as a picture. The mime type is what
// the backend stored (normSecureMsgFile); a file uploaded from a phone camera
// sometimes arrives with an empty or generic type, so the extension is the
// fallback rather than the other way round.
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i;
function isImageAttachment(file: LocalMsg["file"]): boolean {
  if (!file) return false;
  const mime = (file.mimeType || "").toLowerCase();
  if (mime.startsWith("image/")) return true;
  if (mime && !mime.startsWith("application/octet-stream")) return false;
  return IMAGE_EXT.test(file.fileName || "");
}

// A file, photo or voice message inside a bubble. The attachment endpoint is
// participants-only, so nothing here can be a plain <a href> or an <img src>
// pointing at the backend — both would arrive without the bearer token and
// 401. The bytes are fetched once and held as an object URL instead.
function Attachment({ roomId, msg, t }: { roomId: string; msg: LocalMsg; t: ReturnType<typeof useTranslations> }) {
  const voice = msg.messageType === "voice";
  const pictured = !voice && isImageAttachment(msg.file);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  const [prev, setPrev] = useState(false);
  // A picture the browser cannot draw (HEIC from an iPhone, a damaged file)
  // falls back to the file card instead of a broken-image icon.
  const [broken, setBroken] = useState(false);
  // A photo is only worth fetching once it is close to being looked at — a
  // long history would otherwise pull every image in it on mount.
  const [want, setWant] = useState(false);
  const hostRef = useRef<HTMLSpanElement>(null);
  const name = msg.file?.fileName || (voice ? t("voiceNote") : t("fileGeneric"));
  const image = pictured && !broken;

  // Voice notes play inline, so they load themselves; a photo loads when it
  // scrolls into view; a plain file waits for a deliberate click rather than
  // pulling every attachment in the history.
  useEffect(() => {
    if (!image || want) return;
    const el = hostRef.current;
    if (!el) return;
    // No observer (old Safari, jsdom): load it straight away, but from a
    // timer rather than the effect body — a setState there is a cascading
    // render, and one tick makes no difference to a picture.
    if (typeof IntersectionObserver === "undefined") {
      const h = setTimeout(() => setWant(true), 0);
      return () => clearTimeout(h);
    }
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) setWant(true); },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [image, want]);

  const load = voice || (image && want);
  // The picked file is already in memory while it uploads, and after: there
  // is no reason to download back what this tab just sent.
  const local = msg.localUrl || "";
  useEffect(() => {
    if (!load || !msg.id || msg.pending || local) return;
    let alive = true;
    let made = "";
    getSecureMessageFile(roomId, msg.id)
      .then((b) => {
        if (!alive) return;
        made = URL.createObjectURL(b);
        setUrl(made);
      })
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [roomId, msg.id, msg.pending, load, local]);
  const src = url || local;

  async function download() {
    if (busy || !msg.id) return;
    setBusy(true);
    const ok = await fetchAndDeliver(() => getSecureMessageFile(roomId, msg.id), name, true);
    if (!ok) setErr(true);
    setBusy(false);
  }

  // A voice note plays in the bubble. The native <audio controls> that used
  // to sit here was a 38px grey slab with its own typography and its own
  // shade of blue; inside a gradient "my" bubble it read as a foreign object
  // pasted on. .vnote--bub is the house player at bubble size, and the CSS
  // re-colours it for the gradient side (see wp-voice in globals.css).
  if (voice)
    return (
      <span className="sattach sattach--voice">
        {src ? (
          <VoiceNotePlayer
            src={src}
            className="vnote--bub"
            playLabel={t("voicePlay")}
            pauseLabel={t("voicePause")}
            seekLabel={t("voiceSeek")}
            speedLabel={t("voiceSpeed")}
            // The message id, not the object URL: the URL is re-minted every
            // time the bytes are re-fetched and the waveform would reshuffle
            // under the listener. A pending bubble has no server id yet, so
            // the file name stands in until the echo replaces the whole row.
            seed={msg.id || name}
          />
        ) : (
          <span className="sattach__wait">{err ? t("attachLoadFailed") : msg.pending ? t("attachSending") : t("attachLoading")}</span>
        )}
        {/* Sent and playable: the server can turn it into text (CHAT_LIVE_STT). */}
        {src && msg.id && !msg.pending && !msg.failed ? <VoiceTranscriptBox roomId={roomId} messageId={msg.id} /> : null}
      </span>
    );

  // A photo opens in the chat. Downloading it is still possible, but it is the
  // secondary control — clicking the picture used to save the file, which is
  // never what someone wants from a photo they were just sent.
  if (image)
    return (
      <span className="sattach sattach--img" ref={hostRef}>
        {src ? (
          <button type="button" className="sattach__thumb" onClick={() => setOpen(true)} title={t("imageOpen")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={name} onError={() => setBroken(true)} />
            <span className="sattach__zoom" aria-hidden><IconEye /></span>
          </button>
        ) : (
          <span className={`sattach__ph${err ? " sattach__ph--err" : ""}`}>
            <i aria-hidden />
            {err ? t("attachLoadFailed") : msg.pending ? t("attachSending") : t("attachLoading")}
          </span>
        )}
        <span className="sattach__cap">
          {isMachineFileName(name) ? <small aria-hidden="true" /> : <small>{breakName(name)}</small>}
          <button type="button" className="sattach__dlbtn" onClick={download} disabled={busy || msg.pending} aria-label={t("attachDownload")} title={t("attachDownload")}>
            {busy ? <IconClock /> : <IconDownload />}
          </button>
        </span>
        {open && src ? (
          <ImageLightbox
            url={src}
            name={isMachineFileName(name) ? "" : name}
            onClose={() => setOpen(false)}
            onDownload={() => void download()}
            closeLabel={t("close")}
            downloadLabel={t("attachDownload")}
          />
        ) : null}
      </span>
    );

  const previewable = !msg.pending && canPreviewFile(msg.file);
  return (
    <span className="sattach sattach--file">
      <button
        type="button"
        className="sattach__open"
        onClick={() => (previewable ? setPrev(true) : void download())}
        disabled={busy || msg.pending}
        title={previewable ? t("previewOpen") : t("attachDownload")}
      >
        <span className="sattach__i"><IconFileText /></span>
        <span className="sattach__t">
          {/* A camera's "96B3381C-….heic" says nothing; its kind and type do. */}
          <b title={name}>{isMachineFileName(name) ? `${t("fileGeneric")} · ${(name.split(".").pop() || "").toUpperCase()}` : breakName(name)}</b>
          <small>{err ? t("attachLoadFailed") : msg.pending ? t("attachSending") : fmtSize(msg.file?.size || 0)}</small>
        </span>
      </button>
      <button
        type="button"
        className="sattach__dlbtn"
        onClick={download}
        disabled={busy || msg.pending}
        aria-label={t("attachDownload")}
        title={t("attachDownload")}
      >
        {busy ? <IconClock /> : <IconDownload />}
      </button>
      {prev && msg.file ? (
        <ChatFilePreview file={msg.file} size={fmtSize(msg.file.size || 0)} onClose={() => setPrev(false)} />
      ) : null}
    </span>
  );
}

type Tr = ReturnType<typeof useTranslations>;

// R15 (MD L189-199). `POST /urgent-advokat/requests/{id}/chat/complete` takes
// `{ "summary": "…" }`, and the summary is what the client and the next
// advocate read afterwards — it comes back as payload.result_summary and is
// posted into the room as the closing `result` message (both seen live on
// record 77ada6f5: "Frontend test yakunlandi"). A window.confirm could only
// ever send an empty one, so the irreversible action asks for its summary in
// a form and keeps the confirmation it always had.
//
// Portaled to <body> like ImageLightbox: this chat is mounted inside a
// scrolling message column, and in the advocate's workspace inside a 360px
// panel, both of which would clip a centred dialog.
function CompleteDialog({
  t,
  busy,
  onCancel,
  onSubmit,
}: {
  t: Tr;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (summary: string) => void;
}) {
  const [summary, setSummary] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
    };
    // Capture phase, for the same reason the lightbox uses it: a CallRoom or
    // a Modal further up also answers Escape and this is the topmost thing.
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="scomp" role="dialog" aria-modal="true" aria-label={t("completeChat")} onClick={onCancel}>
      <div className="scomp__box" onClick={(e) => e.stopPropagation()}>
        <div className="scomp__h">
          <span className="scomp__i" aria-hidden><IconClipboardCheck /></span>
          <b>{t("completeChat")}</b>
          <button type="button" className="scomp__x" onClick={onCancel} aria-label={t("close")}>
            <IconClose />
          </button>
        </div>
        <p className="scomp__lead">{t("completeConfirm")}</p>
        <label className="scomp__lbl" htmlFor="schat-summary">{t("completeSummary")}</label>
        <textarea
          id="schat-summary"
          className="scomp__ta"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder={t("completeSummaryPh")}
          maxLength={2000}
          rows={4}
          autoFocus
          disabled={busy}
        />
        <div className="scomp__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={onCancel} disabled={busy}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn--grad btn--sm" onClick={() => onSubmit(summary)} disabled={busy}>
            {busy ? <IconClock /> : <IconClipboardCheck />}
            {busy ? t("completing") : t("completeSubmit")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// R34 (MD L208-240, L264-267): "mijozga 15 daqiqalik baholash oynasi
// ochiladi", and the MD puts it in the chat the consultation happened in.
// The widget is the house rating row — the same `.drate` markup and the same
// imported RateStar the document rating uses — but the POST is the urgent
// one, /urgent-advokat/requests/{id}/rating, so DocRatingBox itself (which
// hard-codes the document endpoint and takes no way to change it) could not
// simply be mounted here.
//
// The countdown is computed from the backend's own `rating.deadline_at`, not
// counted down from fifteen: a tab left open overnight then shows the truth
// rather than an inviting window that closed hours ago. 409 is "already rated
// or too late" — an answer, which closes the block, not a failure.
function ClientRatingBox({
  recordId,
  rating,
  tu,
  tr,
}: {
  recordId: string;
  rating: UrgentRequest["rating"];
  tu: Tr;
  tr: Tr;
}) {
  const tcb = useTranslations("common");
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [closed, setClosed] = useState(false);
  const [err, setErr] = useState("");
  // Ticks the countdown from a timer callback, never from the effect body.
  const [now, setNow] = useState(() => Date.now());

  const deadline = rating.deadlineAt ? Date.parse(rating.deadlineAt) : NaN;
  const timed = !Number.isNaN(deadline);
  const left = timed ? deadline - now : Infinity;
  const shown = hover || stars;

  useEffect(() => {
    if (!timed) return;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [timed]);

  async function send() {
    if (!stars || busy) return;
    setBusy(true);
    setErr("");
    try {
      await rateUrgentRequest(recordId, stars, comment.trim());
      setDone(true);
    } catch (e) {
      if (isRatingClosed(e)) {
        setClosed(true);
        return;
      }
      // Not this account's rating to give: the card leaves, one notice says why.
      if (isForbidden(e)) {
        setClosed(true);
        notify.error(tu("rateError"), { id: `urgent-rate-${recordId}`, error: e });
        return;
      }
      logApiError("urgent chat rating", e);
      setErr(contactBlockedOf(e) ? tcb("contactBlocked") : errDetail(e) || tu("rateError"));
    } finally {
      setBusy(false);
    }
  }

  if (done || rating.submitted)
    return (
      <p className="schat__rate drate drate__done">
        <IconCheck />
        {tu("rateThanks")}
        {rating.value ? <em>{tu("rateGiven", { n: rating.value })}</em> : null}
      </p>
    );
  // Closed by the clock, by a 409, or because the backend already says so.
  if (closed || !ratingOpen(rating) || left <= 0) return null;

  return (
    <div className="schat__rate drate">
      <div className="drate__h">
        <b><RateStar />{tu("rateTitle")}</b>
        {timed ? <span className="drate__left"><IconClock />{clockLeft(left)}</span> : null}
      </div>
      <p className="schat__ratelead">{tu("rateLead")}</p>
      {/* `on` is "draw this star gold" and follows the pointer; `set` is "this
          is the rating that will be sent" and only changes on a click, which
          keeps the pop animation to the moment a rating is actually given.
          Buttons stay in reading order (1..5) so Tab and a screen reader walk
          the row forwards — the CSS-only preview trick needs them reversed. */}
      <div
        className="drate__stars"
        role="radiogroup"
        aria-label={tu("rateTitle")}
        onPointerLeave={() => setHover(0)}
        onBlur={() => setHover(0)}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={tu("rateN", { n })}
            className={`drate__s${n <= shown ? " on" : ""}${n <= stars ? " set" : ""}`}
            onClick={() => setStars(n)}
            onPointerEnter={() => setHover(n)}
            onFocus={() => setHover(n)}
            disabled={busy}
          >
            <RateStar />
          </button>
        ))}
      </div>
      <p className="drate__word" aria-hidden="true">{shown ? tr(`w${shown}`) : ""}</p>
      <input
        className="drate__c"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={tu("rateCommentPh")}
        aria-label={tu("rateCommentPh")}
        maxLength={500}
        disabled={busy}
      />
      {err ? <p className="drate__err" role="status">{err}</p> : null}
      <button type="button" className="btn btn--pri btn--sm" onClick={() => void send()} disabled={!stars || busy}>
        {busy ? tu("sending") : tu("rateSubmit")}
      </button>
    </div>
  );
}
// mm:ss of what is left of the rating window.
function clockLeft(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function SecureChat({
  roomId,
  onClose,
  compact,
  embedded,
  urgentRecordId,
  workId,
  serviceTitle,
  participantCount,
  status: statusProp,
}: {
  roomId: string;
  onClose?: () => void;
  // Embedded in a side panel: one slim status line instead of the full
  // page header, and no controls that duplicate the host screen's own.
  compact?: boolean;
  // Inside the messenger, beside the conversation list: the close control
  // becomes "back to the list" and only shows where the list is hidden.
  embedded?: boolean;
  // The Tezkor Advokat request this room belongs to. A room id is not enough:
  // completion is a request-level action (POST /urgent-advokat/requests/{id}
  // /chat/complete), and a plain secure chat has no such record — hence
  // optional, and the action only exists when a host screen supplies it.
  urgentRecordId?: string;
  // Header context the room itself does not carry: SecureRoom models only
  // clientUserId/sellerUserId, so the work number, the service and the size
  // of a three-party room all have to come from the screen that opened it.
  workId?: string;
  serviceTitle?: string;
  participantCount?: number;
  // R31 (MD L257): the header shows the work's status. A host screen that
  // already holds the record passes it so the chip paints on the first frame;
  // standalone, the record fetched below fills it in. Named `statusProp`
  // inside because `status` is taken by the message-loading state machine.
  status?: string;
}) {
  const t = useTranslations("secureChat");
  const tcb = useTranslations("common");
  const uploadText = useSecureUploadText();
  // Status words are the shared backend-enum vocabulary, translated by
  // statusLabel out of portal.common — the same source the inbox and the
  // call-centre board read, so one record never reads "Yakunlandi" on the
  // board and something else in its own chat header.
  const tc = useTranslations("portal.common");
  // The rating block below is the urgent-advocate rating shown in a different
  // place, not a second one: it reuses that namespace's wording (and
  // portal.client.rate's five words) rather than duplicating it here.
  const tu = useTranslations("portal.client.urgent");
  const tr = useTranslations("portal.client.rate");
  const tai = useTranslations("portal.aiAssistant");
  // In a virtual desktop window the copilot can be pointed at this chat;
  // the backend loads the history it may see, nothing is copied from here.
  const copilotOn = useCopilotAvailable(!!roomId);
  const tn = useTranslations("common.notify");
  const locale = useLocale();
  const { session, ready } = useAuth();
  const router = useRouter();
  // Standalone this chat IS the page, so closing it means going back. Mounted
  // inside a document request it is a panel, and going back would take the
  // client off the request they were reading.
  const close = onClose ?? (() => router.back());
  const searchParams = useSearchParams();
  const [msgs, setMsgs] = useState<LocalMsg[]>([]);
  const [text, setText] = useState("");
  // Set while a text is in flight; nothing draws it any more (the bubble's
  // own clock does), but the socket handlers still keep it honest.
  const [, setSending] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadErr, setLoadErr] = useState<unknown>(undefined);
  const [conn, setConn] = useState<Conn>("connecting");
  const [activeCall, setActiveCall] = useState<{ callId: string; callType: "audio" | "video"; isCaller: boolean; lk?: LiveKitJoin | null } | null>(null);
  const [incoming, setIncoming] = useState<{ callId: string; callType: "audio" | "video" } | null>(null);
  const [callBusy, setCallBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Room actions the backend refused (403) for this account: they leave the
  // screen instead of being offered again (owner law 2026-11-08).
  const [refused, setRefused] = useState<ReadonlySet<"call" | "complete" | "ttl" | "delete">>(() => new Set());
  const refuse = (k: "call" | "complete" | "ttl" | "delete") => setRefused((r) => new Set(r).add(k));
  const [ttl, setTtl] = useState(0); // auto-delete window in hours (0 = off)
  // The message being answered. The whole bubble is kept, not just its id, so
  // the preview strip can show the same name and excerpt the quote will.
  const [replyTo, setReplyTo] = useState<LocalMsg | null>(null);
  // Completed room. Set by our own "yakunlash", and by any 409 from a send —
  // the backend refuses every message once the request is completed, and a
  // room can be completed by the other side while this tab sits open.
  const [finishedSt, setFinished] = useState(false);
  const [callsOff, setCallsOff] = useState(false);
  // The order behind this room lets this viewer start a call (paid, active,
  // can_create_call). Since 2026-11-21 an external advocate/lawyer no longer
  // holds meetings.manage, so this is what brings their call buttons back.
  const [orderCallable, setOrderCallable] = useState(false);
  // A call already running in this room, whoever started it: anyone in the
  // room may join it (contract 2026-11-21 §7.1), even without the host right.
  const [liveCall, setLiveCall] = useState<{ callId: string; callType: "audio" | "video" } | null>(null);
  // The room's own row, from the shared list (messenger/rooms.ts): who is in
  // it, its status and its order. A plain secure chat has no urgent record,
  // so the row is the only thing that can say it is closed. Measured on
  // production: all 23 live rooms read "active", including the room of two
  // completed urgent records, so this is a best-effort second source and
  // never the one that turns a working chat off; only an explicitly closed
  // room stops the composer.
  const { room: roomRow } = useRoom(session?.id ?? "", roomId);
  const rowStatus = (roomRow?.status || "").toLowerCase();
  // Read-only by the backend (refund, final cancellation, reassignment, a
  // closed cancellation discussion): history stays, text, files and calls stop.
  const roomClosed = roomRow?.readOnly === true;
  const finished = finishedSt || roomClosed || (!urgentRecordId && (rowStatus === "completed" || rowStatus === "closed"));
  const discussionRoom = /cancellation/.test(roomRow?.kind ?? "");
  const rowOrder = urgentRecordId ? "" : roomRow?.orderId || "";
  const rowClient = roomRow?.clientUserId ?? "";
  const rowSeller = roomRow?.sellerUserId ?? "";
  const roomOrder = useMemo(() => (rowOrder ? { orderId: rowOrder, clientUserId: rowClient, sellerUserId: rowSeller } : null), [rowOrder, rowClient, rowSeller]);
  // Staff with meetings.manage start calls anywhere; an external advocate/lawyer
  // only in the chat of a paid, active order the backend marks callable (§6).
  const mayStartCall = canMakeCalls(session) || (isExternalSeller(session) && orderCallable);
  const [completing, setCompleting] = useState(false);
  // The Tezkor Advokat record this room belongs to, once it has been read
  // back. It is what supplies the three header facts the room itself does not
  // carry (status, participant count, service/work id), the initial value of
  // `finished`, and the client's rating window.
  const [rec, setRec] = useState<UrgentRequest | null>(null);
  // R15 (MD L189-199): `POST .../chat/complete` takes a `summary`, so ending
  // the consultation opens a form rather than a bare window.confirm that had
  // nowhere to type one.
  const [askSummary, setAskSummary] = useState(false);
  // Bubble to glow after a jump from a quote.
  const [flashId, setFlashId] = useState("");
  // Attachments: a file picked from disk, or a voice note recorded here.
  // Both travel as multipart over HTTP — the socket carries JSON only — so
  // neither can use send()'s WebSocket fast path.
  const [attachBusy, setAttachBusy] = useState(false);
  // The recording in progress (VoiceBar draws and drives it) and the files
  // picked but not sent yet (AttachTray), sent together with the caption.
  const [voice, setVoice] = useState<VoiceRecorder | null>(null);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  useEffect(() => () => pendingRef.current.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []);
  const activeCallRef = useRef(activeCall);
  useEffect(() => { activeCallRef.current = activeCall; }, [activeCall]);

  // Bumped after a content reveal so the history is fetched again unmasked.
  // Bumped to re-read the history from scratch. The only caller was the
  // content-reveal bar, which no longer renders; the key stays because the
  // effect below keys on it and a future re-read will need it.
  const [reloadKey, setReloadKey] = useState(0);
  const again = useRef<{ call: (kind: "audio" | "video") => void; ttl: (hours: number) => void }>({ call: () => undefined, ttl: () => undefined });
  const bodyRef = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string>>(new Set());
  const dismissedCalls = useRef<Set<string>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  // Latest messages for async socket handlers (kept in sync after each render).
  const msgsRef = useRef<LocalMsg[]>([]);
  useEffect(() => {
    msgsRef.current = msgs;
  }, [msgs]);

  // R17 (MD L203-207), and the header facts R28-R31 ask for. Until this ran,
  // `finished` started at false on every mount: after a reload the composer
  // of a completed consultation still offered to send, and the send answered
  // 409. The record is the authority — GET /urgent-advokat/requests/{id}
  // answers every participant (probed as the client: 200, can_view true,
  // can_manage false), and it carries the status, the people, the work id and
  // the rating window in one read.
  //
  // `finished` is in the deps on purpose: when it flips (our own completion,
  // a 409, or the `result` message the socket delivers) the record is read
  // again, and THAT read is the one that carries the 15-minute rating window
  // the backend opens on completion. Setting it true a second time is a
  // no-op, so this settles after exactly one extra request.
  useEffect(() => {
    if (!urgentRecordId) return;
    let alive = true;
    getUrgentRequest(urgentRecordId)
      .then((r) => {
        if (!alive) return;
        setRec(r);
        if (urgentFinished(r)) setFinished(true);
      })
      // A record the viewer may not read is not an error worth a banner: the
      // chat still works, it just has no header chips and no rating window.
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [urgentRecordId, finished]);

  useEffect(() => {
    if (!roomOrder || urgentRecordId) return;
    const ctrl = new AbortController();
    let closed = false;
    const apply = (l: OrderLock) => {
      if (l.chatReadOnly) {
        closed = true;
        setFinished(true);
      }
      setCallsOff(closed || !l.callsAllowed);
      const callable = !closed && l.callsAllowed && l.canCreateCall === true;
      setOrderCallable(callable);
      // A refusal from before payment must not hide the buttons once the order is callable.
      if (callable) setRefused((r) => (r.has("call") ? new Set([...r].filter((k) => k !== "call")) : r));
    };
    const off = subscribeOrderLock(roomOrder.orderId, apply, { viewerId: session?.id ?? "", roomId });
    roomOrderLock(roomOrder, session?.id ?? "", ctrl.signal)
      .then((l) => {
        if (l && !ctrl.signal.aborted) apply(l);
      })
      .catch(() => {});
    return () => {
      off();
      ctrl.abort();
    };
  }, [roomOrder, urgentRecordId, session?.id, roomId]);

  // The glow is a one-shot: the timer clears it so a second jump to the same
  // bubble restarts the animation instead of doing nothing.
  useEffect(() => {
    if (!flashId) return;
    const h = setTimeout(() => setFlashId(""), 1600);
    return () => clearTimeout(h);
  }, [flashId]);

  // Scroll to the message a quote points at. The history endpoint has no
  // pagination, so everything the room holds is already rendered — a miss
  // means the original was deleted, and silence is the right answer.
  function jumpTo(id: string) {
    const host = bodyRef.current;
    if (!host || !id) return;
    const key = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id;
    const el = host.querySelector<HTMLElement>(`[data-mid="${key}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlashId(id);
  }

  const senderName = (s: { name: string } | null) => s?.name.trim() || t("unknownSender");

  // One line standing in for a whole message. Both gates the bubble body goes
  // through apply: "[metadata_only]" is staff without the content-reveal
  // permission, and everything else is masked — quoting unmasked text would
  // hand back the phone number maskContacts hid one bubble above.
  function msgExcerpt(m: LocalMsg): string {
    if (m.messageType === "voice") return t("voiceNote");
    if (m.messageType === "file" || m.file) return m.file?.fileName || t("fileGeneric");
    if (!m.filteredContent || m.filteredContent === METADATA_ONLY) return t("hiddenQuote");
    return maskContacts(m.filteredContent);
  }

  // The quoted payload carries no attachment metadata, so a reply to a file
  // reads better off the original bubble; the embedded copy is the fallback
  // for a message that is no longer in the history.
  function quoteExcerpt(r: SecureReply): string {
    const original = msgs.find((x) => x.id === r.id);
    if (original) return msgExcerpt(original);
    if (r.messageType === "voice") return t("voiceNote");
    if (r.messageType === "file") return t("fileGeneric");
    if (!r.content || r.content === METADATA_ONLY) return t("hiddenQuote");
    return maskContacts(r.content);
  }

  // A quote needs the server's id, which an optimistic bubble does not have
  // yet, and a completed room takes no new messages at all.
  const canReply = (m: LocalMsg) => !finished && !!m.id && !m.pending && !m.failed && !m.id.startsWith("tmp-");

  // Ends the consultation for everyone: the request flips to `completed`, the
  // room with it, further sends answer 409 and the client's 15-minute rating
  // window opens. Irreversible, hence the confirmation — but R15 (MD L189-199)
  // sends a `summary` with it, and a window.confirm has nowhere to type one,
  // so the confirmation is the summary form and this is what it submits.
  async function completeChat(summary: string) {
    if (!urgentRecordId || completing || finished) return;
    setCompleting(true);
    try {
      await completeUrgentChat(urgentRecordId, summary.trim());
      setAskSummary(false);
      setFinished(true);
      setReplyTo(null);
      notify.success(t("completedOk"), { id: `schat-complete-${roomId}` });
    } catch (e) {
      // Someone else completed it first — the end state is the one we wanted,
      // so the form closes on it rather than showing a failure.
      if (isConflict(e)) {
        setAskSummary(false);
        setFinished(true);
      } else {
        notify.error(t("completeFailed"), { id: `schat-complete-${roomId}`, error: e });
        if (isForbidden(e)) {
          refuse("complete");
          setAskSummary(false);
        }
      }
    } finally {
      setCompleting(false);
    }
  }

  // Start a call, or join the one already active in this room.
  async function beginCall(kind: "audio" | "video") {
    primeCallAudio(); // user gesture → tones allowed in the room
    if (callBusy || activeCall) return;
    setCallBusy(true);
    notify.dismiss(`schat-call-${roomId}`);
    try {
      const calls = await listCalls(roomId);
      const live = calls.find((c) => c.status === "active" || c.status === "ringing");
      if (live) {
        setActiveCall({ callId: live.id, callType: live.callType === "video" ? "video" : "audio", isCaller: false });
      } else {
        // An external seller may invite only the order's own client (§6).
        const only = isExternalSeller(session) && roomOrder?.clientUserId ? { participantUserIds: [roomOrder.clientUserId] } : undefined;
        const c = await startCall(roomId, kind, t(kind === "video" ? "videoCall" : "audioCall"), only);
        // Caller already has its LiveKit token from the create response.
        setActiveCall({
          callId: c.id,
          callType: kind,
          isCaller: true,
          lk: c.livekitToken ? { url: c.livekitUrl, room: c.livekitRoom, token: c.livekitToken, hints: c.hints, quality: c.quality } : null,
        });
      }
      setIncoming(null);
    } catch (e) {
      const limit = sosCallLimitOf(e);
      if (limit) {
        notify.error(limit.resetsAt ? t("sosCallLimit", { date: dateOnly(limit.resetsAt, locale) }) : t("sosCallLimitNoDate"), { id: `schat-call-${roomId}` });
      } else if (isForbidden(e)) {
        refuse("call");
        // 2026-11-21 §6: an external seller calls only within a paid, active
        // order, and only its client — say which rule stopped the call.
        const code = e instanceof ApiError ? e.code ?? "" : "";
        const why = code === "external_seller_call_requires_paid_order" ? t("callNeedsPaidOrder") : code === "external_seller_invite_forbidden" ? t("callOnlyOrderClient") : "";
        notify.error(why || t("callFailed"), { id: `schat-call-${roomId}`, error: why ? undefined : e });
      } else notify.error(t("callFailed"), { id: `schat-call-${roomId}`, error: e, action: { label: tn("retry"), onClick: () => again.current.call(kind) } });
    } finally {
      setCallBusy(false);
    }
  }
  function joinIncoming() {
    primeCallAudio();
    if (!incoming) return;
    setActiveCall({ callId: incoming.callId, callType: incoming.callType, isCaller: false });
    setIncoming(null);
  }

  // Chat retention controls. The backend keeps a ~1-month archive after delete.
  async function applyTtl(hours: number) {
    const prev = ttl;
    setTtl(hours);
    setMenuOpen(false);
    try {
      await setChatAutoDelete(roomId, hours);
    } catch (e) {
      setTtl(prev); // revert — the change did not persist
      if (isForbidden(e)) {
        refuse("ttl");
        notify.error(t("settingsFailed"), { id: `schat-ttl-${roomId}`, error: e });
      } else notify.error(t("settingsFailed"), { id: `schat-ttl-${roomId}`, error: e, action: { label: tn("retry"), onClick: () => again.current.ttl(hours) } });
    }
  }
  async function removeChat() {
    setMenuOpen(false);
    const id = `schat-del-${roomId}`;
    const ok = await confirmDialog({
      tone: "danger",
      title: t("deleteAsk"),
      text: t("archiveNote"),
      confirmLabel: t("deleteChat"),
      busyLabel: t("deleting"),
      onConfirm: async () => {
        try {
          await deleteSecureChat(roomId);
          return true;
        } catch (e) {
          notify.error(t("deleteFailed"), { id, error: e });
          if (isForbidden(e)) refuse("delete");
          return false;
        }
      },
    });
    if (!ok) return;
    dropRoom(roomId);
    notify.success(t("deleted"), { id });
    close();
  }
  const TTL_OPTS: { h: number; key: string }[] = [
    { h: 0, key: "ttlOff" },
    { h: 24, key: "ttl24h" },
    { h: 168, key: "ttl7d" },
    { h: 720, key: "ttl30d" },
  ];

  // A call another participant started: `call.created` on the room socket
  // (LEXGO_CALL_WEBSOCKET_FRONTEND_UPDATE); GET /calls only on open and when
  // the socket reconnects (`conn` flips back to online) — no periodic polling.
  useEffect(() => {
    if (!session) return;
    let alive = true;
    const check = async () => {
      try {
        const calls = await listCalls(roomId);
        const live = calls
          .filter((c) => isFreshIncomingCall(c, session.id) && !dismissedCalls.current.has(c.id))
          .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
        if (alive) setIncoming(live && !activeCallRef.current ? { callId: live.id, callType: live.callType === "video" ? "video" : "audio" } : null);
        const running = calls.find((c) => ["active", "ringing"].includes(c.status.trim().toLowerCase()) && !c.endedAt);
        if (alive) setLiveCall(running ? { callId: running.id, callType: running.callType === "video" ? "video" : "audio" } : null);
      } catch {
        /* ignore */
      }
    };
    if (conn === "online") void check();
    const unsub = subscribeRoomCallEvents(roomId, (e) => {
      const call = (e.call && typeof e.call === "object" ? e.call : {}) as Record<string, unknown>;
      const callId = String(e.call_id ?? call.id ?? "");
      const callStatus = String(e.status ?? call.status ?? "").trim().toLowerCase();
      if (e.event === "call.ended" || TERMINAL_CALL_STATUSES.has(callStatus)) {
        setIncoming((cur) => (cur && cur.callId === callId ? null : cur));
        setLiveCall((cur) => (cur && cur.callId === callId ? null : cur));
        return;
      }
      if (callStatus && !["active", "ringing"].includes(callStatus)) return;
      if (e.event === "call.created" && callId) setLiveCall({ callId, callType: String(call.call_type) === "audio" ? "audio" : "video" });
      if (e.event === "call.created") {
        const caller = String(e.caller_user_id ?? call.caller_user_id ?? "");
        if (!callId || caller === session.id || dismissedCalls.current.has(callId) || activeCall) return;
        // The caller's own `call.created` can arrive before setActiveCall — re-check shortly after.
        setTimeout(() => {
          if (activeCallRef.current || dismissedCalls.current.has(callId)) return;
          setIncoming({ callId, callType: String(call.call_type) === "audio" ? "audio" : "video" });
        }, caller ? 0 : 800);
      }
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [roomId, session, activeCall, conn]);

  // Auto-join a call when arriving from an incoming-call notification (?join=id).
  useEffect(() => {
    const joinId = searchParams.get("join");
    if (!joinId || activeCall) return;
    let alive = true;
    listCalls(roomId)
      .then((calls) => {
        const c = calls.find((x) => x.id === joinId);
        if (alive && c && (c.status === "active" || c.status === "ringing")) setActiveCall({ callId: c.id, callType: c.callType === "video" ? "video" : "audio", isCaller: false });
        // Drop the deep link so a reload / back navigation doesn't re-open the call.
        if (alive && typeof window !== "undefined") window.history.replaceState(null, "", window.location.pathname);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, roomId]);

  // Ring while an in-room incoming call is pending.
  useEffect(() => {
    if (!incoming || activeCall) return;
    return ringOnce(`call:${incoming.callId}`);
  }, [incoming, activeCall]);
  // Answered or declined in another tab of this browser.
  useEffect(() => onSettled((id) => (dismissedCalls.current.add(id), setIncoming((cur) => (cur?.callId === id ? null : cur)))), []);

  function push(list: LocalMsg[]) {
    const fresh = list.filter((m) => !m.id || !seen.current.has(m.id));
    if (!fresh.length) return;
    for (const m of fresh) if (m.id) seen.current.add(m.id);
    setMsgs((prev) => [...prev, ...fresh]);
  }

  useEffect(() => {
    let alive = true;
    let ws: WebSocket | null = null;
    let retry = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let firstOpen = true;

    // Fetch history — also on every reconnect, to catch messages that arrived
    // while the socket was down.
    async function loadHistory() {
      try {
        const m = await getSecureMessages(roomId);
        if (!alive) return;
        push(m); // dedupes via the `seen` set
        setStatus("ready");
      } catch (e) {
        if (!alive) return;
        setLoadErr(e);
        setStatus((s) => (s === "ready" ? s : "error"));
      }
    }

    // Exponential backoff with jitter (1s → 30s cap), reset on a successful open.
    function scheduleReconnect(delay = backoffMs(retry)) {
      if (!alive) return;
      retry = Math.min(retry + 1, 10);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, delay);
    }

    // Optimistic bubbles still waiting for their echo.
    function failPending(reason?: string, warn = false) {
      setSending(false);
      setMsgs((prev) => prev.map((x) => (x.pending ? { ...x, pending: false, failed: true } : x)));
      if (reason) (warn ? notify.warning : notify.error)(reason, { id: `schat-send-${roomId}` });
    }

    // The socket answers auth problems with {event:"error", status_code} frames
    // instead of closing. 401: refresh the token, reopen the socket with it and
    // store the unsent messages over HTTP. 403: those messages can't be sent.
    let refreshingAuth = false;
    async function onAuthExpired() {
      if (refreshingAuth) return;
      refreshingAuth = true;
      const fresh = await refreshAccessToken().catch(() => null);
      refreshingAuth = false;
      if (!alive) return;
      if (!fresh) {
        failPending(t("wsSessionExpired"));
        return;
      }
      // Reopen with the new token (the old socket's URL carries the stale one).
      if (ws) {
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      }
      retry = 0;
      clearTimeout(reconnectTimer);
      connect();
      // Messages the socket rejected: store them over HTTP.
      const pendingNow = msgsRef.current.filter((x) => x.pending);
      for (const p of pendingNow) {
        try {
          // R9c (MD L99-115): the quote travels as meta.reply_to_message_id,
          // and the optimistic bubble is already carrying the id it was
          // answering. Replaying it over HTTP without that id stored the
          // reply as a loose message — the one path in this file where a
          // quote could silently disappear between typing and sending.
          const m = await sendSecureMessage(roomId, p.filteredContent, p.replyToId);
          if (m.id) seen.current.add(m.id);
          if (alive) setMsgs((prev) => prev.map((x) => (x.id === p.id ? { ...m } : x)));
        } catch {
          if (alive) setMsgs((prev) => prev.map((x) => (x.id === p.id ? { ...x, pending: false, failed: true } : x)));
        }
      }
      if (alive) setSending(false);
    }

    function connect() {
      if (!alive) return;
      setConn("connecting");
      try {
        ws = new WebSocket(secureSocketUrl(roomId, getToken()));
        wsRef.current = ws;
      } catch {
        scheduleReconnect();
        return;
      }
      const ka = keepAlive(ws);
      ws.onopen = () => {
        if (!alive) return;
        retry = 0;
        setConn("online");
        if (!firstOpen) loadHistory(); // re-sync after a drop
        firstOpen = false;
      };
      ws.onmessage = (e) => {
        try {
          const o = JSON.parse(e.data);
          // The keepalive's answer (2026-11-21 §7.1), not a message.
          if (isPong(o)) {
            ka.pong();
            return;
          }
          if (o && isCallEvent(o.event)) {
            emitRoomCallEvent(roomId, o);
            return;
          }
          // A voice message's text is ready (or failed): not a new message.
          const vt = parseVtEvent(o);
          if (vt) {
            emitVtEvent({ ...vt, roomId: vt.roomId || roomId });
            return;
          }
          if (o && o.event === "error") {
            const code = Number(o.status_code) || 0;
            const detail = typeof o.detail === "string" ? o.detail : "";
            if (code === 401) void onAuthExpired();
            // 409 on a send means the room is completed. It will stay
            // completed, so this is the end state, not a retryable failure.
            else if (code === 409) {
              setFinished(true);
              failPending(t("chatFinished"), true);
            } else failPending(code === 403 ? detail || t("wsForbidden") : detail || t("wsSendFailed"));
            return;
          }
          const raw = (o.message ?? o) as Record<string, unknown>;
          const m: LocalMsg = { ...normSecureMsgCore(raw), ...normSecureMsgFile(raw) };
          if (!m.id) return;
          noteList(m);
          // Completing the consultation posts a closing message into the room
          // itself — captured live in room f43fa109: message_type "result",
          // content "Chat konsultatsiya yakunlandi", meta carrying
          // urgent_advokat_request_id and source "tezkor_advokat". It is how
          // a client's open tab learns the advocate ended it (R17, MD L203-207)
          // without having to discover it from a 409 on their next message.
          // The raw frame is read for `meta` because the normalizer keeps only
          // the attachment half of it.
          if (m.messageType === "result" && urgentRecordId) {
            const meta = (raw.meta && typeof raw.meta === "object" ? raw.meta : {}) as Record<string, unknown>;
            if (String(meta.urgent_advokat_request_id ?? "") === urgentRecordId) setFinished(true);
          }
          // My own message echoed back → replace the optimistic bubble.
          if (session && m.senderId === session.id) {
            setSending(false);
            // Marked outside the updater: React may run an updater twice,
            // and a second run that found the id already seen used to keep
            // the optimistic bubble on its clock forever.
            if (seen.current.has(m.id)) return;
            seen.current.add(m.id);
            setMsgs((prev) => {
              if (prev.some((x) => x.id === m.id)) return prev;
              const idx = prev.findIndex((x) => x.pending && (x.messageType || "text") === (m.messageType || "text"));
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = m;
                return next;
              }
              return [...prev, m];
            });
          } else {
            push([m]);
          }
        } catch {
          /* ignore non-JSON frames */
        }
      };
      const sock = ws;
      ws.onclose = () => {
        ka.stop();
        // A socket replaced after a token refresh must not schedule another reconnect.
        if (!alive || wsRef.current !== sock) return;
        setConn("offline");
        scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          /* onclose handles reconnect */
        }
      };
    }

    // Don't sit out the backoff when the device comes back online (mobile
    // network switch, laptop wake): reconnect at once. Going offline shows the
    // state immediately instead of waiting for the socket to time out.
    const onOnline = () => {
      if (!alive || ws?.readyState === WebSocket.OPEN) return;
      retry = 0;
      clearTimeout(reconnectTimer);
      connect();
    };
    const onOffline = () => {
      if (alive) setConn("offline");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    loadHistory();
    connect();

    return () => {
      alive = false;
      clearTimeout(reconnectTimer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (ws) {
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, reloadKey]);

  // What the timeline draws. There is no reaction endpoint yet (backend
  // answers 2026-10-31 §5.1), so the chat offers none; a legacy "reaction"
  // message an older client stored is not a message and is never a bubble.
  // In time order: the history can land after a message sent in the first
  // seconds, and a reconnect re-reads it, so arrival order is not reliable.
  const visible = useMemo(
    () =>
      msgs
        .map((m, i) => ({ m, i, at: Date.parse(m.createdAt) || 0 }))
        .filter((x) => !isLegacyReaction(x.m.messageType))
        .sort((a, b) => a.at - b.at || a.i - b.i)
        .map((x) => x.m),
    [msgs],
  );
  const visibleRef = useRef(visible);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  // Stick to the bottom only while the reader is there. Someone who scrolled
  // up to re-read is left where they are; what arrives meanwhile is counted
  // on the "new messages" button instead of yanking the view away. My own
  // message always brings the view down — I just sent it.
  const atBottom = useRef(true);
  const painted = useRef(false);
  const [away, setAway] = useState(false);
  const [leftAt, setLeftAt] = useState(0);
  const lastLen = useRef(0);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || status !== "ready") return;
    const n = visible.length;
    const grew = n > lastLen.current;
    lastLen.current = n;
    if (!painted.current) {
      painted.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    const last = visible[n - 1];
    const mine = grew && !!last && !!session && last.senderId === session.id;
    if (atBottom.current || mine) el.scrollTo({ top: el.scrollHeight, behavior: painted.current && n - 1 > 0 ? "smooth" : "auto" });
  }, [visible, status, session]);
  // Photos and voice notes size themselves after they load; while the
  // reader is at the bottom, keep them there as the content grows.
  useEffect(() => {
    const el = bodyRef.current;
    const inner = el?.firstElementChild;
    if (!el || !inner || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    // The content growing (a photo landing) and the viewport shrinking (the
    // reply strip opening, a phone keyboard) both move the bottom.
    ro.observe(inner);
    ro.observe(el);
    return () => ro.disconnect();
  }, [status]);
  function onBodyScroll() {
    const el = bodyRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (bottom === atBottom.current) return;
    atBottom.current = bottom;
    setAway(!bottom);
    if (!bottom) setLeftAt(visibleRef.current.length);
  }
  function toBottom() {
    const el = bodyRef.current;
    if (!el) return;
    atBottom.current = true;
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }
  const me = session?.id ?? "";
  const unseen = away ? visible.slice(leftAt).filter((m) => m.senderId !== me && !NOTICE_TYPES.has(m.messageType)).length : 0;

  // The room's row in the conversation list follows what happens here: my
  // own sends and the echoes this socket hears move it to the top.
  function noteList(m: SecureMessage) {
    if (!m.id) return;
    noteRoomMessage(roomId, {
      id: m.id,
      sender_user_id: m.senderId,
      sender_name: m.sender?.name ?? "",
      message_type: m.messageType,
      content: m.file && !m.filteredContent ? m.file.fileName : m.filteredContent,
      created_at: m.createdAt || new Date().toISOString(),
      is_mine: !!me && m.senderId === me,
    });
  }

  const [actFor, setActFor] = useState("");

  // A failed message keeps what it needs to be sent again: its text and
  // quote are on the bubble, a file is held here until it goes or is dropped.
  const retryFiles = useRef(new Map<string, { file: File | Blob; type: "file" | "voice"; name?: string; caption?: string }>());
  const quoteOf = (m: LocalMsg): LocalMsg | null => (m.replyToId ? msgs.find((x) => x.id === m.replyToId) ?? null : null);
  // A reply that arrives with only reply_to_message_id quotes the loaded
  // message it points at.
  const msgById = new Map(msgs.map((x) => [x.id, x]));
  function retryMsg(m: LocalMsg) {
    const held = retryFiles.current.get(m.id);
    setMsgs((prev) => prev.filter((x) => x.id !== m.id));
    retryFiles.current.delete(m.id);
    if (held) void sendAttachment(held.file, held.type, held.name, quoteOf(m), held.caption ?? "");
    else if (m.filteredContent) void send(m.filteredContent, quoteOf(m));
  }
  function discardMsg(m: LocalMsg) {
    retryFiles.current.delete(m.id);
    if (m.localUrl) URL.revokeObjectURL(m.localUrl);
    setMsgs((prev) => prev.filter((x) => x.id !== m.id));
  }

  // One upload path for both kinds. The bubble is optimistic like a text
  // message, but there is no socket echo to reconcile against on failure —
  // the HTTP response is the only confirmation, so it replaces the bubble.
  async function sendAttachment(file: File | Blob, messageType: "file" | "voice", fileName?: string, quote?: LocalMsg | null, caption = "") {
    if (finished) return;
    setAttachBusy(true);
    const quoted = quote === undefined ? replyTo : quote;
    if (quote === undefined) setReplyTo(null);
    const tempId = tmpId();
    const name = fileName || (file instanceof File ? file.name : "");
    retryFiles.current.set(tempId, { file, type: messageType, name: fileName, caption });
    const localUrl = messageType === "voice" || file.type.startsWith("image/") || IMAGE_EXT.test(name) ? URL.createObjectURL(file) : undefined;
    setMsgs((prev) => [
      ...prev,
      {
        id: tempId,
        senderId: session?.id ?? "",
        sender: null,
        replyToId: quoted?.id ?? "",
        replyTo: quotePreview(quoted),
        filteredContent: caption,
        isBlocked: false,
        createdAt: new Date().toISOString(),
        messageType,
        file: { fileName: name, mimeType: file.type, size: file.size, downloadUrl: "", inlineUrl: "", preview: null },
        pending: true,
        localUrl,
      },
    ]);
    try {
      const m = await uploadSecureMessage(roomId, { file, messageType, fileName: name, replyToId: quoted?.id, content: caption || undefined });
      if (m.id) seen.current.add(m.id);
      retryFiles.current.delete(tempId);
      setMsgs((prev) => prev.map((x) => (x.id === tempId ? { ...m, localUrl } : x)));
      noteList(m);
    } catch (e) {
      setMsgs((prev) => prev.map((x) => (x.id === tempId ? { ...x, pending: false, failed: true } : x)));
      // The completed-room 409 is not the "try again" the generic notice
      // promises — the finished banner says so instead.
      const refused = secureUploadRefusal(e, name);
      if (isConflict(e)) setFinished(true);
      else if (refused) notify.error(uploadText(refused), { id: `schat-attach-${roomId}`, body: name });
      else notify.error(t("attachFailed"), { id: `schat-attach-${roomId}`, error: e });
    } finally {
      setAttachBusy(false);
    }
  }

  // Picked, dropped or pasted: into the tray first, to look over and
  // caption; Send uploads them in the order they were chosen.
  function pickFile(files: FileList | File[] | null) {
    const list = files ? Array.from(files) : [];
    if (!list.length || finished) return;
    const add: PendingFile[] = [];
    for (const f of list) {
      // The backend's type list and size limits (lib/secureUpload), so a
      // file it would refuse never goes up only to fail in the bubble.
      const problem = secureUploadProblem(f);
      if (problem) {
        notify.error(uploadText(problem), { id: `schat-attach-${roomId}-${f.name}`, body: f.name });
        continue;
      }
      add.push({ id: tmpId(), file: f, url: f.type.startsWith("image/") ? URL.createObjectURL(f) : "" });
    }
    if (!add.length) return;
    setPending((cur) => [...cur, ...add].slice(0, 10));
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  function dropPending(id: string) {
    setPending((cur) => {
      const gone = cur.find((p) => p.id === id);
      if (gone?.url) URL.revokeObjectURL(gone.url);
      return cur.filter((p) => p.id !== id);
    });
  }
  function clearPending() {
    pending.forEach((p) => p.url && URL.revokeObjectURL(p.url));
    setPending([]);
  }
  // The tray goes up one file at a time; the typed text rides on the first
  // as its caption, the quote being answered too.
  async function sendPending() {
    const files = pending;
    if (!files.length || finished) return;
    const caption = text.trim();
    if (chatContacts(caption).length) {
      notify.error(tcb("contactBlocked"), { id: `schat-contact-${roomId}` });
      return;
    }
    setPending([]);
    setText("");
    requestAnimationFrame(sizeInput);
    let first = true;
    for (const p of files) {
      await sendAttachment(p.file, "file", undefined, first ? undefined : null, first ? caption : "");
      if (p.url) URL.revokeObjectURL(p.url);
      first = false;
    }
  }
  const [dragOn, setDragOn] = useState(false);
  const dragDepth = useRef(0);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const canAttach = !finished;
  function onDragEnter(e: DragEvent) {
    if (!hasFiles(e) || !canAttach) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragOn(true);
  }
  function onDragLeave(e: DragEvent) {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragOn(false);
  }
  function onDrop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragOn(false);
    if (canAttach) pickFile(e.dataTransfer.files);
  }
  function onPaste(e: ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!files.length || !canAttach) return;
    e.preventDefault();
    pickFile(files);
  }

  // Recording has to begin inside the click handler: iOS refuses the
  // microphone when getUserMedia is reached after an await boundary.
  async function startVoice() {
    if (attachBusy || finished || voice) return;
    const next = new VoiceRecorder();
    try {
      await next.start();
    } catch {
      notify.error(t("micDenied"), { id: `schat-attach-${roomId}` });
      return;
    }
    if (next.active) setVoice(next);
  }
  function sendVoice(note: VoiceNote) {
    setVoice(null);
    const ext = note.mime.includes("mp4") || note.mime.includes("aac") ? "m4a" : note.mime.includes("ogg") ? "ogg" : "webm";
    void sendAttachment(note.blob, "voice", `voice-${Date.now()}.${ext}`);
  }

  async function send(again?: string, quote?: LocalMsg | null) {
    const content = (again ?? text).trim();
    if (!content || finished) return;
    // A phone, e-mail, username or link never leaves the composer; the text
    // stays so it can be edited. The backend refuses it too.
    if (chatContacts(content).length) {
      notify.error(tcb("contactBlocked"), { id: `schat-contact-${roomId}` });
      return;
    }
    if (again === undefined) {
      setText("");
      requestAnimationFrame(sizeInput);
    }
    const quoted = quote === undefined ? replyTo : quote;
    if (quote === undefined) setReplyTo(null);
    // Optimistic bubble; reconciled when the server echoes it back.
    const tempId = tmpId();
    const optimistic: LocalMsg = {
      id: tempId,
      senderId: session?.id ?? "",
      sender: null,
      replyToId: quoted?.id ?? "",
      replyTo: quotePreview(quoted),
      filteredContent: content,
      isBlocked: false,
      createdAt: new Date().toISOString(),
      messageType: "text",
      file: null,
      pending: true,
    };
    setMsgs((prev) => [...prev, optimistic]);
    setSending(true);

    // Send over the WebSocket so the backend broadcasts it live to the other
    // participant (an HTTP POST is NOT broadcast). Fall back to HTTP if the
    // socket is down — that message is at least stored.
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        // The socket frame is the POST body: `meta.reply_to_message_id` is the
        // field the REST endpoint stores a quote from and the one the backend
        // echoes back on every message, so the quote rides the same envelope
        // the socket already carries.
        ws.send(JSON.stringify({ content, message_type: "text", meta: quoted?.id ? { reply_to_message_id: quoted.id } : {} }));
        return; // echo reconciles the optimistic bubble and clears "sending"
      } catch {
        /* fall through to HTTP */
      }
    }
    try {
      const m = await sendSecureMessage(roomId, content, quoted?.id ?? "");
      if (m.id) seen.current.add(m.id);
      setMsgs((prev) => prev.map((x) => (x.id === tempId ? { ...m } : x)));
      noteList(m);
    } catch (e) {
      setMsgs((prev) => prev.map((x) => (x.id === tempId ? { ...x, pending: false, failed: true } : x)));
      // A completed room refuses every send with 409, and will keep doing so —
      // the finished banner explains it instead of a "try again" that can't.
      if (isConflict(e)) setFinished(true);
      else notify.error(t("wsSendFailed"), { id: `schat-send-${roomId}`, error: e });
    } finally {
      setSending(false);
    }
  }

  const voiceOk = useSyncExternalStore(noSub, canRecordVoice, noVoice);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // At the caret, not at the end: a smiley mid-sentence lands mid-sentence.
  function insertEmoji(emoji: string) {
    const el = inputRef.current;
    const at = el ? el.selectionStart ?? text.length : text.length;
    const end = el ? el.selectionEnd ?? at : at;
    const next = text.slice(0, at) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + emoji.length, at + emoji.length);
      sizeInput();
    });
  }
  // The full hint wraps out of sight in a one-line box on phones and in narrow
  // columns: there a short word stands in (the field keeps its full name).
  const [barFit, setBarFit] = useState(0);
  const barRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(() => setBarFit(el.clientWidth < 460 ? 2 : el.clientWidth < 510 ? 1 : 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  function sizeInput() {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }
  // The window turned or resized: the text wraps differently, so the field's
  // height is measured again.
  useEffect(() => {
    const fit = () => sizeInput();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // A tap elsewhere closes the open message actions.
  useEffect(() => {
    if (!actFor) return;
    const off = (e: PointerEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest(".mxm__acts,.mxm__bub")) return;
      setActFor("");
    };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [actFor]);

  useEffect(() => {
    again.current = {
      call: (kind) => void beginCall(kind),
      ttl: (hours) => void applyTtl(hours),
    };
  });

  // Live dictation (kd3): only for accounts the backend has opened it for;
  // when it cannot run, the voice message recorder is offered instead.
  const dict = useDictation({
    userId: session?.id,
    text,
    setText,
    inputRef,
    resize: sizeInput,
    onVoiceFallback: voiceOk ? () => void startVoice() : undefined,
    scope: roomId,
    disabled: finished,
  });
  // The dictation button takes its own 46px from the field.
  const barNarrow = barFit === 2 || (barFit === 1 && dict.available);

  // A reply the AI proposed for this chat (the "AI javob" panel or the AI
  // agent's prefill action) lands in the composer for the lawyer to edit;
  // it is never sent on its own. One that arrives while the lawyer dictates
  // waits until the dictation is over.
  useEffect(() => {
    if (dict.active) return;
    const put = (v: string) => {
      setText(v);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        sizeInput();
      });
    };
    const early = takeComposerPrefill(roomId);
    if (early) put(early.text);
    return subscribeComposerPrefill((p) => {
      if (p.roomId && p.roomId !== roomId) return;
      if (takeComposerPrefill(roomId)) put(p.text);
    });
  }, [roomId, dict.active]);

  // Opening dictation changes the field's width, and a narrow phone may wrap
  // even the placeholder: the height follows.
  useEffect(() => {
    const h = requestAnimationFrame(sizeInput);
    return () => cancelAnimationFrame(h);
  }, [dict.available, dict.active, status, voice]);

  function reloadHistory() {
    setStatus("loading");
    setLoadErr(undefined);
    setReloadKey((k) => k + 1);
  }

  if (ready && !session) {
    return (
      <div className="mxr mxr--gate">
        <span className="mxr__gicon"><IconLock /></span>
        <p>{t("loginRequired")}</p>
        <Link href="/login" className="btn btn--pri">{t("login")}</Link>
      </div>
    );
  }

  const connLabel = conn === "online" ? t("online") : conn === "connecting" ? t("connecting") : t("offline");

  // The four things MD L253-257 asks the header to carry (R28-R31). The host
  // screen's value wins where it has one — the call-centre board knows the
  // localised service name before this component has fetched anything — and
  // the record read above fills in the rest, including every case the room is
  // opened from a plain link.
  const headWorkId = workId || rec?.workId || "";
  const headService = serviceTitle || rec?.serviceTitle || "";
  const headStatus = statusProp || rec?.status || "";
  const peer = peerOf(roomRow, me);
  const headPeople = participantCount || countParticipants(rec) || (peer.group ? peer.count : 0);
  const groupRoom = peer.group || headPeople > 2;
  // A two-person room names its other side in the header, so its bubbles
  // need no name; a panel has three or more voices and every incoming turn
  // says whose it is. Without the room row (not in the list yet) the names
  // stay, which is the safe side.
  const nameBubbles = groupRoom || !roomRow;
  const headName = peer.name || headService || t("title");
  // R34 (MD L264-267): "Mijoz uchun: chat completed bo'lgandan keyin Baholash
  // chiqadi". Both halves are checked against the record rather than against
  // the session's role list, so an operator who also happens to be the client
  // on some other record is never offered it here: this is the rating for
  // THIS work, and only the person who asked for it may leave one.
  const viewerIsClient = !!rec && !!session && rec.clientUserId === session.id;
  const showRating = finished && !!urgentRecordId && viewerIsClient;
  const hasText = !!text.trim();

  async function copyText(m: LocalMsg) {
    setActFor("");
    try {
      await navigator.clipboard.writeText(maskContacts(bodyTextOf(m)));
      notify.success(t("copied"), { id: `schat-copy-${roomId}` });
    } catch {
      /* clipboard refused: nothing to say */
    }
  }

  let lastDay = "";

  return (
    <div
      className={`mxr${compact ? " mxr--compact" : ""}${embedded ? " mxr--embedded" : ""}`}
      onDragEnter={onDragEnter}
      onDragOver={(e) => {
        if (hasFiles(e) && canAttach) e.preventDefault();
      }}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <header className="mxr__head">
        {compact ? null : (
          <button className={`mxr__ib${embedded ? " mxr__back" : ""}`} type="button" aria-label={embedded ? t("back") : t("close")} title={embedded ? t("back") : t("close")} onClick={close}>
            {embedded ? <ArrowLeft aria-hidden /> : <IconClose />}
          </button>
        )}
        <span className={`mx-av mxr__av cx-av${groupRoom ? " mx-av--group" : ""}`} aria-hidden>
          {groupRoom ? <UsersIcon /> : initialsOf(peer.name) || <IconShieldCheck />}
          <i className={`mxr__dot mxr__dot--${conn}`} />
        </span>
        <div className="mxr__who" data-ai-target={compact ? undefined : "ai-help:current-page"}>
          <b title={headName}>{headName}</b>
          <span className="mxr__sub">
            {conn !== "online" ? (
              <span className={`mxr__conn mxr__conn--${conn}`}>
                <i aria-hidden />
                {connLabel}
              </span>
            ) : (
              <>
                {groupRoom && headPeople ? <span>{t("participants", { count: headPeople })}</span> : peer.role ? <span>{peerRole(peer.role, t)}</span> : null}
                <span className="mxr__safe">
                  <LockIcon aria-hidden />
                  {t("secured")}
                </span>
              </>
            )}
          </span>
          {/* R28/R29/R31 (MD L253-257): the work id, the service and the
              status, under the name. */}
          {headService || headWorkId || headStatus || discussionRoom ? (
            <span className="mxr__tags">
              {(headService && headService !== headName) || headWorkId ? (
                <span className="mxr__meta">
                  {headService && headService !== headName ? headService : null}
                  {headService && headService !== headName && headWorkId ? " · " : null}
                  {headWorkId ? <span className="mxr__wid">{breakName(`#${headWorkId}`)}</span> : null}
                </span>
              ) : null}
              {discussionRoom ? <span className="mx-tag mx-tag--disc cx-pill cx-pill--warn">{t("cancellationDiscussion")}</span> : null}
              {headStatus ? (
                <span className={`mx-tag mx-tag--st mx-tag--${headStatus} cx-pill ${toneOf(headStatus)}`} title={t("statusTitle")}>
                  {statusLabel(tc, headStatus)}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
        <div className="mxr__acts">
          {!compact && !mayStartCall && liveCall && !activeCall && !incoming && !roomClosed ? (
            <button className="mxr__join" type="button" onClick={() => setActiveCall({ callId: liveCall.callId, callType: liveCall.callType, isCaller: false })} title={t("callActive")}>
              {liveCall.callType === "video" ? <IconVideo /> : <IconPhone />}
              <span>{t("callJoin")}</span>
            </button>
          ) : null}
          {/* An advocate/lawyer in an order chat the backend has not opened for
              calls yet (unpaid, finished): the buttons stay in place, dimmed,
              and say why instead of disappearing (owner's PDF 2026-11-27, K5). */}
          {!compact && !mayStartCall && !liveCall && !roomClosed && isExternalSeller(session) && rowOrder ? (
            <span className="mxr__calls mxr__calls--locked">
              {(["audio", "video"] as const).map((k) => (
                <button
                  key={k}
                  className="mxr__ib"
                  type="button"
                  aria-disabled="true"
                  aria-label={`${t(k === "audio" ? "audioCall" : "videoCall")} — ${t("callLocked")}`}
                  title={t("callLocked")}
                  onClick={() => notify.info(t("callLockedTitle"), { id: "chat-call-locked", body: t("callLocked") })}
                >
                  {k === "audio" ? <IconPhone /> : <IconVideo />}
                </button>
              ))}
            </span>
          ) : null}
          {!compact && isExternalSeller(session) && rowOrder ? (
            <Link className="mxr__ib" href={orderDetailHref(sellerListHref(session?.role ?? ""), rowOrder)} aria-label={t("openOrder")} title={t("openOrder")}>
              <IconPackage />
            </Link>
          ) : null}
          {!compact && mayStartCall && !callsOff && !roomClosed && !refused.has("call") ? (
            <span className="mxr__calls" data-ai-target="chat-room:calls">
              <button className="mxr__ib" type="button" onClick={() => beginCall("audio")} disabled={callBusy || !!activeCall} aria-label={t("audioCall")} title={t("audioCall")}>
                <IconPhone />
              </button>
              <button className="mxr__ib" type="button" onClick={() => beginCall("video")} disabled={callBusy || !!activeCall} aria-label={t("videoCall")} title={t("videoCall")}>
                <IconVideo />
              </button>
            </span>
          ) : null}
          {/* Only an advocate or the operator may complete the consultation; a
              client is answered 403, so the action is not offered to one. */}
          {urgentRecordId && isStaffSession(session) && !finished && !refused.has("complete") ? (
            <button className="mxr__done" type="button" onClick={() => setAskSummary(true)} disabled={completing} title={t("completeChat")} data-ai-target="button:chat-complete">
              {completing ? <IconClock /> : <IconClipboardCheck />}
              <span>{t("completeChat")}</span>
            </button>
          ) : null}
          {copilotOn && !compact ? (
            <button
              className="mxr__ib mxr__cop"
              type="button"
              onClick={(e) => openCopilot({ surface: copilotChatSurface(session), entity: { type: "secure_chat", id: roomId, title: [headWorkId ? `#${headWorkId}` : "", headService].filter(Boolean).join(" · ") || t("title") }, trigger: e.currentTarget })}
              aria-label={t("askCopilot")}
              title={t("askCopilot")}
              data-ai-target="button:chat-copilot"
            >
              <IconSparkle />
            </button>
          ) : null}
          {/* The instructor the floating robot opens (it steps aside while a
              room is open), as a plain header icon like the others. */}
          {compact ? null : (
            <button type="button" className="mxr__ib mxr__ai" onClick={() => openInstructor()} aria-label={tai("open")} title={tai("open")} data-ai-target="button:open-instructor">
              <Bot aria-hidden />
            </button>
          )}
          <div className="mxr__menu" hidden={compact || (refused.has("ttl") && refused.has("delete"))}>
            <button className="mxr__ib" type="button" aria-label={t("chatSettings")} title={t("chatSettings")} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
              <EllipsisVertical aria-hidden />
            </button>
            {menuOpen ? (
              <>
                <span className="mxr__scrim" onClick={() => setMenuOpen(false)} aria-hidden />
                <div className="mxr__drop" role="menu">
                  {refused.has("ttl") ? null : (
                    <>
                      <p className="mxr__droplabel">
                        <IconClock />
                        {t("ttlTitle")}
                      </p>
                      {TTL_OPTS.map((o) => (
                        <button key={o.key} type="button" role="menuitemradio" aria-checked={ttl === o.h} className={`mxr__dropi${ttl === o.h ? " on" : ""}`} onClick={() => applyTtl(o.h)}>
                          {ttl === o.h ? <IconCheck /> : <span className="mxr__dropdot" />}
                          {t(o.key)}
                        </button>
                      ))}
                    </>
                  )}
                  {refused.has("delete") ? null : (
                    <>
                      {refused.has("ttl") ? null : <div className="mxr__dropsep" />}
                      <button type="button" role="menuitem" className="mxr__dropi mxr__dropi--danger" onClick={removeChat}>
                        <Trash2 aria-hidden />
                        {t("deleteChat")}
                      </button>
                      <p className="mxr__dropnote">{t("archiveNote")}</p>
                    </>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {incoming && !activeCall ? (
        <div className="schat__callbar mxr__call">
          {/* the dashboard's navy banner: a white tile with the call's icon */}
          <span className="mxr__callic" aria-hidden>
            {incoming.callType === "video" ? <IconVideo /> : <IconPhone />}
          </span>
          <span className="schat__callbar-l">
            <i className="schat__callpulse" aria-hidden />
            {t("incomingCall")}
          </span>
          <div className="schat__callbar-a">
            <button
              className="btn btn--sm mxr__calloff"
              type="button"
              onClick={() => {
                if (incoming) { dismissedCalls.current.add(incoming.callId); announceSettled(incoming.callId); }
                setIncoming(null);
              }}
            >
              {t("callDismiss")}
            </button>
            <button className="btn btn--sm schat__joincall" type="button" onClick={joinIncoming}>
              {t("callJoin")}
            </button>
          </div>
        </div>
      ) : null}

      {activeCall && session ? (
        <CallRoom
          roomId={roomId}
          callId={activeCall.callId}
          callType={activeCall.callType}
          isCaller={activeCall.isCaller}
          lk={activeCall.lk}
          onEnd={() => setActiveCall(null)}
        />
      ) : null}

      {activeCall ? null : <CallRecordingStrip roomId={roomId} />}

      <div className="mxr__stage">
        <div className="mxr__body" ref={bodyRef} onScroll={onBodyScroll} data-ai-target="chat-room:messages" data-ai-label={t("title")}>
          <div className="mxr__flow">
            <p className="mxr__e2e">
              <IconLock />
              <span>{t("encrypted")}</span>
            </p>

            {status === "loading" ? (
              <div className="mxr__load" aria-busy="true" aria-label={t("loading")}>
                {["them", "them", "me", "them", "me", "me"].map((side, k) => (
                  <span key={k} className={`mxr__sk mxr__sk--${side}`} style={{ width: `${[46, 30, 52, 38, 26, 44][k]}%` }} />
                ))}
              </div>
            ) : status === "error" ? (
              loadErr instanceof ApiError && loadErr.status === 403 ? (
                // A privacy boundary (contract 2026-10-26 §15): this room is
                // not the viewer's. Said once, never retried another way.
                <ErrorState title={t("privateRoom")} error={loadErr} />
              ) : (
                <ErrorState title={t("errorLoad")} error={loadErr} onRetry={reloadHistory} />
              )
            ) : visible.length === 0 ? (
              <div className="mxr__empty">
                <span className="mxr__art" style={{ "--art": "url(/img/xizmatlar/Chat_konsultatsiya.webp)" } as React.CSSProperties} aria-hidden />
                <b>{t("emptyTitle")}</b>
                <p>{t("empty")}</p>
              </div>
            ) : (
              visible.map((m, i) => {
                const mine = !!session && m.senderId === session.id;
                const quoted = m.replyTo ?? (m.replyToId ? quotePreview(msgById.get(m.replyToId) ?? null) : null);
                const dk = dayKey(m.createdAt);
                let sep: React.ReactNode = null;
                if (dk && dk !== lastDay) {
                  lastDay = dk;
                  sep = (
                    <div className="mxr__day" key={`d-${dk}`}>
                      <span>{dayLabel(m.createdAt, locale, t)}</span>
                    </div>
                  );
                }
                // R24 (MD L247). A `system` row is the backend narrating the
                // work ("Tezkor Advokat so'rovi qabul qilindi") and a `result`
                // row is the closing summary sent with the completion — both
                // are about the room, not messages in it, so neither gets an
                // avatar, a delivery tick or a reply handle. The type is named
                // in words on the row: every message shows what kind it is.
                if (NOTICE_TYPES.has(m.messageType)) {
                  const result = m.messageType === "result";
                  return (
                    <Fragment key={`w-${m.id || i}`}>
                      {sep}
                      <div className={`mxr__note${result ? " mxr__note--result" : ""}`} data-mid={m.id || undefined} role="note">
                        <span className="mxr__notei" aria-hidden>{result ? <IconClipboardCheck /> : <IconInfo />}</span>
                        <span className="mxr__noteb">
                          <em>{result ? t("noticeResult") : t("noticeSystem")}</em>
                          {m.filteredContent === METADATA_ONLY ? (
                            <span className="mxr__notehid">
                              <LockIcon aria-hidden />
                              {t("hiddenContent")}
                            </span>
                          ) : m.filteredContent ? (
                            <span>{maskContacts(m.filteredContent)}</span>
                          ) : null}
                        </span>
                        <time dateTime={m.createdAt || undefined}>{fmtTime(m.createdAt)}</time>
                      </div>
                    </Fragment>
                  );
                }
                const prev = visible[i - 1];
                const next = visible[i + 1];
                const joins = (a: LocalMsg | undefined, b: LocalMsg | undefined) =>
                  !!a && !!b && !NOTICE_TYPES.has(a.messageType) && !NOTICE_TYPES.has(b.messageType) && a.senderId === b.senderId && dayKey(a.createdAt) === dayKey(b.createdAt) && Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt)) < GROUP_MS;
                const first = !joins(prev, m) || !!sep;
                const last = !joins(m, next) || (!!next && dayKey(next.createdAt) !== dk);
                const media = m.messageType === "voice" || m.messageType === "file" || !!m.file;
                // Staff without the content-reveal permission get the text as
                // "[metadata_only]"; on a file the card already says what it is.
                const raw = bodyTextOf(m);
                const body = media && raw === METADATA_ONLY ? "" : raw;
                const imageOnly = media && !body && !quoted && isImageAttachment(m.file) && m.messageType !== "voice";
                const who = m.sender ? senderName(m.sender) : "";
                // Only a call link ("Video qo'ng'iroq boshlandi"): drawn as one
                // compact line, not a pill inside the bubble.
                const callOnly = !media && !quoted && !!body && body !== METADATA_ONLY && body.replace(CALL_LINK_RE, "").trim() === "";
                return (
                  <Fragment key={`w-${m.id || i}`}>
                    {sep}
                    <div
                      className={`mxm mxm--${mine ? "me" : "them"}${first ? " mxm--first" : ""}${last ? " mxm--last" : ""}${flashId && flashId === m.id ? " mxm--flash" : ""}${actFor === m.id ? " is-act" : ""}${groupRoom && !mine ? " mxm--av" : ""}`}
                      data-mid={m.id || undefined}
                    >
                      {groupRoom && !mine ? (
                        <span className="mx-av mxm__av cx-av" aria-hidden>
                          {last ? initialsOf(who) || <IconUser /> : null}
                        </span>
                      ) : null}
                      <div className="mxm__col">
                        {!mine && first && nameBubbles && m.sender ? (
                          <div className="mxm__who">
                            <b>{who}</b>
                            {m.sender.role ? <span>{roleLabel(m.sender.role, t)}</span> : null}
                          </div>
                        ) : null}
                        <div
                          className={`mxm__bub${imageOnly ? " mxm__bub--img" : ""}${callOnly ? " mxm__bub--call" : ""}${m.failed ? " mxm__bub--failed" : ""}${m.pending ? " mxm__bub--pending" : ""}`}
                          onClick={(e) => {
                            if ((e.target as HTMLElement).closest("button,a,audio,input")) return;
                            setActFor((cur) => (cur === m.id ? "" : m.id));
                          }}
                        >
                          {quoted ? (
                            <button type="button" className="mxm__quote" onClick={() => jumpTo(quoted.id)} title={t("replyJump")}>
                              <b>{senderName(quoted.sender)}</b>
                              <span>{excerpt(quoteExcerpt(quoted), 120)}</span>
                            </button>
                          ) : null}
                          {media ? <Attachment roomId={roomId} msg={m} t={t} /> : null}
                          {body ? (
                            <span className="mxm__text">
                              {body === METADATA_ONLY ? (
                                <em className="mxm__hidden">
                                  <LockIcon aria-hidden />
                                  {t("hiddenContent")}
                                </em>
                              ) : (
                                <MsgBody text={maskContacts(body)} label={t("joinZoom")} />
                              )}
                            </span>
                          ) : null}
                          <span className="mxm__meta">
                            <time dateTime={m.createdAt || undefined}>{fmtTime(m.createdAt)}</time>
                            {mine ? (
                              m.failed ? (
                                <IconAlert className="mxm__rx mxm__rx--fail" />
                              ) : m.pending ? (
                                <IconClock className="mxm__rx" />
                              ) : (
                                <IconCheckDouble className="mxm__rx mxm__rx--ok" />
                              )
                            ) : null}
                          </span>
                        </div>
                        {m.isBlocked ? (
                          <div className="mxm__blocked">
                            <IconAlert />
                            {m.blockReason ? localizeApiDetail(m.blockReason) : t("blocked")}
                          </div>
                        ) : null}
                        {m.failed ? (
                          <div className="mxm__fail" role="status">
                            <IconAlert />
                            <span>{t("sendFailed")}</span>
                            <button type="button" onClick={() => retryMsg(m)}>
                              <RotateCw aria-hidden />
                              {t("retrySend")}
                            </button>
                            <button type="button" onClick={() => discardMsg(m)} aria-label={t("discard")} title={t("discard")}>
                              <Trash2 aria-hidden />
                            </button>
                          </div>
                        ) : null}
                      </div>
                      {canReply(m) ? (
                        <div className="mxm__acts">
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(m);
                              setActFor("");
                              requestAnimationFrame(() => inputRef.current?.focus());
                            }}
                            aria-label={t("reply")}
                            title={t("reply")}
                          >
                            <Reply aria-hidden />
                          </button>
                          {body && body !== METADATA_ONLY ? (
                            <button type="button" onClick={() => void copyText(m)} aria-label={t("copy")} title={t("copy")}>
                              <Copy aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </Fragment>
                );
              })
            )}
          </div>
        </div>
        {away && status === "ready" ? (
          <button type="button" className="mxr__fab" onClick={toBottom} aria-label={unseen ? t("newMessages", { n: unseen }) : t("toBottom")} title={t("toBottom")}>
            <ArrowDown aria-hidden />
            {unseen ? <span>{unseen > 99 ? "99+" : unseen}</span> : null}
          </button>
        ) : null}
        {dragOn ? (
          <div className="mxr__drop-zone" aria-hidden>
            <UploadCloud />
            <b>{t("dropHere")}</b>
            <span>{t("dropHint")}</span>
          </div>
        ) : null}
      </div>

      {/* R34 (MD L264-267): the client rates the work in the chat it happened
          in, once it is completed. It sits above the composer rather than
          inside the scrolling history so it cannot be scrolled past — the
          window is fifteen minutes long. */}
      {showRating && rec ? (
        <ClientRatingBox recordId={rec.id || urgentRecordId || ""} rating={rec.rating} tu={tu} tr={tr} />
      ) : null}

      {askSummary ? (
        <CompleteDialog
          t={t}
          busy={completing}
          onCancel={() => setAskSummary(false)}
          onSubmit={(summary) => void completeChat(summary)}
        />
      ) : null}

      <footer className="mxr__foot">
        {finished ? (
          <div className="mxr__fin" role="status">
            <IconClipboardCheck />
            {roomClosed ? t("chatReadOnly") : t("chatFinished")}
          </div>
        ) : (
          <>
            {replyTo ? (
              <div className="mxr__reply">
                <Reply aria-hidden className="mxr__replyi" />
                <span className="mxr__replyt">
                  <b>{t("replyingTo", { name: senderName(replyTo.sender) })}</b>
                  <small>{excerpt(msgExcerpt(replyTo), 140)}</small>
                </span>
                <button type="button" className="mxr__ib" onClick={() => setReplyTo(null)} aria-label={t("replyCancel")} title={t("replyCancel")}>
                  <IconClose />
                </button>
              </div>
            ) : null}
            <AttachTray items={pending} onRemove={dropPending} onClear={clearPending} />
            {/* While a dictation runs (or its panel is open) the AI drafts step
                aside: both write into the same field, and the words of one
                must not be lost to the other. */}
            {voice ? null : (
              <div style={{ display: dict.active || dict.panel ? "none" : "contents" }}>
                <ChatReplyAssist roomId={roomId} text={text} setText={setText} inputRef={inputRef} onSized={sizeInput} />
              </div>
            )}
            {voice ? null : (
              <>
                <DictationPanel d={dict} />
                <DictationStrip d={dict} />
              </>
            )}
            {voice ? (
              <VoiceBar rec={voice} onSend={sendVoice} onClose={() => setVoice(null)} />
            ) : (
              <div ref={barRef} className="mxr__bar" data-ai-target="chat-room:composer" data-ai-label={t("placeholder")} data-dict={dict.available ? "" : undefined} data-live={dict.active ? "" : undefined}>
                <AttachMenu disabled={!canAttach || dict.active} busy={attachBusy} onPick={pickFile} />
                <span className="mxr__field" data-live={dict.active ? "" : undefined}>
                  <textarea
                    ref={inputRef}
                    rows={1}
                    readOnly={dict.active}
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      sizeInput();
                    }}
                    onKeyDown={(e) => {
                      // Dictated text is never sent on its own: Enter waits
                      // until the session is over and the text can be checked.
                      if (dict.active) {
                        if (e.key === "Enter") e.preventDefault();
                        return;
                      }
                      // Enter sends on a keyboard; on a touch screen it is a
                      // new line and the button sends, as in every messenger.
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !window.matchMedia("(pointer: coarse)").matches) {
                        e.preventDefault();
                        void (pending.length ? sendPending() : send());
                      }
                      if (e.key === "Escape" && replyTo) setReplyTo(null);
                    }}
                    onPaste={onPaste}
                    placeholder={dict.active ? t("dictListening") : barNarrow ? (pending.length ? t("captionShort") : t("placeholderShort")) : pending.length ? t("captionPh") : t("placeholder")}
                    aria-label={pending.length ? t("captionPh") : t("placeholder")}
                  />
                  <DictationMirror d={dict} inputRef={inputRef} />
                </span>
                <EmojiPicker disabled={!canAttach || dict.active} onPick={insertEmoji} />
                <DictateButton d={dict} />
                {/* The mic replaces Send only while there is nothing to send,
                    so a half-written message can never be lost to a stray tap. */}
                {!hasText && !pending.length && voiceOk && !dict.active ? (
                  <button type="button" className="mxr__send mxr__send--mic" onClick={() => void startVoice()} aria-label={t("voiceRecord")} title={t("voiceRecord")}>
                    <IconMic />
                  </button>
                ) : (
                  <button type="button" className="mxr__send" onClick={() => void (pending.length ? sendPending() : send())} disabled={dict.active || (!hasText && !pending.length)} aria-label={t("send")} title={t("send")}>
                    <IconSend />
                  </button>
                )}
              </div>
            )}
            <p className="mxr__hint">
              <IconLock />
              {t("safetyNote")}
            </p>
          </>
        )}
      </footer>
    </div>
  );
}
