import { expect, it } from "vitest";
import { inboxOf, inForce } from "@/lib/services/workspaceInbox";

it("reads threads, policies and channels; an unknown sender is the assistant", () => {
  const d = inboxOf({
    threads: [{ id: "t", channel: "mobile", title: "9d2f4c1e", status: "paused", paused_until: null, messages: [{ sender: "assistant", text: "Salom", at: "x" }, { sender: "client", text: "?" }] }],
    policies: [{ id: "p3", channel: "web", text: "c", status: "pending" }, { id: "p2", channel: "web", text: "b", status: "approved" }, { id: "p1", channel: "web", text: "a", status: "approved" }],
    channels: [{ channel: "web", connected: true }, { channel: "telegram", connected: false }],
  });
  expect(d.threads[0]).toMatchObject({ paused: true, until: "", channel: "mobile" });
  expect(d.threads[0].messages.map((m) => m.from)).toEqual(["ai", "client"]);
  expect(JSON.stringify(d.threads)).not.toContain("9d2f4c1e");
  expect(inForce(d.policies, "web")?.id).toBe("p2");
  expect(inForce(d.policies, "mobile")).toBeNull();
  expect(inboxOf(null)).toEqual({ threads: [], policies: [], channels: [] });
});
