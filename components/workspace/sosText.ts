"use client";

import { useTranslations } from "next-intl";
import { specialtyKey } from "@/lib/services/workspaceSos";

// Words for the server's SOS codes; an unknown code reads as a plain "SOS".
export function useSosKind(): (kind: string) => string {
  const t = useTranslations("ws.sosDesk");
  return (kind) => (t.has(`kinds.${kind}`) ? t(`kinds.${kind}`) : t("kinds.other"));
}
export function useSpecialtyName(): (v: string) => string {
  const t = useTranslations("wsos.pro.spec");
  return (v) => {
    const k = specialtyKey(v);
    return k ? t(k) : v;
  };
}
