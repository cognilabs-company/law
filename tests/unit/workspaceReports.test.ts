import { describe, expect, it } from "vitest";
import { PLAIN, arrange, arrangementOf, before, changeOf, overviewOf, rangeOf, reportParams, toneOf } from "@/lib/services/workspaceReports";
import { wsText, wsUnit } from "@/lib/workspaceText";

const q = { from: "2026-12-01", to: "2026-12-26", prevFrom: "2026-11-01", prevTo: "2026-11-26", region: "tashkent", platform: "web", source: "", role: "" };
describe("periods", () => {
  it("puts this week and this month against the same days before", () => {
    // 2026-12-26 is a Saturday.
    expect(rangeOf("week", "2026-12-26")).toEqual({ from: "2026-12-21", to: "2026-12-26", prevFrom: "2026-12-14", prevTo: "2026-12-19" });
    expect(rangeOf("month", "2026-12-26")).toEqual({ from: "2026-12-01", to: "2026-12-26", prevFrom: "2026-11-01", prevTo: "2026-11-26" });
    // February has no 31st.
    expect(rangeOf("month", "2027-03-31")).toMatchObject({ prevFrom: "2027-02-01", prevTo: "2027-02-28" });
  });
  it("puts other periods against the equal stretch right before", () => {
    expect(rangeOf("today", "2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-01-01", prevFrom: "2026-12-31", prevTo: "2026-12-31" });
    expect(rangeOf("d7", "2026-12-26")).toEqual({ from: "2026-12-20", to: "2026-12-26", prevFrom: "2026-12-13", prevTo: "2026-12-19" });
    expect(before("2026-12-10", "2026-12-12")).toEqual({ prevFrom: "2026-12-07", prevTo: "2026-12-09" });
  });
});
describe("figures", () => {
  it("keeps a missing value missing, never zero", () => {
    const o = overviewOf({ metrics: [{ key: "installs", label: "x", section: "s", unit: "ta", value: null, previous: 0, rows: [] }] });
    expect(o.metrics[0]).toMatchObject({ value: null, previous: 0 });
    expect(changeOf(o.metrics[0])).toBeNull();
  });
  it("never divides by zero and counts a share in points", () => {
    expect(changeOf({ value: 5, previous: 0, unit: "ta" })).toEqual({ diff: 5, pct: null });
    expect(changeOf({ value: 15, previous: 12, unit: "%" })).toEqual({ diff: 3, pct: null });
    expect(changeOf({ value: 15, previous: 12, unit: "ta" })).toEqual({ diff: 3, pct: 25 });
  });
  it("knows which way is good", () => {
    expect(toneOf("orders", 3)).toBe("good");
    expect(toneOf("cancellations", -3)).toBe("good");
    expect(toneOf("refunds", 3)).toBe("bad");
    expect(toneOf("expenses", 3)).toBe("flat");
    expect(toneOf("orders", 0)).toBe("flat");
  });
  it("sends only the filters a department has", () => {
    expect(new URLSearchParams(reportParams("admin", q)).get("platform")).toBe("web");
    expect(new URLSearchParams(reportParams("crm", q)).get("platform")).toBeNull();
    expect(new URLSearchParams(reportParams("hrm", q)).get("region")).toBeNull();
    expect(reportParams("hrm", q)).toBe("space=hrm&date_from=2026-12-01&date_to=2026-12-26&compare_from=2026-11-01&compare_to=2026-11-26");
  });
  it("puts new cards after the arranged ones", () => {
    const m = (key: string) => ({ key, label: key, section: "s", unit: "ta", value: 1, previous: 1, rows: [] });
    expect(arrange([m("a"), m("b"), m("c")], { ...PLAIN, order: ["c", "a"] }).map((x) => x.key)).toEqual(["c", "a", "b"]);
  });
  it("reads only the colours and backdrops it knows from a saved view", () => {
    expect(arrangementOf({ hidden: ["a"], tones: { a: "violet", b: "url(x)", c: 3 }, backdrop: "https://x/y.png" })).toEqual({ ...PLAIN, hidden: ["a"], tones: { a: "violet" } });
    expect(arrangementOf({ tones: "x", backdrop: "dots" })).toEqual({ ...PLAIN, backdrop: "dots" });
  });
});
describe("server words", () => {
  it("speaks the page's language, whatever apostrophe came", () => {
    expect(wsText("O‘sish", "ru")).toBe("Рост");
    expect(wsText("O'sish", "en")).toBe("Growth");
    expect(wsText("O‘sish", "uz")).toBe("O‘sish");
  });
  it("never shows a bare code", () => {
    expect(wsText("ai_platform_instructor", "uz")).toBe("AI yordamchi");
    expect(wsText("some_new_source", "uz")).toBe("Some new source");
    expect(wsText("Namangan", "en")).toBe("Namangan");
    expect(wsUnit("so‘m", "ru")).toBe("сум");
  });
});
