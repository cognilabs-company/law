import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GET /marketplace/lawyers takes seconds on the backend; the lawyers page used
// to ask for it twice at once and again on every visit. One request now
// serves every caller, and a recent answer is reused.
const http = vi.hoisted(() => vi.fn());
vi.mock("@/lib/http", async (orig) => ({ ...(await orig<typeof import("@/lib/http")>()), http }));

import { forgetMarketplaceLists, listMarketplace } from "@/lib/services/marketplace";

const seller = (id: string) => ({ user_id: id, name: `Advokat ${id}`, seller_type: "advokat", is_verified: true, services: [] });
const answer = (ids: string[]) => ({ items: ids.map(seller), total: ids.length, meta: { regions: ["tashkent"] } });

beforeEach(() => {
  forgetMarketplaceLists();
  http.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("listMarketplace", () => {
  it("joins a request already in flight and always asks the first page with its meta", async () => {
    let release: (v: unknown) => void = () => {};
    http.mockReturnValueOnce(new Promise((r) => (release = r)));
    const a = listMarketplace({ sort: "recommended" });
    const b = listMarketplace({ sort: "recommended", includeMeta: true });
    release(answer(["s1", "s2"]));
    const [ra, rb] = await Promise.all([a, b]);
    expect(http).toHaveBeenCalledTimes(1);
    expect(String(http.mock.calls[0][0])).toContain("include_meta=true");
    expect(ra.items.map((s) => s.userId)).toEqual(["s1", "s2"]);
    expect(rb.meta).not.toBeNull();
    // Each caller gets its own list to change.
    expect(ra.items).not.toBe(rb.items);
  });

  it("reuses a fresh answer, and serves a stale one at once while it refreshes", async () => {
    http.mockResolvedValueOnce(answer(["s1"]));
    await listMarketplace({ sort: "recommended" });
    vi.setSystemTime(new Date("2026-12-25T10:00:30Z"));
    await listMarketplace({ sort: "recommended" });
    expect(http).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-12-25T10:03:00Z"));
    http.mockResolvedValueOnce(answer(["s1", "s3"]));
    const stale = await listMarketplace({ sort: "recommended" });
    expect(stale.items.map((s) => s.userId)).toEqual(["s1"]);
    expect(http).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    await Promise.resolve();
    const fresh = await listMarketplace({ sort: "recommended" });
    expect(fresh.items.map((s) => s.userId)).toEqual(["s1", "s3"]);
  });

  it("a second caller during a refresh gets the stale list at once too", async () => {
    http.mockResolvedValueOnce(answer(["s1"]));
    await listMarketplace({ sort: "recommended" });
    vi.setSystemTime(new Date("2026-12-25T10:03:00Z"));
    http.mockReturnValueOnce(new Promise(() => {}));
    const a = await listMarketplace({ sort: "recommended" });
    const b = await listMarketplace({ sort: "recommended" });
    expect(a.items.map((s) => s.userId)).toEqual(["s1"]);
    expect(b.items.map((s) => s.userId)).toEqual(["s1"]);
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("asks again after ten minutes, and a failure is not remembered", async () => {
    http.mockResolvedValueOnce(answer(["s1"]));
    await listMarketplace({ sort: "recommended" });
    vi.setSystemTime(new Date("2026-12-25T10:11:00Z"));
    http.mockRejectedValueOnce(new Error("down"));
    await expect(listMarketplace({ sort: "recommended" })).rejects.toThrow("down");
    http.mockResolvedValueOnce(answer(["s2"]));
    const again = await listMarketplace({ sort: "recommended" });
    expect(again.items.map((s) => s.userId)).toEqual(["s2"]);
  });

  it("keeps other pages and sorts apart", async () => {
    http.mockResolvedValueOnce(answer(["s1"])).mockResolvedValueOnce(answer(["s9"]));
    await listMarketplace({ sort: "recommended" });
    const next = await listMarketplace({ sort: "recommended", offset: 100 });
    expect(next.items.map((s) => s.userId)).toEqual(["s9"]);
    expect(String(http.mock.calls[1][0])).not.toContain("include_meta");
  });
});
