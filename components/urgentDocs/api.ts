import { HOTLINE, HOTLINE_TEL } from "@/lib/contact";
import { asArr, asDict, asNum, asStr, http } from "@/lib/http";

export type DocSpace = "web" | "pro" | "admin";
export const isDocSpace = (v: string): v is DocSpace => v === "web" || v === "pro" || v === "admin";

export type CatalogEntry = { code: string; title: string; price: number | null; minutes: number | null; revision: number; enabled: boolean };
export type DocItem = {
  id: string;
  code: string;
  title: string;
  status: string;
  description: string;
  createdAt: string;
  deadlineAt: string | null;
  result: string;
  paymentUrl: string | null;
  amount: number;
  revision: number;
};
export type OfferTimeout = { revision: number; seconds: number };
export type DocsState = { manage: boolean; role: string; catalog: CatalogEntry[]; items: DocItem[]; offerTimeout?: OfferTimeout };
export type DocProvider = "click" | "atmos";

const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function toItem(raw: unknown): DocItem {
  const r = asDict(raw);
  const url = asStr(r.payment_url);
  return {
    id: r.id == null ? "" : String(r.id),
    code: asStr(r.code),
    title: asStr(r.title),
    status: asStr(r.status),
    description: asStr(r.description),
    createdAt: asStr(r.created_at),
    deadlineAt: asStr(r.deadline_at) || null,
    result: asStr(r.result),
    paymentUrl: url || null,
    amount: asNum(r.amount),
    revision: asNum(r.revision),
  };
}

export async function getDocs(signal?: AbortSignal): Promise<DocsState> {
  const d = asDict(await http<unknown>("/workspace/urgent-documents", { signal }));
  return {
    manage: d.manage === true,
    offerTimeout: d.manage === true && d.offer_timeout ? {
      revision: asNum(asDict(d.offer_timeout).revision),
      seconds: asNum(asDict(d.offer_timeout).seconds),
    } : undefined,
    role: asStr(d.role),
    catalog: asArr(d.catalog).map((raw): CatalogEntry => {
      const r = asDict(raw);
      return {
        code: asStr(r.code),
        title: asStr(r.title),
        price: numOrNull(r.price),
        minutes: numOrNull(r.minutes),
        revision: asNum(r.revision),
        enabled: r.enabled === true,
      };
    }),
    items: asArr(d.items).map(toItem),
  };
}

export async function saveTimeout(body: OfferTimeout): Promise<void> {
  await http("/workspace/urgent-documents/offer-timeout", { method: "PUT", body: JSON.stringify(body) });
}

export async function saveCatalog(code: string, body: { price: number; minutes: number; revision: number; enabled: boolean }): Promise<void> {
  await http(`/workspace/urgent-documents/catalog/${encodeURIComponent(code)}`, { method: "PUT", body: JSON.stringify(body) });
}

export async function createDoc(body: { code: string; revision: number; description: string; provider: DocProvider }): Promise<DocItem> {
  return toItem(await http<unknown>("/workspace/urgent-documents", { method: "POST", body: JSON.stringify(body) }));
}

export async function saveResult(id: string, body: { text: string; deliver: boolean; revision: number }): Promise<void> {
  await http(`/workspace/urgent-documents/${encodeURIComponent(id)}/result`, { method: "PUT", body: JSON.stringify(body) });
}

export const safePayUrl = (u: string | null): string | null => {
  if (!u) return null;
  try {
    return new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};

export const money = (n: number): string => `${new Intl.NumberFormat("uz-UZ").format(n).replace(/ /g, " ")} so'm`;

export function duration(min: number): string {
  if (min < 60) return `${min} daqiqa`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} soat ${m} daqiqa` : `${h} soat`;
}

export function when(iso: string | null): string {
  if (!iso) return "—";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "—";
  return t.toLocaleString("uz-UZ", { day: "2-digit", month: "long", hour: "2-digit", minute: "2-digit" });
}

export const STATUS: Record<string, { label: string; tone: "mute" | "ok" | "warn" | "bad" | "info" }> = {
  payment_pending: {label:"To‘lov kutilmoqda",tone:"warn"},
  ready_for_assignment: {label:"Navbatchi advokat izlanmoqda",tone:"info"},
  lawyer_offered: {label:"Advokat javobi kutilmoqda",tone:"info"},
  pending_payment: { label: "To'lov kutilmoqda", tone: "warn" },
  awaiting_payment: { label: "To'lov kutilmoqda", tone: "warn" },
  paid: { label: "To'langan", tone: "info" },
  assigned: { label: "Advokatga topshirilgan", tone: "info" },
  in_progress: { label: "Tayyorlanmoqda", tone: "info" },
  draft: { label: "Qoralama", tone: "info" },
  delivered: { label: "Topshirilgan", tone: "ok" },
  completed: { label: "Tayyor", tone: "ok" },
  cancelled: { label: "Bekor qilingan", tone: "bad" },
  failed: { label: "To'lov amalga oshmadi", tone: "bad" },
};
export const statusOf = (s: string) => STATUS[s] ?? { label: s || "—", tone: "mute" as const };
export const isDone = (s: string) => s === "delivered" || s === "completed";

export const OPERATOR_TEL = HOTLINE_TEL.slice(4);
export const OPERATOR_LABEL = HOTLINE;
