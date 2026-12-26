import { describe, expect, it } from "vitest";
import { isNewServiceView } from "@/lib/useServiceViewed";

describe("service_viewed is counted once per opening", () => {
  it("the row, the preview and the order sheet of one service are one view", () => {
    const t = 1_800_000_000_000;
    expect(isNewServiceView("s1", t)).toBe(true);
    expect(isNewServiceView("s1", t + 5_000)).toBe(false);
    expect(isNewServiceView("s2", t + 6_000)).toBe(true);
    expect(isNewServiceView("s1", t + 7_000)).toBe(true);
    expect(isNewServiceView("s1", t + 7_000 + 60_000)).toBe(true);
  });
});
