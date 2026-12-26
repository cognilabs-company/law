import { afterEach, describe, expect, it, vi } from "vitest";
import { REGISTER_OTP_METHODS, registerOtpMethod } from "@/lib/otpDelivery";
import { normRegistrationDocs, registerStart } from "@/lib/services/backend";
import { consentFault, isTicked, withTick } from "@/lib/useRegistrationDocs";

const row = (slug: string, more: object = {}) => ({ id: `id-${slug}`, slug, title: slug, body: "Matn.\n\n1. Band ____", version: "1.0", language: "uz", requested_language: "uz", translation_fallback: false, ...more });
const CLIENT = [row("registration_client_offer", { version: "1.1" }), row("registration_privacy")];
const ADVOCATE = [row("registration_advocate_agreement"), row("registration_advocate_standards"), row("registration_privacy")];

describe("normRegistrationDocs", () => {
  it("keeps the server's order, text and string versions", () => {
    const docs = normRegistrationDocs(CLIENT, "client", "uz");
    expect(docs.map((d) => [d.slug, d.version])).toEqual([["registration_client_offer", "1.1"], ["registration_privacy", "1.0"]]);
    expect(docs[0].body).toBe("Matn.\n\n1. Band ____");
  });
  it("asks an advocate for all three, and lists one more the server requires", () => {
    expect(normRegistrationDocs(ADVOCATE, "advokat", "uz")).toHaveLength(3);
    expect(normRegistrationDocs([...ADVOCATE, row("registration_more")], "advokat", "uz")).toHaveLength(4);
    expect(() => normRegistrationDocs([ADVOCATE[0], ADVOCATE[2]], "advokat", "uz")).toThrow();
  });
  it("a legal specialist's own document is never the advocate's set", () => {
    expect(normRegistrationDocs([row("user_offer")], "yurist", "uz")).toHaveLength(1);
    expect(() => normRegistrationDocs(ADVOCATE, "yurist", "uz")).toThrow();
  });
  it("marks the source language of a text that is not translated", () => {
    const [d] = normRegistrationDocs(CLIENT.map((x) => ({ ...x, requested_language: "ru", translation_fallback: true })), "client", "ru");
    expect([d.language, d.fallback]).toEqual(["uz", true]);
  });
  it.each([
    ["the other role's pair", ADVOCATE],
    ["one document", [CLIENT[0]]],
    ["a document twice", [CLIENT[0], CLIENT[0], CLIENT[1]]],
    ["no text", [CLIENT[0], { ...CLIENT[1], body: "" }]],
    ["no version", [CLIENT[0], { ...CLIENT[1], version: "" }]],
    ["the public catalogue", [row("user_offer"), row("privacy")]],
    ["nothing", null],
  ])("refuses %s", (_n, data) => {
    expect(() => normRegistrationDocs(data, "client", "uz")).toThrow();
  });
});

describe("ticks", () => {
  const [offer] = normRegistrationDocs(CLIENT, "client", "uz");
  it("belong to the role, the document and its version", () => {
    const t = withTick([], "client", offer, true);
    expect(isTicked(t, "client", offer)).toBe(true);
    expect(isTicked(t, "advokat", offer)).toBe(false);
    expect(isTicked(t, "client", { ...offer, version: "1.2" })).toBe(false);
    // The same version read in another language.
    expect(isTicked(t, "client", { ...offer, body: "Другой текст" })).toBe(true);
    expect(withTick(t, "client", offer, false)).toEqual([]);
    expect(withTick(t, "client", offer, true)).toHaveLength(1);
  });
});

it("tells a refused agreement from a server with no documents", () => {
  expect(["registration_consent_required", "registration_terms_changed", "registration_consent_restart_required"].map(consentFault)).toEqual(["again", "again", "again"]);
  expect(consentFault("registration_terms_unavailable")).toBe("down");
  expect(consentFault("eskiz_not_configured")).toBe("");
});

it("sign-up offers only the channels the server takes", () => {
  expect(REGISTER_OTP_METHODS).toEqual(["sms", "telegram_gateway"]);
  expect(registerOtpMethod("telegram_bot")).toBe("sms");
  expect(registerOtpMethod("telegram_gateway")).toBe("telegram_gateway");
});

describe("registerStart", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("sends the ids and versions in the server's own field names", async () => {
    const net = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ verification_id: "v" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", net);
    await registerStart({ role: "client", name: "A B", phone: "+998901112233", password: "x", otpDeliveryMethod: "sms", consents: [{ documentId: "d1", version: "1.1" }, { documentId: "d2", version: "1.0" }] } as never);
    const body = JSON.parse(String((net.mock.calls[0][1] as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({ consent_accepted: true, accepted_consents: [{ document_id: "d1", version: "1.1" }, { document_id: "d2", version: "1.0" }] });
    expect(Object.keys(body)).not.toContain("consents");
    expect(body).not.toHaveProperty("include_standards");
    await registerStart({ role: "advokat", name: "A B", phone: "+998901112233", password: "x", otpDeliveryMethod: "sms", consents: [{ documentId: "d1", version: "1.0" }] } as never);
    expect(JSON.parse(String((net.mock.calls[1][1] as RequestInit).body))).toMatchObject({ role: "advokat", include_standards: true });
  });
});
