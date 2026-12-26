import { asDict, asNum, asStr, http } from "@/lib/http";
import type { Tier } from "@/lib/services/serviceSelection";

// The superadmin's side of family plans, service levels and the help centre
// (guide 2026-12-26).
export type AccessSettings = { reviewerId: string; phone: string; cooldownDays: number; asapMinutes: number; dayMinutes: number; voiceEnabled: boolean };

const norm = (raw: unknown, voice = false): AccessSettings => {
  const d = asDict(raw);
  return {
    reviewerId: asStr(d.reviewer_id),
    phone: asStr(d.phone),
    cooldownDays: asNum(d.cooldown_days),
    asapMinutes: asNum(d.asap_minutes),
    dayMinutes: asNum(d.day_minutes),
    voiceEnabled: "voice_enabled" in d ? d.voice_enabled === true : voice,
  };
};

export const getAccessSettings = async (signal?: AbortSignal): Promise<AccessSettings> => norm(await http("/admin/service-options", { signal }));

// The reviewer is part of every save: the backend asks for it each time, and
// an empty one takes the right away.
export async function saveAccessSettings(s: AccessSettings): Promise<AccessSettings> {
  return norm(
    await http("/admin/service-options", {
      method: "PUT",
      body: JSON.stringify({ reviewer_id: s.reviewerId, phone: s.phone, cooldown_days: s.cooldownDays, asap_minutes: s.asapMinutes, day_minutes: s.dayMinutes }),
    }),
    s.voiceEnabled,
  );
}

export async function setVoiceReception(enabled: boolean): Promise<boolean> {
  return asDict(await http(`/admin/service-options/voice?enabled=${enabled}`, { method: "PUT" })).enabled === true;
}

export const COVERAGES = ["none", "couple", "premium"] as const;
export type Coverage = (typeof COVERAGES)[number];
export async function setPlanCoverage(planId: string, coverage: Coverage): Promise<Coverage> {
  const got = asStr(asDict(await http(`/admin/family/plans/${encodeURIComponent(planId)}?coverage=${coverage}`, { method: "PUT" })).scope);
  return COVERAGES.find((c) => c === got) ?? coverage;
}

export type TierRates = Record<Tier, number>;
const rates = (raw: unknown): TierRates => {
  const d = asDict(raw);
  return { trusted: asNum(d.trusted), experienced: asNum(d.experienced), expert: asNum(d.expert) };
};
export const getTierRates = async (serviceId: string, signal?: AbortSignal): Promise<TierRates> => rates(await http(`/admin/services/${encodeURIComponent(serviceId)}/tiers`, { signal }));
export const saveTierRates = async (serviceId: string, r: TierRates): Promise<TierRates> => rates(await http(`/admin/services/${encodeURIComponent(serviceId)}/tiers`, { method: "PUT", body: JSON.stringify(r) }));

// 1…10, at most two decimals, each level dearer than the one before.
export function tierRatesProblem(r: TierRates): "range" | "order" | "" {
  const all = [r.trusted, r.experienced, r.expert];
  if (all.some((n) => !Number.isFinite(n) || n < 1 || n > 10 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6)) return "range";
  return r.trusted < r.experienced && r.experienced < r.expert ? "" : "order";
}

// A count the backend did not send is unknown, never zero.
export type SupportOverview = { tickets: number | null; handoffs: number | null; statuses: [string, number][]; reasons: [string, number][] };
export function normSupportOverview(raw: unknown): SupportOverview {
  const d = asDict(raw);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const rows = (v: unknown) => Object.entries(asDict(v)).filter((x): x is [string, number] => typeof x[1] === "number").sort((a, b) => b[1] - a[1]);
  return { tickets: n(d.tickets), handoffs: n(d.handoffs), statuses: rows(d.statuses), reasons: rows(d.reasons) };
}
export const getSupportOverview = async (signal?: AbortSignal): Promise<SupportOverview> => normSupportOverview(await http("/admin/support/overview", { signal }));
