import { describe, expect, it, vi } from "vitest";
import { phoneDock } from "@/lib/phone/dock";
import { isPhoneRecording } from "@/components/crm/PhoneRecording";
import { leadCardHref } from "@/components/crm/phoneLinks";
import type { Session } from "@/lib/auth";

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

// "Mijoz kartasi" in the phone: the workspace's lead view for an operator in
// it, the CRM's lead page elsewhere (a sales supervisor's AdminShell sends
// any other admin address back to /admin/crm), nothing for who may not open it.
describe("the customer's card from the phone", () => {
  const who = (extra: Partial<Session>) => ({ id: "u1", name: "T", phone: "", role: "client", plan: "free", completeness: 0, ...extra }) as Session;
  it("stays in the operator's workspace there", () => {
    expect(leadCardHref("m1", true, who({ backendRole: "call_center" }))).toBe("/admin/call-center?view=crm&s=leads&lead=m1");
  });
  it("opens the CRM's lead page for the supervisor and the superadmin", () => {
    expect(leadCardHref("m1", false, who({ backendRole: "sales_head", roles: ["sales_head"], permissions: ["crm.leads.view"] }))).toBe("/admin/crm/leads/m1");
    expect(leadCardHref("m 2", false, who({ backendRole: "superadmin" }))).toBe("/admin/crm/leads/m%202");
  });
  it("offers no card to who may not open it, nor without a lead", () => {
    expect(leadCardHref("m1", false, who({ role: "advocate", backendRole: "advokat", permissions: ["crm.calls.start"] }))).toBeNull();
    expect(leadCardHref("", true, who({ backendRole: "call_center" }))).toBeNull();
  });
});
