import { http } from "@/lib/http";

export const directions = { criminal: "Jinoyat", civil: "Fuqarolik", economic: "Iqtisodiy", administrative: "Ma’muriy" };
export type Direction = keyof typeof directions;
export type Space = "admin" | "pro" | "web";
export type Option = { label: string; price: number };
export type Rate = { direction: Direction; revision: number; fee: number; minutes: number; hold_minutes: number; enabled: boolean; options: Option[] };
export type Order = {
  id: string; direction: Direction; description: string; destination: string; room_id: string | null; active_call_id?: string | null;
  status: string; hold_until: string | null; checkout_url: string | null; amount: number;
  options: Option[]; selected: number | null; created_at: string;
};
export type Data = { role: string; manage: boolean; usage?: { remaining_seconds: number }; catalog: Rate[]; items: Order[] };
const path = "/workspace/attendance";
export const load = (signal: AbortSignal) => http<Data>(path, { signal });
export const send = (suffix: string, body: object) => http<Order>(path + suffix, { method: "POST", body: JSON.stringify(body) });
export const save = (direction: Direction, body: Omit<Rate, "direction">) =>
  http(path + "/catalog/" + direction, { method: "PUT", body: JSON.stringify(body) });
export const money = (sum: number) => new Intl.NumberFormat("uz-UZ").format(sum) + " so‘m";
export const day = (date: string) => new Date(date).toLocaleString("uz-UZ", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
