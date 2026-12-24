import { describe, expect, it } from "vitest";
import { pickSpot } from "@/lib/clearSpot";

const box = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });
const full = box(1300, 600, 150, 180);
const tucked = box(1360, 720, 100, 100);
const aside = box(1456, 600, 14, 180);

describe("where the floating robot stands", () => {
  it("stays whole in the corner while nothing is under it", () => {
    expect(pickSpot([full, tucked, aside], [box(300, 600, 200, 44)])).toBe(0);
  });
  it("tucks in when a button is under the whole figure only", () => {
    expect(pickSpot([full, tucked, aside], [box(1290, 620, 40, 40)])).toBe(1);
  });
  it("steps into the page's margin when a card's arrow is under both", () => {
    expect(pickSpot([full, tucked, aside], [box(1390, 740, 36, 36)])).toBe(2);
  });
  it("takes the margin when every place hides a button", () => {
    expect(pickSpot([full, tucked, aside], [box(1290, 620, 40, 40), box(1380, 730, 90, 44)])).toBe(2);
  });
  it("tucks in over the empty end of a wide row, and does not hide in the margin for it", () => {
    expect(pickSpot([full, tucked, aside], [box(300, 740, 1100, 60)])).toBe(1);
  });
  it("a control that only touches the edge is not covered", () => {
    expect(pickSpot([full, aside], [box(1200, 600, 100, 40)])).toBe(0);
  });
});
