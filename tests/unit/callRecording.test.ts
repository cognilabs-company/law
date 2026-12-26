import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";
import { openRecording, type RecordingApi } from "@/lib/callRecording";
import { isCallEvent } from "@/lib/callEvents";

// 2026-11-21 §7.5. The server records who asked, who allowed and who agreed;
// the browser captures only after `start` answers OK.
const api = (over: Partial<RecordingApi> = {}) => {
  const log: string[] = [];
  const step = (name: string, fn?: () => Promise<unknown>) => vi.fn(() => { log.push(name); return fn ? fn() : Promise.resolve({}); });
  return {
    log,
    api: {
      status: over.status ?? (async () => "off"),
      request: step("request", over.request),
      allow: step("allow", over.allow),
      start: step("start", over.start),
    } as RecordingApi,
  };
};
const fail = (status: number, code = "", detail: Record<string, unknown> = {}) => () => Promise.reject(new ApiError(status, code, undefined, { code, data: { detail: { code, ...detail } } }));

describe("openRecording", () => {
  it("asks, allows and starts, in that order", async () => {
    const a = api();
    expect(await openRecording(a.api)).toEqual({ state: "go" });
    expect(a.log).toEqual(["request", "allow", "start"]);
  });
  it("starts straight away once the permission is on record", async () => {
    const a = api({ status: async () => "approved" });
    expect(await openRecording(a.api)).toEqual({ state: "go" });
    expect(a.log).toEqual(["start"]);
  });
  it("waits, naming who has not consented", async () => {
    const a = api({ start: fail(409, "recording_consent_required", { pending_user_ids: ["u-7"] }) });
    expect(await openRecording(a.api)).toEqual({ state: "consent", pendingIds: ["u-7"] });
  });
  it("turns to the host when this account may not allow it", async () => {
    const a = api({ allow: fail(403) });
    expect(await openRecording(a.api)).toEqual({ state: "host" });
    expect(a.log).not.toContain("start");
  });
  it("takes an existing request as its own", async () => {
    const a = api({ request: fail(409) });
    expect(await openRecording(a.api)).toEqual({ state: "go" });
  });
  it("never says go when the server refused or could not be reached", async () => {
    expect((await openRecording(api({ start: fail(503, "recording_provider_unavailable") }).api)).state).toBe("error");
    expect((await openRecording(api({ start: fail(0, "network_error") }).api)).state).toBe("error");
    expect((await openRecording(api({ status: fail(500) as () => Promise<string> }).api)).state).toBe("error");
  });
});

it("the call socket passes the consent, stop and client-answer events on", () => {
  for (const e of ["call.recording_consent_updated", "call.recording_stopped", "call.payment_extension_client_answered"]) expect(isCallEvent(e)).toBe(true);
});
