// Tezkor Himoya call-center hotline shown on SOS and urgent AI results.
export const HOTLINE = process.env.NEXT_PUBLIC_SUPPORT_HOTLINE || "+998 55 504 01 11";
export const HOTLINE_TEL = `tel:${HOTLINE.replace(/[^+\d]/g, "")}`;
