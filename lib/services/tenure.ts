// An advocate's years of practice as the backend counts them from the
// verified certificate, minus suspensions (contract 2026-10-29 §4.4) — read
// wherever a payload carries them. null = not sent.
// Shown as whole completed years: the backend's fractional figure divides the
// active days by 365.25, so exactly 15 years (5475 days) arrives as 14.99 and
// was printed as "14.99 …". The day count, when sent, is the exact source.
export function verifiedAdvocateYears(d: Record<string, unknown>): number | null {
  const days = d.advocate_active_experience_days;
  if (days !== null && days !== undefined && days !== "" && Number.isFinite(Number(days))) {
    return Math.max(0, Math.floor(Number(days) / 365));
  }
  const v = d.advocate_active_experience_years;
  if (v === null || v === undefined || v === "" || !Number.isFinite(Number(v))) return null;
  // 14.99 → 15, 6.84 → 6: forgive only the 365 vs 365.25 rounding.
  return Math.max(0, Math.floor(Number(v) + 0.02));
}
