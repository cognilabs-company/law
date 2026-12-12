import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http";
import { isMyIdTerminal, isMyIdTest, myIdCooldown, myIdErrorKey } from "@/lib/myid";
import { myIdProofCanonical, myIdProxyProof } from "@/lib/myidProxyProof";
import { getIdentity, isIdentityPending, isProductionIdentityVerified } from "@/lib/services/backend";

// The 2026-12-12 MyID DEV guide: §8 error table, §3 DEV vs production, §6 proxy proof.
const err = (status: number, code?: string, extra: Record<string, unknown> = {}, retryAfter?: number) => new ApiError(status, code, retryAfter, { code, data: extra });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MyID error table (§8)", () => {
  it("maps each backend answer to its own safe message", () => {
    expect(myIdErrorKey(err(401))).toBe("auth");
    expect(myIdErrorKey(err(403, "myid_state_mismatch"))).toBe("mismatch");
    expect(myIdErrorKey(err(403, "myid_code_session_mismatch"))).toBe("mismatch");
    expect(myIdErrorKey(err(404, "myid_session_not_found"))).toBe("notFound");
    expect(myIdErrorKey(err(409, "myid_session_already_active"))).toBe("active");
    expect(myIdErrorKey(err(409, "myid_result_not_ready"))).toBe("notReady");
    expect(myIdErrorKey(err(409, "myid_identity_linked_to_other_account"))).toBe("identityConflict");
    expect(myIdErrorKey(err(410, "myid_session_expired"))).toBe("expired");
    expect(myIdErrorKey(err(422))).toBe("invalid");
    expect(myIdErrorKey(err(429))).toBe("rateLimited");
    expect(myIdErrorKey(err(502, "myid_provider_rejected"))).toBe("provider");
    expect(myIdErrorKey(err(502, undefined, { error: "backend_unreachable" }))).toBe("network");
    expect(myIdErrorKey(err(503, "myid_not_configured"))).toBe("notConfigured");
    expect(myIdErrorKey(err(503, "myid_trusted_client_ip_required"))).toBe("proxy");
    expect(myIdErrorKey(err(503, "myid_exchange_review_required"))).toBe("review");
    expect(myIdErrorKey(new TypeError("fetch failed"))).toBe("network");
  });

  it("respects Retry-After and bounds the cooldown otherwise", () => {
    expect(myIdCooldown(err(429, undefined, {}, 90))).toBe(90);
    expect(myIdCooldown(err(429))).toBe(30);
    expect(myIdCooldown(err(429, undefined, {}, 999999))).toBe(3600);
  });

  it("knows the final states", () => {
    for (const s of ["verified", "failed", "cancelled", "expired", "review_required"]) expect(isMyIdTerminal(s)).toBe(true);
    for (const s of ["creating", "pending", "processing", "", undefined]) expect(isMyIdTerminal(s)).toBe(false);
  });
});

describe("DEV is never production (§3)", () => {
  it("labels any non-production environment as a test", () => {
    expect(isMyIdTest("dev")).toBe(true);
    expect(isMyIdTest("production")).toBe(false);
    expect(isMyIdTest(undefined)).toBe(false);
    expect(isProductionIdentityVerified({ verified: true, provider: "myid", status: "verified", environment: "dev", productionVerified: false })).toBe(false);
  });

  it("prefers a production verification over a newer DEV test row", async () => {
    const rows = [
      { provider: "myid", environment: "dev", status: "verified", verified: true, production_verified: false, full_name: "DEV" },
      { provider: "oneid", status: "verified", verified: true, full_name: "PROD" },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rows), { headers: { "content-type": "application/json" } })));
    const id = await getIdentity();
    expect(id.fullName).toBe("PROD");
    expect(isProductionIdentityVerified(id)).toBe(true);
  });

  it("reads a list whose latest rows are failed or pending without calling it verified", async () => {
    const rows = [
      { provider: "myid", environment: "dev", status: "failed", verified: false, production_verified: false },
      { provider: "myid", environment: "dev", status: "creating", verified: false, production_verified: false },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rows), { headers: { "content-type": "application/json" } })));
    const id = await getIdentity();
    expect(id.verified).toBe(false);
    expect(isIdentityPending(id)).toBe(true);
  });
});

describe("trusted client-IP proof (§6)", () => {
  const key = "k".repeat(32);
  const body = new TextEncoder().encode('{"platform":"web"}');

  it("signs the six newline-separated values with no trailing newline", () => {
    const proof = myIdProxyProof({ key, clientIp: "203.0.113.7", authorization: "Bearer abc", body, now: 1_765_000_000_000 })!;
    const sha = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
    const canonical = ["1765000000", "POST", "/identity/sessions", "203.0.113.7", sha("Bearer abc"), sha(body)].join("\n");
    expect(myIdProofCanonical("1765000000", "203.0.113.7", "Bearer abc", body)).toBe(canonical);
    expect(canonical.endsWith("\n")).toBe(false);
    expect(proof).toEqual({
      "x-myid-client-ip": "203.0.113.7",
      "x-myid-ip-timestamp": "1765000000",
      "x-myid-ip-signature": createHmac("sha256", key).update(canonical).digest("hex"),
    });
  });

  it("adds nothing without a real key or a trusted IP (the backend then fails closed)", () => {
    expect(myIdProxyProof({ key: "short", clientIp: "203.0.113.7", authorization: "Bearer abc", body })).toBeNull();
    expect(myIdProxyProof({ key, clientIp: "", authorization: "Bearer abc", body })).toBeNull();
    expect(myIdProxyProof({ key, clientIp: "203.0.113.7, 10.0.0.1", authorization: "Bearer abc", body })).toBeNull();
  });
});
