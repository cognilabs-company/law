import type { Page } from "@playwright/test";
import type { Routes } from "./mock";

// The telephony backend, mocked (contract 2026-12-17 §3): presence, the
// inbound queue, one customer's call, invitations and supervision. Every
// value is made up; LiveKit is replaced by a stand-in that only notes what
// the page asked of it (window.__phoneLog).
export const CALL_ID = "0b9f7c1e-1111-4222-8333-444455556666";
export const PEERS = [
  { extension: 2002, name: "Madina Operatorova", status: "ready" },
  { extension: 2003, name: "Abdurahmon Xolmuhammedov", status: "busy" },
  { extension: 2004, name: "Lola Navbatchi", status: "break" },
];

export function phoneServer(opts: { operator?: boolean; supervisor?: boolean } = {}) {
  const st = {
    enabled: true,
    status: "prepared",
    advice: "",
    invite: "ringing",
    rings: [] as { call_id: string; caller_number: string; priority?: string; handoff_reason?: string; ai_history?: { question: string; answer: string }[] }[],
    ringing: [] as { id: string; name: string; mode: string }[],
    missed: [] as { id: string; last_four: string; when: string; priority?: string; handoff_reason?: string }[],
    presence: [] as Record<string, unknown>[],
    log: [] as string[],
    bodies: {} as Record<string, unknown>,
  };
  const did = (what: string, json: unknown = {}) => (body: unknown) => {
    st.log.push(what);
    st.bodies[what] = body;
    return typeof json === "function" ? (json as () => unknown)() : json;
  };
  const access = { url: "wss://phone.test/livekit", room: "room-1", token: "t" };
  const call = `/crm/calls/${CALL_ID}`;
  const routes: Routes = {
    "POST /phone/presence": (b: unknown) => {
      st.presence.push(b as Record<string, unknown>);
      return st.enabled ? { enabled: true, operator: opts.operator !== false, supervisor: !!opts.supervisor, extension: 2001, peers: PEERS, ringing: st.ringing } : { enabled: false };
    },
    "/crm/telephony/inbound": () => ({ items: st.rings }),
    "POST /crm/telephony/inbound/[^/]+/claim": did("claim", () => {
      st.rings = [];
      st.status = "ringing";
      return {};
    }),
    "POST /crm/telephony/inbound/[^/]+/skip": did("skip", () => {
      st.rings = [];
      return {};
    }),
    "/phone/callbacks": () => st.missed,
    "POST /phone/callbacks/[^/]+": did("takeMissed", { number: "+998901112233", lead_id: "m1", ai_history: [{ question: "Pulim qaytadimi?", answer: "Operatorni chaqiraman." }] }),
    "POST /phone/resolve": did("resolve", { lead_id: "m1", contact_id: "k1" }),
    "POST /crm/leads/m1/calls": did("create", () => {
      st.status = "prepared";
      return { status: 201, json: { id: CALL_ID, lead_id: "m1", status: "prepared", provider: "livekit_sip" } };
    }),
    [`POST ${call}/join`]: did("join", access),
    [`POST ${call}/dial`]: did("dial", () => {
      st.status = "ringing";
      return { status: "ringing" };
    }),
    [`${call}/status`]: () => ({ status: st.status, gateway_state: "", lead_id: "m1", advice: st.advice }),
    [`POST ${call}/hangup`]: did("hangup", () => {
      st.status = "completed";
      return { status: "completed" };
    }),
    [`POST ${call}/complete`]: did("complete"),
    "POST /phone/invitations": did("invite", () => ({ id: "inv-1", ...access })),
    "POST /phone/invitations/[^/]+/status": () => ({ status: st.invite, mode: "transfer" }),
    "POST /phone/invitations/[^/]+/accept": did("accept", () => {
      st.ringing = [];
      st.invite = "accepted";
      return { ...access, call_id: CALL_ID };
    }),
    "POST /phone/invitations/[^/]+/finish": did("finish"),
    "POST /phone/invitations/[^/]+/handoff": did("handoff"),
    [`POST /phone/calls/${CALL_ID}/record`]: did("record"),
    "POST /phone/calls/[^/]+/monitor/(listen|join)": did("monitor", access),
    "POST /phone/calls/[^/]+/advice": did("advice"),
    "/phone/supervision": { live: [{ id: CALL_ID, operator: "Madina Operatorova", status: "active" }, { id: "0b9f7c1e-1111-4222-8333-444455557777", operator: "Akmal Operator", status: "ringing" }], totals: { completed: 42, no_answer: 7, failed: 2, cancelled: 3 } },
  };
  return { st, routes };
}

// LiveKit, the microphone and the sound devices, in place of the real ones.
export async function fakeAudio(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const log: string[] = [];
    w.__phoneLog = log;
    w.__phoneTestMedia = async (access: { url: string }, o: { listen: boolean; on: (e: string) => void }) => {
      log.push(`open ${access.url} ${o.listen ? "listen" : "talk"}`);
      w.__phoneOn = o.on;
      return {
        mic: async (on: boolean) => void log.push(`mic ${on}`),
        deafen: (on: boolean) => void log.push(`deafen ${on}`),
        unlock: async () => void log.push("unlock"),
        dtmf: async (d: string) => void log.push(`dtmf ${d}`),
        use: async (k: string, id: string) => (log.push(`use ${k} ${id}`), true),
        close: () => void log.push("close"),
      };
    };
    const dev = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label, groupId: "g", toJSON: () => ({}) });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => (log.push("ask mic"), new MediaStream()) });
    Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
      value: async () => [dev("audioinput", "default", "Default — Jabra Evolve2 40 (0b0e:0e41)"), dev("audioinput", "m2", "MacBook Pro Microphone"), dev("audiooutput", "default", "Default — Jabra Evolve2 40 (0b0e:0e41)")],
    });
  });
}
export const audioLog = (page: Page) => page.evaluate(() => (window as unknown as { __phoneLog: string[] }).__phoneLog);
