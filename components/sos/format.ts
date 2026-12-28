import { fmtUzs } from "@/lib/money";
import { URGENT_DOC_CODES, attendanceStage, faultOf } from "@/lib/services/workspaceSos";
import { docCodeByName, sosStage, type SosRecord } from "@/lib/services/clientSos";

type T = (key: string, values?: Record<string, string | number>) => string;

// Shared wording for the SOS screens: so'm, minutes as "1 soat 30 daqiqa",
// and an error turned into one safe sentence (never the server's raw text).
export const sum = (t: T, n: number | null): string => (n === null ? t("common.noValue") : t("common.sum", { n: fmtUzs(n) }));

export function minutesText(t: T, n: number | null): string {
  if (n === null || !Number.isFinite(n)) return t("common.noValue");
  if (n < 60) return t("common.minutes", { n });
  if (n >= 1440 && n % 1440 === 0) return t("common.days", { d: n / 1440 });
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? t("common.hours", { h, m }) : t("common.hoursOnly", { h });
}

export function faultText(t: T, e: unknown): string {
  const f = faultOf(e);
  if (f === "offline") return t("common.offline");
  if (f === "denied") return t("common.denied");
  if (f === "gone") return t("common.gone");
  if (f === "busy") return t("common.busy");
  if (f === "payment") return t("common.payment");
  if (f === "invalid") return t("common.invalid");
  return t("common.error");
}

// The nine urgent documents by their code (the backend sends an Uzbek name).
// Where only the name came, the code is found by it; a document this list
// does not know keeps the server's name.
export function docTitle(t: T, code: string, name: string): string {
  const k = (URGENT_DOC_CODES as readonly string[]).includes(code) ? code : docCodeByName(name);
  return k ? t(`doc.kind.${k}`) : name || t("doc.title");
}

// The situation a call for help was opened with (SOS_CATEGORIES).
const SITUATIONS = ["arrest", "police", "search", "court", "contract", "detention", "interrogation", "traffic_accident", "inspection", "urgent", "other"];
export const situation = (t: T, category: string): string => t(`op.cat.${SITUATIONS.includes(category) ? category : "other"}`);

// What an offer is about, in words: the document, the situation, or — for a
// visit, whose kind line says it already — whatever summary the server sent.
export function offerSummary(t: T, o: { kind: string; summary: string }): string {
  if (o.kind === "urgent_document") return o.summary ? docTitle(t, "", o.summary) : "";
  if (o.kind === "urgent_attendance") return o.summary === "Tergov yoki sudda ishtirok" ? "" : o.summary;
  return o.summary || (o.kind && SITUATIONS.includes(o.kind) ? situation(t, o.kind) : "");
}

// A case of any kind in one line: its name, its state in words and the
// state's colour (cards, history, the dashboard).
export type CaseTone = "blue" | "warn" | "ok" | "gray";
const DOC_STATES = ["payment_pending", "ready_for_assignment", "lawyer_offered", "assigned", "completed", "review_required", "expired", "cancelled"];
export function caseHead(t: T, r: Pick<SosRecord, "kind" | "status" | "category" | "title">): { title: string; status: string; note: string; tone: CaseTone } {
  const s = r.status === "canceled" ? "cancelled" : r.status;
  if (r.kind === "document") {
    const st = DOC_STATES.includes(s) ? s : "other";
    const note = st === "payment_pending" ? t("doc.draftNote") : st === "ready_for_assignment" || st === "lawyer_offered" ? t("doc.searchNote") : st === "review_required" ? t("doc.reviewNote") : st === "expired" ? t("doc.expiredNote") : st === "cancelled" ? t("doc.cancelledNote") : "";
    return { title: docTitle(t, "", r.title), status: t(`doc.status.${st}`), note, tone: st === "completed" ? "ok" : st === "payment_pending" || st === "review_required" ? "warn" : st === "expired" || st === "cancelled" ? "gray" : "blue" };
  }
  if (r.kind === "attendance") {
    const st = attendanceStage(s);
    const status = st === "closed" ? (s === "expired" ? t("att.expired") : s === "cancelled" ? t("att.cancelled") : t("att.stage.closed.t")) : t(`att.stage.${st}.t`);
    const note = st === "closed" ? (s === "expired" ? t("att.expiredNote") : s === "cancelled" ? t("att.cancelledNote") : "") : st === "choose" || st === "visitPay" || st === "confirmed" ? "" : t(`att.stage.${st}.s`);
    return { title: t("att.title"), status, note, tone: st === "done" || st === "confirmed" || st === "arrived" ? "ok" : st === "closed" ? "gray" : st === "pay" || st === "choose" || st === "visitPay" || st === "review" ? "warn" : "blue" };
  }
  const st = sosStage(s);
  return {
    title: situation(t, r.category),
    status: t(`op.status.${st}`),
    note: t(`op.note.${st}`),
    tone: st === "pay" ? "warn" : st === "assigned" || st === "travel" || st === "arrived" || st === "done" ? "ok" : st === "cancelled" || st === "falseAlarm" || st === "expired" ? "gray" : "blue",
  };
}
