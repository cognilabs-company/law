"use client";

import "./access.css";
import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Check, HeartHandshake, UserRound, UsersRound } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";
import { logApiError } from "@/lib/http";
import { marketErrorCode } from "@/lib/services/marketplace";
import { COVERAGES, setPlanCoverage, type Coverage } from "@/lib/services/serviceAccessAdmin";
import { notify } from "@/lib/toast";

const LOOK: Record<Coverage, { tone: Tone; icon: ReactNode }> = {
  none: { tone: "slate", icon: <UserRound /> },
  couple: { tone: "rose", icon: <HeartHandshake /> },
  premium: { tone: "violet", icon: <UsersRound /> },
};

// Which relatives a tariff covers. The backend stores the choice but does not
// say what it is now, so nothing is shown as chosen until it is picked here.
export default function PlanCoverage({ planId }: { planId: string }) {
  const t = useTranslations("svc.coverage");
  const uid = useId();
  const [pick, setPick] = useState<Coverage | "">("");
  const [done, setDone] = useState<Coverage | "">("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save() {
    if (!pick || busy) return;
    setBusy(true);
    setErr("");
    try {
      setDone(await setPlanCoverage(planId, pick));
      notify.success(t("saved"), { id: "plan-coverage" });
    } catch (e) {
      logApiError("plan.coverage", e);
      setErr(t(marketErrorCode(e) === "administrator_required" ? "denied" : "failed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pcov">
      <b id={`${uid}-l`}>{t("title")}</b>
      {done ? null : <p className="trf-muted" id={`${uid}-h`}>{t("lead")}</p>}
      <div className="pcov__o" role="radiogroup" aria-labelledby={`${uid}-l`} aria-describedby={done ? undefined : `${uid}-h`}>
        {COVERAGES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={pick === c} disabled={busy} onClick={() => (setPick(c), setErr(""))}>
            <Tile tone={LOOK[c].tone} px={46}>{LOOK[c].icon}</Tile>
            <span>{t(`o.${c}`)}</span>
            {done === c ? <em className="fx-pill t-green"><Check aria-hidden />{t("current")}</em> : null}
          </button>
        ))}
      </div>
      {pick && pick !== done ? <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => void save()}>{busy ? t("saving") : t("save")}</button> : null}
      {err ? <p className="field-err" role="alert">{err}</p> : null}
    </div>
  );
}
