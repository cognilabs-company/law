import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, http, isAccountClosed, isStepUpRequired, setAccountClosedHandler, setStepUpHandler, toApiError } from "@/lib/http";
import { acceptOrgInvitation, createUrgentRequest, declineOrgInvitation, listMyOrgInvitations } from "@/lib/services/backend";
import { normStepUpChallenge, stepUpFailureOf, verifyStepUp } from "@/lib/services/stepUp";
import {
  directionErrorOf,
  isCompletePath,
  nodesAlong,
  normDirectionPath,
  normDirectionTree,
  rootsFor,
} from "@/lib/services/urgentDirections";
import { pathGap } from "@/components/portal/UrgentDirectionPicker";
import { createGroupOpinionRequest, type GroupQuote } from "@/lib/services/secondOpinion";

// Web handoff 2026-12-06 (§17.2): urgent direction tree, 2FA step-up and
// organization invitations.

type Call = { url: string; init?: RequestInit };
function serve(...answers: { status?: number; body?: unknown }[]): Call[] {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const a = answers[Math.min(i++, answers.length - 1)];
      const status = a.status ?? 200;
      return new Response(a.body === undefined || status === 204 ? null : JSON.stringify(a.body), { status, headers: { "content-type": "application/json" } });
    }),
  );
  return calls;
}
afterEach(() => {
  vi.unstubAllGlobals();
  setStepUpHandler(null);
});
const apiErr = (status: number, body: unknown) => toApiError(new Response(JSON.stringify(body), { status }));
const headerOf = (c: Call, name: string) => new Headers(c.init?.headers as HeadersInit).get(name);

const TREE = normDirectionTree({
  version: "3",
  unknown_key: "bilmayman",
  max_depth: 5,
  required: true,
  nodes: [
    { key: "jinoiy", title: "Jinoiy", children: [{ key: "ushlangan", title: "Ushlangan" }, { key: "tergov", title: "Tergov" }] },
    { key: "ytx", title: "YTX", children: [{ key: "jarohat", title: "Jarohat", children: [{ key: "ogir", title: "Og'ir" }] }, { key: "moddiy", title: "Moddiy zarar" }] },
    { key: "bilmayman", title: "Bilmayman" },
    { title: "kalitsiz" },
  ],
});

describe("urgent direction tree", () => {
  it("normalizes the tree and drops nodes without a key", () => {
    expect(TREE.version).toBe("3");
    expect(TREE.nodes.map((n) => n.key)).toEqual(["jinoiy", "ytx", "bilmayman"]);
    expect(TREE.nodes[0].children[1]).toEqual({ key: "tergov", title: "Tergov", children: [] });
    expect(normDirectionTree({}).unknownKey).toBe("bilmayman");
  });
  it("a path is complete only when it ends on a leaf", () => {
    expect(isCompletePath(TREE.nodes, ["jinoiy"])).toBe(false);
    expect(isCompletePath(TREE.nodes, ["jinoiy", "tergov"])).toBe(true);
    expect(isCompletePath(TREE.nodes, ["bilmayman"])).toBe(true);
    expect(isCompletePath(TREE.nodes, ["jinoiy", "yoq"])).toBe(false);
    expect(nodesAlong(TREE.nodes, ["ytx", "jarohat", "ogir"]).map((n) => n.key)).toEqual(["ytx", "jarohat", "ogir"]);
  });
  it("tells why a pick cannot be sent", () => {
    expect(pathGap(TREE.nodes, [])).toBe("empty");
    expect(pathGap(TREE.nodes, ["ytx", "jarohat"])).toBe("partial");
    expect(pathGap(TREE.nodes, ["ytx", "moddiy"])).toBe("");
  });
  it("road accidents pick under YTX and send the ytx prefix", () => {
    const s = rootsFor(TREE, true);
    expect(s.prefix).toEqual(["ytx"]);
    expect(s.roots.map((n) => n.key)).toEqual(["jarohat", "moddiy"]);
    expect(rootsFor(TREE, false).prefix).toEqual([]);
    expect(rootsFor(normDirectionTree({ nodes: [{ key: "jinoiy" }] }), true).roots).toEqual([]);
  });
  it("reads the three 422 refusals and nothing else", async () => {
    expect(directionErrorOf(await apiErr(422, { detail: { code: "direction_incomplete", message: "Yo'nalishni oxirigacha tanlang" } }))).toBe("direction_incomplete");
    expect(directionErrorOf(await apiErr(422, { detail: "direction_invalid" }))).toBe("direction_invalid");
    expect(directionErrorOf(await apiErr(422, { detail: { code: "other" } }))).toBe("");
    expect(directionErrorOf(await apiErr(400, { detail: { code: "direction_required" } }))).toBe("");
  });
  it("reads a saved direction_path of objects or strings", () => {
    expect(normDirectionPath([{ key: "jinoiy", title: "Jinoiy" }, "tergov", {}])).toEqual([
      { key: "jinoiy", title: "Jinoiy" },
      { key: "tergov", title: "" },
    ]);
  });
  it("sends direction_path with the urgent request", async () => {
    const calls = serve({ body: { id: "r1", status: "pending", direction_path: [{ key: "ytx", title: "YTX" }, { key: "moddiy", title: "Moddiy zarar" }] } });
    const r = await createUrgentRequest({ serviceKind: "traffic_accident", channel: "audio", need: "Avariya", directionPath: ["ytx", "moddiy"] });
    const body = JSON.parse(String(calls[0].init?.body));
    expect(calls[0].url).toMatch(/\/urgent-advokat\/requests$/);
    expect(body.direction_path).toEqual(["ytx", "moddiy"]);
    expect(r.request.directionPath.map((s) => s.key)).toEqual(["ytx", "moddiy"]);
    expect(r.request.directions).toEqual(["YTX", "Moddiy zarar"]);
  });
  it("leaves direction_path out when nothing was picked", async () => {
    const calls = serve({ body: { id: "r2" } });
    await createUrgentRequest({ serviceKind: "consult", channel: "chat", need: "Savol" });
    expect(JSON.parse(String(calls[0].init?.body))).not.toHaveProperty("direction_path");
  });
});

const STEP_UP_428 = { status: 428, body: { detail: { code: "step_up_required", max_age_seconds: 900 } } };

describe("2FA step-up", () => {
  it("normalizes the challenge", () => {
    expect(normStepUpChallenge({ verification_id: "v1", phone: "+99890***12", delivery_method: "SMS", expires_at: "2026-12-06T10:00:00Z" })).toEqual({
      verificationId: "v1",
      phone: "+99890***12",
      method: "sms",
      expiresAt: "2026-12-06T10:00:00Z",
    });
  });
  it("verify returns the fresh token", async () => {
    const calls = serve({ body: { access_token: "fresh", step_up_valid_for_seconds: 900 } });
    expect(await verifyStepUp("v1", "123456")).toEqual({ token: "fresh", validForSec: 900 });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ verification_id: "v1", code: "123456" });
  });
  it("names the failures", async () => {
    expect(stepUpFailureOf(new ApiError(429, "rate"))).toBe("rate");
    expect(stepUpFailureOf(await apiErr(400, { detail: { code: "step_up_expired" } }))).toBe("expired");
    expect(stepUpFailureOf(await apiErr(400, { detail: { code: "step_up_code_invalid" } }))).toBe("code");
    expect(stepUpFailureOf(new ApiError(500, "x"))).toBe("other");
    expect(stepUpFailureOf(new Error("x"))).toBe("other");
  });
  it("asks once and replays the request once with the new token", async () => {
    const calls = serve(STEP_UP_428, { body: { ok: true } });
    const handler = vi.fn(async () => "fresh-token");
    setStepUpHandler(handler);
    expect(await http("/auth/2fa", { method: "DELETE" })).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    expect(headerOf(calls[1], "Authorization")).toBe("Bearer fresh-token");
  });
  it("a second 428 is the error, not another prompt", async () => {
    const calls = serve(STEP_UP_428, STEP_UP_428);
    const handler = vi.fn(async () => "fresh-token");
    setStepUpHandler(handler);
    const e = await http("/auth/2fa", { method: "DELETE" }).catch((x) => x);
    expect(isStepUpRequired(e)).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });
  it("cancelling gives the request its 428 back", async () => {
    const calls = serve(STEP_UP_428);
    setStepUpHandler(async () => null);
    const e = await http("/payouts/x", { method: "POST" }).catch((x) => x);
    expect(isStepUpRequired(e)).toBe(true);
    expect(calls).toHaveLength(1);
  });
  it("concurrent 428s share one prompt", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n++;
        return n <= 2 ? new Response(JSON.stringify(STEP_UP_428.body), { status: 428 }) : new Response(JSON.stringify({ ok: n }), { status: 200 });
      }),
    );
    let release: (t: string) => void = () => {};
    const handler = vi.fn(() => new Promise<string | null>((r) => (release = r)));
    setStepUpHandler(handler);
    const a = http("/a", { method: "POST" });
    const b = http("/b", { method: "POST" });
    await vi.waitFor(() => expect(handler).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    release("t");
    await Promise.all([a, b]);
    expect(handler).toHaveBeenCalledTimes(1);
  });
  it("never steps up on the step-up endpoints or on another 428", async () => {
    const handler = vi.fn(async () => "t");
    setStepUpHandler(handler);
    serve(STEP_UP_428);
    await http("/auth/step-up/verify", { method: "POST" }).catch(() => null);
    serve({ status: 428, body: { detail: { code: "precondition" } } });
    await http("/x", { method: "POST" }).catch(() => null);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("organization invitations", () => {
  it("lists only the waiting invitations, with the organization name", async () => {
    const calls = serve({
      body: {
        items: [
          { id: "m1", user_id: "u-adv", organization_id: "o1", organization: { name: "Adolat" }, status: "invited", title: "Advokat", created_at: "2026-12-05T09:00:00Z" },
          { id: "m2", user_id: "u-adv", organization_id: "o2", organization_name: "Eski", status: "active" },
        ],
      },
    });
    const rows = await listMyOrgInvitations();
    expect(calls[0].url).toMatch(/\/organizations\/invitations\/mine$/);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "m1", userId: "u-adv", organizationId: "o1", organizationName: "Adolat", title: "Advokat", status: "invited" });
  });
  it("accepts and declines on the member path", async () => {
    const calls = serve({ body: { id: "m1", status: "active" } });
    await acceptOrgInvitation("o 1", "u-adv");
    await declineOrgInvitation("o1", "u-adv");
    expect(calls.map((c) => [c.init?.method, c.url.replace(/^.*\/organizations/, "")])).toEqual([
      ["POST", "/o%201/members/u-adv/accept"],
      ["POST", "/o1/members/u-adv/decline"],
    ]);
  });
});

describe("closed account (§14.6)", () => {
  it("names the final state and tells the auth layer", async () => {
    const seen = vi.fn();
    setAccountClosedHandler(seen);
    const e = await apiErr(403, { detail: "Account status: closed_retained" });
    expect(isAccountClosed(e)).toBe(true);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(isAccountClosed(await apiErr(403, { detail: "Ruxsat yo'q" }))).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    setAccountClosedHandler(null);
  });
});

describe("group second opinion and direction_path", () => {
  const quote = { requestUrl: "/urgent-advokat/requests", requestPayload: { service_kind: "group_second_opinion", channel: "chat", lawyer_count: 3, directions: ["Mehnat"] } } as unknown as GroupQuote;
  it("is resent once as 'Bilmayman' when the server asks for a direction", async () => {
    const calls = serve({ status: 422, body: { detail: { code: "direction_required", message: "Yo'nalishni tanlang" } } }, { body: { id: "ur-9", status: "pending" } });
    const r = await createGroupOpinionRequest(quote, "o1", "s1", "Ikkinchi fikr kerak");
    expect(r.id).toBe("ur-9");
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[0].init?.body))).not.toHaveProperty("direction_path");
    expect(JSON.parse(String(calls[1].init?.body)).direction_path).toEqual(["bilmayman"]);
  });
  it("any other refusal is not retried", async () => {
    const calls = serve({ status: 422, body: { detail: { code: "direction_invalid" } } });
    await expect(createGroupOpinionRequest(quote, "o1", "s1", "x")).rejects.toBeTruthy();
    expect(calls).toHaveLength(1);
  });
});
