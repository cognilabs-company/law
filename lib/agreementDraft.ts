// The seller's unsent agreement (order page): kept in this tab per account,
// order and replaced version, so a reload does not lose a long legal text.
// Dropped once the agreement is created, on Cancel, and on sign-out.
import type { AgreementDraft } from "@/lib/services/serviceWorkflow";

const PREFIX = "lexgo_agreement_draft:";
export type SavedAgreementDraft = { draft: AgreementDraft; way: "app" | "docx" };

export const agreementDraftKey = (userId: string, orderId: string, replacesId = ""): string => `${PREFIX}${userId}:${orderId}:${replacesId}`;

export function readAgreementDraft(key: string): SavedAgreementDraft | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) ?? "null") as SavedAgreementDraft | null;
    const d = v?.draft;
    if (!d || (v.way !== "app" && v.way !== "docx")) return null;
    const texts = [d.templateId, d.organizationId, d.subject, d.scope, d.terms, d.workDeadline, d.travelTerms, d.requestId];
    return texts.every((x) => typeof x === "string") && d.requestId ? v : null;
  } catch {
    return null;
  }
}

export function saveAgreementDraft(key: string, v: SavedAgreementDraft): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable or full: the form still works */
  }
}

export function dropAgreementDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

export function clearAgreementDrafts(): void {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
}
