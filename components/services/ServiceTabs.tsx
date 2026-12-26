"use client";

import "./services.css";
import { useTranslations } from "next-intl";
import { ArrowRight, BriefcaseBusiness, FileText, Siren, Sparkles } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useRoleNav } from "@/components/RoleNavHost";

export const SERVICES_HREF = "/portal/client/services";
export const DOCUMENTS_HREF = "/portal/client/services/documents";

// Services and the ready documents a client fills in alone: two pages of one
// section, so each has its own address.
export default function ServiceTabs({ on }: { on: "services" | "documents" }) {
  const t = useTranslations("svc.tabs");
  return (
    <nav className="svtabs" aria-label={t("label")}>
      <Link href={SERVICES_HREF} className="svtabs__i" aria-current={on === "services" ? "page" : undefined}>
        <BriefcaseBusiness aria-hidden="true" />
        {t("services")}
      </Link>
      <Link href={DOCUMENTS_HREF} className="svtabs__i" aria-current={on === "documents" ? "page" : undefined}>
        <FileText aria-hidden="true" />
        {t("documents")}
      </Link>
    </nav>
  );
}

// For a client who does not know which service it is, or cannot wait.
export function ServiceShortcuts() {
  const t = useTranslations("portal.client.services");
  const intakeHidden = useRoleNav().hides("/portal/client/intake");
  return (
    <div className="mkt__actions">
      {intakeHidden ? null : (
        <Link href="/portal/client/intake" className="mkt__act mkt__act--ai" data-ai-id="documents.actions.ai-help">
          <span className="mkt__act-i"><Sparkles /></span>
          <span className="mkt__act-t">
            <b>{t("aiHelp")}</b>
            <span>{t("aiHelpSub")}</span>
          </span>
          <ArrowRight />
        </Link>
      )}
      <Link href="/portal/client/sos" className="mkt__act mkt__act--sos" data-ai-id="documents.actions.urgent">
        <span className="mkt__act-i"><Siren /></span>
        <span className="mkt__act-t">
          <b>{t("urgent")}</b>
          <span>{t("urgentSub")}</span>
        </span>
        <ArrowRight />
      </Link>
    </div>
  );
}
