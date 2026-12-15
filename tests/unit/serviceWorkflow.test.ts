import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import {
  agreementDraftErrors,
  decisionConflictOf,
  flowCapsOf,
  isVisibleSignature,
  meaningfulLength,
  normalizeStrokes,
  ratingBody,
  ratingExclusionOf,
  resultAcceptanceOf,
  reworkDeadlineError,
  serviceTravelOf,
  travelIntakeFields,
  travelIntakeReady,
  travelPayload,
  withinLimits,
  zonedIso,
} from "@/lib/services/serviceWorkflow";
import { purchaseBodyOf } from "@/lib/services/marketplace";

describe("capabilities", () => {
  it("is off unless the backend says on", () => {
    expect(flowCapsOf(null)).toEqual({ resultAcceptance: false, agreements: false, travel: false });
    expect(flowCapsOf({ capabilities: { travel: { enabled: true }, result_acceptance: true } })).toEqual({ resultAcceptance: true, agreements: false, travel: true });
    expect(flowCapsOf({ features: { private_agreements: { available: true } } }).agreements).toBe(true);
    expect(flowCapsOf({ travel: false }).travel).toBe(false);
  });
});

describe("result acceptance", () => {
  it("reads the server window and corrects the clock", () => {
    const a = resultAcceptanceOf({ result_acceptance: { status: "PENDING", deadline_at: "2026-12-15T12:00:00Z", server_time: "2026-12-15T11:00:00Z", window_minutes: 120, version: 3, decision_url: "/x" } }, 1_000);
    expect(a).toMatchObject({ status: "pending", windowMinutes: 120, version: 3, expiresAt: 1_000 + 3_600_000 });
    expect(resultAcceptanceOf({})).toBeNull();
    expect(resultAcceptanceOf({ details: { result_acceptance: { status: "pending" } } })?.version).toBeNull();
  });
  it("sends the version only when the server gave one; ratings are 1–5 integers", () => {
    expect(ratingBody(4, " ok ", null)).toEqual({ rating: 4, comment: "ok" });
    expect(ratingBody(9, "", 2)).toEqual({ rating: 5, comment: "", version: 2 });
  });
  it("names the stale-state 409s", () => {
    const e = new ApiError(409, "x", undefined, { data: { detail: { code: "result_acceptance_version_changed" } } });
    expect(decisionConflictOf(e)).toBe("result_acceptance_version_changed");
    expect(decisionConflictOf(new Error("x"))).toBe("");
  });
  it("labels a mistaken rating excluded by an invalid ruling", () => {
    expect(ratingExclusionOf({ complaint: { resolution: "invalid", resolved_at: "t" } }, 1)).toEqual({ excluded: true, note: "", at: "t" });
    expect(ratingExclusionOf({ complaint: { resolution: "invalid" } }, 4).excluded).toBe(false);
    expect(ratingExclusionOf({ rating: { excluded: false }, complaint: { resolution: "invalid" } }, 1).excluded).toBe(false);
  });
});

describe("operator rework", () => {
  it("counts meaningful characters only", () => {
    expect(meaningfulLength("  ...  !!  ")).toBe(0);
    expect(meaningfulLength("Bo'limlar 2 ta")).toBe(11);
  });
  it("builds an offset-aware ISO time and checks its range", () => {
    expect(zonedIso("2026-12-16T15:00", 300)).toBe("2026-12-16T15:00:00+05:00");
    expect(zonedIso("bad", 0)).toBe("");
    const now = Date.parse("2026-12-15T10:00:00Z");
    expect(reworkDeadlineError("", now)).toBe("required");
    expect(reworkDeadlineError("2026-12-15T09:00:00Z", now)).toBe("past");
    expect(reworkDeadlineError("2027-06-15T09:00:00Z", now)).toBe("far");
    expect(reworkDeadlineError("2026-12-16T15:00:00+05:00", now)).toBe("");
  });
});

describe("agreements", () => {
  const ok = { templateId: "t", organizationId: "o", subject: "0123456789", scope: "0123456789", terms: "x".repeat(30), workDeadline: "abc", travelTerms: "", requestId: "r" };
  it("checks the minimum lengths, travel terms only with travel", () => {
    expect(agreementDraftErrors(ok, false)).toEqual([]);
    expect(agreementDraftErrors(ok, true)).toEqual(["travelTerms"]);
    expect(agreementDraftErrors({ ...ok, terms: "short", organizationId: "" }, false)).toEqual(["organizationId", "terms"]);
  });
  it("normalises strokes and refuses a dot", () => {
    expect(normalizeStrokes([[[1.2, -0.1], [0.123456, 0.5]], [[0.3, 0.3]]])).toEqual([[[1, 0], [0.1235, 0.5]]]);
    expect(isVisibleSignature([[[0.5, 0.5], [0.501, 0.5], [0.5, 0.501], [0.5, 0.5], [0.501, 0.501]]])).toBe(false);
    expect(isVisibleSignature([[[0.1, 0.1], [0.2, 0.4], [0.3, 0.2], [0.5, 0.7], [0.7, 0.5]]])).toBe(true);
    expect(withinLimits(Array.from({ length: 101 }, () => [[0, 0], [1, 1]] as [number, number][]))).toBe(false);
  });
});

describe("travel", () => {
  it("reads and writes service consent; untouched sends nothing", () => {
    expect(serviceTravelOf({ travel: { consent: true, regions: ["samarkand"] } })).toEqual({ consent: true, regions: ["samarkand"] });
    expect(serviceTravelOf({})).toBeNull();
    expect(travelPayload(null)).toEqual({});
    expect(travelPayload({ consent: false, regions: ["x"] })).toEqual({ travel_consent: false, travel_regions: [] });
    expect(travelPayload({ consent: true, regions: ["a", "a", "b"] })).toEqual({ travel_consent: true, travel_regions: ["a", "b"] });
  });
  it("needs a region and the acknowledgement for a travel order", () => {
    expect(travelIntakeReady({ required: true, region: "samarkand", acknowledged: false })).toBe(false);
    expect(travelIntakeReady({ required: false, region: "", acknowledged: false })).toBe(true);
    expect(travelIntakeFields({ required: true, region: "samarkand", acknowledged: true })).toEqual({ travel_required: true, travel_region: "samarkand", travel_costs_acknowledged: true });
    const body = purchaseBodyOf({ note: "n", preferredChannel: "chat", contactSpeed: "within_1_hour", travel: { required: true, region: "bukhara", acknowledged: true } });
    expect(body).toMatchObject({ travel_required: true, travel_region: "bukhara", details: { travel_region: "bukhara" } });
    expect(purchaseBodyOf({ note: "n", preferredChannel: "chat" })).not.toHaveProperty("travel_required");
  });
});
