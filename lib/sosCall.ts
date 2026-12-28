// The SOS consultation's call (web guide 2026-12-28 §3): the server rings the
// advocate itself, the client only joins the room it opened. When one
// advocate does not answer, the same case goes on with a new room and a new
// call; the client who pressed "call" is taken along. A page that is merely
// opened follows nothing: `follow` runs from the press alone.
import { asDict, asStr, parseServerTime } from "@/lib/http";
import { openCallRoom } from "@/lib/callEvents";
import { subscribeUserEvents } from "@/lib/userSocket";
import type { AttendanceItem } from "@/lib/services/workspaceSos";

let following = "";
let lastCall = "";
let off: (() => void) | null = null;

export const followedCase = (): string => following;
export function unfollowCase(sosId?: string): void {
  if (sosId && sosId !== following) return;
  following = "";
  lastCall = "";
  off?.();
  off = null;
}

/** Join (or move to) the call the case stands at now. */
export function joinSosCall(c: { roomId: string; callId: string; until?: string; caller: boolean }): boolean {
  if (!c.roomId || !c.callId) return false;
  return openCallRoom({ roomId: c.roomId, callId: c.callId, callType: "audio", caller: c.caller, sos: { until: c.until ?? "" }, replace: true });
}

function goTo(roomId: string, callId: string, until: string) {
  if (!roomId || !callId || callId === lastCall) return;
  lastCall = callId;
  joinSosCall({ roomId, callId, until, caller: true });
}

export function followCase(it: Pick<AttendanceItem, "uid" | "roomId" | "activeCallId" | "ringUntil">): void {
  unfollowCase();
  following = it.uid;
  off = subscribeUserEvents((ev) => {
    const sosId = asStr(ev.sos_id);
    if (!sosId || sosId !== following) return;
    if (ev.event === "sos.calling") {
      const call = asDict(ev.call);
      // The next advocate has the same minute.
      goTo(asStr(ev.room_id) || asStr(call.room_id), asStr(ev.call_id) || asStr(call.id), new Date(Date.now() + 60_000).toISOString());
    } else if (ev.event === "sos.call_closed") unfollowCase(sosId);
  });
  goTo(it.roomId, it.activeCallId, it.ringUntil);
}

/** The case as just read: the way along when the socket said nothing. */
export function syncFollowed(items: AttendanceItem[]): void {
  if (!following) return;
  const it = items.find((x) => x.uid === following);
  if (!it) return;
  if (it.status === "calling") goTo(it.roomId, it.activeCallId, it.ringUntil);
  else if (it.status !== "consulting") unfollowCase(it.uid);
}

/** Still ringing by the server's own clock. */
export const ringing = (it: Pick<AttendanceItem, "status" | "ringUntil">, now = Date.now()): boolean => it.status === "calling" && (!it.ringUntil || parseServerTime(it.ringUntil) > now);

/** The microphone is asked for before the case is opened: a refusal costs no
 *  advocate a ring. The tracks are let go at once; the room opens its own. */
export async function readyMicrophone(): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}
