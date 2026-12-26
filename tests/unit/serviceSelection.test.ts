import { describe, expect, it } from "vitest";
import { servicesFor } from "@/components/services/DirectoryGate";
import { ApiError } from "@/lib/http";
import { ageOn, phoneOptional } from "@/lib/services/family";
import { normExpertState, normSupportOverview, tierRatesProblem } from "@/lib/services/serviceAccessAdmin";
import { acceptOf, checkFile, fileProblemOf, kindOf, serviceFileId } from "@/lib/services/serviceFiles";
import { checkoutBody, normPreferences, normSelectionQuote, normServiceOptions, selectionBody, selectionProblem, type SelectionInput } from "@/lib/services/serviceSelection";
import { nextPackageSeller, PACKAGE_TRIES } from "@/lib/usePackageOrder";
import type { PackageSeller } from "@/lib/services/backend";

const input = (o: Partial<SelectionInput> = {}): SelectionInput => ({
  serviceId: "s1", note: "  Uy ijarasi  ", direction: "", speed: "asap", channels: ["chat", "chat"], tier: "", experience: "any", region: "", language: "",
  priorities: [], previousOrderId: "", dependentId: "", optionIds: [], attachments: [], voices: [], travel: null, provider: "", ...o,
});

describe("what the backend offers", () => {
  it("specialist lists stay closed unless the backend says exactly true", () => {
    expect(normServiceOptions({}).showSpecialists).toBe(false);
    expect(normServiceOptions({ show_specialist_catalog: "true" }).showSpecialists).toBe(false);
    expect(normServiceOptions({ show_specialist_catalog: true }).showSpecialists).toBe(true);
  });
  it("a tier keeps the backend's price and availability; an unknown one is left out", () => {
    const p = normPreferences({ practice_direction_required: true, specialist_tiers: [{ code: "trusted", price: 120000, available: true }, { code: "expert", price: 360000 }, { code: "gold", price: 1 }] });
    expect(p.directionRequired).toBe(true);
    expect(p.tiers).toEqual([
      { code: "trusted", price: 120000, currency: "UZS", available: true },
      { code: "expert", price: 360000, currency: "UZS", available: false },
    ]);
  });
});

describe("the request", () => {
  it("sends the text once trimmed, channels once each, and nothing that was not chosen", () => {
    expect(selectionBody(input())).toEqual({ service_id: "s1", note: "Uy ijarasi", contact_channels: ["chat"], contact_speed: "asap", preferences: {}, selected_option_ids: [], details: { note: "Uy ijarasi" }, currency: "UZS" });
  });
  it("a tier replaces the experience choice; at most two priorities", () => {
    const b = selectionBody(input({ tier: "expert", experience: "over_5", priorities: ["rating", "speed", "nearby"], dependentId: "k1", provider: "click" }));
    expect(b.preferences).toEqual({ specialist_tier: "expert", priorities: ["rating", "speed"] });
    expect(b).toMatchObject({ dependent_id: "k1", payment_provider: "click" });
    expect(selectionBody(input({ experience: "over_5" })).preferences).toEqual({ experience: "over_5" });
  });
  it("confirms the reviewed amounts and no fee the backend did not name", () => {
    const q = normSelectionQuote({ quote: { total_price: 150000, tier_fee: 30000 } });
    expect(checkoutBody({ service_id: "s1" }, q)).toEqual({ service_id: "s1", confirmed_total: 150000, confirmed_tier_fee: 30000 });
  });
  it("tells what to do about each refusal", () => {
    const err = (code: string, more = {}) => new ApiError(409, code, undefined, { data: { detail: { code, ...more } } });
    expect(selectionProblem(err("price_confirmation_required")).fix).toBe("requote");
    expect(selectionProblem(err("specialist_tier_unavailable")).fix).toBe("tier");
    expect(selectionProblem(err("marketplace_seller_unavailable")).fix).toBe("none");
    expect(selectionProblem(err("something_new")).fix).toBe("field");
  });
});

describe("private files", () => {
  it("a family proof is a picture or a PDF, a chat takes more", () => {
    expect(kindOf("a.PDF", "family")).toBe("document");
    expect(kindOf("a.docx", "family")).toBeNull();
    expect(kindOf("a.docx", "support")).toBe("document");
    expect(acceptOf("family")).not.toContain("mp4");
  });
  it("checks the size of its own kind", () => {
    expect(checkFile({ name: "a.png", size: 11 * 1024 * 1024 }, "support")).toEqual({ problem: "size", mb: 10 });
    expect(checkFile({ name: "a.mp4", size: 11 * 1024 * 1024 }, "support").problem).toBeNull();
    expect(checkFile({ name: "a.exe", size: 5 }, "support").problem).toBe("type");
    expect(checkFile({ name: "a.png", size: 0 }, "support").problem).toBe("type");
  });
  it("names the refusal, and knows its own addresses only", () => {
    expect(fileProblemOf(new ApiError(503))).toBe("scanner");
    expect(fileProblemOf(new ApiError(0))).toBe("network");
    const id = "0b6d7f0e-7d86-4a11-9c11-1f2a3b4c5d6e";
    expect(serviceFileId(`/api/backend/service-files/${id}`)).toBe(id);
    expect(serviceFileId("https://x.uz/a.png")).toBe("");
  });
});

describe("family", () => {
  const now = Date.parse("2026-12-26T20:30:00Z"); // already the 27th in Tashkent
  it("counts age by Tashkent's day", () => {
    expect(ageOn("2008-12-27", now)).toBe(18);
    expect(ageOn("2008-12-28", now)).toBe(17);
    expect(ageOn("2026-12-28", now)).toBe(-1);
    expect(ageOn("", now)).toBeNull();
  });
  it("only a child may be without a phone", () => {
    expect(phoneOptional("child", "2020-01-01")).toBe(true);
    expect(phoneOptional("child", "1990-01-01")).toBe(false);
    expect(phoneOptional("spouse", "2020-01-01")).toBe(false);
  });
});

describe("administration", () => {
  it("level prices: 1 to 10, two decimals, each above the last", () => {
    expect(tierRatesProblem({ trusted: 1, experienced: 1.25, expert: 2 })).toBe("");
    expect(tierRatesProblem({ trusted: 1, experienced: 1.255, expert: 2 })).toBe("range");
    expect(tierRatesProblem({ trusted: 1, experienced: 2, expert: 11 })).toBe("range");
    expect(tierRatesProblem({ trusted: 1, experienced: 1, expert: 2 })).toBe("order");
    expect(tierRatesProblem({ trusted: NaN, experienced: 1, expert: 2 })).toBe("range");
  });
  it("a count that did not come is unknown, not zero", () => {
    expect(normSupportOverview({ tickets: 0 })).toEqual({ tickets: 0, handoffs: null, statuses: [], reasons: [] });
    expect(normSupportOverview({ reasons: { sos: 1, review: 4 } }).reasons).toEqual([["review", 4], ["sos", 1]]);
  });
});

describe("no person is picked", () => {
  const seller = (userId: string, eligible = true) => ({ userId, packagePurchaseUrl: "/p", eligibility: { eligible } }) as unknown as PackageSeller;
  it("a package goes to the backend's first able one, then the next, then stops", () => {
    const l = [seller("a", false), seller("b"), seller("c"), seller("d"), seller("e")];
    expect(nextPackageSeller(l, new Set())?.userId).toBe("b");
    expect(nextPackageSeller(l, new Set(["b"]))?.userId).toBe("c");
    expect(nextPackageSeller(l, new Set(["b", "c", "d"].slice(0, PACKAGE_TRIES)))).toBeNull();
    expect(nextPackageSeller([], new Set())).toBeNull();
  });
  it("an old directory link keeps its search and loses the person", () => {
    const to = (q: string, inPortal = true) => servicesFor(new URLSearchParams(q), inPortal);
    expect(to("q=ijara&region=Toshkent&sort=rating")).toBe("/portal/client/services?q=ijara");
    expect(to("service=s%201")).toBe("/portal/client/services/order/s%201");
    expect(to("service=s1", false)).toBe("/services");
  });
});

describe("the Expert level of one service", () => {
  it("keeps the decision apart from whether the documents still prove it", () => {
    expect(normExpertState({ status: "approved", evidence_valid: false, experience_ids: ["e1", null], reason: " 9 yil " })).toEqual({ status: "approved", evidenceValid: false, experienceIds: ["e1"], reason: "9 yil", reviewedAt: "" });
    expect(normExpertState({ status: "something_new" }).status).toBe("unknown");
  });
});
