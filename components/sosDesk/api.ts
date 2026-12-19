import { asArr, asDict, asStr, http } from "@/lib/http";

export type SosSpace = "crm" | "pro";
export const isSosSpace = (v: string): v is SosSpace => v === "crm" || v === "pro";

export type SosItem = {
  id: string;
  status: string;
  category: string;
  title: string;
  description: string;
  region: string;
  direction: string;
  specialty: string;
  createdAt: string;
  operatorUserId: string;
  sellerUserId: string;
  paymentStatus: string;
  deadlineAt: string;
  destination: string;
};

export type Candidate = { userId: string; name: string; internal: boolean; distanceKm: number | null };

export const DIRECTIONS = ["civil", "economic", "administrative", "criminal"] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const PROVIDERS = ["click", "atmos"] as const;
export type Provider = (typeof PROVIDERS)[number];

const sid = (v: unknown): string => (v == null ? "" : String(v));

export async function getSos(space: SosSpace, signal?: AbortSignal): Promise<{ items: SosItem[]; specialties: string[] }> {
  const d = asDict(await http<unknown>(`/workspace/sos?space=${space}`, { signal }));
  const items = asArr(d.items).map((raw): SosItem => {
    const r = asDict(raw);
    return {
      id: sid(r.id),
      status: asStr(r.status),
      category: asStr(r.category),
      title: asStr(r.title),
      description: asStr(r.description),
      region: asStr(r.region),
      direction: asStr(r.direction),
      specialty: asStr(r.specialty),
      createdAt: asStr(r.created_at),
      operatorUserId: sid(r.operator_user_id),
      sellerUserId: sid(r.assigned_seller_user_id),
      paymentStatus: asStr(r.payment_status),
      deadlineAt: asStr(r.lawyer_accept_deadline_at),
      destination: asStr(r.destination),
    };
  });
  return { items: items.filter((i) => i.id), specialties: asArr(d.specialties).filter((s): s is string => typeof s === "string") };
}

const enc = encodeURIComponent;
const post = (path: string, body: unknown) => http(path, { method: "POST", body: JSON.stringify(body) });

export const claimSos = (id: string) => post(`/call-center/sos/${enc(id)}/claim`, {});
export const setDirection = (id: string, direction: Direction, specialty?: string) =>
  post(`/call-center/sos/${enc(id)}/direction`, specialty ? { direction, specialty } : { direction });
export const requestPayment = (id: string, amount: number, provider: Provider) =>
  post(`/call-center/sos/${enc(id)}/payment`, { amount, provider });
export const offerLawyer = (id: string, sellerUserId: string) =>
  post(`/call-center/sos/${enc(id)}/offer-lawyer`, { seller_user_id: sellerUserId });
export const respondOffer = (id: string, decision: "accept" | "reject") =>
  post(`/marketplace/me/sos/${enc(id)}/offer-response`, { decision });
export const advanceSos = (id: string, status: string, destination?: string) =>
  http(`/sos/${enc(id)}`, { method: "PATCH", body: JSON.stringify(destination ? { status, destination } : { status }) });

export async function getCandidates(id: string, signal?: AbortSignal): Promise<Candidate[]> {
  const d = asDict(await http<unknown>(`/call-center/sos/${enc(id)}/candidates`, { signal }));
  const list = asArr(d.direction_matched).map((raw): Candidate => {
    const r = asDict(raw);
    const km = typeof r.distance_km === "number" && Number.isFinite(r.distance_km) ? r.distance_km : null;
    return { userId: sid(r.user_id), name: asStr(r.name, "Nomsiz"), internal: r.internal === true, distanceKm: km };
  });
  return list
    .filter((c) => c.userId);
}
