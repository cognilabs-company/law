import { describe, expect, it } from "vitest";
import { agentParams, calendarParams, charRange, dateFilterOf, fileParams, fileTypeMatches, inRange, orderParams, presetRange, taskParams, tashkentRange, tashkentStart, tashkentYmd, withoutAgentParams } from "@/lib/agent/params";

// LexGo Agent web guide §F "Parameter semantics" and §I.3: what each page
// reads from an agent href; dates are Asia/Tashkent days (UTC+5).
describe("Tashkent day boundaries", () => {
  it("a day runs 00:00–24:00 Tashkent time, i.e. 19:00 UTC the evening before", () => {
    expect(new Date(tashkentStart("2026-12-07")).toISOString()).toBe("2026-12-06T19:00:00.000Z");
    const r = tashkentRange("2026-12-07", "2026-12-07");
    expect(r && new Date(r.endMs).toISOString()).toBe("2026-12-07T19:00:00.000Z");
    expect(inRange("2026-12-06T19:00:00Z", r)).toBe(true);
    expect(inRange("2026-12-06T18:59:59Z", r)).toBe(false);
    expect(inRange("2026-12-07T18:59:59+00:00", r)).toBe(true);
    expect(inRange("2026-12-07T19:00:00Z", r)).toBe(false);
    expect(inRange("not a date", r)).toBe(false);
    expect(inRange("whatever", null)).toBe(true);
    expect(tashkentYmd(Date.parse("2026-12-06T19:30:00Z"))).toBe("2026-12-07");
  });

  it("a reversed or half pair still makes a range; bad dates do not", () => {
    expect(tashkentRange("2026-12-09", "2026-12-07")).toMatchObject({ from: "2026-12-07", to: "2026-12-09" });
    expect(tashkentRange("2026-12-07", "")).toMatchObject({ from: "2026-12-07", to: "2026-12-07" });
    expect(tashkentRange("2026-02-30", "")).toBeNull();
    expect(tashkentRange("", "")).toBeNull();
  });

  it("the explicit pair wins over the label; the label alone falls back to the preset", () => {
    const now = Date.parse("2026-12-09T20:30:00Z"); // 10 Dec, 01:30 in Tashkent
    expect(dateFilterOf("date=today&date_from=2026-12-01&date_to=2026-12-02", now)).toMatchObject({ label: "today", range: { from: "2026-12-01", to: "2026-12-02" } });
    expect(dateFilterOf("date=today", now)).toMatchObject({ label: "today", range: { from: "2026-12-10", to: "2026-12-10" } });
    expect(presetRange("yesterday", now)).toMatchObject({ from: "2026-12-09", to: "2026-12-09" });
    expect(presetRange("week", now)).toMatchObject({ from: "2026-12-07", to: "2026-12-10" }); // Monday
    expect(presetRange("month", now)).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
    expect(dateFilterOf("date=someday", now)).toBeNull();
    expect(dateFilterOf("", now)).toBeNull();
  });
});

describe("per-page parameters", () => {
  it("orders: the five tabs, payment, dates, client, search, focus", () => {
    const p = orderParams("?status=Active&payment_status=PAID&date=today&date_from=2026-12-07&date_to=2026-12-07&client=c1&q=%20akhmad%20&focus=o1");
    expect(p).toMatchObject({ status: "active", paymentStatus: "paid", client: "c1", q: "akhmad", focus: "o1" });
    expect(p.date?.range).toMatchObject({ from: "2026-12-07", to: "2026-12-07" });
    expect(orderParams("status=weird").status).toBeNull();
    expect(orderParams("").date).toBeNull();
  });

  it("tasks: all, todo, doing, review, done and open", () => {
    for (const s of ["all", "todo", "doing", "review", "done", "open"]) expect(taskParams(`status=${s}`).status).toBe(s);
    expect(taskParams("status=archived").status).toBeNull();
    expect(taskParams("focus=t1&client=c1&case=k1&q=sud")).toMatchObject({ focus: "t1", client: "c1", case: "k1", q: "sud" });
  });

  it("files: folder, client, file, search, type, page and a character range", () => {
    expect(fileParams("folder=f1&client=c1&file=fl-1&q=ish&type=.PDF&page=3&range=120-180")).toEqual({ folder: "f1", client: "c1", file: "fl-1", q: "ish", type: "pdf", page: 3, range: [120, 180] });
    expect(fileParams("page=0&range=9-3")).toMatchObject({ page: null, range: null });
    expect(charRange(" 5 - 9 ")).toEqual([5, 9]);
    expect(charRange("a-b")).toBeNull();
    expect(fileTypeMatches("pdf", "pdf")).toBe(true);
    expect(fileTypeMatches("jpeg", "image")).toBe(true);
    expect(fileTypeMatches("docx", "doc")).toBe(true);
    expect(fileTypeMatches("xlsx", "pdf")).toBe(false);
    expect(fileTypeMatches("anything", "")).toBe(true);
  });

  it("calendar: a day, a range, a case and focus", () => {
    expect(calendarParams("day=2026-12-08&case=k1&focus=e1")).toMatchObject({ day: "2026-12-08", case: "k1", focus: "e1", range: null });
    expect(calendarParams("day=08.12.2026").day).toBe("");
    expect(calendarParams("date_from=2026-12-07&date_to=2026-12-13").range).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
  });

  it("keeps only known parameters, trimmed and capped; strips them from a query", () => {
    expect(agentParams(`focus=${"x".repeat(300)}&tab=info&q=`)).toEqual({ focus: "x".repeat(200) });
    expect(withoutAgentParams("?tab=info&date=today&focus=o1")).toBe("?tab=info");
    expect(withoutAgentParams("date=today")).toBe("");
  });
});
