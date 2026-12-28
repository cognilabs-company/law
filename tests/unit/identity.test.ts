import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import { genderKey, identityOf, identityProfileOf, isMyIdRequired, isNameLocked, mustVerify, plainDate, tashkentTime } from "@/lib/identity";
import { myIdReturnPath } from "@/lib/myid";

const err = (status: number, code: string) => new ApiError(status, undefined, undefined, { data: { detail: { code } }, code });

describe("identity flags", () => {
  it("is verified only when the server names MyID as the provider", () => {
    expect(identityOf({ identity_verified: true, identity_provider: "myid", myid_action: "none" })).toMatchObject({ verified: true, action: "none" });
    expect(identityOf({ identity_verified: true, identity_provider: "oneid" }).verified).toBe(false);
    expect(identityOf({ identity_verified: "true", identity_provider: "myid" }).verified).toBe(false);
    // "none" asks for nothing; it is not a verification.
    expect(identityOf({ myid_action: "none" }).verified).toBe(false);
  });

  it("blocks the professional setup only on an explicit 'required'", () => {
    expect(mustVerify(identityOf({ identity_verified: false, myid_action: "required" }))).toBe(true);
    for (const a of ["optional", "none", undefined, "something_new"]) expect(mustVerify(identityOf({ myid_action: a }))).toBe(false);
    expect(mustVerify(null)).toBe(false);
  });

  it("reads the refusals by code and status", () => {
    expect(isMyIdRequired(err(403, "myid_verification_required"))).toBe(true);
    expect(isMyIdRequired(err(409, "myid_verification_required"))).toBe(true);
    expect(isMyIdRequired(err(403, "other"))).toBe(false);
    expect(isNameLocked(err(409, "myid_name_locked"))).toBe(true);
    expect(isNameLocked(err(403, "myid_name_locked"))).toBe(false);
  });
});

describe("identity profile", () => {
  const raw = {
    identity_verified: true,
    identity_provider: "myid",
    profile: {
      first_name: "DILNOZA",
      last_name: "KARIMOVA",
      middle_name: "",
      gender: "2",
      citizenship: "860",
      pinfl_masked: "4**********123",
      document: { pass_data_masked: "AB*****67", issued_date: "2020-02-01", doc_type: null },
      registration: { region: "Toshkent", address: "Navoiy ko‘chasi, 12" },
      secret_extra: "x",
    },
  };
  it("keeps masks and order, hides empty values, bare codes and unknown fields", () => {
    const d = identityProfileOf(raw).details!;
    expect(d.personal.map((r) => r.key)).toEqual(["last_name", "first_name", "gender", "pinfl_masked"]);
    expect(d.personal.at(-1)?.value).toBe("4**********123");
    expect(d.document).toEqual([
      { key: "pass_data_masked", value: "AB*****67" },
      { key: "issued_date", value: "2020-02-01" },
    ]);
    expect(d.registration.map((r) => r.key)).toEqual(["region", "address"]);
    expect(JSON.stringify(d)).not.toContain("secret_extra");
  });
  it("has no details without a verification", () => {
    expect(identityProfileOf({ ...raw, identity_verified: false }).details).toBeNull();
    expect(identityProfileOf({ ...raw, profile: null }).details).toBeNull();
  });
  it("never moves a date-only value, and tells the moment on Tashkent's clock", () => {
    expect(plainDate("1990-01-01")).toBe("01.01.1990");
    expect(tashkentTime("2026-12-28T20:30:00Z")).toBe("29.12.2026, 01:30");
    expect(tashkentTime("")).toBe("");
  });
  it("does not guess a gender code", () => {
    expect(genderKey("male")).toBe("male");
    expect(genderKey("2")).toBe("");
  });
});

it("a return path may keep the open tab and nothing else", () => {
  expect(myIdReturnPath("/ru/portal/advocate/profile?tab=professional")).toBe("/ru/portal/advocate/profile?tab=professional");
  for (const p of ["/uz/portal/advocate/profile?tab=a&token=x", "/uz/portal/advocate/profile?token=x", "/uz/portal/advocate/profile?tab=//evil"]) expect(myIdReturnPath(p)).toBe("/uz/portal/client/profile");
});
