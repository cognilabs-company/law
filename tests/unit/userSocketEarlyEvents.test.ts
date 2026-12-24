import { afterEach, describe, expect, it, vi } from "vitest";

// The socket opens before a slow device has loaded the page's code: an
// operator's permission request that came in between must not be lost.
class FakeSock {
  static all: FakeSock[] = [];
  static CONNECTING = 0;
  static OPEN = 1;
  readyState = 1;
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  constructor() {
    FakeSock.all.push(this);
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}
afterEach(() => vi.unstubAllGlobals());

describe("events that came before anyone listened", () => {
  it("are kept in order, read once by number, and dropped at sign-out", async () => {
    vi.resetModules();
    vi.stubGlobal("WebSocket", FakeSock);
    vi.stubGlobal("window", { addEventListener() {}, location: { origin: "https://site.test", protocol: "https:", host: "site.test" } });
    vi.stubGlobal("document", { addEventListener() {}, visibilityState: "visible" });
    const s = await import("@/lib/userSocket");
    s.connectUserSocket("t1");
    const sock = FakeSock.all[0];
    sock.onopen?.();
    const get = (o: object) => sock.onmessage?.({ data: JSON.stringify(o) });
    get({ event: "assist.consent", consent_id: "c1" });
    get({ event: "pong" });
    expect(s.userEventsSince(0).map((e) => e.event)).toEqual(["assist.consent"]);
    const n = s.userEventCount();
    expect(s.userEventsSince(n)).toEqual([]);
    get({ event: "notification.new" });
    expect(s.userEventsSince(n).map((e) => e.event)).toEqual(["notification.new"]);
    for (let i = 0; i < 60; i++) get({ event: `e${i}` });
    expect(s.userEventsSince(0)).toHaveLength(40);
    s.disconnectUserSocket();
    expect(s.userEventsSince(0)).toEqual([]);
  });
});
