// In-page bus for `call.*` events received on a secure-chat room socket, so
// the call room (roster, timer) and the chat's incoming-call card update on
// events instead of polling. Emitted by SecureChat's socket handler.
export const CALLROOM_EVENT = "lexgo:callroom";
// Asks an open CallRoom to fold into its floating panel (remote assistance
// needs the client's page visible).
export const CALLROOM_FLOAT_EVENT = "lexgo:callroom-float";

// Opens a call in the app-wide call host (IncomingCallWatcher, mounted in the
// locale layout), so the call stays up while the person moves between pages —
// remote assistance opens other pages for the client in the middle of a
// support call. Returns false when no host took it; the caller then falls
// back to the chat page's call.
export const CALLROOM_OPEN_EVENT = "lexgo:callroom-open";
export type CallRoomOpen = { roomId: string; callId: string; callType: "audio" | "video";
  /** This side opened the call: hanging up ends it for both. */
  caller?: boolean;
  /** An SOS call: audio, the client and the advocate alone. */
  sos?: SosCallInfo;
  /** Take the place of a call already on screen (the case went on to the next advocate). */
  replace?: boolean;
  taken?: boolean;
};
export type SosCallInfo = { until?: string };
// The advocate's side of an SOS consultation is over: whoever is mounted asks
// for the decision that is due now (SosDecision). False when nobody took it.
export const SOS_CALL_OVER = "lexgo:sos-call-over";
export type SosCallOver = { roomId: string; callId: string; taken?: boolean };
export function sosCallOver(c: Omit<SosCallOver, "taken">): boolean {
  const detail: SosCallOver = { ...c };
  window.dispatchEvent(new CustomEvent<SosCallOver>(SOS_CALL_OVER, { detail }));
  return detail.taken === true;
}
export function openCallRoom(c: Omit<CallRoomOpen, "taken">): boolean {
  if (typeof window === "undefined") return false;
  const detail: CallRoomOpen = { ...c };
  window.dispatchEvent(new CustomEvent<CallRoomOpen>(CALLROOM_OPEN_EVENT, { detail }));
  return detail.taken === true;
}

// Whether a CallRoom is on screen (any page). IncomingCallWatcher uses it so a
// meeting resumed by a launcher isn't offered a second time by its own card;
// mounting also fires CALLROOM_EVENT. Kept here, not in CallRoom.tsx, so
// asking (admin Modal, IncomingCallWatcher) doesn't pull the call room and
// LiveKit into every page that only wants the answer.
let mountedRooms = 0;
export function isCallRoomMounted(): boolean {
  return mountedRooms > 0;
}
export function trackCallRoomMount(): () => void {
  mountedRooms += 1;
  try {
    window.dispatchEvent(new CustomEvent(CALLROOM_EVENT));
  } catch {
    /* ignore */
  }
  return () => {
    mountedRooms -= 1;
  };
}

export type CallEvent = { event: string; room_id?: string; call_id?: string } & Record<string, unknown>;
type Handler = (e: CallEvent) => void;

const subs = new Map<string, Set<Handler>>();

export const CALL_EVENTS = new Set([
  "call.created",
  "call.participant_invited",
  "call.participant_joined",
  "call.participant_left",
  "call.participant_removed",
  "call.participant_updated",
  "call.updated",
  "call.ended",
  // 2026-09-19 backend: server-tracked recording consent (see
  // requestCallRecording/setCallRecordingPermission/startCallRecordingServer
  // in lib/services/backend.ts and CallRoom.tsx's recording effect).
  "call.recording_requested",
  "call.recording_permission_updated",
  "call.recording_started",
  // 2026-11-21 §7.2: a mobile client's answer to the consent question, and
  // the end of a recording (also when a consent is taken back).
  "call.recording_consent_updated",
  "call.recording_stopped",
  "call.payment_extension_client_answered",
  // 2026-09-24 backend (LEXGO_MEETING_EXTENSION_FRONTEND_UPDATE.md): the
  // 15-minute document meeting and its extensions. A name missing from this
  // set is dropped by SecureChat's socket handler before it ever reaches the
  // room, so the call would silently keep counting down through a pause.
  "call.payment_extension_requested",
  "call.payment_extension_approved",
  "call.payment_extension_rejected",
  "call.extended",
  // 2026-09-28 backend: urgent meetings pause and resume too. These two were
  // the case the warning above describes — the room socket does carry them
  // (verified against production: they arrive on /ws/secure-chats/{room} and
  // NOT on /ws/users/me), but this allow-list dropped them, so a paused call
  // only noticed on the next 15-second poll and a resumed one likewise.
  "call.paused",
  "call.resumed",
  // LEXGO_AUDIO_CALL_CAMERA_UPGRADE_FRONTEND.md: somebody switched a camera on
  // inside an audio call and the backend promoted the whole call to video.
  // Everyone else in the room has to learn the call is a video call now —
  // their own camera control is gated on the policy, and the history row they
  // will see afterwards says "video". Missing from this set, the name was
  // dropped here and the other participants stayed on the audio policy for
  // the rest of the call.
  "call.upgraded_to_video",
]);

export function isCallEvent(name: unknown): name is string {
  return typeof name === "string" && CALL_EVENTS.has(name);
}

export function emitRoomCallEvent(roomId: string, e: CallEvent): void {
  const set = subs.get(roomId);
  if (!set) return;
  for (const h of set) {
    try { h(e); } catch { /* keep the others */ }
  }
}

export function subscribeRoomCallEvents(roomId: string, h: Handler): () => void {
  let set = subs.get(roomId);
  if (!set) { set = new Set(); subs.set(roomId, set); }
  set.add(h);
  return () => { set!.delete(h); if (!set!.size) subs.delete(roomId); };
}
