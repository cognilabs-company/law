import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accessKey, can, canImportStores, REPORT_PERMS } from "@/lib/permissions";
import { needsPerson, repliesInInbox, sendOperatorReply } from "@/lib/services/support";

const who = (backendRole: string, ...permissions: string[]) => ({ id: "u-1", backendRole, permissions });

it("reports open by the backend's own codes", () => {
  const admin = who("admin", "workspace.admin");
  expect(can(admin, REPORT_PERMS.admin)).toBe(true);
  expect(can(admin, REPORT_PERMS.crm)).toBe(false);
  expect(can(who("ceo", "executive.analytics.view"), REPORT_PERMS.crm)).toBe(false);
  expect(can(who("call_center", "crm.analytics.self"), REPORT_PERMS.crm)).toBe(true);
  expect(can(who("marketing", "workspace.marketing"), REPORT_PERMS.admin)).toBe(false);
});

it("store totals: an administrator, or management that also manages roles", () => {
  expect(canImportStores(who("admin", "workspace.admin"))).toBe(true);
  expect(canImportStores(who("ceo", "executive.analytics.view"))).toBe(false);
  expect(canImportStores(who("ceo", "executive.analytics.view", "roles.manage"))).toBe(true);
  expect(canImportStores(who("marketing", "workspace.marketing"))).toBe(false);
});

it("another account, role or right is another access; the order is not", () => {
  const a = who("admin", "a", "b");
  expect(accessKey(a)).toBe(accessKey(who("admin", "b", "a")));
  expect(accessKey(a)).not.toBe(accessKey(who("admin", "a")));
  expect(accessKey(a)).not.toBe(accessKey({ ...a, id: "u-2" }));
  expect(accessKey(null)).toBe("");
});

it("an urgent case, or one passed on as a call for help, stays with a person", () => {
  expect(needsPerson({ priority: "urgent", handoffReason: "" })).toBe(true);
  expect(needsPerson({ priority: "normal", handoffReason: "sos" })).toBe(true);
  expect(needsPerson({ priority: "high", handoffReason: "operator_requested" })).toBe(false);
});

let sent: { path: string; body: unknown }[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ path: String(url).replace(/^.*\/api\/backend/, ""), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ id: "m-1", message: "Salom" }), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it("an answer goes through the CRM inbox for whoever works in it; a handed-over ticket is taken first", async () => {
  expect(repliesInInbox(who("call_center", "callcenter.access", "crm.analytics.self"))).toBe(true);
  expect(repliesInInbox(who("call_center_lawyer", "callcenter.access"))).toBe(false);
  const tk = { id: "t-1", status: "claimed", clientUserId: "c-1" };
  await sendOperatorReply(tk, " Salom ", true);
  expect(sent).toEqual([{ path: "/workspace/inbox/t-1", body: { action: "reply", text: "Salom" } }]);
  sent = [];
  await sendOperatorReply(tk, "Salom", true, ["f-1"]);
  await sendOperatorReply(tk, "Salom", false);
  expect(sent.map((s) => s.path)).toEqual(["/support/tickets/t-1/messages", "/support/tickets/t-1/messages"]);
  sent = [];
  await sendOperatorReply({ ...tk, status: "transferred" }, "Salom", true);
  expect(sent.map((s) => s.path)).toEqual(["/call-center/support/tickets/t-1/claim", "/workspace/inbox/t-1"]);
});
