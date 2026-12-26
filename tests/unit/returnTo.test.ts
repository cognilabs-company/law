import { beforeEach, describe, expect, it, vi } from "vitest";
import { mayReturnTo, rememberHere, setReturnTo, takeReturnTo } from "@/lib/returnTo";

const at = (pathname: string, search = "", hash = "") => vi.stubGlobal("window", { location: { pathname, search, hash } });
beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
});

describe("the page someone was sent to sign in from (§13.4)", () => {
  it("is kept with its query and hash, without the language", () => {
    at("/ru/admin/call-center", "?view=sos&sos=s1", "#x");
    rememberHere(false);
    expect(takeReturnTo()).toBe("/admin/call-center?view=sos&sos=s1#x");
    expect(takeReturnTo()).toBeNull();
  });
  it("is forgotten when the person signed out", () => {
    setReturnTo("/portal/advocate/tasks");
    at("/uz/portal/advocate");
    rememberHere(true);
    expect(takeReturnTo()).toBeNull();
  });
  it("never leaves the site or loops to sign-in", () => {
    setReturnTo("//evil.example/x");
    expect(takeReturnTo()).toBeNull();
    at("/uz/login");
    rememberHere(false);
    expect(takeReturnTo()).toBeNull();
  });
});

describe("whether the account that signed in may go back there", () => {
  const client = { role: "client", staff: false, internal: false };
  const pro = { role: "advocate", staff: false, internal: false };
  const staff = { role: "client", staff: true, internal: true };
  it("keeps each role to its own side", () => {
    expect(mayReturnTo("/portal/advocate/marketplace-orders/o1", pro)).toBe(true);
    expect(mayReturnTo("/portal/advocate/tasks", client)).toBe(false);
    expect(mayReturnTo("/admin/reports", pro)).toBe(false);
    expect(mayReturnTo("/admin/reports?x=1", staff)).toBe(true);
    expect(mayReturnTo("/internal/tasks", staff)).toBe(true);
    expect(mayReturnTo("/internal/tasks", client)).toBe(false);
    expect(mayReturnTo("/portal/chat/r1", pro)).toBe(true);
    expect(mayReturnTo("/services/x", client)).toBe(true);
    expect(mayReturnTo("/services/x", staff)).toBe(false);
  });
});
