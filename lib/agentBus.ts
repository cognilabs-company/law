// Small in-page links between the agent's pieces: the voice session or a
// notification asks the approvals panel to show one approval, and the ring
// card hands an accepted agent call to the voice card (which may not be
// mounted yet: the call then waits here until the AI agent tab opens).
const APPROVAL_EVENT = "lexgo:agent-approval";
const CALL_EVENT = "lexgo:agent-call";

export function focusApproval(id: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<string>(APPROVAL_EVENT, { detail: id }));
}
export function onApprovalFocus(fn: (id: string) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<string>).detail ?? "");
  window.addEventListener(APPROVAL_EVENT, h);
  return () => window.removeEventListener(APPROVAL_EVENT, h);
}

let pendingCall = "";
let voiceMounted = 0;
export function answerAgentCall(id: string): boolean {
  pendingCall = id;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<string>(CALL_EVENT, { detail: id }));
  // true: a voice card on this page picked it up.
  return voiceMounted > 0;
}
export function takePendingAgentCall(): string {
  const id = pendingCall;
  pendingCall = "";
  return id;
}
export function onAgentCall(fn: (id: string) => void): () => void {
  voiceMounted += 1;
  const h = () => {
    const id = takePendingAgentCall();
    if (id) fn(id);
  };
  window.addEventListener(CALL_EVENT, h);
  return () => {
    voiceMounted -= 1;
    window.removeEventListener(CALL_EVENT, h);
  };
}

// Hears an accepted call without taking it (the page switches to the tab
// whose voice card will take it).
export function watchAgentCalls(fn: (id: string) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<string>).detail ?? "");
  window.addEventListener(CALL_EVENT, h);
  return () => window.removeEventListener(CALL_EVENT, h);
}
