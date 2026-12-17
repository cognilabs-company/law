"use client";

import dynamic from "next/dynamic";
import { isCallCenterUser, sessionRoles, useAuth } from "@/lib/auth";

const PhonePanel = dynamic(() => import("./PhonePanel"), { ssr: false });

// The call-center phone (contract 2026-12-17 §3), mounted under AuthProvider
// in the locale layout so a call goes on from page to page. Only accounts
// that may have it load it; whether it then shows — telephony on, operator
// or supervisor — is the backend's answer to POST /phone/presence.
export default function PhoneDesk() {
  const { session } = useAuth();
  const mayHave = !!session?.id && (isCallCenterUser(session) || sessionRoles(session).includes("superadmin") || ["crm.calls.start", "crm.live_calls.view"].some((p) => session.permissions?.includes(p)));
  return mayHave ? <PhonePanel owner={session.id ?? ""} /> : null;
}
