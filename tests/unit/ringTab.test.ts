import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tones = { on: 0 };
vi.mock("@/lib/callSounds", () => ({
  playRingtone: () => {
    tones.on += 1;
    let live = true;
    return () => {
      if (live) tones.on -= 1;
      live = false;
    };
  },
}));
import { announceSettled, onSettled, ringOnce } from "@/lib/ringTab";

// A Web Locks stand-in with what lib/phone/tab.ts uses: a queue, steal, abort.
type Req = { cb: () => unknown; res: (v: unknown) => void; rej: (e: Error) => void };
class Locks {
  held = new Map<string, Req>();
  queue = new Map<string, Req[]>();
  request(name: string, opts: { signal?: AbortSignal; steal?: boolean }, cb: () => unknown): Promise<unknown> {
    return new Promise((res, rej) => {
      const me: Req = { cb, res, rej };
      if (opts.steal) {
        this.held.get(name)?.rej(new Error("AbortError"));
        this.grant(name, me);
      } else if (this.held.has(name)) {
        this.queue.set(name, [...(this.queue.get(name) ?? []), me]);
        opts.signal?.addEventListener("abort", () => {
          this.queue.set(name, (this.queue.get(name) ?? []).filter((r) => r !== me));
          rej(new Error("AbortError"));
        });
      } else this.grant(name, me);
    });
  }
  grant(name: string, r: Req) {
    this.held.set(name, r);
    void Promise.resolve(r.cb()).then((v) => {
      r.res(v);
      if (this.held.get(name) !== r) return;
      this.held.delete(name);
      const next = this.queue.get(name)?.shift();
      if (next) this.grant(name, next);
    });
  }
}
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  tones.on = 0;
  vi.stubGlobal("navigator", { locks: new Locks() });
  vi.stubGlobal("document", { visibilityState: "hidden", addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("window", globalThis);
});
afterEach(() => vi.unstubAllGlobals());

describe("ringOnce", () => {
  it("two tabs make one sound, and the second takes over when the first goes", async () => {
    const a = ringOnce("call:1");
    const b = ringOnce("call:1");
    await settle();
    expect(tones.on).toBe(1);
    a();
    await settle();
    expect(tones.on).toBe(1);
    b();
    await settle();
    expect(tones.on).toBe(0);
  });
  it("the visible tab takes the ring from a hidden one", async () => {
    const a = ringOnce("call:2");
    (document as { visibilityState: string }).visibilityState = "visible";
    const b = ringOnce("call:2");
    await settle();
    await settle();
    expect(tones.on).toBe(1);
    b();
    a();
    await settle();
    expect(tones.on).toBe(0);
  });
  it("stops by itself after the given time", async () => {
    ringOnce("sos", 20);
    await settle();
    expect(tones.on).toBe(1);
    await new Promise((r) => setTimeout(r, 40));
    expect(tones.on).toBe(0);
  });
});

describe("settled elsewhere", () => {
  it("tells the other tabs which ring is over", async () => {
    const got: string[] = [];
    const off = onSettled((id) => got.push(id));
    announceSettled("call-9");
    await vi.waitFor(() => expect(got).toEqual(["call-9"]));
    off();
  });
});
