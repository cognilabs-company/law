// The help centre's round-the-clock number (guide 2026-12-26), shown before
// GET /service-options answers and wherever that request is not worth making.
export const SUPPORT_LINE = "+998555040111";
export const telHref = (phone: string): string => `tel:${phone.replace(/[^+\d]/g, "")}`;
export function prettyLine(phone: string): string {
  const m = /^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone.replace(/[^+\d]/g, ""));
  return m ? `+998 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}
