"use client";

import "./builder1920.css";
import { useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getSubscriptionPlans, refusedBillingPeriods, type BackendPlan, type ManualDocBillingPeriod } from "@/lib/services/backend";
import { useAuth } from "@/lib/auth";
import { offeredPeriods } from "@/lib/planPrice";
import { isTopPlanSlug, plansForRole } from "@/lib/planOffers";
import { planFaultKey, planFaultOf } from "@/lib/planPurchase";
import { planUsageChanged } from "@/lib/planUsage";
import { purchasePlanVia } from "@/lib/services/planCheckout";
import { PAYMENT_PROVIDER_ERRORS, PROVIDER_LIST_ERRORS, marketErrorCode } from "@/lib/services/marketplace";
import { refreshCheckoutProviders, useCheckoutProviders } from "@/lib/useCheckoutProviders";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import type { ClickPayment } from "@/lib/services/clickCheckout";
import { ClickPayPanel } from "@/components/payments/ClickPay";
import PayProviderPicker from "@/components/payments/PayProviderPicker";
import { useResource } from "@/lib/useResource";
import { Link } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import { Skeleton } from "./DataState";
import { notify } from "@/lib/toast";
import FieldError from "@/components/ui/FieldError";
import PlanPicker, { PlanSummaryBar } from "./PlanPicker";
import InlineAlert from "@/components/ui/InlineAlert";

// LEXGO_MANUAL_DOCUMENT_PLAN_FRONTEND.md: template download and self/AI-fill
// now require a plan with `entitlements.manual_document_fill=true` — this is
// the modal that opens on the backend's 402 `manual_document_plan_required`
// (or, here, whenever a caller already knows access is missing without
// waiting for that specific request to fail). Purchase here goes through a
// Telegram approval chat, not a payment-provider checkout redirect — the
// plan activates once someone there approves it, so there is no "pay now"
// step, only a pending receipt.
// The dashboard's line drawing for "locked until something is bought": a
// padlock in front of a document with a price tag (public/img/xizmatlar).
const PLAN_ART = { "--art": "url(/img/xizmatlar/Oldindan_xarid.webp)" } as CSSProperties;

// What a document screen shows on the backend's 402
// manual_document_plan_required, wherever it is met (the builder, its
// read-only preview, the advocate form): the dashboard's empty-state card —
// the picture in a white circle, the title, the backend's own sentence and
// one button — instead of a pastel padlock tile over a full-width bar. The
// button opens the plan dialog below.
export function ManualDocPlanNotice({ message }: { message: string }) {
  const t = useTranslations("portal.client.documents");
  const [open, setOpen] = useState(false);
  return (
    <section className="bld-card bld-plan">
      <span className="bld-art bld-plan__art" style={PLAN_ART} aria-hidden />
      <h2 className="bld-plan__t">{t("planGateTitle")}</h2>
      <p className="bld-plan__p">{message}</p>
      <button className="btn btn--grad btn--lg bld-plan__go" type="button" onClick={() => setOpen(true)}>
        {t("choosePlan")}
      </button>
      <ManualDocPlanGate open={open} onClose={() => setOpen(false)} message={message} />
    </section>
  );
}

export default function ManualDocPlanGate({
  open,
  onClose,
  message,
}: {
  open: boolean;
  onClose: () => void;
  // The backend's own 402 message (LEXGO_MANUAL_DOCUMENT_PLAN_FRONTEND.md:
  // "Shablonni yuklab olish va qo'lda to'ldirish uchun paket sotib oling")
  // when this was opened in reaction to one; a generic lead line otherwise.
  message?: string;
}) {
  const t = useTranslations("portal.client.documents");
  const tp = useTranslations("plans");
  const locale = useLocale();
  const plans = useResource<BackendPlan>(() => getSubscriptionPlans(locale), [locale]);
  const [planId, setPlanId] = useState("");
  const [period, setPeriod] = useState<ManualDocBillingPeriod>("monthly");
  const [busy, setBusy] = useState(false);
  const [periodErr, setPeriodErr] = useState("");
  const [sent, setSent] = useState(false);
  // Narrowed by a 422 that named the periods this plan really sells.
  const [only, setOnly] = useState<ManualDocBillingPeriod[] | null>(null);

  // A giftable tariff is bought FOR someone else and activates on the
  // recipient, so it can never clear this gate for the person in front of it —
  // yet "shaxsiy-advokat-gift" is currently the only plan the backend tags
  // with manual_document_fill, which is why this modal offered a gift SKU as
  // the thing to buy. Filtered out here; if that leaves nothing, the modal
  // says so and sends the client to the subscriptions page instead.
  // Only the tariffs sold to this person's role: the lawyers' AI plan also
  // carries manual_document_fill, and used to be offered to clients here.
  const role = useAuth().session?.role ?? "client";
  const qualifying = plansForRole(plans.data, role).filter((p) => p.entitlements?.manual_document_fill === true);
  const selected = qualifying.find((p) => p.id === planId);
  // Only terms the backend prices (and the chosen plan allows); a 422 that
  // named the plan's real terms narrows them further.
  const periods = offeredPeriods(selected ? [selected] : qualifying, only);
  // The one the Tariflar page recommends, by its slug.
  const featuredId = qualifying.length > 1 ? qualifying.find((p) => isTopPlanSlug(p.slug))?.id : undefined;

  // Click or ATMOS, as the backend has them on (2026-11-21 contract §1): the
  // plan is paid through the provider and opens when it confirms.
  const pays = useCheckoutProviders();
  const [payPick, setPayPick] = useState("");
  const [clickPay, setClickPay] = useState<ClickPayment | null>(null);
  const payOptions = pays.options.map((o) => ({ provider: o.provider, label: o.label }));
  const payVia = payOptions.some((o) => o.provider === payPick) ? payPick : payOptions.some((o) => o.provider === "click") ? "click" : (payOptions[0]?.provider ?? "");

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPlanId("");
      setPeriod("monthly");
      setPeriodErr("");
      setSent(false);
      setOnly(null);
      setClickPay(null);
    }
  }

  // Switching to a plan that does not allow the currently chosen period would
  // otherwise submit a period the backend rejects.
  const periodOk = periods.includes(period);
  const effPeriod = periodOk ? period : (periods[0] ?? "monthly");

  async function submit() {
    if (!planId || busy) return;
    setBusy(true);
    setPeriodErr("");
    try {
      const r = await purchasePlanVia(planId, { billingPeriod: effPeriod, provider: payVia, autoRenew: false });
      notify.dismiss("mdpg-request");
      if (r.approved) setSent(true);
      else if (r.provider === "click" && r.payment) setClickPay(r.payment);
      else if (r.paymentUrl) goToPaymentPage(r.paymentUrl, r.paymentId, r.amount);
      else notify.error(t("planRequestError"), { id: "mdpg-request" });
    } catch (e) {
      const code = marketErrorCode(e);
      if (PROVIDER_LIST_ERRORS.includes(code)) refreshCheckoutProviders();
      const alt = PAYMENT_PROVIDER_ERRORS.includes(code) ? payOptions.find((o) => o.provider !== payVia) : undefined;
      if (alt) setPayPick(alt.provider);
      // The plan refused that billing period and named the ones it takes:
      // narrow the chips to those instead of showing a flat error the client
      // can do nothing about.
      const allowed = refusedBillingPeriods(e);
      if (allowed.length) {
        setOnly(allowed);
        setPeriod(allowed[0]);
        setPeriodErr(t("planPeriodRefused"));
        notify.dismiss("mdpg-request");
      } else {
        const fault = await planFaultOf(e, []);
        if (fault) notify[fault.kind === "lost" ? "info" : "error"](tp(planFaultKey(fault)), { id: "mdpg-request" });
        else notify.error(t("planRequestError"), { id: "mdpg-request", error: e });
      }
    } finally {
      setBusy(false);
    }
  }

  const picking = !sent && !clickPay && plans.status !== "loading" && qualifying.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("planGateTitle")}
      icon={<span className="mdpg__ico" style={PLAN_ART} />}
      description={message || t("planGateLead")}
      size="lg"
      initialFocus="title"
      busy={busy}
      footer={picking ? <PlanSummaryBar plan={selected} period={effPeriod} busy={busy} label={t("planRequestSubmit")} busyLabel={t("processingShort")} onSubmit={() => void submit()} /> : undefined}
    >
      <div className="mdpg" data-ai-id="mdpg">
        {sent ? (
          <InlineAlert tone="success" role="status">{t("planRequestSent")}</InlineAlert>
        ) : clickPay ? (
          <ClickPayPanel key={clickPay.id} payment={clickPay} title={selected?.name} onPaid={() => (setSent(true), planUsageChanged())} aiId="mdpg.click" />
        ) : plans.status === "loading" ? (
          <Skeleton rows={3} />
        ) : !qualifying.length ? (
          <>
            <p className="advmuted">{t("noQualifyingPlans")}</p>
            <Link href="/portal/client/subscription" className="btn btn--line btn--full" onClick={onClose}>
              {t("openSubscriptions")}
            </Link>
          </>
        ) : (
          <>
            {/* The same tariffs the Tariflar page sells, as radio cards: the
                term first (it decides every price), the backend's own price
                for it, three features and the rest on demand. */}
            <PlanPicker
              plans={qualifying}
              period={effPeriod}
              periods={periods}
              onPeriod={setPeriod}
              value={planId}
              onChange={setPlanId}
              featuredId={featuredId}
              disabled={busy}
              aiId="mdpg.plans"
              errorId={periodErr ? "mdpg-period-err" : undefined}
            />
            <FieldError id="mdpg-period-err" msg={periodErr} />
            {selected ? <div className="ppk-pay"><PayProviderPicker options={payOptions} value={payVia} onChange={setPayPick} disabled={busy} aiId="mdpg.provider" /></div> : null}
          </>
        )}
      </div>
    </Modal>
  );
}
