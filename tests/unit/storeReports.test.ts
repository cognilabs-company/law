import { describe, expect, it } from "vitest";
import { countOf, daysOf, decodeFile, issuesOf, readStoreFile, type StoreDay } from "@/lib/services/storeReports";

const day = (over: Partial<StoreDay> = {}): StoreDay => ({ platform: "ios", day: "2026-12-20", installs: 5, uninstalls: null, ...over });

describe("the stores' files", () => {
  it("reads App Store Connect's file below its own first lines", () => {
    const f = readStoreFile('Name,"TezkorHimoya, UZ"\nStart Date,12/1/26\n\nDate,Total Downloads\n12/19/26,"1,204"\n12/20/26,-\nTotal,1204')!;
    expect(daysOf(f, "ios", f.ins[0], -1)).toEqual([
      { platform: "ios", day: "2026-12-19", installs: 1204, uninstalls: null },
      { platform: "ios", day: "2026-12-20", installs: null, uninstalls: null },
    ]);
  });

  it("reads Google Play's UTF-16 file and leaves active and update counts out", () => {
    const text = "Date,Package name,Daily Device Installs,Daily Device Uninstalls,Active Device Installs\n2026-12-19,uz.app,40,7,900";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    [...text].forEach((c, i) => { bytes[2 + i * 2] = c.charCodeAt(0); });
    const f = readStoreFile(decodeFile(bytes.buffer))!;
    expect(f.ins).toHaveLength(1);
    expect(daysOf(f, "android", f.ins[0], f.outs[0])).toEqual([{ platform: "android", day: "2026-12-19", installs: 40, uninstalls: 7 }]);
  });

  it("takes the store from its own column, and the day first when the file shows it", () => {
    const f = readStoreFile("Sana;Platforma;Yuklab olishlar\n13/12/2026;App Store;3\n01/12/2026;Google Play;0")!;
    expect(daysOf(f, "ios", f.ins[0], -1).map((d) => [d.platform, d.day, d.installs])).toEqual([["ios", "2026-12-13", 3], ["android", "2026-12-01", 0]]);
  });

  it("says no to a file with no date and count", () => {
    expect(readStoreFile("a,b\n1,2")).toBeNull();
  });
});

it("a count that is missing is not a zero, and a wrong one is not guessed", () => {
  expect([countOf(""), countOf("-"), countOf("0"), countOf("1,204"), countOf("12.0")]).toEqual([null, null, 0, 1204, 12]);
  expect(countOf("1.5")).toBeNaN();
  expect(countOf("-4")).toBeNaN();
});

it("names what is wrong with a day before anything is sent", () => {
  const rows = [day(), day({ platform: "android" }), day({ day: "2026-02-30" }), day({ day: "2026-12-29" }), day({ day: "2026-12-01", installs: Number.NaN }), day({ day: "2026-12-02", installs: null }), day({ day: "2026-12-03" }), day({ day: "2026-12-03" })];
  expect(issuesOf(rows, "2026-12-28")).toEqual(["", "", "day", "future", "count", "empty", "twice", "twice"]);
});
