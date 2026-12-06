// After a local call recording stops — or the call ends while recording —
// tell the server it stopped, and when the call says
// recording_upload_required, upload the device copy so it is filed into the
// client's folder and transcribed (part 2 contract 2026-12-03 §3.1). Runs
// outside React: an upload started as the call closes still finishes, and
// its toast still shows. The local "save on this device" copy is untouched.
import { notify } from "@/lib/toast";
import { stopCallRecordingServer, type CallRecordingState } from "@/lib/services/backend";
import { RECORDING_MAX_BYTES, recordingFileName, recordingUploadPath, uploadCallRecording, uploadProblemOf, type RecordingUpload, type UploadProblem } from "@/lib/services/callRecordings";
import type { RecordingFile } from "@/lib/meetingRecorder";

type T = (key: string, values?: Record<string, string | number>) => string;
type Outcome = { kind: "uploaded"; up: RecordingUpload } | { kind: "skip" } | { kind: "already" };
class UploadFailed extends Error {
  constructor(readonly problem: UploadProblem) {
    super(problem);
  }
}

/** /recording/stop, best-effort: the call's state, "skip" when nothing was recorded server-side, null when unknown. */
export async function stopOnServer(roomId: string, callId: string): Promise<CallRecordingState | "skip" | null> {
  try {
    return await stopCallRecordingServer(roomId, callId);
  } catch (e) {
    return uploadProblemOf(e) === "skip" ? "skip" : null;
  }
}

export async function fileCallRecording(o: { roomId: string; callId: string; file: RecordingFile; t: T; stopped?: CallRecordingState | "skip" | null }): Promise<Outcome["kind"] | "failed"> {
  const { roomId, callId, file, t } = o;
  const st = o.stopped === undefined ? await stopOnServer(roomId, callId) : o.stopped;
  if (st === "skip" || (st && !st.uploadRequired)) return "skip";
  const id = `call-rec-upload:${callId}`;
  if (file.blob.size > RECORDING_MAX_BYTES) {
    notify.warning(t("tooBigLocal"), { id, body: t("keepLocal") });
    return "failed";
  }
  const path = recordingUploadPath(roomId, callId, st?.uploadUrl);
  const run = (): Promise<Outcome> =>
    uploadCallRecording(path, file.blob, recordingFileName(file.ext)).then(
      (up): Outcome => ({ kind: "uploaded", up }),
      (e: unknown): Outcome => {
        const p = uploadProblemOf(e);
        if (p === "skip") return { kind: "skip" };
        if (p === "already") return { kind: "already" };
        throw new UploadFailed(p);
      },
    );
  const attempt = async (): Promise<Outcome["kind"] | "failed"> => {
    try {
      const out = await notify.promise(
        run(),
        {
          loading: t("uploading"),
          success: (r) => (r.kind === "skip" ? "" : r.kind === "already" || r.up.duplicate ? t("already") : { title: t("uploaded"), body: r.up.transcriptStatus ? t("uploadedTranscribing") : t("uploadedBody") }),
          error: (e) => {
            const p = e instanceof UploadFailed ? e.problem : "failed";
            return { title: t(`problem.${p}`), body: t("keepLocal"), ...(p === "failed" ? { action: { label: t("retry"), onClick: () => void attempt() } } : {}) };
          },
        },
        { id },
      );
      return out.kind;
    } catch {
      return "failed";
    }
  };
  return attempt();
}
