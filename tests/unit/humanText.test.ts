import { describe, expect, it } from "vitest";
import { codeLabel, fallbackText, freeText, humanText, isMachineText } from "@/lib/humanText";
import { stepTone } from "@/components/ui/StatusTimeline";
import { labelOf, statusLabel, statusSpecOf } from "@/lib/labels";

// A stand-in for next-intl's translator: only the keys given exist.
function tr(dict: Record<string, string>) {
  const t = ((key: string) => dict[key] ?? key) as ((key: string) => string) & { has: (key: string) => boolean };
  t.has = (key: string) => key in dict;
  return t;
}

describe("isMachineText", () => {
  it.each(["caller_cancelled", "open_pool", "seller.not_found", "payment:failed", "meeting-active", "pending", "callStatus", "[object Object]", '{"code":"x"}', "[1,2]", "3f2b9c1e-1234-4abc-9def-0123456789ab", "undefined", "null"])("%s is machine text", (v) => {
    expect(isMachineText(v)).toBe(true);
  });
  it.each(["Mijoz bekor qildi", "Toshkent", "YTH bo‘yicha konsultatsiya", "Клиент отменил", "Advokat", "Client cancelled the call", "2 soat", "Anna-Maria", "Ali Valiyev"])("%s is human text", (v) => {
    expect(isMachineText(v)).toBe(false);
  });
});

describe("humanText", () => {
  it("passes words through, trimmed", () => {
    expect(humanText("  Mijoz bekor qildi ")).toBe("Mijoz bekor qildi");
  });
  it("never returns a code, JSON or an object", () => {
    expect(humanText("caller_cancelled", "reason", "uz")).toBe("Boshqa sabab");
    expect(humanText("open_pool", "status", "ru")).toBe("Другой статус");
    expect(humanText('{"detail":"x"}', "generic", "en")).toBe("Other");
    expect(humanText({ code: "x" }, "status", "en")).toBe("Other status");
  });
  it("keeps empty values empty so callers keep their own placeholder", () => {
    expect(humanText("")).toBe("");
    expect(humanText(null)).toBe("");
    expect(humanText(undefined)).toBe("");
  });
  it("has a fallback for every kind in every language", () => {
    for (const loc of ["uz", "ru", "en"] as const) {
      for (const kind of ["status", "reason", "type", "generic"] as const) {
        const text = fallbackText(kind, loc);
        expect(text).toBeTruthy();
        expect(isMachineText(text)).toBe(false);
      }
    }
  });
});

describe("codeLabel", () => {
  const t = tr({ "reasons.caller_cancelled": "Qo‘ng‘iroq bekor qilindi", "reasons.missed": "Javob berilmadi" });
  it("translates a known code, also in another case", () => {
    expect(codeLabel(t, "reasons", "caller_cancelled", "reason")).toBe("Qo‘ng‘iroq bekor qilindi");
    expect(codeLabel(t, "reasons", "MISSED", "reason")).toBe("Javob berilmadi");
  });
  it("falls back to words or to the generic text, never the code", () => {
    expect(codeLabel(t, "reasons", "some_new_reason", "reason")).toBe("Boshqa sabab");
    expect(codeLabel(t, "reasons", "Mijoz o‘zi bekor qildi", "reason")).toBe("Mijoz o‘zi bekor qildi");
    expect(codeLabel(t, "reasons", "", "reason")).toBe("");
  });
});

describe("shared label helpers never show a code", () => {
  const tc = tr({ "status.cancelled": "Bekor qilindi" });
  it("statusLabel", () => {
    expect(statusLabel(tc, "cancelled")).toBe("Bekor qilindi");
    expect(statusLabel(tc, "brand_new_status")).toBe("Boshqa holat");
  });
  it("labelOf", () => {
    expect(labelOf(tc, "kind", "ytx_consultation")).toBe("Boshqa");
    expect(labelOf(tc, "kind", "Yo‘l-transport hodisasi")).toBe("Yo‘l-transport hodisasi");
  });
  it("statusSpecOf", () => {
    expect(statusSpecOf({}, "queued_for_review")?.label).toBe("Boshqa holat");
  });
});

describe("freeText (what a person or the backend wrote)", () => {
  it("keeps words, a single word included", () => {
    expect(freeText("tayyor")).toBe("tayyor");
    expect(freeText("Hujjat tayyor, imzolang")).toBe("Hujjat tayyor, imzolang");
    expect(freeText("Anna-Maria")).toBe("Anna-Maria");
  });
  it("replaces only what can only be a machine value", () => {
    expect(freeText("caller_cancelled", "reason", "uz")).toBe("Boshqa sabab");
    expect(freeText('{"a":1}', "generic", "en")).toBe("Other");
    expect(freeText("3f2b9c1e-1234-4abc-9def-0123456789ab", "generic", "en")).toBe("Other");
    expect(freeText("")).toBe("");
  });
});

describe("status tone reads whole words", () => {
  it.each([
    ["cancelled", "err"],
    ["unpaid", "err"],
    ["paid", "ok"],
    ["payment_pending", "info"],
    ["renewed", "info"],
    ["expired", "warn"],
    ["completed", "ok"],
    ["meeting_active", "info"],
  ])("%s → %s", (status, tone) => {
    expect(stepTone(status)).toBe(tone);
  });
});
