"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/i18n/navigation";
import CopilotLauncher from "@/components/copilot/CopilotLauncher";
import ServiceCatalog, { orderHref } from "@/components/services/ServiceCatalog";
import ServiceTabs, { DOCUMENTS_HREF, ServiceShortcuts } from "@/components/services/ServiceTabs";
import { getServicePassport } from "@/lib/services/backend";

// "Xizmatlar": the services with a search, then the order page. ?q and ?area
// narrow the list. ?service=<id> (the AI's offers and old links) goes
// straight to that service: its document builder when it has one, its order
// page otherwise. ?cat was the document catalogue, which has its own page now.
export default function ClientServices() {
  const params = useSearchParams();
  const locale = useLocale();
  const router = useRouter();
  const [first] = useState(() => ({ q: (params.get("q") ?? "").slice(0, 200), area: params.get("area") ?? "", service: params.get("service") ?? "", cat: params.get("cat") ?? "", subcat: params.get("subcat") ?? "" }));
  const moved = first.cat ? `${DOCUMENTS_HREF}?${new URLSearchParams({ cat: first.cat, ...(first.subcat ? { subcat: first.subcat } : {}) })}` : "";

  // `replace`: with push, Back would read the old address and bounce again.
  useEffect(() => {
    if (moved) router.replace(moved);
  }, [moved, router]);
  useEffect(() => {
    if (!first.service || moved) return;
    let alive = true;
    getServicePassport(first.service, locale).then(
      ({ service: s }) => alive && s.id && router.replace(s.documentTemplateId ? `/portal/client/services/document/${encodeURIComponent(s.id)}` : orderHref(s.id)),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [first.service, moved, locale, router]);

  return (
    <div className="svpage">
      <div className="svpage__h">
        <ServiceTabs on="services" />
        <CopilotLauncher surface="service_catalog" context={{}} />
      </div>
      <ServiceCatalog initialQuery={first.q} initialArea={first.area} />
      <ServiceShortcuts />
    </div>
  );
}
