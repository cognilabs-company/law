import { beforeEach, describe, expect, it, vi } from "vitest";
import { agreementDraftKey, clearAgreementDrafts, dropAgreementDraft, readAgreementDraft, saveAgreementDraft } from "@/lib/agreementDraft";

const draft = { templateId: "t", organizationId: "o", subject: "s", scope: "", terms: "long text", workDeadline: "", travelTerms: "", requestId: "r-1" };

describe("unsent agreement draft", () => {
  beforeEach(() => {
    // A Storage-like object: its entries are its own keys, as in a browser.
    const store = Object.create({
      getItem(this: Record<string, string>, k: string) { return this[k] ?? null; },
      setItem(this: Record<string, string>, k: string, v: string) { this[k] = v; },
      removeItem(this: Record<string, string>, k: string) { delete this[k]; },
    }) as Storage;
    vi.stubGlobal("sessionStorage", store);
  });
  it("is kept per account, order and replaced version", () => {
    const k = agreementDraftKey("u1", "o1");
    saveAgreementDraft(k, { draft, way: "app" });
    expect(readAgreementDraft(k)?.draft.terms).toBe("long text");
    expect(readAgreementDraft(agreementDraftKey("u2", "o1"))).toBeNull();
    expect(readAgreementDraft(agreementDraftKey("u1", "o1", "agr-1"))).toBeNull();
    dropAgreementDraft(k);
    expect(readAgreementDraft(k)).toBeNull();
  });
  it("sign-out drops every draft and nothing else; a broken one reads as none", () => {
    saveAgreementDraft(agreementDraftKey("u1", "o1"), { draft, way: "app" });
    sessionStorage.setItem("other", "1");
    clearAgreementDrafts();
    expect(readAgreementDraft(agreementDraftKey("u1", "o1"))).toBeNull();
    expect(sessionStorage.getItem("other")).toBe("1");
    sessionStorage.setItem(agreementDraftKey("u1", "o1"), '{"draft":{}}');
    expect(readAgreementDraft(agreementDraftKey("u1", "o1"))).toBeNull();
  });
});
