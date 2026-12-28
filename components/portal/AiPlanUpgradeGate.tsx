"use client";

import { isTopPlanSlug, plansForRole } from "@/lib/planOffers";
import { planFaultKey, planFaultOf } from "@/lib/planPurchase";
import { useAuth } from "@/lib/auth";
import "./plans1920.css";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getSubscriptionPlans, demoPlanPurchase, isProviderUnsupported, type BackendPlan } from "@/lib/services/backend";
import { purchasePlanVia } from "@/lib/services/planCheckout";
import { PAYMENT_PROVIDER_ERRORS, PROVIDER_LIST_ERRORS, marketErrorCode } from "@/lib/services/marketplace";
import PayProviderPicker from "@/components/payments/PayProviderPicker";
import { isDemoCheckout, type PaymentIntent } from "@/lib/services/checkout";
import { ClickPayLoading, ClickPayPanel } from "@/components/payments/ClickPay";
import { PROVIDER_LIST_STALE, clickErrorOf, purchasePlanWithClick, type ClickPayment } from "@/lib/services/clickCheckout";
import { refreshCheckoutProviders, useCheckoutProviders } from "@/lib/useCheckoutProviders";
import { isDemoUnavailable, isProviderUnavailable } from "@/lib/http";
import { CheckoutIntent } from "./OrderMilestones";
import { useResource } from "@/lib/useResource";
import Modal from "@/components/admin/Modal";
import { Skeleton, ErrorState } from "./DataState";
import { notify } from "@/lib/toast";
import PlanPicker, { PlanSummaryBar } from "./PlanPicker";
import { offeredPeriods, periodPrice, type BillingPeriod } from "@/lib/planPrice";
import { Sparkles } from "lucide-react";
import PlanPurchaseTerms from "./PlanPurchaseTerms";
import { goToPaymentPage } from "@/lib/services/paymentProviders";

// The services catalog's download button used to send a Free-tier client
// away to /portal/client/subscription to upgrade, then they had to find
// their way back — the same real purchase PlansPanel.tsx's choose() does
// (ATMOS redirect / generic checkout / demo), just opened right here so
// buying Lite or Pro never leaves the catalog. Same three provider branches,
// same translations (plans.*/common.paymentUnavailable) — only the trigger
// and the plan filter (Lite/Pro upgrade targets, not the whole catalog) differ.
//
// GM 29.09.2026: it used to ask the client to pick a plan off a bare name +
// price list, which told them nothing about what they were being asked to pay
// for. It now shows the SAME card the Tariflar page shows — literally the same
// component (PlanCard), not a copy of its markup — so the two can never drift
// apart. Free is deliberately absent: this dialog only ever opens because the
// client is already on Free.
// The plan the Tariflar page calls "recommended"; the ribbon and the gradient
// CTA follow it here too, so the same tariff is the loud one in both places.
type Period = BillingPeriod;

export default function AiPlanUpgradeGate({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("plans");
  const tc = useTranslations("common");
  const td = useTranslations("portal.client.documents");
  const ts = useTranslations("portal.client.services");
  // The house "pick this one" label, already used by the lawyer cards.
  const locale = useLocale();
  const plans = useResource<BackendPlan>(() => getSubscriptionPlans(locale), [locale]);
  // The tariffs of this role only; gift-only ones are bought in the gift flow.
  const role = useAuth().session?.role ?? "client";
  const qualifying = plansForRole(plans.data, role);
  const [planId, setPlanId] = useState("");
  const [period, setPeriod] = useState<Period>("monthly");
  const [busy, setBusy] = useState(false);
  const [intent, setIntent] = useState<PaymentIntent | null>(null);
  // Click (integration §6): the invoice for the chosen plan, priced by the server.
  const pays = useCheckoutProviders();
  // Click or ATMOS, as the backend has them on (2026-11-21 contract §1).
  const [payPick, setPayPick] = useState("");
  const payOptions = pays.options.map((o) => ({ provider: o.provider, label: o.label }));
  const payVia = payOptions.some((o) => o.provider === payPick) ? payPick : payOptions.some((o) => o.provider === "click") ? "click" : (payOptions[0]?.provider ?? "");
  const [clickBuy, setClickBuy] = useState<{ title: string; payment: ClickPayment | null } | null>(null);
  // Renewal is the subscriber's own choice on the terms below, unticked.
  const [renew, setRenew] = useState(false);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPlanId("");
      setPeriod("monthly");
      setIntent(null);
      setRenew(false);
      setClickBuy(null);
    }
  }

  const picked = qualifying.find((p) => p.id === planId);
  // Only terms the backend prices; the card and the charge use that number.
  const periods = offeredPeriods(picked ? [picked] : qualifying);
  const effPeriod: Period = periods.includes(period) ? period : (periods[0] ?? "monthly");
  const picking = !intent && !clickBuy && plans.status === "ready" && qualifying.length > 0;

  async function buy() {
    const plan = qualifying.find((p) => p.id === planId);
    if (!plan || busy) return;
    setBusy(true);
    setIntent(null);
    let leaving = false;
    try {
      if (!isDemoCheckout() && payVia === "click") {
        setClickBuy({ title: plan.name, payment: null });
        const r = await purchasePlanWithClick(plan.id, { billingPeriod: effPeriod, autoRenew: renew });
        if (!r.payment) {
          setClickBuy(null);
          notify.error(t("purchaseError"), { id: "ai-plan-gate" });
          return;
        }
        setClickBuy({ title: plan.name, payment: r.payment });
        return;
      }
      if (!isDemoCheckout()) {
        // ATMOS, or no provider named (the backend picks): the plan's own
        // purchase and its payment_url (2026-11-21 contract §1.2).
        const r = await purchasePlanVia(plan.id, { billingPeriod: effPeriod, provider: payVia, autoRenew: renew });
        if (r.approved) {
          notify.success(t("activated", { plan: plan.name }), { id: "ai-plan-gate" });
          onClose();
        } else if (r.provider === "click" && r.payment) {
          setClickBuy({ title: plan.name, payment: r.payment });
        } else if (r.paymentUrl) {
          leaving = true;
          notify.info(t("payRedirect"), { id: "ai-plan-gate" });
          goToPaymentPage(r.paymentUrl, r.paymentId, r.amount);
        } else {
          notify.error(t("purchaseError"), { id: "ai-plan-gate", body: tc("paymentUnavailable") });
        }
        return;
      }
      const r = await demoPlanPurchase(plan.id, { billing_period: effPeriod });
      if (r.paymentUrl) {
        leaving = true;
        notify.info(t("payRedirect"), { id: "ai-plan-gate" });
        goToPaymentPage(r.paymentUrl, r.paymentId);
      } else {
        notify.success(t("activated", { plan: plan.name }), { id: "ai-plan-gate" });
        onClose();
      }
    } catch (e) {
      setClickBuy(null);
      const fault = await planFaultOf(e, []);
      if (fault) {
        if (fault.kind === "period") setPeriod(fault.allowed[0]);
        notify[fault.kind === "lost" ? "info" : "error"](t(planFaultKey(fault)), { id: "ai-plan-gate" });
        return;
      }
      const ce = clickErrorOf(e);
      if (PROVIDER_LIST_STALE.includes(ce.key) || PROVIDER_LIST_ERRORS.includes(marketErrorCode(e))) refreshCheckoutProviders();
      const unavailable = isProviderUnavailable(e) || isProviderUnsupported(e) || isDemoUnavailable(e) || PROVIDER_LIST_STALE.includes(ce.key) || ce.key === "unavailable" || PAYMENT_PROVIDER_ERRORS.includes(marketErrorCode(e));
      // The other provider, when the chosen one cannot take it now.
      const alt = unavailable ? payOptions.find((o) => o.provider !== payVia) : undefined;
      if (alt) setPayPick(alt.provider);
      notify.error(t("purchaseError"), { id: "ai-plan-gate", body: unavailable ? tc("paymentUnavailable") : undefined, error: unavailable ? undefined : e });
    } finally {
      if (!leaving) setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={ts("aiPlanGateTitle")}
      icon={<Sparkles />}
      description={ts("aiPlanGateLead")}
      size="lg"
      initialFocus="title"
      busy={busy}
      footer={picking ? <PlanSummaryBar plan={picked} period={effPeriod} busy={busy} label={t("choose")} busyLabel={td("processingShort")} onSubmit={() => void buy()} /> : undefined}
    >
      <div className="cform pgate" style={{ maxWidth: "none" }}>

        {intent ? <CheckoutIntent intent={intent} onCancel={() => setIntent(null)} untitled /> : null}
        {clickBuy ? (
          clickBuy.payment ? (
            <ClickPayPanel key={clickBuy.payment.id} payment={clickBuy.payment} title={clickBuy.title} aiId="ai-plan-gate.click" />
          ) : (
            <ClickPayLoading title={clickBuy.title} />
          )
        ) : null}

        {intent || clickBuy ? null : plans.status === "loading" ? (
          <Skeleton rows={3} />
        ) : plans.status === "error" ? (
          <ErrorState compact error={plans.error} onRetry={plans.refresh} />
        ) : !qualifying.length ? (
          <p className="advmuted">{ts("noQualifyingAiPlans")}</p>
        ) : (
          <>
            <PlanPicker
              plans={qualifying}
              period={effPeriod}
              periods={periods}
              onPeriod={setPeriod}
              value={planId}
              onChange={setPlanId}
              featuredId={qualifying.find((p) => isTopPlanSlug(p.slug))?.id}
              disabled={busy}
              aiId="ai-plan-gate.plans"
            />

            {picked && periodPrice(picked, effPeriod) !== null ? (
              <PlanPurchaseTerms purchase={{ planName: picked.name, period: effPeriod, total: periodPrice(picked, effPeriod) ?? 0 }} autoRenew={renew} onAutoRenew={setRenew} />
            ) : null}
            {picked ? <div className="ppk-pay"><PayProviderPicker options={payOptions} value={payVia} onChange={setPayPick} disabled={busy} aiId="ai-plan-gate.provider" /></div> : null}

          </>
        )}
      </div>
    </Modal>
  );
}
