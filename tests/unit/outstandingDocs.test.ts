import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptDocuments, readAccepted } from "@/lib/consents";
import { listMyConsents, listRequiredConsents } from "@/lib/services/backend";
import { outstanding, signUpRole } from "@/lib/useOutstandingDocs";

const OFFER = { id: "o", slug: "registration_client_offer", version: "1.1" };
const PRIVACY = { id: "p", slug: "registration_privacy", version: "1.0" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("who is asked", () => {
  it("the roles that sign up, by the backend's own name; staff and unknown accounts are not", () => {
    expect(["client", "advokat", "yurist", "advokat_tashkiloti"].map(signUpRole)).toEqual(["client", "advokat", "yurist", "advokat_tashkiloti"]);
    expect(["superadmin", "admin", "call_center", "", undefined].map(signUpRole)).toEqual([null, null, null, null, null]);
  });
});

describe("outstanding", () => {
  it("leaves only what is missing, in the server's order", () => {
    expect(outstanding([OFFER, PRIVACY], [])).toEqual([OFFER, PRIVACY]);
    expect(outstanding([OFFER, PRIVACY], [OFFER])).toEqual([PRIVACY]);
    expect(outstanding([OFFER, PRIVACY], [PRIVACY, OFFER])).toEqual([]);
    expect(outstanding([], [])).toEqual([]);
  });
  it("another version is asked for again, whether its id changed or not", () => {
    expect(outstanding([{ ...OFFER, version: "1.2" }], [OFFER])).toHaveLength(1);
    expect(outstanding([{ ...OFFER, id: "o2", version: "1.2" }], [OFFER])).toHaveLength(1);
  });
});

describe("the server's word", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("asks for the role's own list without texts, an advocate's with the Standards", async () => {
    const net = vi.fn<typeof fetch>(async () => json(200, [OFFER, PRIVACY]));
    vi.stubGlobal("fetch", net);
    expect(await listRequiredConsents("client")).toEqual([OFFER, PRIVACY]);
    expect(String(net.mock.calls[0][0])).toMatch(/\/auth\/register\/consents\?role=client&include_body=false$/);
    // Two documents are not an advocate's set: an error, never a shorter list.
    await expect(listRequiredConsents("advokat")).rejects.toThrow();
    expect(String(net.mock.calls[1][0])).toContain("include_standards=true");
  });
  it("a row counts only when accepted", async () => {
    vi.stubGlobal("fetch", async () => json(200, [
      { consent: OFFER, consent_id: "o", slug: OFFER.slug, version: "1.1", accepted: true, requires_reaccept: false },
      { consent: PRIVACY, consent_id: "p", slug: PRIVACY.slug, version: "1.0", accepted: false, requires_reaccept: true },
    ]));
    expect(await listMyConsents("uz")).toEqual([OFFER]);
  });
});

describe("acceptDocuments", () => {
  const store = new Map<string, string>();
  const signIn = (id: string) => store.set("lexgo_session", JSON.stringify({ token: "t", id, phone: "+998901112233" }));
  beforeEach(() => {
    store.clear();
    const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    vi.stubGlobal("localStorage", localStorage);
    vi.stubGlobal("window", { localStorage, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} });
    signIn("u1");
  });
  afterEach(() => vi.unstubAllGlobals());
  const answer = (statuses: Record<string, number>) => {
    const net = vi.fn<typeof fetch>(async (url) => {
      const s = statuses[/consents\/(\w+)\/accept/.exec(String(url))?.[1] ?? ""] ?? 200;
      return json(s, s === 200 ? { accepted: true } : { detail: "x" });
    });
    vi.stubGlobal("fetch", net);
    return net;
  };

  it("posts each document once and records it as the server's", async () => {
    const net = answer({});
    expect(await acceptDocuments("u1", "", [OFFER, PRIVACY])).toEqual({ saved: [OFFER, PRIVACY], fault: "" });
    expect(net.mock.calls.map((c) => String(c[0]).replace(/^.*\/legal/, "/legal"))).toEqual(["/legal/consents/o/accept", "/legal/consents/p/accept"]);
    expect(readAccepted("u1", "").map((r) => [r.id, r.version, r.synced])).toEqual([["o", "1.1", true], ["p", "1.0", true]]);
  });
  it("a failure keeps what was saved and records nothing for the rest", async () => {
    answer({ p: 500 });
    expect(await acceptDocuments("u1", "", [OFFER, PRIVACY])).toEqual({ saved: [OFFER], fault: "failed" });
    expect(readAccepted("u1", "").map((r) => r.id)).toEqual(["o"]);
  });
  it("a document withdrawn while it was read is told apart", async () => {
    answer({ o: 404 });
    expect(await acceptDocuments("u1", "", [OFFER, PRIVACY])).toEqual({ saved: [], fault: "changed" });
  });
  it("nothing is sent under another account's token", async () => {
    const net = answer({});
    signIn("u2");
    expect((await acceptDocuments("u1", "", [OFFER])).fault).toBe("failed");
    expect(net).not.toHaveBeenCalled();
  });
});
