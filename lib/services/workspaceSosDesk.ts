// The operator's side of SOS (2026-12-21 web guide §4 A): the shared queue,
// taking a call for help, naming the practice area, the payment link and the
// advocate. The server allows each step only in its own state.
import { asArr, asDict, asStr, http } from "@/lib/http";

export type DeskItem = { id: string; status: string; kind: string; region: string; direction: string; specialty: string; paid: boolean; mine: boolean; deadlineAt: string; createdAt: string };
export type DeskCase = DeskItem & { description: string; destination: string; clientId: string; roomId: string; callId: string; advocateId: string; hasPayment: boolean; location: "" | "requested" | "granted" };
export type DeskQueue = { items: DeskItem[]; specialties: string[] };

const when = (v: unknown) => (Number.isFinite(Date.parse(asStr(v))) ? asStr(v) : "");
export function deskItemOf(raw: unknown): DeskItem {
  const d = asDict(raw);
  return {
    id: asStr(d.id),
    status: asStr(d.status).toLowerCase(),
    kind: asStr(d.category),
    region: asStr(d.region),
    direction: asStr(d.direction),
    specialty: asStr(d.specialty),
    paid: asStr(d.payment_status) === "paid",
    // The queue holds only unclaimed work and the operator's own.
    mine: !!asStr(d.operator_user_id),
    deadlineAt: when(d.lawyer_accept_deadline_at),
    createdAt: when(d.created_at),
  };
}
export async function getSosDesk(signal?: AbortSignal): Promise<DeskQueue> {
  const d = asDict(await http("/workspace/sos?space=crm", { signal }));
  return { items: asArr(d.items).map(deskItemOf).filter((x) => x.id), specialties: asArr(d.specialties).map((x) => asStr(x)).filter(Boolean) };
}
export function deskCaseOf(raw: unknown): DeskCase {
  const d = asDict(raw);
  const loc = asStr(d.location_permission_status);
  return {
    ...deskItemOf(raw),
    description: asStr(d.description),
    destination: asStr(d.destination),
    clientId: asStr(d.client_user_id),
    roomId: asStr(d.chat_room_id),
    callId: asStr(d.operator_call_id),
    advocateId: asStr(d.assigned_seller_user_id),
    hasPayment: !!asStr(d.payment_id),
    location: loc === "granted" || loc === "requested" ? loc : "",
  };
}
export async function getSosCase(id: string, signal?: AbortSignal): Promise<DeskCase> {
  return deskCaseOf(await http(`/sos/${encodeURIComponent(id)}`, { signal }));
}

// Where a case stands for the operator. An overdue urgent document already
// has its advocate: the operator takes it to follow up, not to reassign.
export type DeskStage = "take" | "talk" | "pay" | "assign" | "offered" | "working";
export function deskStage(x: Pick<DeskItem, "status" | "mine">): DeskStage {
  if (!x.mine) return "take";
  if (x.status === "operator_connected") return "talk";
  if (x.status === "payment_pending") return "pay";
  if (x.status === "ready_for_assignment") return "assign";
  if (x.status === "lawyer_offered") return "offered";
  return x.status.startsWith("operator_") ? "take" : "working";
}
// The server has no way to take an escalated visit: a manager assigns it.
export const takeable = (x: Pick<DeskItem, "kind">) => x.kind !== "urgent_attendance";

const desk = (id: string, path: string) => `/call-center/sos/${encodeURIComponent(id)}/${path}`;
const post = (id: string, path: string, body: object = {}) => http(desk(id, path), { method: "POST", body: JSON.stringify(body) });

// `call`: the raw call session of a call for help; urgent documents have none.
export async function claimSos(id: string): Promise<{ call: unknown }> {
  return { call: asDict(await post(id, "claim")).call ?? null };
}
export async function setSosArea(id: string, direction: string, specialty: string): Promise<void> {
  await post(id, "direction", { direction, specialty });
}
export async function askSosLocation(id: string): Promise<void> {
  await post(id, "location-request");
}
export const SOS_PROVIDERS = ["click", "atmos"] as const;
export type SosProvider = (typeof SOS_PROVIDERS)[number];
export const SOS_SUM_MAX = 2_147_483_647;
export async function sendSosPayment(id: string, amount: number, provider: SosProvider): Promise<void> {
  await post(id, "payment", { amount, provider });
}
export async function closeSos(id: string, status: "cancelled" | "false_alarm"): Promise<void> {
  await http(`/sos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) });
}

export type Candidate = { id: string; name: string; internal: boolean; region: string; rating: number; years: number; km: number | null; online: boolean };
export async function getSosCandidates(id: string, signal?: AbortSignal): Promise<Candidate[]> {
  const d = asDict(await http(desk(id, "candidates"), { signal }));
  return asArr(d.direction_matched)
    .map((v) => {
      const x = asDict(v);
      const km = x.distance_km;
      return { id: asStr(x.user_id) || asStr(x.lawyer_user_id), name: asStr(x.name), internal: x.internal === true, region: asStr(x.region), rating: Number(x.rating) || 0, years: Number(x.total_experience_years) || 0, km: typeof km === "number" ? km : null, online: x.online === true };
    })
    .filter((x) => x.id);
}
export async function offerSos(id: string, sellerId: string): Promise<void> {
  await post(id, "offer-lawyer", { seller_user_id: sellerId });
}

const DESK_EVENTS = new Set(["sos.operator_incoming_call", "sos.operator_call_claimed", "sos.offer_response", "sos.location_updated"]);
export const isDeskEvent = (ev: Record<string, unknown>) => DESK_EVENTS.has(asStr(ev.event) || asStr(ev.type));
