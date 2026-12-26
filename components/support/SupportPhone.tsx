"use client";

import "@/components/services/services.css";
import { useTranslations } from "next-intl";
import { IconPhone } from "@/components/icons";
import { useServiceOptions } from "@/lib/useServiceOptions";
import { prettyLine, telHref } from "@/lib/supportLine";

// The help centre's number as a call link, 24/7 (guide 2026-12-26): header,
// footer, sign-in, an order, a payment that went wrong, the help chat.
export default function SupportPhone({ className = "", hours = true, icon = true, aiId = "support.phone" }: { className?: string; hours?: boolean; icon?: boolean; aiId?: string }) {
  const t = useTranslations("svc.phone");
  const { options } = useServiceOptions();
  const shown = prettyLine(options.phone);
  return (
    <a href={telHref(options.phone)} className={`supline${className ? ` ${className}` : ""}`} data-ai-id={aiId}>
      <span className="sr-only">{t("aria", { phone: "" }).trim()} </span>
      {icon ? <IconPhone aria-hidden="true" /> : null}
      <span>{shown}</span>
      {hours ? <small>24/7</small> : null}
    </a>
  );
}
