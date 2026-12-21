import { fmtUzs } from "@/lib/money";
import { faultOf } from "@/lib/services/workspaceSos";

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
  if (f === "payment") return t("common.payment");
  if (f === "invalid") return t("common.invalid");
  return t("common.error");
}
