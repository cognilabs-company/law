import type { Room } from "livekit-client";
import type { PhoneAccess } from "./api";

// The audio of one phone call over LiveKit. livekit-client is heavy, so it is
// loaded at the first call, never with the page.
export type MediaEvent = "reconnecting" | "reconnected" | "lost" | "over" | "blocked";
export type PhoneMedia = {
  mic: (on: boolean) => Promise<void>;
  // Hold is local: the other side is not heard while it is on.
  deafen: (on: boolean) => void;
  unlock: () => Promise<void>;
  dtmf: (digit: string) => Promise<void>;
  use: (kind: "audioinput" | "audiooutput", id: string) => Promise<boolean>;
  close: () => void;
};
export type OpenMedia = (access: PhoneAccess, opts: { listen: boolean; on: (e: MediaEvent) => void }) => Promise<PhoneMedia>;

declare global {
  interface Window {
    // e2e only: a stand-in for LiveKit (tests/e2e/phone.spec.ts).
    __phoneTestMedia?: OpenMedia;
  }
}

// RFC 4733 event codes: 0-9, * = 10, # = 11.
export const dtmfCode = (digit: string): number => (digit === "*" ? 10 : digit === "#" ? 11 : Number(digit));

export const openMedia: OpenMedia = async (access, opts) => {
  // NEXT_PUBLIC_E2E is set only by playwright.config.ts, for the browser
  // tests' own production build; the live site's build never has it.
  if ((process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_E2E === "1") && window.__phoneTestMedia) return window.__phoneTestMedia(access, opts);
  const { Room: LiveRoom, RoomEvent, Track, DisconnectReason } = await import("livekit-client");
  const room: Room = new LiveRoom();
  // Kept out of the page on purpose: an element removed from the document is
  // paused, and a language switch replaces the whole document body.
  const sounds = new Set<HTMLMediaElement>();
  let deaf = false;
  let closed = false;
  const play = (el: HTMLMediaElement) => void el.play().catch(() => opts.on("blocked"));
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind !== Track.Kind.Audio) return;
    const el = track.attach();
    el.muted = deaf;
    sounds.add(el);
    play(el);
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((el) => sounds.delete(el)));
  room.on(RoomEvent.Reconnecting, () => opts.on("reconnecting"));
  room.on(RoomEvent.Reconnected, () => opts.on("reconnected"));
  room.on(RoomEvent.Disconnected, (why) => {
    if (closed) return;
    opts.on(why === DisconnectReason.ROOM_DELETED || why === DisconnectReason.PARTICIPANT_REMOVED ? "over" : "lost");
  });
  const close = () => {
    closed = true;
    void room.disconnect();
    sounds.forEach((el) => {
      el.pause();
      el.srcObject = null;
    });
    sounds.clear();
  };
  try {
    await room.connect(access.url, access.token);
    if (!opts.listen) await room.localParticipant.setMicrophoneEnabled(true);
    await room.startAudio().catch(() => opts.on("blocked"));
  } catch (e) {
    close();
    throw e;
  }
  return {
    mic: async (on) => void (await room.localParticipant.setMicrophoneEnabled(on)),
    deafen: (on) => {
      deaf = on;
      sounds.forEach((el) => (el.muted = on));
    },
    unlock: async () => {
      await room.startAudio();
      await Promise.all([...sounds].map((el) => el.play()));
    },
    dtmf: (digit) => room.localParticipant.publishDtmf(dtmfCode(digit), digit),
    use: (kind, id) => room.switchActiveDevice(kind, id),
    close,
  };
};

// Asks for the microphone and lets it go at once: a call is never taken from
// the queue, nor dialled, before the browser has allowed it.
export async function testMic(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((t) => t.stop());
}
