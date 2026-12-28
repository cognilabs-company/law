"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useRouter, usePathname } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { listInvitedCalls, listLawyers, getCall, updateCallParticipant } from "@/lib/services/backend";
import { connectUserSocket, disconnectUserSocket, subscribeUserEvents, subscribeUserSocketState, type UserEvent } from "@/lib/userSocket";
import { CALLROOM_EVENT, CALLROOM_OPEN_EVENT, isCallRoomMounted, subscribeRoomCallEvents, type CallRoomOpen, type SosCallInfo } from "@/lib/callEvents";
import { callAudioBlocked, primeCallAudio, stopAllCallTones } from "@/lib/callSounds";
import { announceSettled, onSettled, ringOnce } from "@/lib/ringTab";
import { openRoomId } from "@/components/chat/messenger/rooms";
import { SOS_CHANGED } from "@/components/sos/OfferActions";
import { notify } from "@/lib/toast";
import { IconPhone, IconVideo, IconClose } from "@/components/icons";

const CallRoom = dynamic(() => import("@/components/chat/CallRoom"), { ssr: false });

type Incoming = { kind: "chat" | "meet"; roomId: string; callId: string; callType: "audio" | "video"; callerName: string; resume?: boolean; caller?: boolean; sos?: SosCallInfo };
// The title the backend gives an SOS consultation, and this site an SOS call.
const SOS_TITLE = /\bSOS\b/;

const SETTLE_EVENTS = new Set(["call.ended", "call.updated", "call.participant_joined", "call.participant_left", "call.participant_removed", "call.participant_updated"]);
const CALL_OVER = new Set(["ended", "cancelled", "expired", "completed", "missed"]);
const OUT_OF_CALL = new Set(["left", "declined", "removed", "kicked"]);
const SELF_STATUS: Record<string, string> = { "call.participant_joined": "joined", "call.participant_left": "left", "call.participant_removed": "removed" };
const RECHECK_MS = [2500, 7000];
// The room socket tells a chat page about a call it is already sitting in.
// Everywhere else the ring depends on the user socket, so /calls/invited is
// also asked on a timer: without it a call that starts while the tab is open
// and the socket quiet never surfaces outside the chat.
const INVITE_POLL_MS = 15000;

function cardDone(callStatus: string, mine: string, resume: boolean): boolean {
  if (CALL_OVER.has(callStatus.trim().toLowerCase())) return true;
  const own = mine.trim().toLowerCase();
  return resume ? OUT_OF_CALL.has(own) : Boolean(own) && own !== "invited";
}

function eventDone(e: Record<string, unknown>, me: string, resume: boolean): boolean {
  if (e.event === "call.ended") return true;
  const call = (e.call && typeof e.call === "object" ? e.call : {}) as Record<string, unknown>;
  const parts = Array.isArray(call.participants) ? (call.participants as Record<string, unknown>[]) : [];
  const row = parts.find((p) => String(p.user_id ?? p.id) === me);
  const mine = row ? String(row.status ?? "") : String(e.participant_user_id ?? "") === me ? (SELF_STATUS[String(e.event)] ?? "") : "";
  return cardDone(String(e.status ?? call.status ?? ""), mine, resume);
}

// The user socket announces the same ring under two names: `call.incoming` is
// what production emits today, `call.invited` is the name the realtime MD
// gives the invite frame. The payload is identical (call, room_id, call_id,
// caller_user_id), so both go through the one handler and its guards — a
// second path would be a second place for the "don't ring me for my own call"
// rules to drift out of step.
const RING_EVENTS = new Set(["call.incoming", "call.invited"]);

let nameCache: Map<string, string> | null = null;
async function nameOf(userId: string): Promise<string> {
  if (!nameCache) {
    try {
      const ls = await listLawyers({ includeUnverified: true });
      nameCache = new Map(ls.map((l) => [l.userId, l.name]));
    } catch {
      nameCache = new Map();
    }
  }
  return nameCache.get(userId) || "";
}
// Caller name for a meeting invite when the socket event carries none (staff-
// initiated invites): the host in the event's participants → /calls/invited
// caller_name → the call's host participant → the lawyers directory.
async function callerNameOf(parts: Record<string, unknown>[], caller: string, roomId: string, callId: string): Promise<string> {
  const host = parts.find((p) => String(p.role) === "host") ?? parts.find((p) => String(p.user_id ?? p.id) === caller);
  const fromEvent = String(host?.name ?? "").trim();
  if (fromEvent) return fromEvent;
  try {
    const inv = (await listInvitedCalls()).find((c) => c.callId === callId);
    if (inv?.callerName) return inv.callerName;
  } catch { /* fall through */ }
  try {
    const c = await getCall(roomId, callId);
    const h = c.participants.find((p) => p.role === "host") ?? c.participants.find((p) => p.userId === c.callerUserId);
    if (h?.name) return h.name;
  } catch { /* fall through */ }
  return caller ? nameOf(caller) : "";
}
// /calls/invited is an initial-load and re-sync call only — never an interval.
// LEXGO_REALTIME_NOTIFICATIONS_CALLS_FRONTEND.md: "Bu endpoint ham interval
// polling uchun emas… Interval polling qaytadan yoqilmaydi." The socket's
// `call.incoming` is the signal; this runs on mount, when the tab comes back,
// and once after the socket reconnects.

// Rings for incoming calls anywhere in the portal:
//  • `call.incoming` / `call.invited` on the user socket (/ws/users/me) — 1:1 calls in
//    the user's secure-chat rooms (accept → open the chat) and meeting invites
//    (accept → join the LiveKit room inline; the token is fetched on join).
export default function IncomingCallWatcher() {
  const t = useTranslations("call");
  const { session } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [pendingInc, setInc] = useState<Incoming | null>(null);
  const inc = session ? pendingInc : null; // never ring without a session
  const [meet, setMeet] = useState<Incoming | null>(null); // an accepted meeting rendered inline
  const dismissed = useRef<Set<string>>(new Set());
  const onChatPage = pathname.includes("/portal/chat/");
  const onChatPageRef = useRef(onChatPage);
  useEffect(() => { onChatPageRef.current = onChatPage; }, [onChatPage]);
  const inMeetRef = useRef(!!meet);
  useEffect(() => { inMeetRef.current = !!meet; }, [meet]);
  // Calls opened through openCallRoom (support calls) live here, above the
  // pages, so leaving a page doesn't drop them.
  const meetRef = useRef(meet);
  useEffect(() => { meetRef.current = meet; }, [meet]);
  useEffect(() => {
    if (!session?.id) return;
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<CallRoomOpen>).detail;
      if (!d?.roomId || !d.callId) return;
      const cur = meetRef.current;
      // Another call is on: leave it to the caller, unless this one follows it.
      if (cur && cur.callId !== d.callId && !(d.replace && cur.sos)) return;
      d.taken = true;
      if (cur?.callId === d.callId) return;
      stopAllCallTones();
      dismissed.current.add(d.callId);
      setInc(null);
      setMeet({ kind: "meet", roomId: d.roomId, callId: d.callId, callType: d.callType, callerName: "", caller: d.caller, sos: d.sos });
    };
    window.addEventListener(CALLROOM_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(CALLROOM_OPEN_EVENT, onOpen);
  }, [session?.id]);
  const incRef = useRef(inc);
  useEffect(() => { incRef.current = inc; }, [inc]);
  const selfId = session?.id ?? "";
  const settle = useCallback((callId: string) => {
    dismissed.current.add(callId);
    setInc((cur) => (cur && cur.callId === callId ? null : cur));
  }, []);
  const onCallChange = useCallback(
    (e: Record<string, unknown>) => {
      const cur = incRef.current;
      if (!cur || !selfId || !SETTLE_EVENTS.has(String(e.event))) return;
      const call = (e.call && typeof e.call === "object" ? e.call : {}) as Record<string, unknown>;
      const callId = String(e.call_id ?? call.id ?? "");
      if (callId === cur.callId && eventDone(e, selfId, Boolean(cur.resume))) settle(callId);
    },
    [selfId, settle],
  );
  const recheck = useCallback(() => {
    const cur = incRef.current;
    if (!cur || !selfId) return;
    getCall(cur.roomId, cur.callId)
      .then((c) => {
        const mine = c.participants.find((p) => p.userId === selfId)?.status ?? "";
        if (cardDone(c.status, mine, Boolean(cur.resume))) settle(cur.callId);
      })
      .catch(() => {});
  }, [selfId, settle]);
  useEffect(() => {
    if (!selfId) return;
    return subscribeUserEvents(onCallChange);
  }, [selfId, onCallChange]);
  const ringRoom = inc?.roomId ?? "";
  useEffect(() => {
    if (!ringRoom) return;
    return subscribeRoomCallEvents(ringRoom, onCallChange);
  }, [ringRoom, onCallChange]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") recheck();
    };
    document.addEventListener("visibilitychange", onVisible);
    const unsub = subscribeUserSocketState((s) => {
      if (s === "online") recheck();
    });
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      unsub();
    };
  }, [recheck]);

  // Global user socket: opened once per session token, closed on logout.
  const token = session?.token ?? "";
  useEffect(() => {
    if (!token) { disconnectUserSocket(); return; }
    connectUserSocket(token);
    return () => { /* kept open across navigation; closed when the token goes */ };
  }, [token]);

  const sid = session?.id ?? "";
  useEffect(() => {
    if (!sid) return;
    let alive = true;
    const me = sid;
    async function onEvent(e: UserEvent) {
      if (!RING_EVENTS.has(e.event)) return;
      const call = (e.call && typeof e.call === "object" ? e.call : {}) as Record<string, unknown>;
      const roomId = String(e.room_id ?? call.room_id ?? "");
      const callId = String(e.call_id ?? call.id ?? "");
      const caller = String(e.caller_user_id ?? "");
      if (!roomId || !callId || caller === me || dismissed.current.has(callId)) return;
      if (String(call.status || "active") !== "active") return;
      const isSos = String(e.source ?? call.source ?? "") === "sos" || SOS_TITLE.test(String(call.title ?? ""));
      if (inMeetRef.current) {
        // In a call already: an SOS case is told so at once, and goes on to
        // the next advocate instead of ringing here for a minute.
        if (e.source === "sos" && callId !== meetRef.current?.callId) {
          dismissed.current.add(callId);
          updateCallParticipant(roomId, callId, me, { status: "busy" }).catch(() => {});
        }
        return;
      }
      // A meeting (an invited participant) opens inline; a room call opens the chat.
      const parts = Array.isArray(call.participants) ? (call.participants as Record<string, unknown>[]) : [];
      // My own call (host / already joined) must never ring me, even if the event has no caller id.
      if (parts.some((p) => String(p.user_id ?? p.id) === me && ["host", "joined", "left", "declined", "removed"].includes(String(p.status)))) return;
      const isMeet = parts.some((p) => String(p.user_id ?? p.id) === me && String(p.status) === "invited");
      // Inside that very chat the chat's own card handles it — the full-screen
      // room route, or the room open in a cabinet's messenger (?room=).
      // An SOS call rings everywhere but in its own room, and opens in place.
      if (!isMeet && (openRoomId() === roomId || (isSos ? window.location.pathname.includes(roomId) : onChatPageRef.current))) return;
      const name = String(e.caller_name ?? call.caller_name ?? "").trim() || (await callerNameOf(parts, caller, roomId, callId)) || t(isSos ? "sosClient" : "someone");
      if (!alive) return;
      setInc({ kind: isMeet || isSos ? "meet" : "chat", roomId, callId, callType: String(call.call_type) === "audio" ? "audio" : "video", callerName: name, sos: isSos ? {} : undefined });
    }
    const unsub = subscribeUserEvents((e) => {
      // LEXGO_FRONTEND_DOCUMENT_CALLCENTER_EDITOR_FLOW.md §"Advokat: meeting
      // yaratish": the client receives BOTH `call.incoming` and
      // `document_request.meeting_created`. The second is the safety net —
      // if the call event is dropped (or lands before the invite row
      // exists), re-checking /calls/invited still surfaces the ring card
      // instead of the client silently missing their advocate's call.
      if (e.event === "document_request.meeting_created") { void pollInvites(); return; }
      // Same safety net for Tezkor Advokat, whose meeting invites every
      // participant at once — the client, the operator and, for a group
      // second opinion, each assigned advocate. An external advocate has no
      // Tezkor page of their own to look at, so this ring card IS how the
      // invite reaches them (LEXGO_URGENT_ADVOKAT_FRONTEND_UPDATE.md,
      // "Advokat/yurist: Realtime invite notification / Meeting join").
      if (e.event === "urgent_advokat.meeting_created") { void pollInvites(); return; }
      // And for the express/traffic kinds, which never get a scheduled
      // meeting: the operator rings the advocate on duty straight away and
      // `urgent_advokat.express_call_started` is the only other frame that
      // names that ring. Without it here, a dropped `call.incoming` leaves the
      // on-duty advocate in silence while the client already sits in the room
      // — the exact failure this net exists to prevent, and the one case it
      // was still missing.
      if (e.event === "urgent_advokat.express_call_started") { void pollInvites(); return; }
      void onEvent(e);
    });

    async function inviteKind(roomId: string, callId: string): Promise<"chat" | "meet"> {
      try {
        const c = await getCall(roomId, callId);
        return c.participants.some((p) => p.userId === me && p.status === "invited") ? "meet" : "chat";
      } catch {
        return "meet";
      }
    }
    // Fallback: pending invites via REST on mount, on focus, while the socket
    // is down, and on a timer — /calls/invited lists chat calls too.
    async function pollInvites() {
      if (document.visibilityState === "hidden" || inMeetRef.current) return;
      try {
        const invited = await listInvitedCalls();
        const inv = invited.find((c) => c.callStatus === "active" && c.status === "invited" && !dismissed.current.has(c.callId));
        if (!alive || !inv) return;
        if (incRef.current && incRef.current.callId === inv.callId) return;
        const kind = SOS_TITLE.test(inv.title) ? "meet" : await inviteKind(inv.roomId, inv.callId);
        if (!alive) return;
        // Same object while it is the same call, so the ringtone effect does
        // not restart on every tick.
        setInc((cur) =>
          cur && cur.callId === inv.callId
            ? cur
            : { kind, roomId: inv.roomId, callId: inv.callId, callType: inv.callType, callerName: inv.callerName || t(SOS_TITLE.test(inv.title) ? "sosClient" : "someone"), sos: SOS_TITLE.test(inv.title) ? {} : undefined },
        );
      } catch { /* ignore */ }
    }
    void pollInvites();
    const onVis = () => { if (document.visibilityState === "visible") void pollInvites(); };
    document.addEventListener("visibilitychange", onVis);
    const unsubState = subscribeUserSocketState((s) => { if (s === "online") void pollInvites(); });
    const timer = window.setInterval(() => { void pollInvites(); }, INVITE_POLL_MS);
    return () => {
      alive = false;
      unsub();
      unsubState();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [sid, t]);

  // Answered or declined in another tab of this browser: the card goes here too.
  useEffect(() => onSettled(settle), [settle]);

  // Ring while an incoming call is pending — in one tab only, however many
  // are open (guide §13.2).
  const ringing = inc?.callId ?? "";
  useEffect(() => {
    if (!ringing) return;
    const stop = ringOnce(`call:${ringing}`);
    // Also on unmount/navigation, and on a hidden tab: a ring nobody can see
    // a card for is a ring nobody can stop. Another open tab rings on.
    const onHide = () => { if (document.visibilityState === "hidden") stop(); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [ringing]);

  // Resume an active meeting after a page reload (the call is in memory only).
  useEffect(() => {
    if (!session || meet) return;
    let raw: string | null = null;
    try { raw = sessionStorage.getItem("lexgo_active_call"); } catch { raw = null; }
    if (!raw) return;
    let stored: { roomId?: string; callId?: string; callType?: string } | null = null;
    try { stored = JSON.parse(raw); } catch { stored = null; }
    if (!stored?.roomId || !stored?.callId) return;
    let alive = true;
    listInvitedCalls()
      .then(async (list) => {
        if (!alive) return;
        const c = list.find((x) => x.callId === stored!.callId);
        if (c && c.callStatus === "active" && c.status !== "removed" && c.status !== "left" && c.status !== "declined") {
          // Offer to rejoin (ring card) — never open a meeting by itself. A
          // launcher (admin/seller meetings page) that already resumed it as
          // host has a CallRoom on screen: nothing to offer then.
          if (!alive || isCallRoomMounted()) return;
          setInc({ kind: "meet", roomId: stored!.roomId!, callId: stored!.callId!, callType: stored!.callType === "audio" ? "audio" : "video", callerName: c.callerName || t("someone"), resume: true, sos: SOS_TITLE.test(c.title) ? {} : undefined });
        } else {
          try { sessionStorage.removeItem("lexgo_active_call"); } catch { /* ignore */ }
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [session, meet, t]);
  // A CallRoom mounted elsewhere (launcher resume, chat call) makes a pending
  // resume card redundant — drop it.
  useEffect(() => {
    const timers = new Set<number>();
    const onRoom = () => {
      setInc((cur) => (cur?.resume ? null : cur));
      for (const ms of RECHECK_MS) {
        const id = window.setTimeout(() => {
          timers.delete(id);
          recheck();
        }, ms);
        timers.add(id);
      }
    };
    window.addEventListener(CALLROOM_EVENT, onRoom);
    return () => {
      window.removeEventListener(CALLROOM_EVENT, onRoom);
      for (const id of timers) window.clearTimeout(id);
    };
  }, [recheck]);

  // An accepted meeting is rendered inline (invitee isn't a chat-room member).
  if (meet) {
    return (
      <CallRoom
        key={meet.callId}
        roomId={meet.roomId}
        callId={meet.callId}
        callType={meet.callType}
        isCaller={!!meet.caller}
        title={meet.sos ? t("sosTitle") : undefined}
        sos={meet.sos}
        onEnd={() => {
          dismissed.current.add(meet.callId);
          setMeet((cur) => (cur?.callId === meet.callId ? null : cur));
          if (!meet.sos) return;
          // The case stands elsewhere now: its page reads it again, and an
          // advocate on another page is taken to the decision that is due.
          window.dispatchEvent(new CustomEvent(SOS_CHANGED));
          if (session?.role === "advocate" && !meet.caller && !pathname.includes("/advocate/urgent")) {
            notify.info(t("sosAfter"), { id: "call-sos-after", action: { label: t("sosOpen"), onClick: () => router.push("/portal/advocate/urgent?part=sos") } });
          }
        }}
      />
    );
  }

  if (!inc) return null;
  const isSos = !!inc.sos && !inc.resume;

  function accept() {
    if (!inc) return;
    // Before anything else: the ring must be gone by the time the room opens.
    // The effect cleanup below also stops it, but it runs a render later —
    // long enough to hear the tail of a burst over the live call.
    stopAllCallTones();
    primeCallAudio(); // user gesture → tones allowed in the room
    dismissed.current.add(inc.callId);
    announceSettled(inc.callId);
    const target = inc;
    setInc(null);
    if (target.kind === "meet") {
      setMeet(target); // render CallRoom inline; it fetches the join token itself
    } else {
      router.push(`/portal/chat/${target.roomId}?join=${target.callId}`);
    }
  }
  function decline() {
    if (!inc) return;
    stopAllCallTones();
    dismissed.current.add(inc.callId);
    announceSettled(inc.callId);
    const target = inc;
    if (target.resume) { try { sessionStorage.removeItem("lexgo_active_call"); } catch { /* ignore */ } }
    setInc(null);
    // A resume card is this tab re-offering a call it was already in; saying
    // "declined" there would tell the room something that did not happen.
    if (target.resume || !session?.id) return;
    // Best effort, and deliberately not awaited: the card is already gone, and
    // a failed PATCH must not turn "I declined" into an error the person who
    // declined has to read. The advocate's room also hears it over its own
    // socket, so a lost write degrades to the old ring-out, not to a wrong state.
    updateCallParticipant(target.roomId, target.callId, session.id, { status: "declined" }).catch(() => {});
  }

  return (
    <div className={`incall${isSos ? " incall--sos" : ""}`} role="alertdialog" aria-label={inc.callerName} data-ai-id="call.incoming">
      <div className="incall__card">
        <span className="incall__av">
          {inc.callType === "video" ? <IconVideo /> : <IconPhone />}
        </span>
        <div className="incall__m">
          {/* Express L122 — "Advokat shu event kelganda incoming audio call
              modalini chiqaradi": an express/traffic request rings the advocate
              on duty with call_type "audio", and it reaches this card as a
              MEETING (the /calls/invited safety net at
              urgent_advokat.express_call_started sets kind "meet"), which used
              to make it read "Video uchrashuvga taklif" — the wrong medium and
              the wrong shape of call, on the one flow the express MD writes an
              explicit rule for. The medium is decided first now, the kind
              second, so every audio ring says audio. */}
          <b>{inc.callerName}</b>
          <span>
            {inc.resume
              ? t("resumeMeet")
              : isSos
                ? t("incomingSos")
              : inc.callType === "audio"
                ? inc.kind === "meet" ? t("incomingMeetAudio") : t("incomingAudio")
                : inc.kind === "meet" ? t("incomingMeet") : t("incomingVideo")}
          </span>
        </div>
        <div className="incall__act">
          <button className="incall__btn incall__btn--decline" type="button" onClick={decline} aria-label={t("decline")} data-ai-id="call.decline">
            <IconClose />
            {isSos ? <span>{t("decline")}</span> : null}
          </button>
          <button className="incall__btn incall__btn--accept" type="button" onClick={accept} aria-label={t(isSos ? "sosAnswer" : "accept")} data-ai-id="call.accept">
            <IconPhone />
            {isSos ? <span>{t("sosAnswer")}</span> : null}
          </button>
        </div>
      </div>
      <SoundGate key={inc.callId} />
    </div>
  );
}

// A page nobody has touched yet may not make a sound: the ring is silent, and
// this says so with the one press that lets it out.
function SoundGate() {
  const t = useTranslations("call");
  const [mute, setMute] = useState(false);
  useEffect(() => {
    const iv = window.setInterval(() => setMute(callAudioBlocked()), 600);
    return () => window.clearInterval(iv);
  }, []);
  return mute ? (
    <button type="button" className="incall__sound" onClick={() => (primeCallAudio(), setMute(false))} data-ai-id="call.sound">
      {t("enableSound")}
    </button>
  ) : null;
}
