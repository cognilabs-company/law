import { afterEach, expect, it, vi } from "vitest";
import { AgentVoiceSession } from "@/lib/agentVoice";
import { claimMic, micBusy } from "@/components/thAgent/mic";

// Hanging up (or leaving the page) while the browser still asks for the
// microphone: a late "allow" must not turn it on or call the server.
afterEach(() => vi.unstubAllGlobals());

it("a microphone allowed after hanging up is turned off at once", async () => {
  const track = { stop: vi.fn() };
  let allow: (s: unknown) => void = () => undefined;
  const socket = vi.fn();
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise((r) => (allow = r)) } });
  vi.stubGlobal("WebSocket", socket);
  const s = new AgentVoiceSession({ wsPath: "/ws/agent/voice", language: "uz" });
  const started = s.start();
  s.stop();
  allow({ getTracks: () => [track] });
  await started;
  expect(track.stop).toHaveBeenCalled();
  expect(socket).not.toHaveBeenCalled();
  expect(s.snap).toMatchObject({ status: "ended", error: "" });
});

it("a refusal after hanging up is not shown as an error", async () => {
  let refuse: (e: unknown) => void = () => undefined;
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise((_, r) => (refuse = r)) } });
  const s = new AgentVoiceSession({ wsPath: "/ws/agent/voice", language: "uz" });
  const started = s.start();
  s.stop();
  refuse(Object.assign(new Error("no"), { name: "NotAllowedError" }));
  await started;
  expect(s.snap).toMatchObject({ status: "ended", error: "" });
});

it("takes the one microphone over from another talk, and gives it back when it ends", async () => {
  const other = vi.fn();
  claimMic(other);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise(() => undefined) } });
  const s = new AgentVoiceSession({ wsPath: "/ws/agent/voice", language: "uz" });
  void s.start();
  expect(other).toHaveBeenCalledTimes(1);
  // An interview room taking it ends this talk.
  const room = vi.fn();
  claimMic(room);
  expect(s.snap.status).toBe("ended");
  expect(room).not.toHaveBeenCalled();
  expect(micBusy()).toBe(true);
});
