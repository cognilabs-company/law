import { afterEach, describe, expect, it, vi } from "vitest";
import { http, noRefreshOn, setRefreshHandler } from "@/lib/http";
import {
  alertOf,
  clientActions,
  interviewEventOf,
  alertTab,
  originalQuestion,
  proActions,
  proCallActions,
  rankInbox,
  recentLines,
  retryAtIso,
  ringConfirmed,
  ringFromInterview,
  ringOf,
  serial,
  taskChanges,
  toMs,
  type Interview,
} from "@/components/thAgent/interview";
import { claimMic, micBusy, releaseMic } from "@/components/thAgent/mic";

const NOW = Date.UTC(2026, 11, 21, 10, 0, 0);
const iv = (over: Partial<Interview> = {}): Interview => ({ order_id: "o-1", state: "active", revision: 5, ...over });

describe("professional interview actions", () => {
  it("offers invite and refuse only for a private request", () => {
    expect(proActions(iv({ state: "requested" }), NOW)).toEqual(["invite", "refuse"]);
  });
  it("offers call, finish and takeover while the client answers", () => {
    expect(proActions(iv({ answers: [{ question: "q", text: "a" }] }), NOW)).toEqual(["call", "finish", "takeover"]);
    expect(proActions(iv(), NOW)).toEqual(["call", "takeover"]);
  });
  it("replaces call with cancel_call while a call rings or a retry waits", () => {
    expect(proActions(iv({ app_call: { id: "c", state: "ringing", expires_at: NOW / 1000 + 30 } }), NOW)).toEqual(["cancel_call", "takeover"]);
    expect(proActions(iv({ app_call: { id: "c", state: "missed", retry_at: NOW / 1000 + 600 } }), NOW)).toEqual(["cancel_call", "takeover"]);
    expect(proActions(iv({ app_call: { id: "c", state: "missed", retry_at: NOW / 1000 - 5 } }), NOW)).toEqual(["call", "takeover"]);
  });
  it("lists the five review decisions", () => {
    expect(proActions(iv({ state: "review" }), NOW)).toEqual(["approve", "edit_send", "delegate", "reject", "takeover"]);
  });
  it.each(["completed", "declined", "refused", "human", "unavailable", "mystery_state"])("keeps %s read-only", (state) => {
    expect(proActions(iv({ state }), NOW)).toEqual([]);
  });
  it("lets an already connected professional take over without joining twice", () => {
    expect(proCallActions({ id: "c", state: "connected" }, false)).toEqual(["join", "takeover"]);
    expect(proCallActions({ id: "c", state: "connected" }, true)).toEqual(["takeover", "hangup"]);
    expect(proCallActions({ id: "c", state: "ringing" }, false)).toEqual([]);
    expect(proCallActions({ id: "c", state: "ended" }, false)).toEqual([]);
    // Taken over: whoever is not in the room cannot rejoin it.
    expect(proCallActions({ id: "c", state: "human" }, false)).toEqual([]);
    expect(proCallActions({ id: "c", state: "human" }, true)).toEqual(["hangup"]);
  });
  it("hands a live talk over through the room, never by cutting the call", () => {
    expect(proActions(iv({ app_call: { id: "c", state: "connected" } }), NOW)).toEqual(["cancel_call"]);
    expect(proActions(iv({ state: "human", app_call: { id: "c", state: "human" } }), NOW)).toEqual([]);
  });
});

describe("client interview actions", () => {
  it("asks consent first and keeps the human option", () => {
    expect(clientActions(iv({ state: "pending" }))).toEqual(["consent", "human", "decline"]);
    expect(clientActions(iv())).toEqual(["reply", "human", "decline"]);
  });
  it.each(["processing", "review"])("sends no automated answer while %s, handoff stays", (state) => {
    expect(clientActions(iv({ state }))).toEqual(["human"]);
  });
  it.each(["completed", "human", "declined", "unknown"])("offers nothing when %s", (state) => {
    expect(clientActions(iv({ state }))).toEqual([]);
  });
});

describe("scheduled retry", () => {
  it("accepts one minute to seven days ahead as ISO with a zone", () => {
    // The clock on the page is Tashkent's.
    const local = (ms: number) => new Date(NOW + ms + 5 * 3600_000).toISOString().slice(0, 16);
    const ok = retryAtIso(local(2 * 3600_000), NOW);
    expect("iso" in ok && Math.abs(Date.parse(ok.iso) - NOW - 2 * 3600_000)).toBeLessThan(60_000);
    expect(retryAtIso(local(0), NOW)).toEqual({ error: "range" });
    expect(retryAtIso(local(8 * 86_400_000), NOW)).toEqual({ error: "range" });
    expect(retryAtIso("", NOW)).toEqual({ error: "empty" });
  });
});

describe("inbox order", () => {
  it("puts decisions first, then ringing calls, then conversations", () => {
    const ranked = rankInbox(
      [
        { order_id: "a", revision: 1, state: "active" },
        { order_id: "b", revision: 1, state: "processing", app_call: { id: "c", state: "ringing", expires_at: NOW / 1000 + 20 } },
        { order_id: "c", revision: 1, state: "requested" },
        { order_id: "d", revision: 1, state: "review" },
        { order_id: "e", revision: 1, state: "completed" },
      ],
      NOW,
    );
    expect(ranked.map((i) => i.order_id)).toEqual(["d", "c", "b", "a", "e"]);
  });
});

describe("rings", () => {
  const ring = { order_id: "o-1", call_id: "call-1", expires_at: NOW + 30_000, revision: 9 };
  const latest = iv({ revision: 9, app_call: { id: "call-1", state: "ringing", expires_at: (NOW + 30_000) / 1000 } });
  it("reads agent.interview.ring with Unix seconds or ISO expiry", () => {
    // As the server sends it: the name is in `type`, there is no `event`.
    expect(ringOf({ type: "agent.interview.ring", order_id: "o-1", call_id: "call-1", expires_at: (NOW + 30_000) / 1000, revision: 9, title: "TH AI Agent", body: "Ilova ichida suhbat taklifi" })).toEqual(ring);
    expect(ringOf({ event: "agent.interview.ring", payload: { order_id: "o-1", call_id: "call-1", expires_at: new Date(NOW + 30_000).toISOString(), revision: 9 } })).toEqual(ring);
    expect(ringOf({ event: "agent.interview.ring", order_id: "o-1" })).toBeNull();
    expect(ringOf({ event: "call.incoming", order_id: "o-1", call_id: "x", expires_at: 1 })).toBeNull();
  });
  it("shows a ring only when the latest order state confirms it", () => {
    expect(ringConfirmed(ring, latest, new Set(), NOW)).toBe(true);
    expect(ringConfirmed(ring, latest, new Set(["call-1"]), NOW)).toBe(false);
    expect(ringConfirmed(ring, latest, new Set(), NOW + 31_000)).toBe(false);
    expect(ringConfirmed(ring, iv({ revision: 9, app_call: { id: "call-2", state: "ringing", expires_at: (NOW + 30_000) / 1000 } }), new Set(), NOW)).toBe(false);
    expect(ringConfirmed(ring, iv({ revision: 9, app_call: { id: "call-1", state: "connected" } }), new Set(), NOW)).toBe(false);
    expect(ringConfirmed(ring, iv({ revision: 8, app_call: latest.app_call }), new Set(), NOW)).toBe(false);
    expect(ringConfirmed(ring, { ...latest, order_id: "o-2" }, new Set(), NOW)).toBe(false);
  });
  it("derives a ring from the order state itself", () => {
    expect(ringFromInterview(latest, NOW)).toEqual(ring);
    expect(ringFromInterview(iv({ app_call: { id: "c", state: "missed" } }), NOW)).toBeNull();
  });
  it("converts seconds, milliseconds and ISO times", () => {
    expect(toMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(toMs("1700000000")).toBe(1_700_000_000_000);
    expect(toMs("2026-12-21T10:00:00Z")).toBe(NOW);
    expect(toMs(null)).toBe(0);
  });
});

describe("notifications", () => {
  it("routes agent.interview_alert from the outreach transport, never as a decision", () => {
    expect(alertOf({ event: "agent.outreach", payload: { type: "agent_outreach", event: "agent.interview_alert", approval_kind: "legal_reply", order_id: "o-1", revision: 6 } })).toEqual({ order_id: "o-1", kind: "legal_reply", revision: 6 });
    expect(alertOf({ event: "notification.created", notification: { data: { event: "agent.interview_alert", order_id: "o-2", approval_kind: "missed" } } })).toEqual({ order_id: "o-2", kind: "missed", revision: 0 });
    expect(alertOf({ event: "agent.outreach", payload: { event: "agent.daily_briefing" } })).toBeNull();
  });
  it("reads join, takeover and ended events", () => {
    for (const type of ["agent.interview.join", "agent.interview.takeover", "agent.interview.ended"]) {
      expect(interviewEventOf({ type, order_id: "o-1", call_id: "c" })).toEqual({ event: type, order_id: "o-1", call_id: "c" });
    }
    expect(interviewEventOf({ event: "agent.interview.ended", type: "agent.interview.ended", order_id: "o-1", call_id: "c" })?.event).toBe("agent.interview.ended");
    expect(interviewEventOf({ type: "agent.interview.ring", order_id: "o-1" })).toBeNull();
  });
});

describe("review and messages", () => {
  it("shows the question that raised the legal point, or the last answer", () => {
    const said = [{ question: "a?", text: "birinchi", kind: "question" }, { question: "b?", text: " Sudga beraymi? ", kind: "legal" }, { question: "c?", text: "oxirgi", kind: "question" }];
    expect(originalQuestion(iv({ answers: said }))).toBe("Sudga beraymi?");
    expect(originalQuestion(iv({ answers: [said[0], said[2]] }))).toBe("oxirgi");
    expect(originalQuestion(iv())).toBe("");
  });
  it("tells who wrote a line by the sender's account, and never repeats a reply", () => {
    const messages = [{ sender_user_id: "u-c", text: "Hujjatni qachon?" }, { sender_user_id: "u-pro", text: "Keyinroq yuborasiz." }, { sender_user_id: "u-pro", text: "Yana savol bormi?" }, { sender_user_id: "u-c", text: "Rahmat" }];
    const want = [{ text: "Hujjatni qachon?", mine: true }, { text: "Yana savol bormi?", mine: false }, { text: "Rahmat", mine: true }];
    const item = iv({ last_reply: "Keyinroq yuborasiz.", messages });
    // The client's page and the professional's agree on whose line it is.
    expect(recentLines(item, (id) => id === "u-c")).toEqual(want);
    expect(recentLines(item, (id) => id !== "u-pro")).toEqual(want);
  });
  it("keeps the client's second identical answer, drops only the agent's repeats", () => {
    const messages = [
      { sender_user_id: "u-pro", text: "Hujjat bormi?", at: "2026-12-21T10:00:00Z" },
      { sender_user_id: "u-c", text: "Yo'q", at: "2026-12-21T10:01:00Z" },
      { sender_user_id: "u-pro", text: "Guvoh bormi?", at: "2026-12-21T10:02:00Z" },
      { sender_user_id: "u-c", text: "Yo'q", at: "2026-12-21T10:03:00Z" },
      { sender_user_id: "u-pro", text: "Guvoh bormi?", at: "2026-12-21T10:04:00Z" },
    ];
    expect(recentLines(iv({ messages }), (id) => id === "u-c").map((l) => l.text)).toEqual(["Hujjat bormi?", "Yo'q", "Guvoh bormi?", "Yo'q"]);
  });
  it("opens the approvals for what waits for a decision", () => {
    expect(["legal_reply", "sensitive_document", "contact", "missed"].map(alertTab)).toEqual(["approvals", "approvals", "case", "case"]);
  });
  it("reads task changes: null due_at completes, a timestamp moves", () => {
    expect(taskChanges({ changes: [{ task_id: "t1", title: "Ariza", previous_due: "2026-12-21T09:00:00Z", due_at: null }, { task_id: "t2", title: "Shartnoma", previous_due: "2026-12-21T12:00:00Z", due_at: "2026-12-22T10:30:00+05:00" }] })).toEqual([
      { task_id: "t1", title: "Ariza", previous: "2026-12-21T09:00:00Z", due_at: null, complete: true },
      { task_id: "t2", title: "Shartnoma", previous: "2026-12-21T12:00:00Z", due_at: "2026-12-22T10:30:00+05:00", complete: false },
    ]);
    expect(taskChanges({ summary: "x" })).toEqual([]);
  });
});

describe("one writer per order", () => {
  it("runs writes for the same order one after another", async () => {
    const log: string[] = [];
    const slow = (name: string, ms: number) => () => new Promise<string>((r) => setTimeout(() => (log.push(name), r(name)), ms));
    await Promise.all([serial("o-1", slow("first", 30)), serial("o-1", slow("second", 1)), serial("o-2", slow("other", 1))]);
    expect(log).toEqual(["other", "first", "second"]);
  });
  it("keeps the queue going after a failed write", async () => {
    await expect(serial("o-3", async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(serial("o-3", async () => "ok")).resolves.toBe("ok");
  });
});

describe("one microphone owner", () => {
  it("releases the previous owner when another feature claims the microphone", () => {
    const voice = vi.fn();
    const room = vi.fn();
    const a = claimMic(voice);
    const b = claimMic(room);
    expect(voice).toHaveBeenCalledTimes(1);
    expect(room).not.toHaveBeenCalled();
    releaseMic(a);
    expect(micBusy()).toBe(true);
    releaseMic(b);
    expect(micBusy()).toBe(false);
  });
});

vi.mock("@/lib/client", () => ({ getToken: () => "expired" }));

describe("decisions are never replayed after a refresh", () => {
  afterEach(() => {
    setRefreshHandler(null);
    vi.unstubAllGlobals();
  });
  it.each([
    "/agent/assistant/cases/o-1/interview",
    "/agent/assistant/cases/o-1/intake",
    "/agent/assistant/intake/o-1",
    "/agent/assistant/intake/o-1/app-call",
    "/agent/approvals/ap-1/decision",
    "/agent/outreach/calls/at-1/decline",
  ])("POST %s", (path) => {
    expect(noRefreshOn(path, "POST")).toBe(true);
  });
  it("still refreshes the reads", () => {
    expect(noRefreshOn("/agent/assistant/intake/o-1", "GET")).toBe(false);
    expect(noRefreshOn("/agent/assistant/interviews")).toBe(false);
    expect(noRefreshOn("/agent/approvals/ap-1", "GET")).toBe(false);
  });
  it("surfaces the 401 of a call action without a second request", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 401 }));
    const refresh = vi.fn(async () => "renewed");
    vi.stubGlobal("fetch", fetch);
    setRefreshHandler(refresh);
    await expect(http("/agent/assistant/intake/o-1/app-call", { method: "POST", body: JSON.stringify({ action: "accept", call_id: "c", revision: 9, consent: true }) })).rejects.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
});
