import { ApiError, errorCode } from "@/lib/http";
import { playEndTone, playRingtone, primeCallAudio } from "@/lib/callSounds";
import { answerLost, phoneApi, phoneEnded, phoneNotice, uzPhone, type InviteMode, type PhoneAccess, type PhoneDeskInfo, type PhoneInvite, type PhoneLive, type PhoneMissed, type PhonePeer, type PhoneRing, type PhoneTarget, type PhoneTurn } from "./api";
import { openMedia, testMic, type MediaEvent, type PhoneMedia } from "./media";
import { holdTab, type TabHold } from "./tab";
import { steadyTimeout } from "./timer";

// The operator's phone (contract 2026-12-17 §3). It lives outside React: the
// call's audio and its state outlive page changes and the remount a language
// switch causes; components only draw `phone.get()` and call its actions.
//
// Rules it keeps:
//  • one Idempotency-Key per intent — a call whose creation got no answer is
//    retried with the same key, a new intent gets a new one;
//  • never a second dial while the first one's outcome is unknown: the same
//    call's status is asked until the backend settles it;
//  • the microphone is asked for BEFORE a customer is taken or dialled.

export const PRESENCE_MS = 4000;
export const CALL_MS = 2000;
const OFFLINE_RETRY_MS = 30_000;
const DIAL_TRIES = 6;
const DIAL_WAIT_MS = 400;
const REMOUNT_MS = 4000;
// "Jabra Evolve2 40 (0b0e:0e41)": the id Chrome adds says nothing to a person.
const USB_ID = /\s*\([\da-f]{4}:[\da-f]{4}\)$/i;

export type PhoneKind = "external" | "internal" | "guest" | "monitor";
export type PhoneAudio = "none" | "connecting" | "on" | "blocked" | "reconnecting" | "lost";
export type PhoneCall = { id: string; kind: PhoneKind; status: string; peer: string; inbound: boolean; invitation: string; listen: boolean; leadId: string; since: number; brief?: PhoneBrief | null };
// What TH AI heard from this customer before the operator took over.
export type PhoneBrief = { number: string; urgent: boolean; reason: string; turns: PhoneTurn[] };
export type PhoneState = {
  owner: string;
  // Another tab holds the phone: its extension, and whether it is on a call.
  elsewhere: { extension: number; busy: boolean } | null;
  desk: PhoneDeskInfo | null;
  live: PhoneLive | null;
  missed: PhoneMissed[];
  rings: PhoneRing[];
  // The missed call taken last: shown while its number is the one to dial.
  taken: PhoneBrief | null;
  open: boolean;
  ready: boolean;
  number: string;
  call: PhoneCall | null;
  audio: PhoneAudio;
  muted: boolean;
  held: boolean;
  recording: boolean;
  advice: string;
  invite: { id: string; mode: InviteMode; name: string; accepted: boolean } | null;
  devices: { kind: "audioinput" | "audiooutput"; id: string; label: string }[];
  working: boolean;
  ending: boolean;
  // The last call's creation got no answer: `retry()` sends it again.
  canRetry: boolean;
  // Saving the result failed: the operator may leave without it.
  canLeave: boolean;
  notice: string;
  // Finished calls so far; a lead's card reloads its history on a change.
  finished: number;
};

const IDLE: Pick<PhoneState, "call" | "audio" | "muted" | "held" | "recording" | "advice" | "invite" | "ending" | "canLeave"> = { call: null, audio: "none", muted: false, held: false, recording: false, advice: "", invite: null, ending: false, canLeave: false };
const EMPTY: PhoneState = { ...IDLE, owner: "", elsewhere: null, desk: null, live: null, missed: [], rings: [], taken: null, open: false, ready: false, number: "", devices: [], working: false, canRetry: false, notice: "", finished: 0 };

let state = EMPTY;
const subs = new Set<() => void>();
let tab: TabHold | null = null;
let leading = false;
let media: PhoneMedia | null = null;
let intent: { target: PhoneTarget; peer: string; key: string } | null = null;
let hushRing: (() => void) | null = null;
let grace: ReturnType<typeof setTimeout> | null = null;
const seen = new Set<string>();
// Generations: work started under an older number is void when it comes back.
let ops = 0;
let mediaRun = 0;
let deskRun = 0;
let callRun = 0;
let stopDesk: (() => void) | null = null;
let stopCall: (() => void) | null = null;

const markKey = () => `lexgo_phone:${state.owner}`;
const CALL_KEY = "lexgo_phone_call";
let mark = "";

function set(patch: Partial<PhoneState>): void {
  state = { ...state, ...patch };
  const incoming = leading && !state.call && !state.working && (state.desk?.ringing.length || (state.ready && state.rings.length));
  if (incoming && !hushRing) hushRing = playRingtone();
  else if (!incoming && hushRing) {
    hushRing();
    hushRing = null;
  }
  if (leading) writeMark(state.desk?.enabled ? JSON.stringify({ extension: state.desk.extension, busy: !!state.call }) : "");
  subs.forEach((fn) => fn());
}
const setCall = (patch: Partial<PhoneCall>) => state.call && set({ call: { ...state.call, ...patch } });

// ── Tabs ───────────────────────────────────────────────────────────────
function writeMark(next: string): void {
  if (next === mark) return;
  mark = next;
  try {
    if (next) localStorage.setItem(markKey(), next);
    else localStorage.removeItem(markKey());
  } catch {
    /* storage off: other tabs just don't show where the phone is */
  }
}
function readMark(): PhoneState["elsewhere"] {
  try {
    const d = JSON.parse(localStorage.getItem(markKey()) ?? "null") as { extension?: unknown; busy?: unknown } | null;
    return d ? { extension: Number(d.extension) || 0, busy: d.busy === true } : null;
  } catch {
    return null;
  }
}
const onStorage = (e: StorageEvent) => {
  if (!leading && (e.key === null || e.key === markKey())) set({ elsewhere: readMark() });
};
// Leaving the page ends the presence at once instead of by its timeout.
const onHide = () => {
  if (!leading || !state.desk?.enabled) return;
  void phoneApi.presence("offline", undefined, { keepalive: true }).catch(() => undefined);
  writeMark("");
};
const onShow = (e: PageTransitionEvent) => {
  if (e.persisted && leading) askDesk();
};
// A reload drops the audio of a live call: the browser asks first.
const onUnload = (e: BeforeUnloadEvent) => {
  if (leading && state.call && !phoneEnded(state.call.status)) e.preventDefault();
};

function rememberCall(id: string): void {
  try {
    if (id) sessionStorage.setItem(CALL_KEY, JSON.stringify({ owner: state.owner, id }));
    else sessionStorage.removeItem(CALL_KEY);
  } catch {
    /* storage off: a reload cannot bring the call back */
  }
}
function rememberedCall(): string {
  try {
    const d = JSON.parse(sessionStorage.getItem(CALL_KEY) ?? "null") as { owner?: unknown; id?: unknown } | null;
    return d && d.owner === state.owner && typeof d.id === "string" ? d.id : "";
  } catch {
    return "";
  }
}

// ── One action at a time ───────────────────────────────────────────────
const STALE = Symbol("stale");
async function live<T>(p: Promise<T>): Promise<T> {
  const mine = ops;
  try {
    const v = await p;
    if (mine !== ops) throw STALE;
    return v;
  } catch (e) {
    throw mine !== ops ? STALE : e;
  }
}
async function act(work: () => Promise<void>): Promise<boolean> {
  if (!leading || state.working) return false;
  const mine = ops;
  set({ working: true, notice: "" });
  try {
    await work();
    return mine === ops;
  } catch (e) {
    if (e === STALE || mine !== ops) return false;
    set({ notice: phoneNotice(e) });
    // Something moved on the server: read it again before the next try.
    if (e instanceof ApiError && e.status === 409) askDesk();
    return false;
  } finally {
    if (mine === ops) set({ working: false });
  }
}

// ── Audio ──────────────────────────────────────────────────────────────
function closeMedia(): void {
  mediaRun++;
  media?.close();
  media = null;
  set({ audio: "none", muted: false, held: false });
}
async function connect(access: () => Promise<PhoneAccess>, listen = false): Promise<void> {
  closeMedia();
  const run = mediaRun;
  set({ audio: "connecting" });
  let blocked = false;
  try {
    const got = await live(access());
    const opened = await openMedia(got, {
      listen,
      on: (e) => {
        if (run !== mediaRun) return;
        if (e === "blocked") blocked = true;
        onMedia(e);
      },
    });
    if (run !== mediaRun) {
      opened.close();
      throw STALE;
    }
    media = opened;
    set({ audio: blocked ? "blocked" : "on" });
  } catch (e) {
    if (run === mediaRun) set({ audio: "lost" });
    throw e;
  }
  void readDevices(listen);
}
async function readDevices(listen: boolean): Promise<void> {
  const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
  set({
    devices: (all ?? []).flatMap((d) => ((d.kind === "audiooutput" || (d.kind === "audioinput" && !listen)) && d.deviceId ? [{ kind: d.kind, id: d.deviceId, label: d.label.replace(USB_ID, "") }] : [])),
  });
}
function onMedia(e: MediaEvent): void {
  if (e === "reconnecting") return set({ audio: "reconnecting" });
  if (e === "reconnected") return set({ audio: "on" });
  if (e === "blocked") return set({ audio: "blocked" });
  const c = state.call;
  if (!c) return;
  // A room that closes ends the talk for everyone but the customer's own
  // operator, whose call the backend settles.
  if (c.kind !== "external" && (e === "over" || c.kind === "monitor")) return drop("talkOver");
  closeMedia();
  set({ audio: "lost", notice: e === "lost" ? "audioLost" : "" });
  watchCall(0);
}

// ── The call ───────────────────────────────────────────────────────────
function begin(c: Partial<PhoneCall> & Pick<PhoneCall, "id" | "kind" | "status">): void {
  set({ ...IDLE, call: { peer: "", inbound: false, invitation: "", listen: false, leadId: "", since: 0, ...c }, open: true, canRetry: false });
  rememberCall(c.kind === "external" ? c.id : "");
  // Busy from this moment, not from the next 4-second turn.
  askDesk();
}
function drop(notice = ""): void {
  callRun++;
  stopCall?.();
  const wasCustomer = state.call?.kind === "external";
  closeMedia();
  rememberCall("");
  set({ ...IDLE, notice, finished: state.finished + (wasCustomer ? 1 : 0) });
  askDesk();
}
function settle(status: string): void {
  if (!status || !state.call || state.call.status === status) return;
  if (phoneEnded(status)) {
    const talked = state.audio !== "none";
    closeMedia();
    if (talked) playEndTone();
    set({ invite: null, ending: false, finished: state.finished + 1 });
    setCall({ status });
    return;
  }
  const talking = status === "active" || status === "accepted" || status === "transferred";
  setCall({ status, since: talking && !state.call.since ? Date.now() : state.call.since });
}

function pauseWatch(): void {
  callRun++;
  stopCall?.();
}
function watchCall(first = CALL_MS): void {
  pauseWatch();
  const run = callRun;
  const on = () => run === callRun && !!state.call && !phoneEnded(state.call.status) && state.call.kind !== "monitor";
  const turn = async () => {
    if (on()) await checkCall(run);
    if (on()) stopCall = steadyTimeout(() => void turn(), CALL_MS);
  };
  stopCall = steadyTimeout(() => void turn(), first);
}
async function checkCall(run: number): Promise<void> {
  const c = state.call;
  if (!c) return;
  const gone = () => run !== callRun || state.call?.id !== c.id;
  try {
    if (c.kind === "external") {
      const s = await phoneApi.status(c.id);
      if (gone()) return;
      if (s.advice !== state.advice) set({ advice: s.advice, open: state.open || !!s.advice });
      if (s.leadId && s.leadId !== state.call?.leadId) setCall({ leadId: s.leadId });
      settle(s.status);
      if (phoneEnded(s.status)) return;
    }
    const invited = state.invite?.id;
    const pending = invited || c.invitation;
    if (pending) {
      const s = await phoneApi.inviteStatus(pending);
      if (gone()) return;
      const over = s.status === "missed" || s.status === "ended";
      if (invited) {
        if (over) set({ invite: null, notice: s.status === "missed" ? "inviteMissed" : "" });
        else if (state.invite && state.invite.accepted !== (s.status === "accepted")) set({ invite: { ...state.invite, accepted: s.status === "accepted" } });
      } else if (over) return drop(s.status === "missed" ? "inviteMissed" : "talkOver");
      else settle(s.status);
    }
    if (state.notice === "checking") set({ notice: "" });
  } catch (e) {
    if (gone()) return;
    if (e instanceof ApiError && e.status === 404 && c.kind === "external") return drop("gone");
    set({ notice: "checking" });
  }
}

// ── Presence and queues ────────────────────────────────────────────────
function askDesk(first = 0): void {
  deskRun++;
  stopDesk?.();
  if (!leading) return;
  const run = deskRun;
  const turn = async () => {
    if (run !== deskRun) return;
    const next = await checkDesk(run);
    if (next && run === deskRun) stopDesk = steadyTimeout(() => void turn(), next);
  };
  stopDesk = steadyTimeout(() => void turn(), first);
}
// Milliseconds until the next look; 0 stops (telephony off, or not for this account).
async function checkDesk(run: number): Promise<number> {
  const old = () => run !== deskRun;
  let desk: PhoneDeskInfo;
  try {
    desk = await phoneApi.presence(state.call ? "busy" : state.ready ? "ready" : "break", state.call?.invitation || undefined);
  } catch (e) {
    if (old()) return 0;
    if (e instanceof ApiError && [401, 403, 404].includes(e.status) && !state.call) {
      set({ desk: null, rings: [] });
      return 0;
    }
    if (!state.desk) return OFFLINE_RETRY_MS;
    set({ notice: state.notice || "server" });
    return PRESENCE_MS;
  }
  if (old()) return 0;
  set({ desk, notice: state.notice === "server" ? "" : state.notice });
  if (!desk.enabled) return 0;
  // Each list on its own: one refused must not stop the presence.
  const [rings, missed, supervised] = await Promise.all([
    desk.operator && state.ready && !state.call ? phoneApi.rings().catch(() => state.rings) : [],
    desk.operator && state.open && !state.call ? phoneApi.missed().catch(() => state.missed) : state.missed,
    desk.supervisor && state.open ? phoneApi.supervision().catch(() => state.live) : state.live,
  ]);
  if (old()) return 0;
  const asking = state.call ? [] : [...rings.map((r) => r.callId), ...desk.ringing.map((r) => r.id)];
  const fresh = asking.some((id) => !seen.has(id));
  asking.forEach((id) => seen.add(id));
  set({ rings, missed, live: supervised, open: state.open || fresh });
  return PRESENCE_MS;
}

// ── Life ───────────────────────────────────────────────────────────────
function start(owner: string): void {
  if (grace) clearTimeout(grace);
  grace = null;
  if (state.owner === owner) return;
  if (state.owner) stop();
  state = { ...EMPTY, owner };
  window.addEventListener("storage", onStorage);
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", onShow);
  window.addEventListener("beforeunload", onUnload);
  set({ elsewhere: readMark() });
  tab = holdTab(`lexgo-phone:${owner}`, {
    held: () => {
      leading = true;
      set({ elsewhere: null });
      askDesk();
      void bringBack();
    },
    lost: () => {
      leading = false;
      quiet();
      state = { ...EMPTY, owner };
      set({ elsewhere: readMark() });
    },
  });
}
function quiet(): void {
  ops++;
  deskRun++;
  callRun++;
  stopDesk?.();
  stopCall?.();
  intent = null;
  mark = "";
  seen.clear();
  closeMedia();
  hushRing?.();
  hushRing = null;
}
function stop(): void {
  if (grace) clearTimeout(grace);
  grace = null;
  if (!state.owner) return;
  if (leading) writeMark("");
  leading = false;
  quiet();
  tab?.release();
  tab = null;
  window.removeEventListener("storage", onStorage);
  window.removeEventListener("pagehide", onHide);
  window.removeEventListener("pageshow", onShow);
  window.removeEventListener("beforeunload", onUnload);
  state = EMPTY;
  subs.forEach((fn) => fn());
}
// After a reload: the customer's call this tab was on, if it still goes on
// (its audio can be joined again) or ended without a saved result.
async function bringBack(): Promise<void> {
  const id = rememberedCall();
  if (!id) return;
  try {
    const s = await live(phoneApi.status(id));
    if (state.call) return;
    begin({ id, kind: "external", status: s.status, leadId: s.leadId });
    if (!phoneEnded(s.status)) {
      set({ audio: "lost", notice: "restored" });
      watchCall();
    }
  } catch (e) {
    if (e instanceof ApiError && [403, 404].includes(e.status)) rememberCall("");
  }
}

// ── Customer calls ─────────────────────────────────────────────────────
const sameTarget = (a: PhoneTarget, b: PhoneTarget) => a.leadId === b.leadId && a.contactId === b.contactId && a.purpose === b.purpose;
async function place(target: PhoneTarget, peer: string): Promise<void> {
  if (!intent || !sameTarget(intent.target, target)) intent = { target, peer, key: crypto.randomUUID() };
  let id = "";
  try {
    id = await live(phoneApi.create(target, intent.key));
    if (!id) throw new ApiError(502);
  } catch (e) {
    if (e === STALE) throw e;
    // Maybe created, maybe not: the same key finds out without a second call.
    if (!answerLost(e)) intent = null;
    set({ canRetry: !!intent });
    throw e;
  }
  intent = null;
  begin({ id, kind: "external", status: "prepared", peer, leadId: target.leadId, brief: state.taken && uzPhone(state.taken.number) === uzPhone(peer) ? state.taken : null });
  set({ taken: null });
  try {
    await connect(() => phoneApi.join(id));
    await dial(id);
  } finally {
    if (state.call?.id === id) watchCall();
  }
}
async function dial(id: string): Promise<void> {
  pauseWatch();
  for (let i = 1; ; i++) {
    try {
      settle(await live(phoneApi.dial(id)));
      return;
    } catch (e) {
      if (e === STALE) throw e;
      // The gateway has not seen the operator's microphone yet.
      if (errorCode(e) === "crm_operator_media_not_connected" && i < DIAL_TRIES) {
        await live(new Promise((r) => setTimeout(r, DIAL_WAIT_MS)));
        continue;
      }
      if (!answerLost(e)) throw e;
      settle("dispatch_unknown");
      set({ notice: "dialUnknown" });
      return;
    }
  }
}

export type CallLeadAnswer = "ok" | "off" | "busy" | "elsewhere";

export const phone = {
  get: (): PhoneState => state,
  server: (): PhoneState => EMPTY,
  subscribe: (fn: () => void) => {
    subs.add(fn);
    return () => void subs.delete(fn);
  },
  start,
  stop,
  // The page tree went away: a language switch mounts it again in a moment.
  leave: () => {
    if (grace) clearTimeout(grace);
    grace = setTimeout(stop, REMOUNT_MS);
  },
  takeOver: () => tab?.take(),
  setOpen: (open: boolean) => {
    set({ open });
    if (open) askDesk();
  },
  setNumber: (number: string) => set({ number, canRetry: false }),
  ready: (on: boolean) =>
    act(async () => {
      if (on) {
        primeCallAudio();
        await live(testMic());
      }
      set({ ready: on, rings: on ? state.rings : [] });
      askDesk();
    }),

  dialNumber: () =>
    act(async () => {
      const number = uzPhone(state.number);
      if (!number) throw new ApiError(422, "crm_phone_invalid", undefined, { code: "crm_phone_invalid" });
      await live(testMic());
      await place(await live(phoneApi.resolve(number)), number);
      set({ number: "" });
    }),
  // From a lead's card: says at once whether the phone takes it.
  callLead: (target: PhoneTarget, peer: string): CallLeadAnswer => {
    if (state.elsewhere) return "elsewhere";
    if (!leading || !state.desk?.enabled) return "off";
    if (state.call || state.working) {
      set({ open: true });
      return "busy";
    }
    set({ open: true });
    void act(async () => {
      await live(testMic());
      await place(target, peer);
    });
    return "ok";
  },
  retry: () =>
    act(async () => {
      if (!intent) return;
      await live(testMic());
      await place(intent.target, intent.peer);
    }),
  answer: (ring: PhoneRing) =>
    act(async () => {
      await live(testMic());
      try {
        await live(phoneApi.claim(ring.callId));
      } catch (e) {
        if (e !== STALE && !answerLost(e)) set({ rings: state.rings.filter((r) => r.callId !== ring.callId) });
        throw e;
      }
      begin({ id: ring.callId, kind: "external", status: "ringing", peer: ring.number, inbound: true, brief: ring.turns.length || ring.reason || ring.urgent ? { number: ring.number, urgent: ring.urgent, reason: ring.reason, turns: ring.turns } : null });
      watchCall();
      await connect(() => phoneApi.join(ring.callId));
    }),
  skip: (ring: PhoneRing) =>
    act(async () => {
      await live(phoneApi.skip(ring.callId));
      set({ rings: state.rings.filter((r) => r.callId !== ring.callId) });
    }),
  // The audio again, for the same call; dialled only if it never was.
  reconnect: () =>
    act(async () => {
      const c = state.call;
      if (!c) return;
      if (c.kind === "monitor") return connect(() => phoneApi.monitor(c.id, c.listen ? "listen" : "join"), c.listen);
      if (c.kind !== "external") return;
      await live(testMic());
      await connect(() => phoneApi.join(c.id));
      if (state.call?.status !== "prepared" || c.inbound) return;
      try {
        await dial(c.id);
      } finally {
        if (state.call?.id === c.id) watchCall();
      }
    }),
  takeMissed: (id: string) =>
    act(async () => {
      const row = state.missed.find((m) => m.id === id);
      const { number, turns } = await live(phoneApi.takeMissed(id));
      set({ number, taken: { number, turns, urgent: row?.urgent === true, reason: row?.reason ?? "" }, missed: state.missed.filter((m) => m.id !== id), notice: "missedTaken" });
    }),
  record: () =>
    act(async () => {
      if (!state.call) return;
      await live(phoneApi.record(state.call.id));
      set({ recording: true });
    }),
  hangup: async (): Promise<void> => {
    const c = state.call;
    if (!c || state.ending) return;
    // Whatever was under way for this call (joining, dialling) stops here.
    const mine = ++ops;
    set({ working: true, ending: true, notice: "" });
    try {
      if (c.kind === "external") {
        const status = await phoneApi.hangup(c.id);
        if (mine !== ops) return;
        if (state.call?.id === c.id) {
          if (phoneEnded(status)) {
            pauseWatch();
            settle(status);
          } else {
            closeMedia();
            watchCall(0);
          }
        }
      } else {
        if (c.status === "transferred") await phoneApi.endTransferred(c.id);
        else if (c.invitation) await phoneApi.finishInvite(c.invitation);
        if (mine === ops) drop();
      }
    } catch (e) {
      if (mine !== ops) return;
      if (c.kind !== "external" && e instanceof ApiError && [404, 409].includes(e.status)) drop();
      else set({ ending: false, notice: phoneNotice(e) });
    } finally {
      if (mine === ops) set({ working: false });
    }
  },
  complete: (summary: string) =>
    act(async () => {
      const c = state.call;
      if (!c) return;
      try {
        await live(phoneApi.complete(c.id, c.status, summary));
      } catch (e) {
        if (e !== STALE) set({ canLeave: true });
        throw e;
      }
      drop("saved");
    }),
  leaveResult: () => state.canLeave && drop(),

  mute: () =>
    act(async () => {
      await live(media?.mic(state.muted) ?? Promise.resolve());
      set({ muted: !state.muted });
    }),
  hold: () =>
    act(async () => {
      const on = !state.held;
      media?.deafen(on);
      await live(media?.mic(!on && !state.muted) ?? Promise.resolve());
      set({ held: on });
    }),
  unlock: () =>
    act(async () => {
      await live(media?.unlock() ?? Promise.resolve());
      set({ audio: "on" });
    }),
  digit: (d: string) => void media?.dtmf(d).catch(() => set({ notice: "audioFailed" })),
  device: (kind: "audioinput" | "audiooutput", id: string) =>
    act(async () => {
      if (!(await live(media?.use(kind, id) ?? Promise.resolve(false)))) throw new ApiError(400);
    }),

  // ── Colleagues and supervision ──
  callPeer: (peer: PhonePeer) =>
    act(async () => {
      await live(testMic());
      const r = await live(phoneApi.invite(peer.extension, "internal"));
      begin({ id: r.id, kind: "internal", status: "ringing", invitation: r.id, peer: peer.name });
      watchCall();
      await connect(async () => r.access);
    }),
  addPeer: (peer: PhonePeer, mode: "conference" | "transfer") =>
    act(async () => {
      if (!state.call) return;
      const r = await live(phoneApi.invite(peer.extension, mode, state.call.id));
      set({ invite: { id: r.id, mode, name: peer.name, accepted: false } });
    }),
  cancelInvite: () =>
    act(async () => {
      if (!state.invite) return;
      await live(phoneApi.finishInvite(state.invite.id));
      set({ invite: null });
    }),
  handoff: () =>
    act(async () => {
      if (!state.invite) return;
      await live(phoneApi.handoff(state.invite.id));
      drop("handedOver");
    }),
  accept: (r: PhoneInvite) =>
    act(async () => {
      await live(testMic());
      const a = await live(phoneApi.accept(r.id));
      begin({ id: a.callId || r.id, kind: a.callId ? "guest" : "internal", status: "accepted", invitation: r.id, peer: r.name, inbound: true, since: Date.now() });
      watchCall();
      await connect(async () => a.access);
    }),
  decline: (r: PhoneInvite) =>
    act(async () => {
      await live(phoneApi.finishInvite(r.id));
      if (state.desk) set({ desk: { ...state.desk, ringing: state.desk.ringing.filter((x) => x.id !== r.id) } });
    }),
  monitor: (id: string, operator: string, how: "listen" | "join") =>
    act(async () => {
      if (how === "join") await live(testMic());
      const access = await live(phoneApi.monitor(id, how));
      begin({ id, kind: "monitor", status: "active", listen: how === "listen", peer: operator, since: Date.now() });
      await connect(async () => access, how === "listen");
    }),
  advise: (text: string) =>
    act(async () => {
      if (!state.call) return;
      await live(phoneApi.advise(state.call.id, text));
      set({ notice: "adviceSent" });
    }),
};
