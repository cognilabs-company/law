import { describe, it, expect } from "vitest";
import { safeDestination, intakeEligible } from "@/components/thAgent/model";

describe("TH AI Agent guidance", () => {
  it("preserves permitted filtered case URLs", () => {
    const dest = "/portal/advocate/files?client=abc-123";
    expect(safeDestination(dest, "advocate")).toBe(dest);
    expect(safeDestination("/portal/lawyer", "lawyer")).toBe("/portal/lawyer");
  });
  it.each([
    "https://example.org/portal/advocate",
    "//example.org",
    "/portal/lawyer/files",
    "/portal/advocate/../admin",
    "/portal/advocate/%2E%2E/admin",
    "/portal/advocate/%2fadmin",
    "/portal/advocate/files?token=x",
    "/portal/advocate/files?%72edirect=/admin",
    "/portal/advocate/unknown?submit=true",
    "/workspace/admin",
    "/portal/advocate/assistant#hidden",
    "/portal/advocate/files?client=abc#hidden",
  ])("blocks unsafe target %s", (path) =>
    expect(safeDestination(path, "advocate")).toBe(""),
  );
});

describe("TH AI Agent intake", () => {
  it.each(["accepted", "started", "in_progress", "assigned"])("allows %s only with an order", (status) => {
    expect(intakeEligible("order", status)).toBe(true);
    expect(intakeEligible("", status)).toBe(false);
  });
  it.each(["cancelled", "completed", "pending_payment", "new", ""])("hides %s", (status) => {
    expect(intakeEligible("order", status)).toBe(false);
  });
});
