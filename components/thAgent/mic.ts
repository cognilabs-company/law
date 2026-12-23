// One microphone owner across the professional's spoken reports (voice.ts)
// and the order-interview room (liveCall.ts): claiming it releases whoever
// held it before, so two features never keep the microphone open at once.

type Owner = { id: symbol; release: () => void };
let owner: Owner | null = null;

export function claimMic(release: () => void): symbol {
  const prev = owner;
  const id = Symbol("mic");
  owner = { id, release };
  if (prev) {
    try {
      prev.release();
    } catch {
      /* the previous owner is gone already */
    }
  }
  return id;
}

export function releaseMic(id: symbol | undefined): void {
  if (id && owner?.id === id) owner = null;
}

export const micBusy = () => owner !== null;
