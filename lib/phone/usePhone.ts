"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { toast } from "@/lib/toast";
import { phone, type PhoneState } from "./engine";
import { phoneEnded } from "./api";

export function usePhone(): PhoneState {
  return useSyncExternalStore(phone.subscribe, phone.get, phone.server);
}

// The provider whose calls go through this phone (meta.telephony.provider).
export const WEB_PHONE = "livekit_sip";

// The phone as a lead's card uses it: starts a call to one of its contacts
// and reloads the card's history when a call starts, changes or is saved.
export function useLeadPhone(leadId: string, reload: () => void) {
  const t = useTranslations("crm.phone.lead");
  const s = usePhone();
  const mine = s.call?.leadId === leadId ? s.call : null;
  const turn = `${mine?.id ?? ""}:${mine ? phoneEnded(mine.status) : ""}:${s.finished}`;
  useEffect(() => {
    if (turn === "::0") return;
    const id = window.setTimeout(reload, 0);
    return () => window.clearTimeout(id);
  }, [turn, reload]);
  const call = useCallback(
    (contactId: string, purpose: string, peer: string) => {
      const answer = phone.callLead({ leadId, contactId, purpose }, peer);
      if (answer !== "ok") toast(t(answer), { tone: "err" });
      return answer === "ok";
    },
    [leadId, t],
  );
  // The call the phone is on with this lead; null once it has ended.
  return { call, current: mine && !phoneEnded(mine.status) ? mine : null, starting: s.working };
}
