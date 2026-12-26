import { playRingtone } from "@/lib/callSounds";
import { holdTab } from "@/lib/phone/tab";

// One browser rings once (guide §13): every open tab shows the card, but only
// one of them makes the sound — the one the person is looking at, else the
// first. A Web Lock named after what is ringing picks it, and hands the ring
// on when that tab closes. `ms`: how long to ring at most.
export function ringOnce(name: string, ms = 0): () => void {
  let stopTone: (() => void) | null = null;
  const hush = () => {
    stopTone?.();
    stopTone = null;
  };
  const hold = holdTab(`lexgo-ring:${name}`, {
    held: () => {
      if (!stopTone) stopTone = playRingtone();
    },
    lost: hush,
  });
  const look = () => {
    if (document.visibilityState === "visible") hold.take();
  };
  look();
  document.addEventListener("visibilitychange", look);
  const end = () => {
    document.removeEventListener("visibilitychange", look);
    window.clearTimeout(timer);
    hush();
    hold.release();
  };
  const timer = ms ? window.setTimeout(end, ms) : 0;
  return end;
}

// Answered, declined or put away in one tab: the others stop at once and drop
// the card, instead of waiting for the server to say so.
const CHANNEL = "lexgo-ring-settled";
export function announceSettled(id: string): void {
  if (!id) return;
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage({ id });
    ch.close();
  } catch {
    /* no BroadcastChannel: the socket event settles the other tabs */
  }
}
export function onSettled(cb: (id: string) => void): () => void {
  let ch: BroadcastChannel;
  try {
    ch = new BroadcastChannel(CHANNEL);
  } catch {
    return () => undefined;
  }
  ch.onmessage = (m: MessageEvent<{ id?: unknown }>) => {
    if (typeof m.data?.id === "string") cb(m.data.id);
  };
  return () => ch.close();
}
