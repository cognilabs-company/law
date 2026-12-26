import { describe, expect, it } from "vitest";
import { RECENT_MAX, addRecent, parseRecent, recentHref, type RecentService } from "@/lib/recentServices";

const svc = (id: string, over: Partial<RecentService> = {}): RecentService => ({ id, title: `Xizmat ${id}`, category: "Mehnat", sellerId: "u-1", sellerName: "Ali", at: 1, ...over });

describe("recently viewed services", () => {
  it("keeps the newest first, each service once, and no more than the limit", () => {
    let list: RecentService[] = [];
    for (let i = 0; i < RECENT_MAX + 2; i++) list = addRecent(list, svc(String(i)));
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0].id).toBe(String(RECENT_MAX + 1));
    const again = addRecent(list, svc(list[2].id, { at: 9 }));
    expect(again).toHaveLength(RECENT_MAX);
    expect(again[0]).toMatchObject({ id: list[2].id, at: 9 });
    // The same service from another specialist is another entry.
    expect(addRecent([svc("a")], svc("a", { sellerId: "u-2" }))).toHaveLength(2);
  });
  it("reads only what it wrote", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{broken")).toEqual([]);
    expect(parseRecent('{"id":"x"}')).toEqual([]);
    expect(parseRecent(JSON.stringify([null, { id: "x" }, { id: "y", title: "Ariza", price: 5 }]))).toEqual([{ id: "y", title: "Ariza", category: "", sellerId: "", sellerName: "", at: 0 }]);
  });
  it("leads back to the specialist's service, or to everyone who offers it", () => {
    expect(recentHref(svc("s 1"))).toBe("/portal/client/lawyers/u-1?buy=s%201");
    expect(recentHref(svc("s1", { sellerId: "" }))).toBe("/portal/client/lawyers?service=s1");
  });
});
