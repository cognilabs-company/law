"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import { asStr } from "@/lib/http";
import { subscribeUserEvents } from "@/lib/userSocket";
import { apiMe } from "@/lib/services/backend";
import { currentServerDeviceId, isThisDevice } from "@/lib/services/security";
import { DEVICES_CHANGED } from "./DevicesPanel";

// security.device_signed_out on the user's channel (contract 2026-12-03
// §1.4): this browser signed out from another device → sign out here too;
// any other device → an open devices list reads itself again. When the event
// names a device this tab can't place, one /auth/me tells: a revoked session
// fails its refresh and the usual "session expired" path takes over.
export default function DeviceSignOutHost() {
  const t = useTranslations("accountSecurity.devices");
  const { session, logout } = useAuth();
  const signedIn = Boolean(session?.token);
  useEffect(() => {
    if (!signedIn) return;
    return subscribeUserEvents((e) => {
      if (e.event !== "security.device_signed_out") return;
      const data = e.data && typeof e.data === "object" ? (e.data as Record<string, unknown>) : e;
      const id = asStr(data.device_id ?? data.id);
      if (isThisDevice(id)) {
        notify.warning(t("remoteSignedOut"), { id: "device-signed-out" });
        logout();
        return;
      }
      window.dispatchEvent(new Event(DEVICES_CHANGED));
      if (!id || !currentServerDeviceId()) void apiMe().catch(() => undefined);
    });
  }, [signedIn, logout, t]);
  return null;
}
