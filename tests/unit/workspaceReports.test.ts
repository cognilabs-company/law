import { describe, expect, it } from "vitest";
import { BUILD, PLAIN, arrange, arrangementOf, before, buildOf, buildParams, built, changeOf, fitsLayout, hasShares, overviewOf, presetOf, rangeOf, reportParams, stagesOf, toneOf, type Metric } from "@/lib/services/workspaceReports";
import { METRICS, deliverable, joinHomes, placeOf, spaceHomes, unheeded } from "@/lib/workspaceMetrics";
import { wsText, wsUnit } from "@/lib/workspaceText";
import uz from "@/messages/uz.json";

const q = { from: "2026-12-01", to: "2026-12-26", prevFrom: "2026-11-01", prevTo: "2026-11-26", region: "tashkent", platform: "web", source: "", role: "", status: "completed", service: "svc-1" };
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
    expect(new URLSearchParams(reportParams("marketing", q)).get("status")).toBe("completed");
    expect(new URLSearchParams(reportParams("crm", q)).get("status")).toBeNull();
    expect(new URLSearchParams(reportParams("crm", q)).get("service_id")).toBe("svc-1");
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
const fig = (key: string, value: number | null, previous: number | null, rows: [string, number][] = [], unit = "ta"): Metric => ({ key, label: key, section: "s", unit, value, previous, rows: rows.map(([label, v]) => ({ label, value: v, previous: v })) });
describe("stages", () => {
  const rows = (n: (number | null)[]) => n.map((value, i) => ({ label: `${i + 1}. x`, value, previous: 0 }));
  it("marks where most people and where the largest share were lost", () => {
    const s = stagesOf(rows([400, 184, 120, 60, 12]));
    expect(s.map((x) => x.lost)).toEqual([0, 216, 64, 60, 48]);
    expect(s[1]).toMatchObject({ kept: 46, lostPct: 54, mostLost: true, worstShare: false });
    expect(s[4]).toMatchObject({ kept: 20, lostPct: 80, mostLost: false, worstShare: true });
    expect(s[4].ofFirst).toBe(3);
  });
  it("marks nothing where nobody was lost, and never divides by zero", () => {
    expect(stagesOf(rows([5, 5])).some((x) => x.mostLost || x.worstShare)).toBe(false);
    expect(stagesOf(rows([0, 0, 0])).map((x) => [x.ofFirst, x.kept, x.lostPct])).toEqual([[null, null, null], [null, null, null], [null, null, null]]);
    expect(stagesOf(rows([4, null, 1]))[1]).toMatchObject({ kept: null, lost: 0 });
  });
  it("shows shares only of parts that make up the whole", () => {
    expect(hasShares(fig("cancellations", 6, 6, [["a", 4], ["b", 2]]))).toBe(true);
    expect(hasShares(fig("x", 6, 6, [["a", 6], ["b", 2]]))).toBe(false);
    expect(hasShares(fig("entry_funnel", 6, 6, [["a", 4], ["b", 2]]))).toBe(false);
    expect(hasShares(fig("entry_conversion", 6, 6, [["a", 4], ["b", 2]], "%"))).toBe(false);
    expect(hasShares(fig("cancellations", 0, 6, [["a", 0], ["b", 0]]))).toBe(false);
  });
});
describe("a report put together by hand", () => {
  it("goes through the address and comes back the same", () => {
    const b = { keys: ["orders", "paid"], group: "rows" as const, view: "bars" as const, columns: ["now" as const, "share" as const], order: "name" as const };
    const p = new URLSearchParams(Object.entries(buildParams(b)));
    expect(buildOf(p)).toEqual(b);
    expect(buildOf(new URLSearchParams("group=x&show=pie&cols=evil&sort=1"))).toEqual(BUILD);
    expect(buildParams(BUILD)).toEqual({ keys: "", group: "", show: "", cols: "", sort: "" });
  });
  it("keeps the chosen order or sorts by change", () => {
    const list = [fig("a", 10, 10), fig("b", 20, 10), fig("c", 5, null)];
    const keys = (order: "own" | "change" | "name", k = ["c", "a", "b", "gone"]) => built(list, { keys: k, order }, (m) => m.label).map((m) => m.key);
    expect(keys("own")).toEqual(["c", "a", "b"]);
    expect(keys("change")).toEqual(["b", "a", "c"]);
    expect(keys("name")).toEqual(["a", "b", "c"]);
  });
  it("reads a saved report without trusting it", () => {
    expect(presetOf({ name: " Savdo ", keys: ["orders", "orders", 3], view: "javascript:", columns: [], period: "custom", filters: { region: "tashkent", evil: "x" } })).toEqual({ ...BUILD, name: "Savdo", keys: ["orders"], period: "", filters: { region: "tashkent" } });
    expect(presetOf({ name: "", keys: ["orders"] })).toBeNull();
    expect(arrangementOf({ charts: { a: "table", b: "x" }, backdrop: "law-library", period: "week", presets: [{}, { name: "n", keys: ["a"] }] })).toMatchObject({ charts: { a: "table" }, backdrop: "law-library", period: "week", presets: [{ name: "n" }] });
  });
  it("knows the server's size limit in bytes, not letters", () => {
    expect(fitsLayout({ a: "x".repeat(300_000) })).toBe(true);
    expect(fitsLayout({ a: "ж".repeat(160_000) })).toBe(false);
  });
});
describe("what is known about each metric", () => {
  it("has a definition for every metric and no other", () => {
    expect(Object.keys(uz.ws.reports.defs).sort()).toEqual(Object.keys(METRICS).sort());
  });
  it("opens a page only for who may, and nothing for an unknown key", () => {
    expect(placeOf("orders", (p) => p.includes("orders.manage"))).toBe("/admin/marketplace");
    expect(placeOf("orders", () => false)).toBe("");
    expect(placeOf("constructor", () => true)).toBe("");
  });
  it("says which chosen filters a figure does not follow", () => {
    expect(unheeded("paid", ["region", "source"])).toEqual(["region", "source"]);
    expect(unheeded("cancellations", ["source", "status"])).toEqual(["status"]);
    expect(unheeded("new_metric", ["region"])).toEqual([]);
  });
  it("offers a developer the figures of the department that asked", () => {
    expect(deliverable("hrm", []).map((m) => m.key)).toEqual(["employees", "salary"]);
    expect(deliverable("hrm", [fig("turnover", 1, 1)])).toEqual([{ key: "turnover", label: "turnover" }]);
  });
});
describe("moving between departments", () => {
  const menu = (...paths: string[]) => (p: string) => paths.includes(p);
  it("opens the first page the account's own menu has", () => {
    expect(spaceHomes(["admin", "crm", "legal"], menu("/admin/reports", "/admin/call-center"), "")).toEqual([
      { space: "admin", href: "/admin/reports" },
      { space: "crm", href: "/admin/call-center" },
      { space: "legal", href: "/legal-team/reports" },
    ]);
    expect(spaceHomes(["admin", "unknown"], () => false, "")).toEqual([]);
  });
  it("sends a specialist to their own cabinet, and staff never to the client's", () => {
    expect(spaceHomes(["pro", "web"], () => false, "/portal/advocate")).toEqual([{ space: "pro", href: "/portal/advocate" }]);
    expect(spaceHomes(["web"], () => false, "")).toEqual([]);
  });
  it("offers the departments of the menu when the server names fewer", () => {
    const own = [{ space: "admin", href: "/admin" }, { space: "marketing", href: "/admin/ads" }];
    expect(joinHomes([{ space: "web", href: "/portal/client" }, { space: "admin", href: "/admin/reports" }], own)).toEqual([
      { space: "admin", href: "/admin/reports" },
      { space: "marketing", href: "/admin/ads" },
      { space: "web", href: "/portal/client" },
    ]);
  });
});
describe("server words", () => {
  it("speaks the page's language, whatever apostrophe came", () => {
    expect(wsText("O‘sish", "ru")).toBe("Рост");
    expect(wsText("O'sish", "en")).toBe("Growth");
    expect(wsText("O‘sish", "uz")).toBe("O‘sish");
  });
  it("never shows a bare code", () => {
    expect(wsText("ai_platform_instructor", "uz")).toBe("TH AI");
    expect(wsText("some_new_source", "uz")).toBe("Some new source");
    expect(wsText("Namangan", "en")).toBe("Namangan");
    expect(wsUnit("so‘m", "ru")).toBe("сум");
  });
});
