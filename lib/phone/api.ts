import { ApiError, asArr, asDict, asNum, asStr, errorCode, http } from "@/lib/http";

// CRM telephony (contract 2026-12-17, §3): the operator's phone. Numbers,
// tokens and recordings never reach the console — nothing here logs, and
// callers turn a failure into a notice key (phoneNotice) instead.

export type PhoneAccess = { url: string; token: string };
export type PhonePeer = { extension: number; name: string; status: string };
export type InviteMode = "internal" | "conference" | "transfer";
export type PhoneInvite = { id: string; name: string; mode: string };
export type PhoneDeskInfo = { enabled: boolean; operator: boolean; supervisor: boolean; extension: number; peers: PhonePeer[]; ringing: PhoneInvite[] };
// What TH AI already heard before a person took the call (guide 2026-12-26).
export type PhoneTurn = { question: string; answer: string };
export type PhoneRing = { callId: string; number: string; urgent: boolean; reason: string; turns: PhoneTurn[] };
export type PhoneMissed = { id: string; lastFour: string; when: string; urgent: boolean; reason: string };
export type PhoneLive = { live: { id: string; operator: string; status: string }[]; totals: { status: string; count: number }[] };
export type PhoneTarget = { leadId: string; contactId: string; purpose: string };
export type PresenceStatus = "ready" | "break" | "busy" | "offline";

export const PHONE_ENDED = ["completed", "cancelled", "failed", "no_answer"];
export const phoneEnded = (status: string): boolean => PHONE_ENDED.includes(status);

const enc = encodeURIComponent;
const post = async (path: string, body: unknown = {}, init: RequestInit = {}) => asDict(await http(path, { ...init, method: "POST", body: JSON.stringify(body) }));
const call = (id: string) => `/crm/calls/${enc(id)}`;
const phoneCall = (id: string) => `/phone/calls/${enc(id)}`;
const invitation = (id: string) => `/phone/invitations/${enc(id)}`;
const inbound = (id: string) => `/crm/telephony/inbound/${enc(id)}`;
// A list comes as an array or inside `items`.
const rows = (v: unknown) => (Array.isArray(v) ? v : asArr(asDict(v).items)).map(asDict);
const accessOf = (v: unknown): PhoneAccess => {
  const d = asDict(v);
  return { url: asStr(d.url), token: asStr(d.token) };
};

export const turnsOf = (v: unknown): PhoneTurn[] => rows(v).map((t) => ({ question: asStr(t.question).trim(), answer: asStr(t.answer).trim() })).filter((t) => t.question || t.answer);
// SOS before everything else; the backend's order otherwise.
const sosFirst = <T extends { urgent: boolean }>(l: T[]): T[] => [...l.filter((x) => x.urgent), ...l.filter((x) => !x.urgent)];
export const ringsOf = (v: unknown): PhoneRing[] =>
  sosFirst(rows(v).map((r) => ({ callId: asStr(r.call_id), number: asStr(r.caller_number), urgent: r.priority === "urgent", reason: asStr(r.handoff_reason), turns: turnsOf(r.ai_history) })).filter((r) => r.callId));
export const missedOf = (v: unknown): PhoneMissed[] =>
  sosFirst(rows(v).map((m) => ({ id: asStr(m.id), lastFour: asStr(m.last_four), when: asStr(m.when), urgent: m.priority === "urgent", reason: asStr(m.handoff_reason) })).filter((m) => m.id));

// "+998901234567" for the three accepted ways to write a number, else "".
export function uzPhone(input: string): string {
  const s = input.trim();
  if (!/^\+?[\d\s().-]+$/.test(s)) return "";
  const d = s.replace(/\D/g, "");
  if (/^998\d{9}$/.test(d)) return `+${d}`;
  return /^\d{9}$/.test(d) && !s.startsWith("+") ? `+998${d}` : "";
}

export function deskOf(v: unknown): PhoneDeskInfo {
  const d = asDict(v);
  return {
    enabled: d.enabled === true,
    operator: d.operator === true,
    supervisor: d.supervisor === true,
    extension: asNum(d.extension),
    peers: rows(d.peers).map((p) => ({ extension: asNum(p.extension), name: asStr(p.name), status: asStr(p.status) })),
    ringing: rows(d.ringing).map((r) => ({ id: asStr(r.id), name: asStr(r.name), mode: asStr(r.mode) })).filter((r) => r.id),
  };
}

export const phoneApi = {
  presence: async (status: PresenceStatus, invitationId?: string, init?: RequestInit) => deskOf(await post("/phone/presence", { status, invitation: invitationId }, init)),
  rings: async (): Promise<PhoneRing[]> => ringsOf(await http("/crm/telephony/inbound")),
  claim: (id: string) => post(`${inbound(id)}/claim`),
  skip: (id: string) => post(`${inbound(id)}/skip`),
  missed: async (): Promise<PhoneMissed[]> => missedOf(await http("/phone/callbacks")),
  takeMissed: async (id: string) => {
    const d = await post(`/phone/callbacks/${enc(id)}`);
    return { number: asStr(d.number), turns: turnsOf(d.ai_history) };
  },
  resolve: async (number: string): Promise<PhoneTarget> => {
    const d = await post("/phone/resolve", { number });
    return { leadId: asStr(d.lead_id), contactId: asStr(d.contact_id), purpose: "" };
  },
  create: async (t: PhoneTarget, key: string) => asStr((await post(`/crm/leads/${enc(t.leadId)}/calls`, { contact_id: t.contactId, direction: "outbound", purpose: t.purpose.trim() }, { headers: { "Idempotency-Key": key } })).id),
  join: async (id: string) => accessOf(await post(`${call(id)}/join`)),
  dial: async (id: string) => asStr((await post(`${call(id)}/dial`)).status),
  status: async (id: string) => {
    const d = asDict(await http(`${call(id)}/status`));
    return { status: asStr(d.status), leadId: asStr(d.lead_id), advice: asStr(d.advice) };
  },
  hangup: async (id: string) => asStr((await post(`${call(id)}/hangup`)).status),
  complete: (id: string, status: string, summary: string) => post(`${call(id)}/complete`, { status, summary: summary.trim() }),
  invite: async (extension: number, mode: InviteMode, callId?: string) => {
    const d = await post("/phone/invitations", { extension, mode, call_id: callId });
    return { id: asStr(d.id), access: accessOf(d) };
  },
  accept: async (id: string) => {
    const d = await post(`${invitation(id)}/accept`);
    return { callId: asStr(d.call_id), access: accessOf(d) };
  },
  inviteStatus: async (id: string) => {
    const d = await post(`${invitation(id)}/status`);
    return { status: asStr(d.status), mode: asStr(d.mode) };
  },
  finishInvite: (id: string) => post(`${invitation(id)}/finish`),
  handoff: (id: string) => post(`${invitation(id)}/handoff`),
  endTransferred: (id: string) => post(`${phoneCall(id)}/end`),
  record: (id: string) => post(`${phoneCall(id)}/record?consent=true`),
  supervision: async (): Promise<PhoneLive> => {
    const d = asDict(await http("/phone/supervision"));
    return {
      live: rows(d.live).map((l) => ({ id: asStr(l.id), operator: asStr(l.operator), status: asStr(l.status) })).filter((l) => l.id),
      totals: Object.entries(asDict(d.totals)).map(([status, n]) => ({ status, count: asNum(n) })),
    };
  },
  monitor: async (id: string, how: "listen" | "join") => accessOf(await post(`${phoneCall(id)}/monitor/${how}`)),
  advise: (id: string, text: string) => post(`${phoneCall(id)}/advice`, { text: text.trim() }),
};

// What went wrong, as a key of crm.phone.msg: the backend's code first, then
// the HTTP table of the contract.
const CODES: Record<string, string> = {
  crm_phone_invalid: "badNumber",
  crm_operator_busy: "onCall",
  crm_channels_full: "channelsFull",
  crm_phone_ambiguous: "ambiguous",
  crm_inbound_call_unavailable: "ringGone",
  phone_consent_or_egress_required: "recordOff",
  phone_staff_unavailable: "staffBusy",
  phone_peer_not_connected: "peerNotReady",
  crm_operator_media_not_connected: "audioFailed",
  crm_phone_contact_required: "badNumber",
};
export function phoneNotice(e: unknown): string {
  if (e instanceof ApiError) {
    const known = CODES[errorCode(e)];
    if (known) return known;
    if (e.status === 0) return "network";
    if (e.status === 401 || e.status === 403) return "denied";
    if (e.status === 404) return "gone";
    if (e.status === 409) return "conflict";
    if (e.status === 422) return "badNumber";
    return e.status >= 500 ? "gateway" : "failed";
  }
  const name = e instanceof Error || e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "micDenied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "micMissing";
  if (name === "NotReadableError") return "micTaken";
  return "audioFailed";
}

// No answer, or the gateway's: the request may have been carried out.
export const answerLost = (e: unknown): boolean => e instanceof ApiError && (e.status === 0 || e.status >= 500);
