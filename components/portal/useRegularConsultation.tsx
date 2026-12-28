"use client";

import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ApiError } from "@/lib/http";
import { planGateOf } from "@/lib/planGate";
import { planUsageChanged } from "@/lib/planUsage";
import { isSpent } from "@/lib/services/subscriptionContract";
import { useMyFeatures } from "@/lib/useMyFeatures";
import CheckBox from "@/components/CheckBox";
import PlanLeft from "./PlanLeft";

const newId = () => `consult-${crypto.randomUUID()}`;

/**
 * The plan's own consultation (3 of 30 minutes a period) for an ordinary video
 * consultation, apart from SOS. Offered only while the backend says some are
 * left; the request id stays the same while one request is retried and changes
 * only after it was placed. Refused with 402, the choice goes off and the
 * client decides about the paid service: nothing is ordered or paid by itself.
 */
export function useRegularConsultation(serviceKind: string, channel: string) {
  const t = useTranslations("portal.planConsult");
  const { feature } = useMyFeatures();
  const f = feature("regular_consultation");
  const [on, setOn] = useState(true);
  const [refused, setRefused] = useState("");
  const id = useRef("");
  const fits = serviceKind === "video_consultation" && channel === "video" && !!f && f.mode !== "unavailable";
  const left = fits && !!f && f.allowed && !isSpent(f);
  const active = left && on;

  /** The fields for the request; undefined when it is an ordinary paid one. */
  const request = () => {
    if (!active) return undefined;
    id.current ||= newId();
    return { requestId: id.current };
  };
  const placed = () => {
    id.current = "";
    setRefused("");
    planUsageChanged();
  };
  /** True when the refusal was about the plan's consultation and is shown. */
  const refusal = (e: unknown): boolean => {
    if (!active) return false;
    if (e instanceof ApiError && e.status === 409 && e.code === "consultation_request_used") {
      id.current = "";
      return false;
    }
    const gate = planGateOf(e);
    if (!gate) return false;
    id.current = "";
    setOn(false);
    setRefused(t(gate.code === "feature_limit_exhausted" ? "spent" : "notInPlan"));
    planUsageChanged();
    return true;
  };
  const node = (check?: (checked: boolean, onChange: (v: boolean) => void, label: string) => ReactNode): ReactNode =>
    fits ? (
      <div className="planuse" data-ai-id="urgent_advokat.request.subscription">
        {left ? check ? check(on, setOn, t("use")) : <CheckBox checked={on} onChange={setOn}>{t("use")}</CheckBox> : null}
        <PlanLeft keys={["regular_consultation"]} />
        {refused ? <p className="planuse__no" role="alert">{refused}</p> : null}
      </div>
    ) : null;
  return { active, request, placed, refusal, node };
}
