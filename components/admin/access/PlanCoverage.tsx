"use client";

import "./access.css";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import Select from "@/components/Select";
import { logApiError } from "@/lib/http";
import { marketErrorCode } from "@/lib/services/marketplace";
import { COVERAGES, setPlanCoverage, type Coverage } from "@/lib/services/serviceAccessAdmin";
import { notify } from "@/lib/toast";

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
      <div>
        <b id={`${uid}-l`}>{t("title")}</b>
        <p className="trf-muted" id={`${uid}-h`}>{done ? t(`now.${done}`) : t("lead")}</p>
      </div>
      <div className="pcov__row">
        <Select labelId={`${uid}-l`} describedBy={`${uid}-h`} value={pick} placeholder={t("pick")} disabled={busy} onChange={(v) => (setPick(COVERAGES.find((c) => c === v) ?? ""), setErr(""))} options={COVERAGES.map((c) => ({ value: c, label: t(`o.${c}`) }))} />
        <button type="button" className="btn btn--pri btn--sm" disabled={!pick || pick === done || busy} onClick={() => void save()}>{busy ? t("saving") : t("save")}</button>
      </div>
      {err ? <p className="field-err" role="alert">{err}</p> : null}
    </div>
  );
}
