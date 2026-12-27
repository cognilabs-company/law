import { describe, expect, it } from "vitest";
import { fileSlug, isTextFile } from "@/lib/textFile";

describe("texts as files", () => {
  it("names the file after the document", () => {
    expect(fileSlug("Ommaviy oferta (2026)")).toBe("ommaviy-oferta-2026");
    expect(fileSlug("To‘lov bo'yicha kelishuv")).toBe("tolov-boyicha-kelishuv");
    expect(fileSlug("Общий договор №5")).toBe("общий-договор-5");
    expect(fileSlug("///")).toBe("document");
    expect(fileSlug(`${"a".repeat(59)} b`)).toBe("a".repeat(59));
  });
  it("takes only plain texts", () => {
    expect(isTextFile({ name: "shartnoma.TXT", type: "" })).toBe(true);
    expect(isTextFile({ name: "shartnoma.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })).toBe(false);
  });
});
