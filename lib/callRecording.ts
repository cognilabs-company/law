// Opens a call recording the way the backend tracks it (2026-11-21 §7.5):
// request → permission → start. Nothing is captured before start answers OK:
// a client on the mobile app has to consent first, and until they do start
// answers 409 recording_consent_required.
//
// The browser records on the person's own device, so the request names the
// `local_audio` mode — "server" (the default) would also start a copy on the
// server, which the recording card promises not to do.
import { ApiError } from "@/lib/http";

export type RecordingGate =
  | { state: "go" }
  // App clients who have not consented yet.
  | { state: "consent"; pendingIds: string[] }
  // Only the call's host or staff may allow recording: ask the host.
  | { state: "host" }
  | { state: "error"; error: unknown };

export type RecordingApi = {
  // recording_status of the call right now.
  status: () => Promise<string>;
  request: () => Promise<unknown>;
  allow: () => Promise<unknown>;
  start: () => Promise<unknown>;
};

const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : 0);

export function pendingConsentIds(e: unknown): string[] | null {
  if (!(e instanceof ApiError) || e.code !== "recording_consent_required") return null;
  const d = (e.data?.detail && typeof e.data.detail === "object" ? e.data.detail : e.data) as Record<string, unknown>;
  return Array.isArray(d?.pending_user_ids) ? d.pending_user_ids.map(String) : [];
}

export async function openRecording(api: RecordingApi): Promise<RecordingGate> {
  try {
    let status = await api.status();
    // Somebody records this call already, so everyone has agreed to it.
    if (status === "recording") return { state: "go" };
    if (status !== "approved" && status !== "requested") {
      // 409: another participant's request got there first — it is the same one.
      await api.request().catch((e: unknown) => { if (statusOf(e) !== 409) throw e; });
      status = "requested";
    }
    if (status === "requested") {
      try {
        await api.allow();
      } catch (e) {
        if (statusOf(e) === 403) return { state: "host" };
        // 409 recording_already_active: started between the read and this.
        if (statusOf(e) === 409) return { state: "go" };
        throw e;
      }
    }
    await api.start();
    return { state: "go" };
  } catch (e) {
    const pendingIds = pendingConsentIds(e);
    return pendingIds ? { state: "consent", pendingIds } : { state: "error", error: e };
  }
}
