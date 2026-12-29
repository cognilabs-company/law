"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";
import type { Role } from "@/lib/auth";
import { useUrlTab } from "@/lib/useUrlTab";
import MyIdGate from "@/components/identity/MyIdGate";
import Tabs from "@/components/ui/Tabs";
import { IconBell, IconShieldCheck } from "@/components/icons";
import { SellerNotifications, SellerSecurity } from "./SellerAccountPanels";
import SellerProfileEditor from "./SellerProfileEditor";

const REST = ["security", "notifications"] as const;

// A seller's profile page: the editor after MyID; before it, the check and
// the account's own settings (sign-in, devices, notifications, deletion).
export default function SellerProfileGate({ role }: { role: Role }) {
  return (
    <MyIdGate
      rest={
        <Suspense>
          <Rest role={role === "advocate" ? "advocate" : "lawyer"} />
        </Suspense>
      }
    >
      <SellerProfileEditor role={role} />
    </MyIdGate>
  );
}

function Rest({ role }: { role: "advocate" | "lawyer" }) {
  const t = useTranslations("portal.advocate.profile");
  const [tab, pick] = useUrlTab(REST, "security");
  return (
    <Tabs<(typeof REST)[number]>
      variant="side"
      items={[
        { key: "security", label: t("tabs.security"), hint: t("tabHint.security"), tone: "violet", icon: <IconShieldCheck />, panel: <SellerSecurity role={role} />, lazy: true },
        { key: "notifications", label: t("tabs.notifications"), hint: t("tabHint.notifications"), tone: "amber", icon: <IconBell />, panel: <SellerNotifications />, lazy: true },
      ]}
      value={tab}
      onChange={pick}
      label={t("tabsLabel")}
      aiId="profile"
      className="cprofile__tabs"
    />
  );
}
