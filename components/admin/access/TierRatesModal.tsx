"use client";

import "./access.css";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { getTierRates, saveTierRates, tierRatesProblem, type TierRates } from "@/lib/services/serviceAccessAdmin";
import { TIERS, type Tier } from "@/lib/services/serviceSelection";
import { notify } from "@/lib/toast";
import { Award, Crown, ShieldCheck } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";

const LOOK: Record<Tier, { tone: Tone; icon: ReactNode }> = {
  trusted: { tone: "blue", icon: <ShieldCheck /> },
  experienced: { tone: "violet", icon: <Award /> },
  expert: { tone: "amber", icon: <Crown /> },
};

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
  const top = Math.max(1, ...Object.values(rates ?? {}).filter((n) => Number.isFinite(n) && n <= 10));
  const step = (n: number | undefined) => (n && Number.isFinite(n) ? Math.min(100, Math.max(12, (n * 100) / top)) : 12);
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
        <p className="acs-of">{service.name}</p>
        {failed === "gone" ? (
          <p role="alert">{t("gone")}</p>
        ) : failed ? (
          <ErrorState onRetry={() => (setFailed(""), void load())} compact />
        ) : !v ? (
          <Skeleton rows={3} />
        ) : (
          <div className="trt__steps">
            {TIERS.map((k) => (
              <label key={k} className={`t-${LOOK[k].tone}`}>
                {/* The step is as tall as its multiplier: the difference is seen before it is read. */}
                <i aria-hidden style={{ height: `${step(rates?.[k])}%` }} />
                <Tile solid tone={LOOK[k].tone} px={42}>{LOOK[k].icon}</Tile>
                <b>{tt(`${k}.t`)}</b>
                <span className="trt__in">
                  <span aria-hidden="true">×</span>
                  <input inputMode="decimal" value={v[k]} maxLength={5} aria-invalid={!!problem || undefined} disabled={busy} onChange={(e) => (setV({ ...v, [k]: e.target.value.replace(/[^\d.,]/g, "") }), setErr(""))} />
                </span>
              </label>
            ))}
          </div>
        )}
        {v && problem ? <p className="field-err" role="alert">{t(problem)}</p> : null}
        {err ? <p className="field-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
