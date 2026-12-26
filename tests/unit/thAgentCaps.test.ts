import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import { capOf } from "@/lib/thAgentCaps";

const err = (status: number, code = "") => new ApiError(status, "x", undefined, code ? { code } : undefined);
describe("capOf", () => {
  it("knows an account outside the pilot", () => {
    expect(capOf(err(404, "agent_not_in_pilot"))).toBe(false);
    expect(capOf(err(403, "agent_lawyer_required"))).toBe(false);
  });
  it("gives no answer when the agent is off for everyone or the server is down", () => {
    expect(capOf(err(404, "agent_orchestrator_disabled"))).toBeNull();
    expect(capOf(err(409, "agent_core_required"))).toBeNull();
    expect(capOf(err(503))).toBeNull();
    expect(capOf(new TypeError("fetch"))).toBeNull();
  });
});
