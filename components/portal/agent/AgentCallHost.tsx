"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { subscribeUserEvents } from "@/lib/userSocket";
import { playRingtone, primeCallAudio } from "@/lib/callSounds";
import { logApiError } from "@/lib/http";
import { primeMicrophone } from "@/lib/agentVoice";
import { answerAgentCall } from "@/lib/agentBus";
import { agentRingCancelOf, agentRingOf, declineAgentCall, type AgentRing } from "@/lib/services/lawyerAgent";
import { REPORT_CALL_EVENT } from "@/components/thAgent/interview";
import { IconClose, IconPhone, IconSparkle } from "@/components/icons";
import "./agentRing.css";

// The longest a ring card stays up; the server keeps the call answerable
// longer and sends `missed_call` when it gives up.
const RING_MS = 90_000;

// FINAL contract §2: the AI agent calls the lawyer inside the app (there is
// no phone line yet). A ring arrives on the user socket as `agent.call`;
// `agent.call.cancelled` takes it back. Answer asks for the microphone first,
// then opens the voice conversation on the AI page with this call's id.
// Saying "accept" there never accepts an order (§1): that stays a button.
export default function AgentCallHost() {
  const t = useTranslations("agentHub.ring");
  const { session } = useAuth();
  const router = useRouter();
  const role = session?.role === "advocate" || session?.role === "lawyer" ? session.role : null;
  const [ring, setRing] = useState<AgentRing | null>(null);

  useEffect(() => {
    if (!role) return;
    return subscribeUserEvents((ev) => {
      const cancelled = agentRingCancelOf(ev);
      if (cancelled) {
        setRing((r) => (r && (cancelled === "*" || cancelled === r.id) ? null : r));
        return;
      }
      const next = agentRingOf(ev);
      if (!next || next.expiresAt <= Date.now()) return;
      // The open TH AI Agent chat rings by itself: one call, one ring.
      if (!window.dispatchEvent(new CustomEvent(REPORT_CALL_EVENT, { cancelable: true }))) return;
      setRing(next);
    });
  }, [role]);

  useEffect(() => {
    if (!ring) return;
    const stop = playRingtone();
    const left = Math.min(ring.expiresAt - Date.now(), RING_MS);
    const timer = window.setTimeout(() => setRing((r) => (r?.id === ring.id ? null : r)), Math.max(0, left));
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [ring]);

  if (!ring || !role) return null;

  async function accept() {
    const r = ring;
    if (!r) return;
    setRing(null);
    primeCallAudio();
    // The browser prompt comes now, not in the middle of the agent's first sentence.
    await primeMicrophone();
    answerAgentCall(r.id);
    router.push(`/portal/${role}/assistant?tab=agent`);
  }

  function decline() {
    const r = ring;
    if (!r) return;
    setRing(null);
    declineAgentCall(r.id).catch((e) => logApiError("agent call decline", e));
  }

  const kind = t.has(`kind.${ring.kind}`) ? t(`kind.${ring.kind}`) : t("kind.other");
  return (
    <div className="incall agring" role="dialog" aria-labelledby="agring-t" aria-describedby="agring-b" data-ai-id="agent.ring">
      <div className="incall__card">
        <span className="incall__av" aria-hidden="true">
          <IconSparkle />
        </span>
        <div className="incall__m">
          <b id="agring-t">{t("title")}</b>
          <span id="agring-b">{ring.body || kind}</span>
        </div>
        <div className="incall__act">
          <button className="incall__btn incall__btn--decline" type="button" onClick={decline} aria-label={t("decline")} data-ai-id="agent.ring.decline">
            <IconClose />
          </button>
          <button className="incall__btn incall__btn--accept" type="button" onClick={() => void accept()} aria-label={t("accept")} data-ai-id="agent.ring.accept">
            <IconPhone />
          </button>
        </div>
      </div>
    </div>
  );
}
