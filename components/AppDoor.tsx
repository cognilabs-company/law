"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { APP, publicOrigin } from "@/lib/spaces";
import { IconShieldCheck } from "@/components/icons";

// A section's own domain (apps/<name>), opened with an account that has no
// work there. Sending the person on would land them on another domain's sign-in
// and bring them back here for good, so the page says it and lets them change
// the account.
export default function AppDoor() {
  const t = useTranslations("ws.space");
  const td = useTranslations("ws.reports.spaces");
  const { session, logout, refreshPermissions } = useAuth();
  // Rights given since the sign-in, or missing from its answer, open the page.
  useEffect(() => {
    void refreshPermissions();
  }, [refreshPermissions]);
  return (
    <div className="portal portal--redirect">
      <section className="app-door" role="alert" data-app-door={APP}>
        <span className="app-door__i"><IconShieldCheck /></span>
        <p className="app-door__s">{APP === "pro" ? t("pro") : APP ? td(APP) : ""}</p>
        <h1>{t("door.title")}</h1>
        <p>{t("door.text", { name: session?.name || session?.phone || "" })}</p>
        <div className="app-door__b">
          <button type="button" className="btn btn--pri" onClick={() => logout()}>{t("door.switch")}</button>
          <a className="btn btn--line" href={publicOrigin()}>{t("door.site")}</a>
        </div>
      </section>
    </div>
  );
}
