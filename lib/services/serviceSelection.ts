import { asArr, asDict, asNum, asStr, http, type Dict } from "@/lib/http";
import { normQuote, type PriceQuote } from "@/lib/services/priceOptions";
import { activePurchaseOf, marketErrorCode, purchaseOf, type MarketPurchase, type PurchaseAttachment, type PurchaseProvider, type PurchaseVoice } from "@/lib/services/marketplace";
import { travelIntakeFields, type TravelIntake } from "@/lib/services/serviceWorkflow";

// Ordering a service without picking a person (guide 2026-12-26): the client
// chooses the service, how to be contacted and what matters to them; the
// backend finds the specialist, prices the order and creates it.
// GET /services/{id}/preferences → POST /service-selection/quote →
// POST /service-selection/checkout. No price is ever computed here.

export const SPEEDS = ["asap", "today"] as const;
export type Speed = (typeof SPEEDS)[number];
export const CHANNELS = ["chat", "audio", "video"] as const;
export type Channel = (typeof CHANNELS)[number];
export const PRIORITIES = ["experience", "results", "rating", "speed", "nearby"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const EXPERIENCES = ["any", "up_to_5", "over_5"] as const;
export type Experience = (typeof EXPERIENCES)[number];
export const TIERS = ["trusted", "experienced", "expert"] as const;
export type Tier = (typeof TIERS)[number];
export const DIRECTIONS = ["civil", "economic", "administrative", "criminal"] as const;
export type Direction = (typeof DIRECTIONS)[number];

const pick = <T extends string>(all: readonly T[], v: unknown): T[] => {
  const got = asArr(v).map((x) => asStr(x));
  return all.filter((x) => got.includes(x));
};

export type TierOffer = { code: Tier; price: number; currency: string; available: boolean };

// GET /service-options, public: what the client site may offer at all.
export type ServiceOptions = {
  phone: string;
  speeds: Speed[];
  channels: Channel[];
  priorities: Priority[];
  maxPriorities: number;
  maxMb: { image: number; audio: number; document: number; video: number };
  showSpecialists: boolean;
  showUrgent: boolean;
};

export function normServiceOptions(raw: unknown): ServiceOptions {
  const d = asDict(raw);
  const mb = asDict(d.max_mb);
  const speeds = SPEEDS.filter((s) => s in asDict(d.contact_speeds));
  return {
    phone: asStr(d.phone).trim(),
    speeds: speeds.length ? speeds : [...SPEEDS],
    channels: pick(CHANNELS, d.contact_channels).length ? pick(CHANNELS, d.contact_channels) : [...CHANNELS],
    priorities: pick(PRIORITIES, d.priorities),
    maxPriorities: Math.max(1, asNum(d.max_priorities, 2)),
    maxMb: { image: asNum(mb.image, 10), audio: asNum(mb.audio, 20), document: asNum(mb.document, 20), video: asNum(mb.video, 50) },
    showSpecialists: d.show_specialist_catalog === true,
    showUrgent: d.show_urgent_catalog === true,
  };
}

export async function getServiceOptions(signal?: AbortSignal): Promise<ServiceOptions> {
  return normServiceOptions(await http("/service-options", { signal }));
}

export type ServicePreferences = ServiceOptions & {
  direction: string;
  directionRequired: boolean;
  tiers: TierOffer[];
  experience: Experience[];
};

export function normPreferences(raw: unknown): ServicePreferences {
  const d = asDict(raw);
  return {
    ...normServiceOptions(d),
    direction: asStr(d.practice_direction),
    directionRequired: d.practice_direction_required === true,
    tiers: asArr(d.specialist_tiers)
      .map((x) => {
        const t = asDict(x);
        return { code: asStr(t.code) as Tier, price: asNum(t.price), currency: asStr(t.currency, "UZS"), available: t.available === true };
      })
      .filter((t) => TIERS.includes(t.code)),
    experience: pick(EXPERIENCES, d.experience),
  };
}

export async function getServicePreferences(serviceId: string, direction = "", signal?: AbortSignal): Promise<ServicePreferences> {
  const qs = direction ? `?practice_direction=${encodeURIComponent(direction)}` : "";
  return normPreferences(await http(`/services/${encodeURIComponent(serviceId)}/preferences${qs}`, { signal }));
}

export type SelectionInput = {
  serviceId: string;
  note: string;
  direction: string;
  speed: Speed;
  // At least one; the first is the one the client prefers.
  channels: Channel[];
  tier: Tier | "";
  experience: Experience;
  region: string;
  language: string;
  priorities: Priority[];
  previousOrderId: string;
  dependentId: string;
  optionIds: string[];
  attachments: PurchaseAttachment[];
  voices: PurchaseVoice[];
  travel: TravelIntake | null;
  provider: PurchaseProvider | "";
};

export function selectionBody(i: SelectionInput): Dict {
  const preferences: Dict = {};
  if (i.tier) preferences.specialist_tier = i.tier;
  else if (i.experience !== "any") preferences.experience = i.experience;
  if (i.region) preferences.region = i.region;
  if (i.language) preferences.language = i.language;
  if (i.priorities.length) preferences.priorities = [...new Set(i.priorities)].slice(0, 2);
  if (i.previousOrderId) preferences.previous_order_id = i.previousOrderId;
  const note = i.note.trim();
  const body: Dict = {
    service_id: i.serviceId,
    note,
    contact_channels: [...new Set(i.channels)].slice(0, 3),
    contact_speed: i.speed,
    preferences,
    selected_option_ids: i.optionIds,
    details: { note },
    currency: "UZS",
  };
  if (i.direction) body.practice_direction = i.direction;
  if (i.dependentId) body.dependent_id = i.dependentId;
  if (i.provider) body.payment_provider = i.provider;
  if (i.travel) Object.assign(body, travelIntakeFields(i.travel));
  if (i.attachments.length) body.attachments = i.attachments.map((a) => ({ file_id: a.fileId, title: a.title }));
  if (i.voices.length) body.voice_messages = i.voices.map((v) => ({ file_id: v.fileId, duration_seconds: Math.max(1, Math.round(v.seconds)) }));
  return body;
}

// planDiscount: the client's plan already lowered total_price by this much; it
// is shown, never subtracted again.
export type SelectionQuote = PriceQuote & { tierFee: number | null; seniorFee: number | null; planDiscount: { percent: number; amount: number } | null };

export function normSelectionQuote(raw: unknown): SelectionQuote {
  const q = asDict(asDict(raw).quote);
  const fee = (v: unknown) => (typeof v === "number" ? v : null);
  const d = asDict(q.plan_discount);
  const amount = fee(d.discount_amount) ?? 0;
  return { ...normQuote({ quote: q }, []), tierFee: fee(q.tier_fee), seniorFee: fee(q.senior_fee), planDiscount: amount > 0 ? { percent: fee(d.discount_percent) ?? 0, amount } : null };
}

export async function quoteSelection(body: Dict, signal?: AbortSignal): Promise<SelectionQuote> {
  return normSelectionQuote(await http("/service-selection/quote", { method: "POST", body: JSON.stringify(body), signal }));
}

// The same body the client reviewed plus the amounts they agreed to: the
// backend refuses it (409 price_confirmation_required) if a price moved.
export function checkoutBody(body: Dict, q: SelectionQuote): Dict {
  return {
    ...body,
    confirmed_total: q.totalPrice,
    ...(q.tierFee !== null ? { confirmed_tier_fee: q.tierFee } : {}),
    ...(q.seniorFee !== null ? { confirmed_senior_fee: q.seniorFee } : {}),
  };
}

// An answer here means the order exists, never that it is paid.
export async function checkoutSelection(body: Dict, q: SelectionQuote): Promise<MarketPurchase> {
  const d = asDict(await http("/service-selection/checkout", { method: "POST", body: JSON.stringify(checkoutBody(body, q)) }));
  return purchaseOf({ order: { id: d.order_id, status: d.status }, payment: d.payment });
}

// What the client can do about a refusal.
export type SelectionFix = "requote" | "tier" | "experience" | "none" | "order" | "field";
const FIX: Record<string, SelectionFix> = {
  price_confirmation_required: "requote",
  specialist_tier_unavailable: "tier",
  senior_unavailable: "experience",
  senior_price_not_configured: "experience",
  senior_required: "experience",
  marketplace_seller_unavailable: "none",
  marketplace_order_already_active: "order",
};
export function selectionProblem(e: unknown): { code: string; fix: SelectionFix; orderId: string } {
  const code = marketErrorCode(e);
  return { code, fix: FIX[code] ?? "field", orderId: activePurchaseOf(e)?.orderId ?? "" };
}
