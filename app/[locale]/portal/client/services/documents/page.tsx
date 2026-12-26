"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import Modal from "@/components/admin/Modal";
import CopilotLauncher from "@/components/copilot/CopilotLauncher";
import { IconPlus } from "@/components/icons";
import NewDocumentOrder from "@/components/portal/NewDocumentOrder";
import TemplateCatalog from "@/components/portal/docCatalog/TemplateCatalog";
import ServiceTabs, { ServiceShortcuts } from "@/components/services/ServiceTabs";
import { useAiModal } from "@/lib/ai/registry";

// The ready documents: the catalogue reads the templates themselves
// (GET /document-templates). ?cat, ?subcat and ?q open it narrowed.
export default function ClientDocumentCatalog() {
  const t = useTranslations("portal.client.services");
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  useAiModal("documents.create.modal", () => setOpen(true));
  return (
    <div className="mkt svpage">
      <ServiceTabs on="documents" />
      <ServiceShortcuts />
      <TemplateCatalog
        initialCategory={params.get("cat") ?? ""}
        initialQuery={params.get("q") ?? ""}
        actions={
          <>
            <CopilotLauncher surface="service_catalog" context={{}} />
            <button type="button" className="btn btn--grad btn--sm" onClick={() => setOpen(true)} data-ai-target="button:create-document" data-ai-id="documents.create.open">
              <IconPlus />
              {t("newDocOrder")}
            </button>
          </>
        }
      />
      <Modal open={open} onClose={() => setOpen(false)} title={t("newDocOrder")} wide>
        <div data-ai-id="documents.create.modal" data-ai-type="modal" data-ai-label={t("newDocOrder")}>
          <NewDocumentOrder onClose={() => setOpen(false)} />
        </div>
      </Modal>
    </div>
  );
}
