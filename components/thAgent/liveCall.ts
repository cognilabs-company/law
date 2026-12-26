import { useSyncExternalStore } from "react";
import { http, ApiError } from "@/lib/http";
import { claimMic, releaseMic } from "./mic";
import { callLive, serial, type AppCall, type CallAction, type Interview, type Media, type Ring } from "./interview";

// The order-interview voice room (guide 2026-12-21 "Client voice room"):
// LiveKit audio, independent of the professional's /ws/agent/voice. One
// module-level store, so the ring and the compact call bar survive page
// navigation. livekit-client is imported only when a call connects (it must
// stay out of every page's bundle). Media credentials live in memory only:
// never in storage, URLs, analytics or logs.

export type LivePhase = "idle" | "connecting" | "connected" | "ended" | "failed";
export type LiveState = {
  phase: LivePhase;
  order: string;
  label: string;
  callId: string;
  role: "client" | "pro";
  revision: number;
  muted: boolean;
  listening: boolean;
  audioBlocked: boolean;
  joined: boolean;
  micDenied: boolean;
  error: "" | "mic" | "connect" | "stale" | "auth" | "denied" | "busy" | "down" | "generic";
  ring: (Ring & { label: string }) | null;
  // A ring card already shown inside the open case: the floating one hides.
  inline: string;
  account: string;
};

const IDLE: LiveState = { phase: "idle", order: "", label: "", callId: "", role: "client", revision: 0, muted: false, listening: false, audioBlocked: false, joined: false, micDenied: false, error: "", ring: null, inline: "", account: "" };
let state: LiveState = IDLE;
const subs = new Set<() => void>();
function set(patch: Partial<LiveState>) {
  state = { ...state, ...patch };
  for (const s of subs) s();
}
export const liveState = () => state;
export function subscribeLive(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}
export function useLive(): LiveState {
  return useSyncExternalStore(subscribeLive, liveState, () => IDLE);
}

// Call ids dismissed in this browser (answered, declined, expired, ended):
// a late promise or a duplicate event can never reopen them.
const dismissed = new Set<string>();
export const dismissedCalls: ReadonlySet<string> = dismissed;
export function dismissCall(id: string) {
  if (!id) return;
  dismissed.add(id);
  if (state.ring?.call_id === id) set({ ring: null });
  tabs()?.postMessage({ t: "dismiss", id });
}

// Tabs of this origin coordinate with opaque call ids only.
let channel: BroadcastChannel | null | undefined;
function tabs(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("th-agent-call");
  channel?.addEventListener("message", (e: MessageEvent) => {
    const id = typeof e.data?.id === "string" ? e.data.id : "";
    if (e.data?.t === "dismiss" && id) {
      dismissed.add(id);
      if (state.ring?.call_id === id) set({ ring: null });
    }
  });
  return channel;
}

export function showRing(ring: Ring, label: string) {
  tabs();
  if (dismissed.has(ring.call_id) || ring.expires_at <= Date.now()) return;
  if (state.callId === ring.call_id && state.phase !== "idle") return;
  set({ ring: { ...ring, label } });
}
export function holdInline(id: string) {
  set({ inline: id });
  return () => {
    if (state.inline === id) set({ inline: "" });
  };
}
export function clearRing(id?: string) {
  if (!id || state.ring?.call_id === id) set({ ring: null });
}

// ---- the room ----------------------------------------------------------------

type LK = typeof import("livekit-client");
type RoomT = import("livekit-client").Room;
type TrackT = import("livekit-client").RemoteTrack;
let room: RoomT | null = null;
let micTrack: MediaStreamTrack | null = null;
let micId: symbol | undefined;
let gen = 0;
const attached = new Map<string, HTMLMediaElement[]>();

function detachAll() {
  for (const els of attached.values()) for (const el of els) el.remove();
  attached.clear();
}

// Disconnect, stop the microphone, detach audio. Safe to call twice.
export function disposeLive(phase: LivePhase = "ended") {
  gen++;
  const r = room;
  room = null;
  micTrack?.stop();
  micTrack = null;
  releaseMic(micId);
  micId = undefined;
  detachAll();
  if (r) void r.disconnect().catch(() => undefined);
  if (state.callId) dismissed.add(state.callId);
  const ring = state.ring?.call_id === state.callId ? null : state.ring;
  set({ ...IDLE, phase: state.phase === "idle" ? "idle" : phase, order: state.order, label: state.label, callId: state.callId, role: state.role, account: state.account, ring, inline: state.inline });
}

// Logout or another account: everything goes, including what is cached.
export function resetLive(account: string) {
  if (state.account === account) return;
  disposeLive("idle");
  dismissed.clear();
  state = { ...IDLE, account };
  for (const s of subs) s();
}

// Asked from the Answer / Join click itself, before any request.
export async function askMicrophone(): Promise<MediaStreamTrack | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    return stream.getAudioTracks()[0] ?? null;
  } catch {
    return null;
  }
}

async function connect(media: Media, mic: MediaStreamTrack, my: number) {
  const lk: LK = await import("livekit-client");
  if (my !== gen) {
    mic.stop();
    return;
  }
  const { Room, RoomEvent, Track, LocalAudioTrack } = lk;
  const r = new Room({ adaptiveStream: false, dynacast: false });
  room = r;
  const audioOnly = (pub: import("livekit-client").RemoteTrackPublication) => {
    if (pub.kind === Track.Kind.Audio) pub.setSubscribed(true);
  };
  r.on(RoomEvent.TrackPublished, (pub) => audioOnly(pub))
    .on(RoomEvent.TrackSubscribed, (track: TrackT) => {
      if (track.kind !== Track.Kind.Audio || attached.has(track.sid ?? "")) return;
      const el = track.attach();
      el.setAttribute("data-th-interview", "");
      el.hidden = true;
      document.body.appendChild(el);
      attached.set(track.sid ?? String(attached.size), [el]);
    })
    .on(RoomEvent.TrackUnsubscribed, (track: TrackT) => {
      for (const el of track.detach()) el.remove();
      attached.delete(track.sid ?? "");
    })
    .on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (room === r) set({ audioBlocked: !r.canPlaybackAudio });
    })
    .on(RoomEvent.DataReceived, (payload, _p, _k, topic) => {
      if (room !== r || topic !== "th.interview") return;
      const text = new TextDecoder().decode(payload).trim();
      set({ listening: text === "listening" });
    })
    .on(RoomEvent.Disconnected, () => {
      // Only a room that was up ends here; a failed connect reports below.
      if (room === r && state.phase === "connected") disposeLive("ended");
    });
  await r.connect(media.url, media.token, { autoSubscribe: false });
  if (my !== gen) {
    void r.disconnect();
    mic.stop();
    return;
  }
  for (const p of r.remoteParticipants.values()) for (const pub of p.trackPublications.values()) audioOnly(pub);
  micTrack = mic;
  await r.localParticipant.publishTrack(new LocalAudioTrack(mic, undefined, true), { source: Track.Source.Microphone });
  try {
    await r.startAudio();
  } catch {
    /* needs a gesture: the bar offers "Enable audio" */
  }
  if (my === gen) set({ phase: "connected", audioBlocked: !r.canPlaybackAudio });
}

export async function enableAudio() {
  try {
    await room?.startAudio();
    if (room) set({ audioBlocked: !room.canPlaybackAudio });
  } catch {
    /* still blocked */
  }
}

export function toggleMute() {
  if (!micTrack) return;
  micTrack.enabled = !micTrack.enabled;
  set({ muted: !micTrack.enabled });
}

// ---- participant actions (POST /agent/assistant/intake/{order}/app-call) ----

type CallReply = { media?: Media; interview?: Interview; app_call?: AppCall; revision?: number; state?: string };
const errOf = (e: unknown): LiveState["error"] => {
  if (e instanceof ApiError) {
    if (e.status === 401) return "auth";
    if (e.status === 403 || e.status === 404) return "denied";
    if (e.status === 409) return "stale";
    if (e.status === 429) return "busy";
    if (e.status === 503) return "down";
  }
  return "generic";
};

// A room error as the shared thAgent.err key (the microphone has its own text).
export const callErr = (e: string): "down" | "stale" | "auth" | "denied" | "busy" | "generic" =>
  e === "connect" ? "down" : e === "down" || e === "stale" || e === "auth" || e === "denied" || e === "busy" ? e : "generic";

export function postCall(order: string, body: { action: CallAction; call_id: string; revision: number; consent?: boolean }) {
  return serial(order, () => http<CallReply>(`/agent/assistant/intake/${encodeURIComponent(order)}/app-call`, { method: "POST", body: JSON.stringify(body) }));
}

// Accept (client) or join / takeover (professional): the microphone is asked
// from the click, then the action, then the room. A dismissed ring or a newer
// call makes every late step a no-op.
export async function enterCall(opts: { order: string; label: string; callId: string; revision: number; role: "client" | "pro"; action: "accept" | "join" | "takeover" }): Promise<LiveState["error"]> {
  const { order, label, callId, revision, role, action } = opts;
  // Already in this room: a takeover keeps the connection.
  if (action === "takeover" && state.callId === callId && (state.phase === "connected" || state.phase === "connecting")) {
    try {
      const r = await postCall(order, { action, call_id: callId, revision });
      set({ revision: r.interview?.revision ?? r.revision ?? state.revision, joined: true });
      return "";
    } catch (e) {
      return errOf(e);
    }
  }
  if (state.phase === "connecting" || state.phase === "connected") disposeLive("ended");
  const my = ++gen;
  set({ phase: "connecting", order, label, callId, role, revision, muted: false, listening: false, audioBlocked: false, joined: role === "pro", micDenied: false, error: "" });
  const mic = await askMicrophone();
  if (my !== gen) {
    mic?.stop();
    return "";
  }
  if (!mic) {
    set({ phase: "idle", micDenied: true, error: "mic" });
    return "mic";
  }
  micId = claimMic(() => disposeLive("ended"));
  // From here a hang-up stops it, also while the server is still answering.
  micTrack = mic;
  let reply: CallReply;
  try {
    reply = await postCall(order, { action, call_id: callId, revision, ...(action === "accept" ? { consent: true } : {}) });
  } catch (e) {
    mic.stop();
    // The ring is still there: it was not answered, and its card says why.
    if (my === gen) {
      micTrack = null;
      releaseMic(micId);
      micId = undefined;
      set({ phase: "idle", error: errOf(e) });
    }
    return errOf(e);
  }
  // Answered: it stops in every tab of this browser.
  if (role === "client") dismissCall(callId);
  if (my !== gen) {
    mic.stop();
    return "";
  }
  set({ revision: reply.interview?.revision ?? reply.revision ?? revision });
  if (!reply.media?.url || !reply.media.token) {
    mic.stop();
    disposeLive("failed");
    set({ error: "connect" });
    return "connect";
  }
  try {
    await connect(reply.media, mic, my);
    return "";
  } catch {
    if (my === gen) {
      disposeLive("failed");
      set({ error: "connect" });
    }
    return "connect";
  }
}

// Hang up: the room goes first (local media never outlives the click), the
// server is told after. The interview is refreshed separately by its panel.
// The revision moves on its own during a call (the agent joins, a line is
// written), so a 409 reads the latest one and says it once more, but only
// while this very call is still open.
export async function hangUp() {
  const { order, callId, revision } = state;
  dismissCall(callId);
  disposeLive("ended");
  if (!order || !callId) return;
  try {
    await postCall(order, { action: "hangup", call_id: callId, revision });
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) return;
    try {
      const now = await http<Interview>(`/agent/assistant/intake/${encodeURIComponent(order)}`);
      if (now.app_call?.id === callId && callLive(now.app_call)) await postCall(order, { action: "hangup", call_id: callId, revision: now.revision });
    } catch {
      /* the server ends a room nobody is in; the panel re-reads the state */
    }
  }
}

export async function declineRing(ring: Ring) {
  dismissCall(ring.call_id);
  try {
    await postCall(ring.order_id, { action: "decline", call_id: ring.call_id, revision: ring.revision });
    return "";
  } catch (e) {
    return errOf(e);
  }
}

// The authoritative state says the call is over: close the room. A missing
// Agent track alone never ends a human conversation.
export function reconcileCall(iv: Interview | undefined) {
  if (!iv || iv.order_id !== state.order || !state.callId) return;
  const c = iv.app_call;
  set({ revision: Math.max(state.revision, iv.revision), joined: state.role === "pro" || !!c?.joined || c?.state === "human" });
  if (state.phase !== "connected" && state.phase !== "connecting") return;
  if (!c || c.id !== state.callId || ["declined", "cancelled", "missed", "ended", "failed"].includes(c.state)) disposeLive("ended");
}

export function forgetEnded() {
  if (state.phase === "ended" || state.phase === "failed") set({ phase: "idle", error: "" });
}
