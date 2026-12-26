import { describe, expect, it } from "vitest";
import { nextShift } from "@/lib/services/dutyShift";

// 2026-12-28 is a Monday; Tashkent is five hours ahead of UTC.
const at = (iso: string) => new Date(`${iso}+05:00`);
const local = (iso: string | undefined) => (iso ? new Date(Date.parse(iso) + 5 * 3600_000).toISOString().slice(0, 16) : "");
const work = [{ days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" }];

describe("nextShift", () => {
  it("is later today when the shift has not started", () => {
    const n = nextShift(work, at("2026-12-28T07:30:00"));
    expect([local(n?.start), local(n?.end)]).toEqual(["2026-12-28T09:00", "2026-12-28T18:00"]);
  });
  it("skips the weekend after Friday's shift", () => {
    expect(local(nextShift(work, at("2027-01-01T18:00:00"))?.start)).toBe("2027-01-04T09:00");
  });
  it("takes the day from Tashkent, not from UTC", () => {
    // 01:00 on Monday in Tashkent is still Sunday in UTC.
    expect(local(nextShift(work, at("2026-12-28T01:00:00"))?.start)).toBe("2026-12-28T09:00");
  });
  it("ends an overnight shift on the next day", () => {
    const n = nextShift([{ days: [7], start: "22:00", end: "06:00" }], at("2026-12-28T07:00:00"));
    expect([local(n?.start), local(n?.end)]).toEqual(["2027-01-03T22:00", "2027-01-04T06:00"]);
  });
  it("comes round to the same weekday a week later", () => {
    expect(local(nextShift([{ days: [1], start: "09:00", end: "10:00" }], at("2026-12-28T10:00:00"))?.start)).toBe("2027-01-04T09:00");
  });
  it("joins shifts that touch", () => {
    const n = nextShift([{ days: [1], start: "09:00", end: "12:00" }, { days: [1], start: "12:00", end: "15:00" }], at("2026-12-28T08:00:00"));
    expect(local(n?.end)).toBe("2026-12-28T15:00");
  });
  it("says nothing for an empty or broken schedule", () => {
    expect(nextShift([], at("2026-12-28T08:00:00"))).toBeNull();
    expect(nextShift([{ days: [], start: "09:00", end: "18:00" }, { days: [1], start: "09:00", end: "09:00" }], at("2026-12-28T08:00:00"))).toBeNull();
  });
});
