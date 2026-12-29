import type { Page } from "@playwright/test";

// GET /auth/register/consents as the live server answers it (read
// 2026-12-26): Uzbek texts only, so ru and en come with a fallback mark.
const LONG = (head: string, last: string) => `${head}\n\n${Array.from({ length: 60 }, (_, i) => `${i + 1}.1. Test bandi: hujjat matnining ${i + 1}-qismi.\nIlova № ____`).join("\n\n")}\n\n${last}`;
const doc = (id: string, slug: string, version: string, title: string, last: string) => ({ id, slug, version, title, body: LONG(title.toUpperCase(), last) });
export const OFFER = doc("reg-offer", "registration_client_offer", "1.1", "Foydalanuvchi kelishuvi (oferta)", "Ofertaning oxirgi bandi.");
export const AGREEMENT = doc("reg-agreement", "registration_advocate_agreement", "1.0", "Advokat bilan hamkorlik shartnomasi", "Shartnomaning oxirgi bandi.");
export const STANDARDS = doc("reg-standards", "registration_advocate_standards", "1.0", "TezkorHimoya platformasida yuridik xizmat va yordam koʻrsatishning standartlari", "Standartlarning oxirgi bandi.");
export const LAWYER_OFFER = doc("reg-user-offer", "user_offer", "1.0", "Foydalanuvchi ofertasi", "Umumiy ofertaning oxirgi bandi.");
export const PRIVACY = doc("reg-privacy", "registration_privacy", "1.0", "Maxfiylik siyosati va shaxsga doir maʼlumotlarga ishlov berish tartibi", "Siyosatning oxirgi bandi.");
export type Doc = typeof OFFER;
export const served = (docs: Doc[], lang = "uz") =>
  docs.map((d) => ({ ...d, language: "uz", requested_language: lang, translation_fallback: lang !== "uz", available_languages: ["uz"], acceptance_required: true, is_active: true }));
export const registrationDocs = (_b: unknown, url: URL) =>
  served(({ advokat: url.searchParams.get("include_standards") === "true" ? [AGREEMENT, STANDARDS, PRIVACY] : [AGREEMENT, PRIVACY], yurist: [LAWYER_OFFER] } as Record<string, Doc[]>)[url.searchParams.get("role") ?? ""] ?? [OFFER, PRIVACY], url.searchParams.get("lang") ?? "uz");

// A half-finished sign-up at its last profile step.
export const atLastStep = (page: Page, type: "client" | "advocate" | "lawyer", extra: Record<string, unknown> = {}) =>
  page.addInitScript(
    ([t, more]) => {
      if (sessionStorage.getItem("reg-seeded")) return;
      sessionStorage.setItem("reg-seeded", "1");
      const profile = { firstName: "Dilnoza", lastName: "Karimova", name: "Dilnoza Karimova", region: "tashkent", directions: t === "client" ? [] : ["civil"], licenseNumber: "AB 123", specialization: "economicCivil", serviceRegions: ["tashkent"], languages: ["uz"], hourlyPrice: 300000 };
      localStorage.setItem("lexgo_reg_draft", JSON.stringify({ at: Date.now(), idx: t === "advocate" ? 6 : 2, draft: { accountType: t, phone: "+998901112233", phoneVerified: false, profile }, ...(more as object) }));
    },
    [type, extra] as const,
  );

// From the last form (the documents under it): the phone, then the way the code comes.
export const toMethod = async (page: Page, next = "Davom etish") => {
  const go = page.getByRole("button", { name: next, exact: true });
  await go.click();
  await page.locator('input[type="tel"]').waitFor();
  await go.click();
  await page.locator(".rfx-ways").waitFor();
};
