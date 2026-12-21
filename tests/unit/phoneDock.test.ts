import { describe, expect, it, vi } from "vitest";
import { phoneDock } from "@/lib/phone/dock";
import { isPhoneRecording } from "@/components/crm/PhoneRecording";

// Where the phone's launcher sits: the top bar that holds a dock, else the
// bottom corner. A page change mounts the next bar before the last one goes.
describe("phone dock", () => {
  const bar = (name: string) => ({ name }) as unknown as HTMLElement;

  it("tells the phone when its place comes and goes", () => {
    const seen = vi.fn();
    const stop = phoneDock.subscribe(seen);
    const a = bar("a");
    phoneDock.set(a);
    expect(phoneDock.get()).toBe(a);
    phoneDock.set(a);
    expect(seen).toHaveBeenCalledTimes(1);
    phoneDock.release(a);
    expect(phoneDock.get()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
  });

  it("keeps the next page's bar when the last page's one is released late", () => {
    const old = bar("old");
    const next = bar("next");
    phoneDock.set(old);
    phoneDock.set(next);
    phoneDock.release(old);
    expect(phoneDock.get()).toBe(next);
    phoneDock.release(next);
    expect(phoneDock.get()).toBeNull();
  });
});

// The lists play a web phone recording with the session, not as a bare link.
describe("phone recordings", () => {
  it("knows the web phone's own recordings", () => {
    expect(isPhoneRecording("/phone/calls/0f8fad5b-d9cb-469f-a165-70867728950e/audio")).toBe(true);
    expect(isPhoneRecording("https://cdn.example.com/rec/1.mp3")).toBe(false);
    expect(isPhoneRecording("/phone/calls/0f8fad5b-d9cb-469f-a165-70867728950e/audio?x=1")).toBe(false);
  });
});
