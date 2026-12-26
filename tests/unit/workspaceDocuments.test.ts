import { describe, expect, it } from "vitest";
import { docOf, movesOf, routingOf, sideBySide } from "@/lib/services/workspaceDocuments";

describe("side by side", () => {
  it("lines up what stayed and pairs what changed", () => {
    expect(sideBySide("a\nb\nc\nd", "a\nB\nc\nd\ne")).toEqual([
      { left: "a", right: "a", same: true },
      { left: "b", right: "B", same: false },
      { left: "c", right: "c", same: true },
      { left: "d", right: "d", same: true },
      { left: null, right: "e", same: false },
    ]);
  });
  it("loses no line of either text, however large", () => {
    const a = Array.from({ length: 2500 }, (_, i) => `a${i % 7 ? i : "x"}`).join("\n");
    const b = Array.from({ length: 2500 }, (_, i) => `b${i % 5 ? i : "x"}`).join("\n");
    for (const [x, y] of [[a, b], ["1\n2\n3\n2\n1", "2\n1\n3\n1"], ["", "z"]]) {
      const rows = sideBySide(x, y);
      expect(rows.map((r) => r.left).filter((v) => v !== null).join("\n")).toBe(x);
      expect(rows.map((r) => r.right).filter((v) => v !== null).join("\n")).toBe(y);
      expect(rows.every((r) => !r.same || r.left === r.right)).toBe(true);
    }
  });
});

it("moves follow the two rights", () => {
  expect(movesOf("draft", true, false)).toEqual(["submit"]);
  expect(movesOf("review", true, false)).toEqual(["return"]);
  expect(movesOf("review", false, true)).toEqual(["publish", "return", "archive"]);
  expect(movesOf("published", true, false)).toEqual([]);
  expect(movesOf("archived", false, true)).toEqual([]);
  expect(movesOf("archived", true, true)).toEqual(["reopen"]);
});

it("reads the server's rows", () => {
  expect(docOf({ id: "d", kind: "nda", revision: 3, status: "review", versions: [{ revision: 2, restored_from: 1 }] })).toMatchObject({ kind: "other", revision: 3, status: "review", versions: [{ revision: 2, restoredFrom: 1, status: "draft" }] });
  expect(routingOf({ items: [{ id: "r", title: "T", created_at: "x" }, {}], specialties: ["YTH"] })).toEqual({ items: [{ id: "r", title: "T", kind: "", need: "", at: "x", revision: 0 }], specialties: ["YTH"] });
});
