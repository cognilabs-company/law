import { describe, expect, it } from "vitest";
import { bodyOf, expenseOf, issuesOf, occurrence, partOf, requestKey, upcoming, type ExpenseForm } from "@/lib/services/workspaceExpenses";

const form: ExpenseForm = { title: "Ijara", category: "Ofis", department: "", vendor: "", note: "", currency: "UZS", plan: "once", amount: 1000, parts: 3, interval: "monthly", dueDate: "2026-01-31", until: "", budget: undefined };

describe("due dates follow the server's count", () => {
  it("keeps the first day through shorter months", () => {
    expect([0, 1, 2, 12].map((n) => occurrence("2026-01-31", "monthly", n))).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2027-01-31"]);
    expect(occurrence("2026-11-30", "quarterly", 1)).toBe("2027-02-28");
    expect(occurrence("2028-02-29", "yearly", 1)).toBe("2029-02-28");
    expect(occurrence("2026-12-28", "weekly", 1)).toBe("2027-01-04");
  });
  it("stops at the end date", () => {
    expect(upcoming("2026-01-31", "monthly", "2026-03-31", 1)).toEqual(["2026-02-28", "2026-03-31"]);
    expect(upcoming("2026-01-31", "once", "", 1)).toEqual([]);
    expect(upcoming("2026-01-31", "daily", "", 0, 3)).toHaveLength(3);
  });
});

describe("paying in parts", () => {
  it("the parts add up to the total, the last one carrying the rest", () => {
    expect(partOf(1000, 3)).toEqual({ each: 333.33, last: 333.34 });
  });
  it("meets the server's rule for every split", () => {
    for (const [total, parts] of [[1000, 3], [99999.99, 7], [5, 2], [12_000_000, 12], [0.7, 6]] as const) {
      const { each } = partOf(total, parts);
      const left = Math.round(total * 100) - Math.round(each * 100) * parts;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left).toBeLessThan(parts);
    }
  });
  it("sends the end date the parts lead to", () => {
    expect(bodyOf({ ...form, plan: "parts" })).toMatchObject({ amount: 333.33, installment_total: 1000, interval: "monthly", until: "2026-03-31" });
    expect(bodyOf(form)).toMatchObject({ amount: 1000, installment_total: null, interval: "once", until: null, budget: 0 });
  });
});

it("names what is missing", () => {
  expect(issuesOf(form)).toEqual([]);
  expect(issuesOf({ ...form, title: " ", category: "", amount: undefined, dueDate: "" })).toEqual(["title", "category", "amount", "dueDate"]);
  expect(issuesOf({ ...form, plan: "repeat", until: "2026-01-01" })).toEqual(["until"]);
  expect(issuesOf({ ...form, plan: "parts", parts: 61 })).toEqual(["parts"]);
});

it("a retry keeps its id, changed content gets another", () => {
  const key = requestKey();
  const a = key({ amount: 1 });
  expect(key({ amount: 1 })).toBe(a);
  expect(key({ amount: 2 })).not.toBe(a);
});

it("reads the server's row", () => {
  expect(expenseOf({ id: "e", series_id: "s", amount: 10, paid: 4, remaining: 6, status: "partial", interval: "monthly", due_date: "2026-01-02", payments: [{ request_id: "r", amount: 4, reference: "7", at: "x", actor: "u" }], overdue: true })).toMatchObject({ id: "e", seriesId: "s", remaining: 6, status: "partial", overdue: true, payments: [{ id: "r", amount: 4, reference: "7", at: "x" }] });
});
