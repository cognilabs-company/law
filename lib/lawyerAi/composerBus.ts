// Text proposed for a chat composer, by the "AI javob" panel or by the AI
// agent's `prefill` ui action (agent tool suggest_client_reply). Nothing is
// ever sent from here: the text lands in the composer, the lawyer edits it
// and presses Send.
//
// The agent may propose a reply before the chat is open (it navigates there
// first), so the last proposal waits up to a minute for its room to mount.

export type ComposerPrefill = { roomId: string; text: string; at: number };
type Listener = (p: ComposerPrefill) => void;

const WAIT_MS = 60_000;
const listeners = new Set<Listener>();
let pending: ComposerPrefill | null = null;

// roomId "" = whichever chat is open now.
export function prefillComposer(text: string, roomId = ""): void {
  const p: ComposerPrefill = { roomId, text, at: Date.now() };
  pending = p;
  listeners.forEach((fn) => fn(p));
}

// The proposal for `roomId`, once; null when there is none or it is stale.
export function takeComposerPrefill(roomId: string, now = Date.now()): ComposerPrefill | null {
  const p = pending;
  if (!p || now - p.at > WAIT_MS) return null;
  if (p.roomId && p.roomId !== roomId) return null;
  pending = null;
  return p;
}

export function subscribeComposerPrefill(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// The agent's ui action, in the shapes the agent guide uses:
// {type:"prefill", target:"chat_composer", room_id?, text|value|fields}.
export function composerPrefillOf(action: Record<string, unknown>): { roomId: string; text: string } | null {
  const type = String(action.type ?? action.action ?? "");
  if (type !== "prefill" && type !== "fill_form") return null;
  const target = String(action.target ?? action.form ?? action.modal ?? "");
  if (target && !/chat|composer|reply/i.test(target)) return null;
  const fields = action.fields && typeof action.fields === "object" ? (action.fields as Record<string, unknown>) : {};
  const text = [action.text, action.value, fields.text, fields.message, fields.body].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  if (!text) return null;
  const room = [action.room_id, action.chat_room_id, fields.room_id, fields.chat_room_id].find((v) => typeof v === "string" && v) as string | undefined;
  return { roomId: room ?? "", text };
}
