"use client";

import "./access.css";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { getTierRates, saveTierRates, tierRatesProblem, type TierRates } from "@/lib/services/serviceAccessAdmin";
import { TIERS, type Tier } from "@/lib/services/serviceSelection";
import { notify } from "@/lib/toast";

// What each level multiplies the service's base price by (guide 2026-12-26).
// Only the multipliers are edited here: the client's price is always the one
// the backend quotes.
export default function TierRatesModal({ service, onClose }: { service: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations("svc.rates");
  const tt = useTranslations("svc.tier");
  const [v, setV] = useState<Record<Tier, string> | null>(null);
  const [failed, setFailed] = useState<"" | "gone" | "failed">("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const text = (r: TierRates) => ({ trusted: String(r.trusted), experienced: String(r.experienced), expert: String(r.expert) });
  const load = useCallback(
    (signal?: AbortSignal) =>
      getTierRates(service.id, signal).then(
        (r) => !signal?.aborted && setV(text(r)),
        (e) => {
          if (isAborted(e) || signal?.aborted) return;
          logApiError("tiers.load", e);
          setFailed(e instanceof ApiError && e.status === 404 ? "gone" : "failed");
        },
      ),
    [service.id],
  );
  useEffect(() => {
    const c = new AbortController();
    void load(c.signal);
    return () => c.abort();
  }, [load]);
  const of = (s: string) => (/^\d+([.,]\d+)?$/.test(s.trim()) ? Number(s.trim().replace(",", ".")) : NaN);
  const rates: TierRates | null = v ? { trusted: of(v.trusted), experienced: of(v.experienced), expert: of(v.expert) } : null;
  const problem = rates ? tierRatesProblem(rates) : "";

  async function save() {
    if (!rates || problem || busy) return;
    setBusy(true);
    setErr("");
    try {
      await saveTierRates(service.id, rates);
      notify.success(t("saved"), { id: "tier-rates" });
      onClose();
    } catch (e) {
      logApiError("tiers.save", e);
      setErr(t(e instanceof ApiError && e.status === 404 ? "gone" : e instanceof ApiError && e.status === 403 ? "denied" : "failed"));
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("title")}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose}>{t("cancel")}</button>
          <button type="button" className="btn btn--pri" disabled={!rates || !!problem || busy} onClick={() => void save()}>{busy ? t("saving") : t("save")}</button>
        </>
      }
    >
      <div className="trt">
        <p className="wsx-note"><b>{service.name}</b><br />{t("lead")}</p>
        {failed === "gone" ? (
          <p role="alert">{t("gone")}</p>
        ) : failed ? (
          <ErrorState onRetry={() => (setFailed(""), void load())} compact />
        ) : !v ? (
          <Skeleton rows={3} />
        ) : (
          TIERS.map((k) => (
            <label key={k} className="trt__row">
              <span><b>{tt(`${k}.t`)}</b><small>{tt(`${k}.d`)}</small></span>
              <span className="trt__in">
                <span aria-hidden="true">×</span>
                <input inputMode="decimal" value={v[k]} maxLength={5} aria-invalid={!!problem || undefined} disabled={busy} onChange={(e) => (setV({ ...v, [k]: e.target.value.replace(/[^\d.,]/g, "") }), setErr(""))} />
              </span>
            </label>
          ))
        )}
        {v && problem ? <p className="field-err" role="alert">{t(problem)}</p> : null}
        {err ? <p className="field-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
