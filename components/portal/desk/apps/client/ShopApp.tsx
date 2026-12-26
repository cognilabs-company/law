"use client";

import { useTranslations } from "next-intl";
import ServiceCheckout from "@/components/checkout/ServiceCheckout";
import ServiceCatalog from "@/components/services/ServiceCatalog";
import { IconFileText } from "@/components/icons";
import { App, Tool, Toolbar } from "../../kit/kit";
import type { NativeProps } from "../../native";
import CatalogApp from "./CatalogApp";
import SiteInWindow from "./SiteInWindow";
import "./client.css";

// "Xizmatlar" on the desktop: the services with their search, one service's
// order, and — under their own address — the ready documents.
export default function ShopApp(props: NativeProps) {
  const { route, base, openApp, openLink } = props;
  const t = useTranslations("svc.tabs");
  const [path, query = ""] = route.split("?");
  const params = new URLSearchParams(query);
  if (/\/services\/(documents|document|template)(\/|$)/.test(path) || params.get("cat")) return <CatalogApp {...props} />;

  const home = `${base}/services`;
  const orderRoute = (id: string) => `${home}/order/${encodeURIComponent(id)}`;
  const id = /\/services\/order\/([^/?#]+)/.exec(path)?.[1] ?? params.get("service") ?? "";
  if (id)
    return (
      <App name="cshop">
        <SiteInWindow openLink={openLink}>
          <ServiceCheckout key={id} serviceId={decodeURIComponent(id)} onBack={() => openApp("services", home)} onOpenOrder={(order) => openLink({ appId: "", route: `/portal/client/marketplace-orders/${encodeURIComponent(order)}` })} />
        </SiteInWindow>
      </App>
    );
  return (
    <App name="cshop">
      <Toolbar title={t("services")} end={<Tool icon={<IconFileText />} label={t("documents")} onClick={() => openApp("services", `${home}/documents`)} />} />
      <SiteInWindow openLink={openLink}>
        <ServiceCatalog key={query} initialQuery={params.get("q") ?? ""} initialArea={params.get("area") ?? ""} onOrder={(s) => openApp("services", orderRoute(s.id))} onDocument={(s) => openApp("services", `${home}/document/${encodeURIComponent(s.id)}`)} />
      </SiteInWindow>
    </App>
  );
}
