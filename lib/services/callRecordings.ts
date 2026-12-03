// Call recordings (part 2 contract 2026-12-03 §3). A finished recording is
// filed into the lawyer's Fayllarim → Mijozlarim → <client> folder and
// transcribed once on the backend. A recording made on the device has to be
// uploaded after /recording/stop (or when the call ends) whenever the call
// says recording_upload_required — otherwise it is never filed.
import { ApiError, asArr, asDict, asNum, asStr, http, httpUpload } from "@/lib/http";
import { feedbackHintOf, type FeedbackHint } from "@/lib/services/aiFeedback";

const enc = encodeURIComponent;
const callBase = (roomId: string, callId: string) => `/secure-chats/${enc(roomId)}/calls/${enc(callId)}`;

// ── Upload ───────────────────────────────────────────────────────
export const RECORDING_MAX_BYTES = 100 * 1024 * 1024;
export const RECORDING_EXTS = ["m4a", "mp4", "mov", "3gp", "aac", "webm", "mkv", "ogg", "oga", "opus", "mp3", "wav", "amr", "flac"] as const;

/**
 * Where the device copy goes: the call's recording_upload_url when it is a
 * recording upload path of this backend, else the documented path. An
 * absolute URL keeps only its path (it is posted through our API proxy).
 */
export function recordingUploadPath(roomId: string, callId: string, url = ""): string {
  let path = url.trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      const u = new URL(path);
      path = u.pathname + u.search;
    } catch {
      path = "";
    }
  }
  return /^\/secure-chats\/[^/?#]+\/calls\/[^/?#]+\/recording\/upload(\?|$)/.test(path) ? path : `${callBase(roomId, callId)}/recording/upload`;
}

export type RecordingUpload = { duplicate: boolean; recordingStatus: string; workspaceFileId: string; transcriptStatus: string; uploadedAt: string };
export function recordingUploadOf(raw: unknown): RecordingUpload {
  const d = asDict(raw);
  const up = asDict(d.upload);
  return { duplicate: d.duplicate === true, recordingStatus: asStr(d.recording_status), workspaceFileId: asStr(d.workspace_file_id), transcriptStatus: asStr(d.transcript_status), uploadedAt: asStr(up.uploaded_at ?? d.recording_uploaded_at) };
}

/** A name the backend's extension check accepts (webm when the recorder gave none it knows). */
export function recordingFileName(ext: string, at = new Date()): string {
  const e = (ext || "").toLowerCase().replace(/^\./, "");
  const ok = (RECORDING_EXTS as readonly string[]).includes(e) ? e : "webm";
  return `call-recording-${at.toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${ok}`;
}

/** POST the device recording (multipart, field `file`). 201, or 200 with duplicate: true. */
export async function uploadCallRecording(path: string, blob: Blob, name: string, onProgress?: (f: number) => void): Promise<RecordingUpload> {
  const form = new FormData();
  const type = /^(audio|video)\//.test(blob.type) ? blob.type.split(";")[0] : "application/octet-stream";
  form.append("file", new File([blob], name, { type }));
  return recordingUploadOf(await httpUpload(path, form, { onProgress }));
}

// Error codes of the upload (and of /recording/stop), mapped to one message
// key each. "skip" ones are not the user's problem: nothing to upload.
export type UploadProblem = "skip" | "forbidden" | "consent" | "inProgress" | "already" | "tooBig" | "badType" | "empty" | "failed";
const PROBLEMS: Readonly<Record<string, UploadProblem>> = {
  recording_not_started: "skip",
  recording_upload_not_supported: "skip",
  not_participant: "forbidden",
  recording_upload_forbidden: "forbidden",
  recording_consent_denied: "consent",
  recording_in_progress: "inProgress",
  recording_already_uploaded: "already",
  file_too_large: "tooBig",
  recording_too_long: "tooBig",
  file_type_not_allowed: "badType",
  file_signature_mismatch: "badType",
  media_content_type_invalid: "badType",
  file_required: "empty",
  file_empty: "empty",
};
export function uploadProblemOf(e: unknown): UploadProblem {
  if (!(e instanceof ApiError)) return "failed";
  const byCode = e.code ? PROBLEMS[e.code] : undefined;
  if (byCode) return byCode;
  if (e.status === 413) return "tooBig";
  if (e.status === 415) return "badType";
  if (e.status === 403) return "forbidden";
  return "failed";
}

// ── Transcript ───────────────────────────────────────────────────
export type TranscriptStatus = "none" | "queued" | "processing" | "ready" | "failed";
export type TranscriptSegment = { start: number; end: number; text: string };
export type Transcript = {
  status: TranscriptStatus;
  text: string;
  language: string;
  segments: TranscriptSegment[];
  durationSeconds: number;
  completedAt: string;
  errorCode: string;
  retryAfter: number;
  feedback: FeedbackHint | null;
};
const STATUSES: readonly TranscriptStatus[] = ["queued", "processing", "ready", "failed"];
export function transcriptOf(raw: unknown): Transcript | null {
  const d = asDict(asDict(raw).transcript ?? raw);
  if (!Object.keys(d).length) return null;
  const s = asStr(d.status ?? d.transcript_status).toLowerCase();
  const segments = asArr(d.segments)
    .map((x) => {
      const g = asDict(x);
      return { start: Math.max(0, asNum(g.start)), end: Math.max(0, asNum(g.end)), text: asStr(g.text).trim() };
    })
    .filter((g) => g.text);
  return {
    status: (STATUSES as readonly string[]).includes(s) ? (s as TranscriptStatus) : "none",
    text: asStr(d.text),
    language: asStr(d.language),
    segments,
    durationSeconds: asNum(d.duration_seconds),
    completedAt: asStr(d.completed_at),
    errorCode: asStr(d.error_code),
    retryAfter: asNum(d.retry_after),
    feedback: feedbackHintOf(d),
  };
}
export const transcriptBusy = (t: Transcript | null | undefined) => t?.status === "queued" || t?.status === "processing";

export type CallRecordingRef = { callId: string; roomId: string; clientId: string; clientName: string; durationSeconds: number; downloadUrl: string; startedAt: string };
export function callRecordingOf(raw: unknown): CallRecordingRef | null {
  const d = asDict(raw);
  if (!Object.keys(d).length) return null;
  const c = asDict(d.client);
  return {
    callId: asStr(d.call_id ?? d.id),
    roomId: asStr(d.room_id),
    clientId: asStr(d.client_id ?? c.id),
    clientName: asStr(d.client_name ?? c.name ?? c.full_name),
    durationSeconds: asNum(d.duration_seconds ?? d.duration),
    downloadUrl: asStr(d.download_url),
    startedAt: asStr(d.started_at ?? d.recorded_at ?? d.created_at),
  };
}

/** GET /workspace/files/{id}/transcript — the call's transcript (status first). */
export async function getFileTranscript(fileId: string, signal?: AbortSignal): Promise<Transcript | null> {
  return transcriptOf(await http(`/workspace/files/${enc(fileId)}/transcript`, { signal }));
}
/** POST …/recording/transcript — the stored one (200 ready), or a fresh run (202); a retry after a final failure. */
export async function requestTranscript(roomId: string, callId: string): Promise<Transcript | null> {
  return transcriptOf(await http(`${callBase(roomId, callId)}/recording/transcript`, { method: "POST", body: "{}" }));
}

/** "1:05" / "1:02:03" for a seek point. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
/** The segment playing at `sec` (−1 before the first / in a gap). */
export function segmentAt(segments: readonly TranscriptSegment[], sec: number): number {
  for (let i = segments.length - 1; i >= 0; i--) if (sec >= segments[i].start && (sec < segments[i].end || segments[i].end <= segments[i].start)) return i;
  return -1;
}
