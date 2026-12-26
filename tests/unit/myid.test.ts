import { afterEach, describe, expect, it, vi } from "vitest";
import { MYID_BINDING_KEY, completeMyIdSession, getMyIdConfig, myIdErrorKey, myIdLaunchUrl, myIdRedirect, myIdReturnPath, myIdWebEnvironment, parseMyIdCallback, readMyIdBinding, saveMyIdBinding, startMyIdSession, type MyIdSession } from "@/lib/myid";
import { ApiError } from "@/lib/http";
import { getIdentity, isProductionIdentityVerified } from "@/lib/services/backend";

const created: MyIdSession = { id: "local-session", provider_session_id: "provider-session", state: "server-nonce", provider: "myid", platform: "web", environment: "dev", status: "pending", expires_at: "2026-12-12T12:10:00Z", auth_url: "https://web.devmyid.uz/?session_id=provider-session" };

function storage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("MyID redirect binding", () => {
  it("stores only session binding and binds it to the same account", () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-12T12:00:00Z"));
    const store = storage();
    vi.stubGlobal("sessionStorage", store);
    saveMyIdBinding({ ...created, full_name: "Private Name" }, "owner-a", "/uz/portal/advocate/profile");
    expect(JSON.parse(store.getItem(MYID_BINDING_KEY)!)).toEqual({ id: "local-session", state: "server-nonce", providerSessionId: "provider-session", ownerId: "owner-a", expiresAt: new Date(created.expires_at).toISOString(), returnPath: "/uz/portal/advocate/profile" });
    expect(readMyIdBinding("owner-a", store)?.id).toBe("local-session");
    expect(readMyIdBinding("owner-b", store)).toBeNull();
    expect(store.getItem(MYID_BINDING_KEY)).toBeNull();
  });

  it("keeps the check until the server's recovery deadline, and survives a wrong clock", () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-12T12:00:00Z"));
    const store = storage();
    vi.stubGlobal("sessionStorage", store);
    const kept = (over: Partial<MyIdSession>) => {
      saveMyIdBinding({ ...created, ...over }, "owner-a", "/uz/portal/client/profile");
      return readMyIdBinding("owner-a", store)?.expiresAt;
    };
    expect(kept({ recover_until: "2026-12-12T12:15:00Z" })).toBe("2026-12-12T12:15:00.000Z");
    // The computer's clock is far from the server's: ten minutes from now.
    expect(kept({ expires_at: "2026-12-12T11:59:59Z" })).toBe("2026-12-12T12:10:00.000Z");
    expect(kept({ expires_at: "2026-12-12T13:00:00Z" })).toBe("2026-12-12T12:10:00.000Z");
  });

  it("never reads an expired or unreasonably long binding", () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-12T12:00:00Z"));
    const store = storage();
    vi.stubGlobal("sessionStorage", store);
    saveMyIdBinding(created, "owner-a", "/uz/portal/client/profile");
    const good = JSON.parse(store.getItem(MYID_BINDING_KEY)!) as Record<string, string>;
    for (const expiresAt of ["2026-12-12T11:59:59Z", "2026-12-12T13:00:00Z"]) {
      store.setItem(MYID_BINDING_KEY, JSON.stringify({ ...good, expiresAt }));
      expect(readMyIdBinding("owner-a", store)).toBeNull();
      expect(store.getItem(MYID_BINDING_KEY)).toBeNull();
    }
  });

  it("never uses a return path as an external redirect", () => {
    for (const path of ["https://evil.example", "//evil.example", "/\\evil.example", "/uz/portal/client/profile?token=private", "/uz/login"]) expect(myIdReturnPath(path)).toBe("/uz/portal/client/profile");
    expect(myIdReturnPath("/en/portal/lawyer/profile")).toBe("/en/portal/lawyer/profile");
  });

  it("launches only the correct MyID host and session", () => {
    expect(myIdLaunchUrl(created)).toBe(created.auth_url);
    for (const url of ["https://evil.example/?session_id=provider-session", "https://web.devmyid.uz.evil.example/?session_id=provider-session", "https://web.devmyid.uz/?session_id=other-session", "https://web.devmyid.uz:444/?session_id=provider-session", "https://secret@web.devmyid.uz/?session_id=provider-session"]) expect(() => myIdLaunchUrl({ ...created, auth_url: url })).toThrow();
    expect(() => myIdLaunchUrl({ ...created, environment: "production" })).toThrow();
  });

  it("rejects duplicate callback credentials instead of choosing one", () => {
    expect(parseMyIdCallback("?auth_code=code&session_id=provider-session")).toEqual({ code: "code", providerSessionId: "provider-session", rejected: false, invalid: false });
    expect(parseMyIdCallback("?auth_code=first&auth_code=second&session_id=provider-session")).toMatchObject({ code: "", invalid: true });
    expect(parseMyIdCallback("?auth_code=code&session_id=first&session_id=second")).toMatchObject({ code: "", invalid: true });
    expect(parseMyIdCallback("?reason_code=3").rejected).toBe(true);
  });
});

describe("MyID backend protocol", () => {
  it("uses POST for personal details and explicit completion; never sends codes in a URL", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify(created), { headers: { "content-type": "application/json" } }); }));
    await startMyIdSession({ consentVersion: "2026-12-12", locale: "uz", pinfl: "12345678901234", birthDate: "1990-01-01", redirectUri: "https://tezkorhimoya.uz/uz/identity/myid" });
    await completeMyIdSession(created.id, "server-nonce", "one-time-code");
    expect(calls[0].url).toMatch(/\/identity\/sessions$/);
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ platform: "web", consent: true, consent_version: "2026-12-12", locale: "uz", pinfl: "12345678901234", is_resident: true, birth_date: "1990-01-01", redirect_uri: "https://tezkorhimoya.uz/uz/identity/myid" });
    expect(calls[1].url).not.toContain("one-time-code");
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ state: "server-nonce", code: "one-time-code" });
    expect(String(calls[0].init?.body)).not.toContain("client_secret");
  });

  it("does not cache configuration and preserves DEV verification provenance", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify([{ verified: true, provider: "myid", status: "verified", environment: "dev", production_verified: false }]), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetcher);
    await getMyIdConfig();
    expect(fetcher.mock.calls[0]).toBeDefined();
    expect(await getIdentity()).toMatchObject({ verified: true, environment: "dev", productionVerified: false });
    expect(isProductionIdentityVerified(await getIdentity())).toBe(false);
    expect(isProductionIdentityVerified({ verified: true, provider: "myid", status: "verified", environment: "production", productionVerified: true })).toBe(true);
  });
});

describe("the web check's own settings (guide 2026-12-26 §2)", () => {
  const HERE = "https://www.tezkorhimoya.uz";
  it("starts only on the site MyID returns to", () => {
    expect(myIdRedirect(`${HERE}/uz/identity/myid`, HERE)?.elsewhere).toBe(false);
    expect(myIdRedirect(`${HERE}/uz/identity/myid`, "https://tezkorhimoya.uz")?.elsewhere).toBe(true);
    for (const bad of ["", "http://www.tezkorhimoya.uz/uz/identity/myid", `${HERE}/uz/other`, `${HERE}/uz/identity/myid?x=1`]) expect(myIdRedirect(bad, "https://a.uz")).toBeNull();
  });
  it("reads the web environment before the shared one", () => {
    const c = { enabled: false, environment: "dev", web_enabled: true, mobile_enabled: true, consent_version: "1", redirect_uri: "" } as const;
    expect(myIdWebEnvironment({ ...c, web_environment: "production" })).toBe("production");
    expect(myIdWebEnvironment(c)).toBe("dev");
  });
  it("tells a stale consent and a wrong return address from wrong fields", () => {
    const at = (status: number, code: string) => myIdErrorKey(new ApiError(status, code, undefined, { code, data: { detail: { code } } } as never));
    expect(at(422, "myid_consent_required")).toBe("consent");
    expect(at(422, "myid_redirect_uri_not_allowed")).toBe("notConfigured");
    expect(at(422, "myid_identity_fields_invalid")).toBe("invalid");
    expect(at(409, "myid_environment_changed")).toBe("expired");
  });
});
