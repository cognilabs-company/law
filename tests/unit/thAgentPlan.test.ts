import { describe, expect, it } from "vitest";
import { addDays, approvalRefs, conflictCount, dayOffset, groupWatch, inQuiet, nextDelivery, offeredChannels, oneOffs, failedWhy, outcomeOf, pausedUntil, plannerChange, slotOn, strategySteps, tk, tkToday, watchGroup, watchTarget } from "@/components/thAgent/plan";
import { clientView, isWatchEvent, type Interview } from "@/components/thAgent/interview";
import { errText, type Schedule } from "@/components/thAgent/model";
import { ApiError } from "@/lib/http";
import { notifLink } from "@/lib/notifications";

// TH AI Agent web planner (contract 2026-12-22). 23:30 in Tashkent on the
// 22nd: a browser west of it is still on another clock, or another day.
const NOW = Date.parse("2026-12-22T18:30:00Z");

describe("Tashkent time", () => {
  it("reads the day and the clock in Tashkent whatever zone the stamp has", () => {
    expect(tkToday(NOW)).toBe("2026-12-22");
    expect(tkToday(NOW + 31 * 60_000)).toBe("2026-12-23");
    expect(tk("2026-12-22T20:15:00Z")).toMatchObject({ day: "2026-12-23", hm: "01:15" });
    expect(tk("2026-12-23T15:00:00+05:00")).toMatchObject({ day: "2026-12-23", hm: "15:00" });
    // No zone: the server's own Tashkent clock.
    expect(tk("2026-12-23T15:00:00")).toMatchObject({ day: "2026-12-23", hm: "15:00" });
  });
  it("keeps a date without a time a date", () => {
    expect(tk("2026-12-25")).toMatchObject({ day: "2026-12-25", hm: "" });
    expect(tk("soon")).toBeNull();
    expect(tk(null)).toBeNull();
  });
  it("counts day offsets across a month", () => {
    expect(dayOffset("2026-12-23", NOW)).toBe(1);
    expect(dayOffset(addDays("2026-12-22", 30), NOW)).toBe(30);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("watch list", () => {
  it("routes each kind to its own record, never every id as an order", () => {
    expect(watchTarget({ kind: "overlap", id: "ev", order_id: "o", at: "2026-12-23T10:00:00+05:00" })).toEqual({ type: "event", id: "ev", order: "o", at: "2026-12-23T10:00:00+05:00" });
    expect(watchTarget({ kind: "late_task", id: "t" })).toEqual({ type: "task", id: "t", order: "" });
    expect(watchTarget({ kind: "legal_deadline", id: "d", order_id: "o" })).toEqual({ type: "deadline", id: "d", order: "o" });
    expect(watchTarget({ kind: "legal_deadline", id: "d" })).toBeNull();
    expect(watchTarget({ kind: "review", id: "o" })).toEqual({ type: "order", order: "o", tab: "approvals" });
    expect(watchTarget({ kind: "idle", id: "x", order_id: "o" })).toEqual({ type: "order", order: "o", tab: "case" });
    expect(watchTarget({ kind: "brand_new", id: "z" })).toBeNull();
  });
  it("never calls an idle case late, however old it is", () => {
    expect(watchGroup({ kind: "idle", id: "o", at: "2026-12-01T00:00:00Z" }, NOW)).toBe("check");
  });
  it("groups by urgency, then by local time", () => {
    const groups = groupWatch(
      [
        { kind: "idle", id: "a" },
        { kind: "order_due", id: "b", at: "2026-12-25" },
        { kind: "legal_deadline", id: "c", at: "2026-12-22" },
        { kind: "late_task", id: "d", at: "2026-12-20T10:00:00+05:00" },
        { kind: "requested", id: "e" },
        { kind: "overlap", id: "f", at: "2026-12-22T23:45:00+05:00" },
        // 19:10 UTC is already the next day in Tashkent.
        { kind: "overlap", id: "g", at: "2026-12-22T19:10:00Z" },
      ],
      NOW,
    );
    expect(groups.map((g) => [g.group, g.items.map((i) => i.id)])).toEqual([["now", ["d", "c"]], ["waiting", ["e"]], ["today", ["f"]], ["later", ["g", "b"]], ["check", ["a"]]]);
  });
  it("counts affected events", () => {
    expect(conflictCount({ conflicts: 2 })).toBe(2);
    expect(conflictCount({ events: [{ id: "1", title: "", start: "", conflict: true }, { id: "2", title: "", start: "" }] })).toBe(1);
  });
});

describe("agent.planner.change", () => {
  it("reads an appointment with its conflict and suggestion", () => {
    expect(plannerChange({ payload: { event: { title: "Uchrashuv", start: "2026-12-23T10:00:00+05:00", duration_minutes: 45, order_id: "o" }, conflicts: [{ title: "Sud" }], suggested_at: "2026-12-23T11:00:00+05:00" } })).toMatchObject({ type: "event", minutes: 45, order: "o", conflict: true, clashes: ["Sud"], suggestion: "2026-12-23T11:00:00+05:00" });
    expect(plannerChange({ payload: { start: "2026-12-23T10:00:00+05:00", end: "2026-12-23T11:00:00+05:00", conflicts: [] } })).toMatchObject({ type: "event", minutes: 60, conflict: false });
  });
  it("names the exact global switch in either shape", () => {
    expect(plannerChange({ payload: { permission: "auto_memory", enabled: true } })).toEqual({ type: "permission", switches: [{ key: "auto_memory", on: true }] });
    expect(plannerChange({ payload: { permissions: { voice_approvals: false, secret: true } } })).toEqual({ type: "permission", switches: [{ key: "voice_approvals", on: false }] });
  });
  it("reads a one-off report and leaves the unknown as it came", () => {
    expect(plannerChange({ payload: { override: { date: "2026-12-23", slot: "morning", channels: ["push"], time: "09:00" } } })).toEqual({ type: "report", date: "2026-12-23", slot: "morning", channels: ["push"], time: "09:00", reset: false });
    expect(plannerChange({ payload: { hello: 1 } })).toEqual({ type: "other", data: { hello: 1 } });
  });
  it("calls only executed applied", () => {
    expect(outcomeOf({ status: "executed" })).toBe("applied");
    expect(outcomeOf({ status: "approved" })).toBe("running");
    expect(outcomeOf({ status: "approved", execution_state: "running" })).toBe("running");
    // The server leaves "approved" on a change it could not carry out.
    const busy = { status: "approved", execution_state: "failed", result: { error: "calendar_busy" } };
    expect(outcomeOf(busy)).toBe("failed");
    expect(failedWhy(busy)).toBe("calendar_busy");
    expect(failedWhy({ ...busy, result: { error: "execution_error" } })).toBe("");
    expect(outcomeOf({ status: "ok" })).toBe("unknown");
    expect(outcomeOf(undefined)).toBe("unknown");
  });
  it("takes approvals as objects or bare ids", () => {
    expect(approvalRefs([{ id: "a", action_type: "agent.planner.change" }, "b", { approval_id: "c" }, {}])).toEqual([{ id: "a", type: "agent.planner.change" }, { id: "b", type: "" }, { id: "c", type: "" }]);
    expect(approvalRefs(undefined)).toEqual([]);
  });
});

describe("reports", () => {
  const s: Schedule = {
    work_start: "09:00", work_end: "18:00", work_days: [1, 2, 3, 4, 5], quiet_start: "22:00", quiet_end: "07:00", calls_enabled: false, phone_consent: false,
    briefing_opt_in: true, briefing_time: "08:30", briefing_channels: ["in_app"], evening_opt_in: false, evening_time: "19:00", evening_channels: ["in_app"],
  };
  it("shows the regular delivery, and the one-off instead of it", () => {
    expect(nextDelivery(s, NOW)).toEqual({ date: "2026-12-23", slot: "morning", channels: ["in_app"], time: "08:30", once: false, quiet: false });
    const once = { ...s, overrides: { "2026-12-23:morning": ["telegram"] }, override_times: { "2026-12-23:morning": "09:00" } };
    expect(nextDelivery(once, NOW)).toMatchObject({ channels: ["telegram"], time: "09:00", once: true });
    // The day after is the regular one again.
    expect(slotOn(once, "2026-12-24", "morning")).toEqual({ channels: ["in_app"], time: "08:30", once: false });
  });
  it("skips a day whose one-off has no channels, and the weekend", () => {
    expect(nextDelivery({ ...s, overrides: { "2026-12-23:morning": [] } }, NOW)?.date).toBe("2026-12-24");
    expect(nextDelivery({ ...s, work_days: [1] }, NOW)?.date).toBe("2026-12-28");
    expect(nextDelivery({ ...s, briefing_opt_in: false }, NOW)).toBeNull();
  });
  it("lists only one-offs still ahead", () => {
    expect(oneOffs({ ...s, overrides: { "2026-12-20:morning": ["push"], "2026-12-24:evening": ["push"], bad: ["x"] }, override_times: { "2026-12-23:morning": "10:00" } }, NOW)).toEqual([
      { date: "2026-12-23", slot: "morning", channels: ["in_app"], time: "10:00" },
      { date: "2026-12-24", slot: "evening", channels: ["push"], time: "19:00" },
    ]);
  });
  it("knows quiet hours over midnight", () => {
    expect(inQuiet("23:10", "22:00", "07:00")).toBe(true);
    expect(inQuiet("06:59", "22:00", "07:00")).toBe(true);
    expect(inQuiet("07:00", "22:00", "07:00")).toBe(false);
    expect(inQuiet("13:00", "12:00", "14:00")).toBe(true);
  });
});

describe("privacy", () => {
  const full = { order_id: "o", state: "active", revision: 1, question: "q", strategy: ["s"], draft: "d", summary: "x", kind: "legal", room_id: "r", client_question: "c" } as Interview;
  it("drops every professional field from what the client's page holds", () => {
    expect(clientView(full)).toEqual({ order_id: "o", state: "active", revision: 1, question: "q" });
    expect(full.draft).toBe("d");
  });
  it("flattens strategy without ids or secrets", () => {
    expect(strategySteps("1. Birinchi\n- Ikkinchi\n\n")).toEqual(["Birinchi", "Ikkinchi"]);
    expect(strategySteps({ id: "7", steps: [{ title: "A" }, "B"], access_token: "zzz" })).toEqual(["A", "B"]);
    expect(strategySteps(null)).toEqual([]);
  });
  it("opens the overview from agent.watch, for professionals only", () => {
    expect(isWatchEvent({ event: "notification.new", data: { type: "agent.watch" } })).toBe(true);
    expect(isWatchEvent({ event: "agent.interview.ring" })).toBe(false);
    expect(notifLink("agent.watch", "system", {}, "advocate")).toBe("/portal/advocate/agent");
    expect(notifLink("agent.watch", "system", {}, "client")).toBe("");
  });
  it("states the server's waiting time on a 429", () => {
    const te = (k: string, v?: { s: number }) => k + (v ? `:${v.s}` : "");
    expect(errText(te, new ApiError(429, "slow", 12))).toBe("busyIn:12");
    expect(errText(te, new ApiError(429, "slow"))).toBe("busy");
    expect(errText(te, new ApiError(409, "x"))).toBe("stale");
  });
});

describe("report channels and paused calls", () => {
  const s = { briefing_channels: ["push"], evening_channels: ["push"], phone_consent: false, overrides: {} } as unknown as Schedule;
  it("offers a call only to an account that has it, and keeps one chosen earlier", () => {
    expect(offeredChannels(s, false)).toEqual(["in_app", "push", "telegram"]);
    expect(offeredChannels(s, true)).toEqual(["in_app", "push", "telegram", "in_app_call"]);
    expect(offeredChannels({ ...s, evening_channels: ["in_app_call"] }, false)).toContain("in_app_call");
    expect(offeredChannels({ ...s, phone_consent: true }, false)).toContain("phone");
    expect(offeredChannels({ ...s, overrides: { "2026-12-23:morning": ["phone"] } }, false)).toContain("phone");
  });
  it("says calls are paused only until the time has passed", () => {
    expect(pausedUntil({ calls_paused_until: "2026-12-22T19:00:00+00:00" }, NOW)).toBe("2026-12-22T19:00:00+00:00");
    expect(pausedUntil({ calls_paused_until: "2026-12-22T18:00:00+00:00" }, NOW)).toBe("");
    expect(pausedUntil({ calls_paused_until: "" }, NOW)).toBe("");
    expect(pausedUntil({}, NOW)).toBe("");
  });
});
