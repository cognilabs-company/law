import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/backend/[...path]/route";
import { excerpt, mdPlain, mdText } from "@/lib/agentAnswer";

// The guest AI chat: its token travels through the proxy both ways, or the
// guest's own chat answers 404 after a reload.
describe("guest token through the proxy", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function call(token: string) {
    const back = vi.fn(async () => new Response("{}", { headers: { "content-type": "application/json", "x-guest-token": "next.token" } }));
    vi.stubGlobal("fetch", back);
    const req = new NextRequest("http://localhost/api/backend/clients/g1/chats", { method: "POST", body: "{}", headers: { "x-guest-token": token } });
    const res = await POST(req, { params: Promise.resolve({ path: ["clients", "g1", "chats"] }) });
    const init = (back.mock.calls as unknown as [string, RequestInit][])[0][1];
    return { sent: (init.headers as Record<string, string>)["x-guest-token"], got: res.headers.get("x-guest-token") };
  }

  it("sends the guest's token and returns the new one", async () => {
    expect(await call("gt.abc-1_2")).toEqual({ sent: "gt.abc-1_2", got: "next.token" });
  });
  it("keeps a base64 token whole and drops one with a space", async () => {
    expect((await call("aGk+/w==")).sent).toBe("aGk+/w==");
    expect((await call("a b")).sent).toBeUndefined();
  });
});

describe("answer text", () => {
  it("leaves no markdown marks in the lawyers' assistant", () => {
    const md = "### Xulosa\n\n**Muhim:** `161-modda`\n\n| Band | Xavf |\n|---|---|\n| 4.2 | yuqori |\n\n- birinchi\n* ikkinchi\n> iqtibos";
    expect(mdText(md)).toBe("Xulosa\n\nMuhim: 161-modda\n\nBand — Xavf\n4.2 — yuqori\n\n• birinchi\n• ikkinchi\niqtibos");
  });
  it("keeps heading marks out of a one-line preview", () => {
    expect(mdPlain("**Qisqa javob:** ha.\n### Nima qilish kerak\n1. Yozing")).toBe("Qisqa javob: ha. Nima qilish kerak Yozing");
  });
  it("cuts a preview at a word", () => {
    expect(excerpt("Ish beruvchi meni ogohlantirmasdan ishdan bo'shatdi", 48)).toBe("Ish beruvchi meni ogohlantirmasdan ishdan…");
    expect(excerpt("qisqa")).toBe("qisqa");
  });
});
