import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";

// The interview call's own rules without a media server: what a failed or a
// late answer leaves on screen, and how a hang-up finds the latest revision.

const post = vi.fn();
vi.mock("@/lib/http", async (load) => ({ ...(await load<typeof import("@/lib/http")>()), http: (...a: unknown[]) => post(...a) }));

const room = { canPlaybackAudio: true, starts: 0, left: 0 };
vi.mock("livekit-client", () => {
  class Room {
    remoteParticipants = new Map();
    localParticipant = { publishTrack: async () => undefined };
    get canPlaybackAudio() {
      return room.canPlaybackAudio;
    }
    on() {
      return this;
    }
    async connect() {}
    async disconnect() {
      room.left++;
    }
    async startAudio() {
      if (room.starts++ === 0 && !room.canPlaybackAudio) throw new Error("needs a gesture");
      room.canPlaybackAudio = true;
    }
  }
  return { Room, RoomEvent: {}, Track: { Kind: { Audio: "audio" }, Source: { Microphone: "microphone" } }, LocalAudioTrack: class {} };
});

import { enableAudio, enterCall, hangUp, liveState, resetLive, showRing } from "@/components/thAgent/liveCall";
import { micBusy } from "@/components/thAgent/mic";

const media = { url: "wss://media", room: "r", token: "t" };
const ring = () => ({ order_id: "o-1", call_id: "c-1", revision: 9, expires_at: Date.now() + 40_000 });
const accept = () => enterCall({ order: "o-1", label: "", callId: "c-1", revision: 9, role: "client", action: "accept" });
const bodies = () => post.mock.calls.filter((c) => c[1]?.method === "POST").map((c) => JSON.parse(c[1].body));
let stops = 0;
let n = 0;

beforeEach(() => {
  post.mockReset();
  Object.assign(room, { canPlaybackAudio: true, starts: 0, left: 0 });
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [{ stop: () => stops++, enabled: true }] }) } });
  resetLive(`acc-${n++}`);
  stops = 0;
  showRing(ring(), "");
});
afterEach(() => vi.unstubAllGlobals());

describe("answering", () => {
  it("a refused accept keeps the ring and says why; nothing stays open", async () => {
    post.mockRejectedValueOnce(new ApiError(409));
    expect(await accept()).toBe("stale");
    expect(liveState()).toMatchObject({ phase: "idle", error: "stale", ring: { call_id: "c-1" } });
    expect(stops).toBe(1);
    expect(micBusy()).toBe(false);
  });
  it("an answered ring goes away, and never comes back", async () => {
    post.mockResolvedValueOnce({ media, revision: 10 });
    expect(await accept()).toBe("");
    expect(liveState()).toMatchObject({ phase: "connected", ring: null, revision: 10 });
    await hangUp();
    showRing(ring(), "");
    expect(liveState().ring).toBeNull();
  });
  it("blocked playback is offered as a button and opens on the click", async () => {
    room.canPlaybackAudio = false;
    post.mockResolvedValueOnce({ media });
    await accept();
    expect(liveState()).toMatchObject({ phase: "connected", audioBlocked: true });
    await enableAudio();
    expect(liveState().audioBlocked).toBe(false);
  });
  it("an answer that comes after hanging up opens no room", async () => {
    let late: (v: unknown) => void = () => undefined;
    post.mockImplementationOnce(() => new Promise((r) => (late = r))).mockResolvedValue({});
    const going = accept();
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const over = hangUp();
    // The microphone goes with the click, not with the answer.
    expect(stops).toBe(1);
    expect(micBusy()).toBe(false);
    late({ media, revision: 10 });
    expect(await going).toBe("");
    await over;
    expect(liveState()).toMatchObject({ phase: "ended", ring: null });
    expect(room.starts).toBe(0);
    expect(bodies().map((b) => b.action)).toEqual(["accept", "hangup"]);
  });
});

describe("hanging up", () => {
  const talk = async () => {
    post.mockResolvedValueOnce({ media, revision: 10 });
    await accept();
  };
  it("a moved revision is read and the hang-up said once more", async () => {
    await talk();
    post.mockRejectedValueOnce(new ApiError(409)).mockResolvedValueOnce({ order_id: "o-1", state: "active", revision: 12, app_call: { id: "c-1", state: "connected" } }).mockResolvedValueOnce({});
    await hangUp();
    expect(bodies().slice(1)).toEqual([{ action: "hangup", call_id: "c-1", revision: 10 }, { action: "hangup", call_id: "c-1", revision: 12 }]);
  });
  it.each([
    ["another call", { id: "c-2", state: "ringing" }],
    ["a finished one", { id: "c-1", state: "ended" }],
  ])("%s is left alone", async (_name, app_call) => {
    await talk();
    post.mockRejectedValueOnce(new ApiError(409)).mockResolvedValueOnce({ order_id: "o-1", state: "active", revision: 12, app_call });
    await hangUp();
    expect(bodies()).toHaveLength(2);
  });
});
