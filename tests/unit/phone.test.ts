import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";
import { deskOf, phoneNotice, uzPhone } from "@/lib/phone/api";
import { dtmfCode, type MediaEvent } from "@/lib/phone/media";
import { holdTab } from "@/lib/phone/tab";

// The operator's phone (contract 2026-12-17 §3) against a scripted backend:
// what it sends, in which order, and what it never does twice.

const link = vi.hoisted(() => ({
  mic: vi.fn(async () => undefined),
  deafen: vi.fn(),
  unlock: vi.fn(async () => undefined),
  dtmf: vi.fn(async () => undefined),
  use: vi.fn(async () => true),
  close: vi.fn(),
}));
const media = vi.hoisted(() => ({ opened: [] as { listen: boolean; on: (e: never) => void }[], micError: null as null | Error }));
vi.mock("@/lib/phone/media", async (original) => ({
  ...(await original<typeof import("@/lib/phone/media")>()),
  openMedia: async (_access: unknown, opts: { listen: boolean; on: (e: never) => void }) => {
    media.opened.push(opts);
    return link;
  },
  testMic: async () => {
    if (media.micError) throw media.micError;
  },
}));

const { phone } = await import("@/lib/phone/engine");

type Sent = { method: string; path: string; body: Record<string, unknown>; key: string | null };
let sent: Sent[] = [];
type Reply = { status?: number; json?: unknown } | "down";
let answers: Record<string, Reply | ((b: Record<string, unknown>) => Reply)> = {};
const DESK = { enabled: true, operator: true, supervisor: false, extension: 2001, peers: [{ extension: 2002, name: "Lola", status: "ready" }], ringing: [] };
const paths = () => sent.filter((s) => !/presence|inbound$|callbacks$/.test(s.path)).map((s) => `${s.method} ${s.path}`);
const said = (path: string) => sent.filter((s) => s.path === path);
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const TARGET = { leadId: "L1", contactId: "K1", purpose: "Shartnoma" };

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

beforeEach(async () => {
  vi.useFakeTimers();
  sent = [];
  media.opened.length = 0;
  media.micError = null;
  Object.values(link).forEach((f) => f.mockClear());
  answers = {
    "POST /phone/presence": { json: DESK },
    "GET /crm/telephony/inbound": { json: { items: [] } },
    "GET /phone/callbacks": { json: [] },
    "POST /crm/leads/L1/calls": { json: { id: "C1" } },
    "POST /crm/calls/C1/join": { json: { url: "wss://x/livekit", room: "r", token: "t" } },
    "POST /crm/calls/C1/dial": { json: { status: "dispatching" } },
    "GET /crm/calls/C1/status": { json: { status: "ringing", lead_id: "L1" } },
    "POST /crm/calls/C1/hangup": { json: { status: "completed" } },
    "POST /crm/calls/C1/complete": { json: {} },
  };
  vi.stubGlobal("localStorage", store());
  vi.stubGlobal("sessionStorage", store());
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn(), localStorage });
  vi.stubGlobal("navigator", { mediaDevices: { enumerateDevices: async () => [] } });
  vi.stubGlobal("Worker", undefined);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = url.replace(/^.*\/api\/backend/, "");
    const method = init.method ?? "GET";
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    sent.push({ method, path, body, key: new Headers(init.headers).get("Idempotency-Key") });
    const a = answers[`${method} ${path}`] ?? { status: 404, json: { detail: "Not Found" } };
    const r = typeof a === "function" ? a(body) : a;
    if (r === "down") throw new TypeError("network");
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200 });
  });
});
afterEach(() => {
  phone.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const on = async () => {
  phone.start("op");
  await tick(10);
};

describe("presence", () => {
  it("starts on a break, goes ready after the microphone test, every 4 seconds", async () => {
    await on();
    expect(said("/phone/presence")[0].body).toMatchObject({ status: "break" });
    expect(said("/crm/telephony/inbound")).toHaveLength(0);
    media.micError = Object.assign(new Error("no"), { name: "NotAllowedError" });
    await phone.ready(true);
    expect(phone.get()).toMatchObject({ ready: false, notice: "micDenied" });
    media.micError = null;
    await phone.ready(true);
    await tick(10);
    expect(said("/phone/presence").at(-1)?.body).toMatchObject({ status: "ready" });
    const n = said("/phone/presence").length;
    await tick(12_000);
    expect(said("/phone/presence")).toHaveLength(n + 3);
    expect(said("/crm/telephony/inbound").length).toBeGreaterThan(0);
  });

  it("stays hidden and stops asking when telephony is off or not for this account", async () => {
    answers["POST /phone/presence"] = { json: { enabled: false } };
    await on();
    await tick(60_000);
    expect(said("/phone/presence")).toHaveLength(1);
    expect(phone.callLead(TARGET, "")).toBe("off");
    phone.stop();
    sent = [];
    answers["POST /phone/presence"] = { status: 404, json: { detail: "Not Found" } };
    await on();
    await tick(60_000);
    expect(said("/phone/presence")).toHaveLength(1);
    expect(phone.get().desk).toBeNull();
  });
});

describe("an outgoing call", () => {
  it("creates, joins, dials, hangs up and saves the real status", async () => {
    await on();
    expect(phone.callLead(TARGET, "+998901234567")).toBe("ok");
    await tick(10);
    expect(paths()).toEqual(["POST /crm/leads/L1/calls", "POST /crm/calls/C1/join", "POST /crm/calls/C1/dial"]);
    expect(said("/crm/leads/L1/calls")[0].body).toEqual({ contact_id: "K1", direction: "outbound", purpose: "Shartnoma" });
    expect(said("/crm/leads/L1/calls")[0].key).toMatch(/^[0-9a-f-]{36}$/);
    expect(phone.get().call?.status).toBe("dispatching");
    expect(phone.callLead(TARGET, "")).toBe("busy");
    answers["GET /crm/calls/C1/status"] = { json: { status: "active", lead_id: "L1", advice: "Narxni ayting" } };
    await tick(2000);
    expect(phone.get()).toMatchObject({ advice: "Narxni ayting", call: { status: "active" } });
    await phone.hangup();
    expect(phone.get().call?.status).toBe("completed");
    expect(link.close).toHaveBeenCalled();
    await phone.complete(" Kelishildi ");
    expect(said("/crm/calls/C1/complete")[0].body).toEqual({ status: "completed", summary: "Kelishildi" });
    expect(phone.get()).toMatchObject({ call: null, notice: "saved" });
  });

  it("repeats a lost creation with the same key, and takes a new key for a new intent", async () => {
    await on();
    answers["POST /crm/leads/L1/calls"] = "down";
    phone.callLead(TARGET, "");
    await tick(10);
    expect(phone.get()).toMatchObject({ canRetry: true, notice: "network", call: null });
    answers["POST /crm/leads/L1/calls"] = { json: { id: "C1" } };
    await phone.retry();
    const [a, b] = said("/crm/leads/L1/calls");
    expect(b.key).toBe(a.key);
    await phone.hangup();
    await phone.complete("ok");
    phone.callLead(TARGET, "");
    await tick(10);
    expect(said("/crm/leads/L1/calls")[2].key).not.toBe(a.key);
  });

  it("never dials twice while the first dial's outcome is unknown", async () => {
    await on();
    answers["POST /crm/calls/C1/dial"] = { status: 502, json: { detail: "bad gateway" } };
    answers["GET /crm/calls/C1/status"] = { json: { status: "dispatch_unknown", lead_id: "L1" } };
    phone.callLead(TARGET, "");
    await tick(10);
    expect(phone.get()).toMatchObject({ notice: "dialUnknown", call: { id: "C1", status: "dispatch_unknown" } });
    await tick(10_000);
    expect(said("/crm/calls/C1/dial")).toHaveLength(1);
    expect(said("/crm/leads/L1/calls")).toHaveLength(1);
    expect(said("/crm/calls/C1/status").length).toBeGreaterThanOrEqual(4);
    expect(phone.callLead(TARGET, "")).toBe("busy");
  });

  it("waits for the gateway to see the microphone before giving up on a dial", async () => {
    await on();
    let n = 0;
    answers["POST /crm/calls/C1/dial"] = () => (++n < 3 ? { status: 409, json: { detail: { code: "crm_operator_media_not_connected" } } } : { json: { status: "dispatching" } });
    phone.callLead(TARGET, "");
    await tick(1000);
    expect(n).toBe(3);
    expect(phone.get().call?.status).toBe("dispatching");
  });

  it("does not dial a call that was hung up while its audio was joining", async () => {
    await on();
    let release = () => undefined as void;
    const joining = new Promise<void>((r) => (release = r));
    const plain = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const res = await plain(url, init);
      if (url.endsWith("/join")) await joining;
      return res;
    });
    phone.callLead(TARGET, "");
    await tick(10);
    await phone.hangup();
    release();
    await tick(50);
    expect(said("/crm/calls/C1/dial")).toHaveLength(0);
    expect(phone.get()).toMatchObject({ working: false, call: { status: "completed" } });
  });

  it("checks the typed number before anything is sent", async () => {
    await on();
    phone.setNumber("12345");
    await phone.dialNumber();
    expect(phone.get().notice).toBe("badNumber");
    expect(paths()).toEqual([]);
    answers["POST /phone/resolve"] = { json: { lead_id: "L1", contact_id: "K1" } };
    phone.setNumber("90 123 45 67");
    await phone.dialNumber();
    expect(said("/phone/resolve")[0].body).toEqual({ number: "+998901234567" });
    expect(phone.get().call?.id).toBe("C1");
  });
});

describe("an incoming call", () => {
  const RING = { callId: "C1", number: "+998901112233", urgent: false, reason: "", turns: [] };
  it("is claimed only once the microphone works, joined, and never dialled", async () => {
    await on();
    media.micError = Object.assign(new Error("no"), { name: "NotFoundError" });
    await phone.answer(RING);
    expect(paths()).toEqual([]);
    expect(phone.get().notice).toBe("micMissing");
    media.micError = null;
    answers["POST /crm/telephony/inbound/C1/claim"] = { json: {} };
    await phone.answer(RING);
    await tick(5000);
    expect(paths().slice(0, 2)).toEqual(["POST /crm/telephony/inbound/C1/claim", "POST /crm/calls/C1/join"]);
    expect(said("/crm/calls/C1/dial")).toHaveLength(0);
  });

  it("taken by another operator: leaves the list, no call is opened", async () => {
    await on();
    answers["GET /crm/telephony/inbound"] = { json: { items: [{ call_id: "C1", caller_number: "+998901112233" }] } };
    await phone.ready(true);
    await tick(10);
    expect(phone.get()).toMatchObject({ open: true, rings: [RING] });
    answers["GET /crm/telephony/inbound"] = { json: { items: [] } };
    answers["POST /crm/telephony/inbound/C1/claim"] = { status: 409, json: { detail: { code: "crm_inbound_call_unavailable" } } };
    await phone.answer(RING);
    expect(phone.get()).toMatchObject({ notice: "ringGone", rings: [], call: null });
  });
});

describe("what TH AI heard first (2026-12-26)", () => {
  const turns = [{ question: "Kim yordam beradi?", answer: "Operatorni chaqiraman." }];
  it("a call for help is above the others and its story stays on the call", async () => {
    await on();
    answers["GET /crm/telephony/inbound"] = {
      json: { items: [
        { call_id: "A", caller_number: "+998900000001", priority: "normal", handoff_reason: null, ai_history: [] },
        { call_id: "B", caller_number: "+998900000002", priority: "urgent", handoff_reason: "sos", ai_history: turns },
      ] },
    };
    await phone.ready(true);
    await tick(10);
    const { rings } = phone.get();
    expect(rings.map((r) => r.callId)).toEqual(["B", "A"]);
    answers["POST /crm/telephony/inbound/B/claim"] = { json: {} };
    answers["POST /crm/calls/B/join"] = { json: { url: "wss://x", token: "t" } };
    await phone.answer(rings[0]);
    expect(phone.get().call?.brief).toEqual({ number: "+998900000002", urgent: true, reason: "sos", turns });
  });

  it("a missed call brings its story to the number that is dialled next", async () => {
    await on();
    answers["GET /phone/callbacks"] = { json: [{ id: "M1", priority: "normal", handoff_reason: "silence", last_four: "0001" }, { id: "M2", priority: "urgent", handoff_reason: "sos", last_four: "2233" }] };
    phone.setOpen(true);
    await phone.ready(true);
    await tick(10);
    expect(phone.get().missed.map((m) => m.id)).toEqual(["M2", "M1"]);
    answers["POST /phone/callbacks/M2"] = { json: { number: "+998901234567", lead_id: "L1", ai_history: turns } };
    await phone.takeMissed("M2");
    expect(phone.get().taken).toEqual({ number: "+998901234567", urgent: true, reason: "sos", turns });
    answers["POST /phone/resolve"] = { json: { lead_id: "L1", contact_id: "K1" } };
    await phone.dialNumber();
    expect(phone.get().call?.brief?.turns).toEqual(turns);
    expect(phone.get().taken).toBeNull();
  });
});

describe("during a call", () => {
  const talk = async () => {
    await on();
    answers["GET /crm/calls/C1/status"] = { json: { status: "active", lead_id: "L1" } };
    phone.callLead(TARGET, "");
    await tick(2100);
  };
  it("hold silences both ways and gives the microphone back unless muted", async () => {
    await talk();
    await phone.hold();
    expect(link.deafen).toHaveBeenLastCalledWith(true);
    expect(link.mic).toHaveBeenLastCalledWith(false);
    await phone.hold();
    expect(link.deafen).toHaveBeenLastCalledWith(false);
    expect(link.mic).toHaveBeenLastCalledWith(true);
    await phone.mute();
    await phone.hold();
    await phone.hold();
    expect(link.mic).toHaveBeenLastCalledWith(false);
  });

  it("records with the customer's consent, transfers only after the colleague answered", async () => {
    await talk();
    answers["POST /phone/calls/C1/record?consent=true"] = { json: {} };
    await phone.record();
    expect(phone.get().recording).toBe(true);
    answers["POST /phone/invitations"] = { json: { id: "I1", url: "", token: "" } };
    answers["POST /phone/invitations/I1/status"] = { json: { status: "ringing", mode: "transfer" } };
    answers["POST /phone/invitations/I1/handoff"] = { json: {} };
    await phone.addPeer(DESK.peers[0], "transfer");
    expect(said("/phone/invitations")[0].body).toEqual({ extension: 2002, mode: "transfer", call_id: "C1" });
    expect(phone.get().invite).toMatchObject({ accepted: false });
    answers["POST /phone/invitations/I1/status"] = { json: { status: "accepted", mode: "transfer" } };
    await tick(2000);
    expect(phone.get().invite).toMatchObject({ accepted: true });
    await phone.handoff();
    expect(phone.get()).toMatchObject({ call: null, notice: "handedOver" });
  });

  it("lost audio keeps the call and joins it again without dialling", async () => {
    await talk();
    (media.opened[0].on as (e: MediaEvent) => void)("lost");
    expect(phone.get()).toMatchObject({ audio: "lost", notice: "audioLost", call: { id: "C1" } });
    await phone.reconnect();
    expect(said("/crm/calls/C1/join")).toHaveLength(2);
    expect(said("/crm/calls/C1/dial")).toHaveLength(1);
    expect(phone.get().audio).toBe("on");
  });

  it("survives the page tree being mounted again, and a reload", async () => {
    await talk();
    phone.leave();
    await tick(1000);
    phone.start("op");
    await tick(10_000);
    expect(phone.get().call?.id).toBe("C1");
    expect(link.close).not.toHaveBeenCalled();
    const kept = sessionStorage.getItem("lexgo_phone_call")!;
    phone.stop();
    sessionStorage.setItem("lexgo_phone_call", kept);
    phone.start("op");
    await tick(10);
    expect(phone.get()).toMatchObject({ audio: "lost", notice: "restored", call: { id: "C1", status: "active" } });
  });
});

describe("a call that was handed to this colleague", () => {
  it("is ended with the transferred call's own address", async () => {
    await on();
    answers["POST /phone/invitations/I9/accept"] = { json: { url: "", token: "", call_id: "C9" } };
    answers["POST /phone/invitations/I9/status"] = { json: { status: "transferred", mode: "transfer" } };
    answers["POST /phone/calls/C9/end"] = { json: {} };
    await phone.accept({ id: "I9", name: "Madina", mode: "transfer" });
    await tick(2100);
    expect(phone.get().call).toMatchObject({ kind: "guest", status: "transferred" });
    expect(said("/phone/presence").at(-1)?.body).toMatchObject({ status: "busy", invitation: "I9" });
    await phone.hangup();
    expect(said("/phone/calls/C9/end")).toHaveLength(1);
    expect(said("/phone/invitations/I9/finish")).toHaveLength(0);
    expect(phone.get().call).toBeNull();
  });
});

describe("helpers", () => {
  it("accepts the three ways to write an Uzbek number", () => {
    for (const s of ["901234567", "998901234567", "+998 90 123-45-67"]) expect(uzPhone(s)).toBe("+998901234567");
    for (const s of ["", "12345", "+79001234567", "90123456a", "+901234567"]) expect(uzPhone(s)).toBe("");
  });
  it("names every refusal of the contract's table", () => {
    const e = (status: number, code?: string) => phoneNotice(new ApiError(status, undefined, undefined, { code }));
    expect([e(0), e(401), e(403), e(404), e(409), e(422), e(502), e(503)]).toEqual(["network", "denied", "denied", "gone", "conflict", "badNumber", "gateway", "gateway"]);
    expect(e(409, "crm_channels_full")).toBe("channelsFull");
    expect(e(409, "phone_peer_not_connected")).toBe("peerNotReady");
  });
  it("reads a desk that is off, and the DTMF codes", () => {
    expect(deskOf({})).toEqual({ enabled: false, operator: false, supervisor: false, extension: 0, peers: [], ringing: [] });
    expect(["0", "9", "*", "#"].map(dtmfCode)).toEqual([0, 9, 10, 11]);
  });
  it("every notice has its words in the three languages", async () => {
    const { readFileSync } = await import("node:fs");
    const src = ["lib/phone/api.ts", "lib/phone/engine.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    for (const l of ["uz", "ru", "en"]) {
      const msg = (JSON.parse(readFileSync(`messages/${l}.json`, "utf8")) as { crm: { phone: { msg: Record<string, string> } } }).crm.phone.msg;
      for (const k of ["badNumber", "onCall", "ringGone", "network", "denied", "gone", "conflict", "gateway", "failed", "micDenied", "micMissing", "micTaken", "audioFailed", "audioLost", "talkOver", "inviteMissed", "checking", "dialUnknown", "server", "restored", "missedTaken", "adviceSent", "handedOver", "saved"]) {
        expect(msg[k], `${l}.${k}`).toBeTruthy();
        expect(src, `${k} is still used`).toContain(`"${k}"`);
      }
    }
  });
});

describe("one tab holds the phone", () => {
  // A small Web Locks: exclusive, queued, with steal and abort.
  function locks() {
    let holder: null | { fail: (e: Error) => void } = null;
    const queue: (() => void)[] = [];
    return {
      request: (_n: string, opts: { steal?: boolean; signal?: AbortSignal }, fn: () => unknown) =>
        new Promise((done, fail) => {
          const run = () => {
            const me = { fail };
            holder = me;
            void Promise.resolve(fn()).then((v) => {
              if (holder !== me) return;
              holder = null;
              done(v);
              queue.shift()?.();
            });
          };
          if (opts.steal) {
            holder?.fail(new Error("stolen"));
            return run();
          }
          if (!holder) return run();
          queue.push(run);
          opts.signal?.addEventListener("abort", () => {
            queue.splice(queue.indexOf(run), 1);
            fail(new Error("aborted"));
          });
        }),
    };
  }
  it("passes to the next tab when this one closes, and can be taken over", async () => {
    vi.stubGlobal("navigator", { locks: locks() });
    const log: string[] = [];
    const tab = (n: string) => holdTab("p", { held: () => log.push(`${n}+`), lost: () => log.push(`${n}-`) });
    const a = tab("a");
    const b = tab("b");
    await tick();
    expect(log).toEqual(["a+"]);
    b.take();
    await tick();
    expect(log).toEqual(["a+", "b+", "a-"]);
    b.release();
    await tick();
    expect(log).toEqual(["a+", "b+", "a-", "a+"]);
    a.release();
  });
});
