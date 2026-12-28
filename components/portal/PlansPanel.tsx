"use client";

import { aiPlanKey } from "@/lib/aiPlans";
import "./plans1920.css";
import { useCallback, useEffect, useId, useState, type CSSProperties, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, CalendarDays, ChevronRight, CircleCheck, CircleX, CreditCard, Hourglass, Plus } from "lucide-react";
import { Link } from "@/i18n/navigation";
import {
  getSubscriptionPlans,
  demoPlanPurchase,
  listPayments,
  listPaymentMethods,
  addPaymentMethod,
  isProviderUnsupported,
  getPlanQuote,
  type PlanQuote,
  type BackendPlan,
} from "@/lib/services/backend";
import { BILLING_PERIODS, offeredPeriods, periodPrice, sellsPeriod, type BillingPeriod } from "@/lib/planPrice";
import { isTopPlanSlug, plansForRole } from "@/lib/planOffers";
import { planFaultKey, planFaultOf, planTookEffect } from "@/lib/planPurchase";
import { planUsageChanged } from "@/lib/planUsage";
import { loadAutopay, readAutopay, saveAutopay, type AutopayState } from "@/lib/services/plans";
import { useAuth } from "@/lib/auth";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { aiId } from "@/lib/ai/ids";
import { useAiField, useAiModal, useAiSelection } from "@/lib/ai/registry";
import { isProviderUnavailable } from "@/lib/http";
import { isDemoCheckout, type PaymentIntent } from "@/lib/services/checkout";
import { CheckoutIntent } from "./OrderMilestones";
import { useResource } from "@/lib/useResource";
import { fmtUzs } from "@/lib/money";
import { Skeleton, EmptyState, ErrorState } from "./DataState";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import { notify } from "@/lib/toast";
import FieldError from "@/components/ui/FieldError";
import ScrollCue from "@/components/ui/ScrollCue";
import {
  IconCheck,
  IconCard,
  IconSparkle,
  IconShieldCheck,
  IconRefresh,
  IconInfo,
  IconHeadset,
} from "@/components/icons";
import { dateOnly } from "@/lib/date";
// The Tezkor Himoya AI grid below and the upgrade dialog on the services catalog
// (AiPlanUpgradeGate) show the same card, so it lives in one file now:
// tierIcon and the featured CTA's class moved there with it, the pricing
// helpers stayed here because they are this PAGE's rules, not the card's.
import PlanCard, { planPlate } from "./PlanCard";
import { usePlanText } from "./usePlanText";
import MyPlanCard from "./MyPlanCard";
import { PlanCheckoutReview } from "./PlanPurchaseTerms";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { PAYMENT_CONFIRMED_EVENT, goToPaymentPage } from "@/lib/services/paymentProviders";
import ClickPayDialog from "@/components/payments/ClickPay";
import { PROVIDER_LIST_STALE, clickErrorOf, purchasePlanWithClick, type ClickPayment } from "@/lib/services/clickCheckout";
import { refreshCheckoutProviders, useCheckoutProviders } from "@/lib/useCheckoutProviders";
import { purchasePlanVia } from "@/lib/services/planCheckout";
import { PAYMENT_PROVIDER_ERRORS, PROVIDER_LIST_ERRORS, marketErrorCode } from "@/lib/services/marketplace";

import { humanText } from "@/lib/humanText";
// Tariflar (spec 2026-12-28): each role sees the tariffs meant for it
// (target_roles): a client the two "Shaxsiy advokat" plans, an advocate or a
// lawyer the two YuridikAI ones. The terms are the backend's, in its order;
// every amount is its quote for the term, or the plan's own price for it
// while the quote loads. Nothing here works out a price or a discount.
const PERIOD_ID: Record<BillingPeriod, string> = {
  monthly: "pricing.billing.monthly",
  three_month: "pricing.billing.three-month",
  six_month: "pricing.billing.six-month",
  yearly: "pricing.billing.yearly",
  prepaid_yearly: "pricing.billing.prepaid-yearly",
};

function som(n: number): string {
  return fmtUzs(n);
}
// A black line drawing (public/img/xizmatlar) for a white circle, as the
// dashboard's arch cards and the Tezkor Advokat dialogs draw them.
const mArt = (name: string) => ({ "--art": `url(/img/xizmatlar/${name}.webp)` }) as CSSProperties;
function fmtDate(s: string, locale: string) {
  if (!s) return "";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : dateOnly(s, locale);
}
const PERIOD_WORDS: Record<string, BillingPeriod> = { "1": "monthly", "3": "three_month", "6": "six_month", "12": "yearly" };
function periodOf(v: string): BillingPeriod | null {
  const s = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return PERIOD_WORDS[s] ?? BILLING_PERIODS.find((p) => p === s) ?? null;
}
// The backend's quote per plan for one period (contract 2026-10-26 §2), so a
// running promotion shows on the card; asked only for terms the plan sells.
function usePlanQuotes(plans: BackendPlan[], period: BillingPeriod): ReadonlyMap<string, PlanQuote> {
  const ids = plans.filter((p) => sellsPeriod(p, period)).map((p) => p.id).join(",");
  const [got, setGot] = useState<{ key: string; map: Map<string, PlanQuote> }>({ key: "", map: new Map() });
  const key = `${period}|${ids}`;
  useEffect(() => {
    if (!ids) return;
    let alive = true;
    void Promise.all(ids.split(",").map((id) => getPlanQuote(id, period).then((q) => [id, q] as const, () => null))).then((rows) => {
      if (alive) setGot({ key, map: new Map(rows.filter((r): r is readonly [string, PlanQuote] => !!r)) });
    });
    return () => {
      alive = false;
    };
  }, [ids, period, key]);
  return got.key === key ? got.map : EMPTY_QUOTES;
}
const EMPTY_QUOTES: ReadonlyMap<string, PlanQuote> = new Map();

export default function PlansPanel() {
  const t = useTranslations("plans");
  const tl = useTranslations("lxPlans");
  const locale = useLocale();
  const { session } = useAuth();
  const words = usePlanText();
  const res = useResource<BackendPlan>(() => getSubscriptionPlans(locale), [locale]);
  const payments = useResource(listPayments, []);
  const [periodPick, setPeriodPick] = useState<BillingPeriod>("monthly");
  const [busy, setBusy] = useState<string | null>(null);
  const once = useSameTickGuard();
  const [intent, setIntent] = useState<PaymentIntent | null>(null);
  // Click (integration §6): the plan's invoice, from the backend's own price.
  const pays = useCheckoutProviders();
  const [clickBuy, setClickBuy] = useState<{ title: string; payment: ClickPayment | null } | null>(null);
  const [planKey, setPlanKey] = useState(0);
  // Click or ATMOS, as the backend has them on (2026-11-21 contract §1).
  const [payPick, setPayPick] = useState("");
  const [payNotice, setPayNotice] = useState("");
  const payOptions = pays.options.map((o) => ({ provider: o.provider, label: o.label }));
  const payVia = payOptions.some((o) => o.provider === payPick) ? payPick : payOptions.some((o) => o.provider === "click") ? "click" : (payOptions[0]?.provider ?? "");
  // "Choose" first opens the terms (amount now, renewal and its price, the
  // refund rules); only "Pay" there starts the purchase.
  const [review, setReview] = useState<{ plan: BackendPlan; total: number; listed: number; period: BillingPeriod } | null>(null);
  const [renew, setRenew] = useState(false);

  // Lifted out of AutopayCard so the plan grid can mark the user's own active
  // plan (not just the autopay summary row) — AutopayCard receives it as a prop.
  const [autopay, setAutopay] = useState<AutopayState | null>(null);
  const uid = session?.id ?? "";
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    loadAutopay(uid)
      .then((s) => alive && setAutopay(s))
      .catch(() => alive && setAutopay({ subscription: null, enabled: readAutopay(uid), source: "local" }));
    return () => {
      alive = false;
    };
  }, [uid]);
  const currentPlanId = autopay?.subscription?.planId || "";
  const refreshPayments = payments.refresh;
  const refreshPlans = res.refresh;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshPayments();
        void refreshPlans();
        if (uid) loadAutopay(uid).then(setAutopay).catch(() => { /* keep the current state */ });
      }, 400);
    };
    const off = subscribeUserEvents((event) => {
      const name = event.event;
      if (name === "support.assist_subscription_checkout_created" || name.startsWith("subscription.")) refresh();
    });
    const offSync = onUserSocketResync(refresh);
    return () => {
      if (timer) clearTimeout(timer);
      off();
      offSync();
    };
  }, [refreshPayments, refreshPlans, uid]);

  // The provider's page sent the client back and the backend confirmed the
  // payment: the plan, its limits, the payments and the renewal are re-read.
  // Coming back is not proof; a subscription that was not there before is.
  const role = session?.role ?? "client";
  const ownSubscription = autopay?.subscription?.id || "";
  const rereadPlan = useCallback(async () => {
    const read = () => {
      void refreshPayments();
      void refreshPlans();
      if (uid) loadAutopay(uid).then(setAutopay).catch(() => { /* keep what is on screen */ });
      setPlanKey((k) => k + 1);
      planUsageChanged();
    };
    read();
    if (await planTookEffect(role, ownSubscription ? [ownSubscription] : [])) read();
  }, [refreshPayments, refreshPlans, uid, role, ownSubscription]);
  useEffect(() => {
    const on = () => void rereadPlan();
    window.addEventListener(PAYMENT_CONFIRMED_EVENT, on);
    return () => window.removeEventListener(PAYMENT_CONFIRMED_EVENT, on);
  }, [rereadPlan]);

  // /payments reports kind = Payment.target_type, i.e. "subscription_plan";
  // "subscription" is kept for older rows.
  const bills = payments.data.filter((p) => !p.kind || p.kind === "subscription" || p.kind === "subscription_plan");
  const plans = plansForRole(res.data, role);
  const periods = offeredPeriods(plans);
  const period = periods.includes(periodPick) ? periodPick : (periods[0] ?? "monthly");
  const quotes = usePlanQuotes(plans, period);
  // The comparison: every feature the tariffs name, in the backend's order.
  const compareKeys = Array.from(new Set(plans.flatMap((p) => (p.contract ?? []).map((e) => e.key))));
  const planName = (plan: BackendPlan) => plan.name;
  // The subscriber's own tariff, for its picture in "Mening tarifim" and the
  // overview card.
  const slugOf = (id: string) => res.data.find((p) => p.id === id)?.slug || "";
  const currentSlug = autopay?.subscription
    ? slugOf(autopay.subscription.planId)
    : "";
  // The cabinet this panel is in (client / lawyer / advocate) for its links.
  const rolePath = role === "lawyer" ? "/portal/lawyer" : role === "advocate" ? "/portal/advocate" : "/portal/client";
  useAiSelection("billing_period", period);
  useAiField("pricing.billing", {
    get: () => period,
    set: (v) => {
      const p = periodOf(v);
      if (p && periods.includes(p)) setPeriodPick(p);
    },
  });

  // Back from the checkout page may restore this page from the bfcache with the
  // button still busy (it stays busy while the browser navigates away).
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(null);
      notify.dismiss("plans-buy");
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Renewal starts unticked unless the subscriber already turned auto-pay on.
  // The amount in the terms is the backend's quote; with none on the card yet
  // it is asked for now.
  async function openReview(plan: BackendPlan) {
    if (busy || !once()) return;
    setBusy(plan.id);
    try {
      const q = quotes.get(plan.id) ?? (await getPlanQuote(plan.id, period));
      setRenew(autopay?.enabled ?? false);
      setPayNotice("");
      setReview({ plan, total: q.amount, listed: q.baseAmount || q.amount, period });
    } catch (e) {
      if (!(await showFault(e))) notify.error(t("purchaseError"), { id: "plans-buy", error: e });
    } finally {
      setBusy(null);
    }
  }

  // A refusal with its own way on: another role's tariff, a term the plan does
  // not sell, no price; or an answer that never came back, where the payments
  // are read and nothing is bought again by itself.
  async function showFault(e: unknown): Promise<boolean> {
    const fault = await planFaultOf(e, payments.data.map((p) => p.id));
    if (!fault) return false;
    if (fault.kind === "period") setPeriodPick(fault.allowed[0]);
    if (fault.kind === "lost") void refreshPayments();
    else void refreshPlans();
    notify[fault.kind === "lost" ? "info" : "error"](t(planFaultKey(fault)), { id: "plans-buy" });
    return true;
  }

  async function choose(plan: BackendPlan, total: number, period: BillingPeriod, autoRenew: boolean, via: string) {
    if (busy || !once()) return;
    setBusy(plan.id);
    setIntent(null);
    setPayNotice("");
    let leaving = false; // stay busy while the browser opens the checkout
    let keepReview = false;
    try {
      if (isDemoCheckout()) {
        const r = await demoPlanPurchase(plan.id, { billing_period: period });
        if (r.paymentUrl) {
          leaving = true;
          notify.info(t("payRedirect"), { id: "plans-buy" });
          goToPaymentPage(r.paymentUrl, r.paymentId);
        } else {
          notify.success(t("activated", { plan: planName(plan) }), { id: "plans-buy" });
        }
        return;
      }
      if (via === "click") {
        // The server prices it (§6); the dialog shows its amount, not ours.
        setReview(null);
        setClickBuy({ title: planName(plan), payment: null });
        const r = await purchasePlanWithClick(plan.id, { billingPeriod: period, autoRenew });
        if (!r.payment) {
          setClickBuy(null);
          notify.error(t("purchaseError"), { id: "plans-buy" });
          return;
        }
        setClickBuy({ title: planName(plan), payment: r.payment });
        return;
      }
      // ATMOS, or no provider named (the backend picks): POST
      // /subscription-plans/{id}/purchase, then its payment_url (§1.2).
      const r = await purchasePlanVia(plan.id, { billingPeriod: period, provider: via, autoRenew });
      if (r.approved) {
        notify.success(t("activated", { plan: planName(plan) }), { id: "plans-buy" });
        void rereadPlan();
        return;
      }
      if (r.provider === "click" && r.payment) {
        setReview(null);
        setClickBuy({ title: planName(plan), payment: r.payment });
        return;
      }
      if (r.paymentUrl) {
        leaving = true;
        notify.info(t("payRedirect"), { id: "plans-buy" });
        goToPaymentPage(r.paymentUrl, r.paymentId, r.amount);
        return;
      }
      // No link: the provider is down for a moment (§1.2 step 3).
      notify.error(t("purchaseError"), { id: "plans-buy" });
    } catch (e) {
      setClickBuy(null);
      if (await showFault(e)) return;
      const ce = clickErrorOf(e);
      const stale = PROVIDER_LIST_STALE.includes(ce.key) || PROVIDER_LIST_ERRORS.includes(marketErrorCode(e));
      if (stale) refreshCheckoutProviders();
      if (stale || isProviderUnavailable(e) || isProviderUnsupported(e) || PAYMENT_PROVIDER_ERRORS.includes(marketErrorCode(e))) {
        // The chosen provider cannot take it now: the other one, if it is on.
        const alt = payOptions.find((o) => o.provider !== via);
        const name = payOptions.find((o) => o.provider === via)?.label || via;
        if (alt) {
          keepReview = true;
          setReview({ plan, total, listed: review?.listed ?? total, period });
          setPayPick(alt.provider);
          setPayNotice(t("providerOff", { provider: name || "", other: alt.label || alt.provider }));
          return;
        }
      }
      notify.error(t("purchaseError"), { id: "plans-buy", error: e });
    } finally {
      if (!leaving) setBusy(null);
      if (!keepReview) setReview(null);
    }
  }

  const loading = res.status === "loading";
  const failed = res.status === "error";

  return (
    <div className="subs plx-subs">
      {intent ? <div className="ppanel plx-intent"><CheckoutIntent intent={intent} onCancel={() => setIntent(null)} /></div> : null}
      <MyPlanCard
        key={planKey}
        renewal={autopay?.subscription ? { autoRenew: autopay.source === "backend" ? autopay.enabled : autopay.subscription.autoRenew, renewsAt: autopay.subscription.renewsAt, endsAt: autopay.subscription.endsAt } : null}
        onRenewalChange={(on) => setAutopay((s) => (s ? { ...s, enabled: on, source: "backend" } : s))}
        slugFor={slugOf}
      />
      <PlanCheckoutReview
        purchase={review ? { planName: planName(review.plan), period: review.period, total: review.total, listed: review.listed, slug: review.plan.slug } : null}
        autoRenew={renew}
        onAutoRenew={setRenew}
        busy={!!busy}
        onConfirm={() => review && void choose(review.plan, review.total, review.period, renew, payVia)}
        onClose={() => setReview(null)}
        pay={{ options: payOptions, value: payVia, onChange: (p) => (setPayPick(p), setPayNotice("")), notice: payNotice }}
      />

      <ClickPayDialog
        open={!!clickBuy}
        payment={clickBuy?.payment ?? null}
        title={clickBuy?.title}
        aiId="plans.click"
        onClose={() => setClickBuy(null)}
        // §6: after payment the subscription itself is re-read (it turns active).
        onPaid={() => void rereadPlan()}
      />

      {/* ── The tariffs of this role ─────────────────────────────── */}
      {/* Headed like the dashboard's "Xizmatlar": the title and its line on
          the left, the term as a segmented control on the right (only while
          there are plans to price). */}
      <div className="subs__layout plx-layout">
      <div className="plx-main">
      <div className="plans__head cx-head plx-head">
        <div className="plx-head__t">
          <h2 className="psec-h lx-h1">{role === "client" ? t("titleClient") : t("titleSeller")}</h2>
        </div>
        {periods.length > 1 ? (
          <div className="switch switch--sm plx-seg" role="group" aria-label={t("ai.term")} data-ai-target="plans:period" data-ai-id="pricing.billing" data-ai-type="select">
            {periods.map((p) => (
              <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriodPick(p)} data-ai-id={PERIOD_ID[p]}>{t(`periods.${p}`)}</button>
            ))}
          </div>
        ) : null}
      </div>
      {loading ? (
        <Skeleton rows={3} />
      ) : failed ? (
        <div className="lx-card plx-emptycard"><ErrorState error={res.error} onRetry={refreshPlans} /></div>
      ) : !plans.length ? (
        <div className="lx-card plx-emptycard"><EmptyState icon={<IconSparkle />} title={tl("emptyTitle")} text={tl("emptyText")} /></div>
      ) : (
        <div className="plans__grid" data-ai-id="pricing.ai-plans" data-ai-type="list">
          {plans.map((plan) => {
            const quote = quotes.get(plan.id);
            const price = sellsPeriod(plan, period) ? (quote ? quote.amount : periodPrice(plan, period)) : null;
            const featured = plans.length > 1 && isTopPlanSlug(plan.slug);
            const isCurrent = !!currentPlanId && plan.id === currentPlanId;
            const promo = quote && quote.discountAmount > 0 ? quote : null;
            // Everything below is this page's decision, worked out here and
            // handed over finished — PlanCard is told what to show, never how
            // to work it out (see the note at the top of PlanCard.tsx).
            return (
              <PlanCard
                key={plan.id}
                aiId={aiId("pricing.plan", aiPlanKey(plan.slug))}
                planId={plan.id}
                slug={plan.slug}
                name={planName(plan)}
                features={plan.features ?? []}
                featsMore={(n) => t("featsMore", { n })}
                state={isCurrent ? "current" : featured ? "featured" : "plain"}
                ribbon={isCurrent ? t("current") : featured ? t("recommended") : undefined}
                saves={promo ? [t("promo.chip", { amount: som(promo.discountAmount) })] : []}
                price={price === null ? { amount: "—" } : { amount: som(price), unit: t(`per.${period}`) }}
                totalNote={
                  promo
                    ? t("promo.note", { title: promo.campaign?.title || t("promo.title"), amount: som(promo.amount), was: som(promo.baseAmount) })
                    : price === null
                      ? t("priceUnavailable")
                      : undefined
                }
                cta={
                  isCurrent
                    ? { label: t("current"), variant: "soft", icon: <IconCheck /> }
                    : {
                        label: busy === plan.id ? t("processing") : t("choose"),
                        variant: featured ? "featured" : "line",
                        disabled: !!busy || price === null,
                        onClick: () => void openReview(plan),
                      }
                }
              />
            );
          })}
        </div>
      )}
      {plans.length ? <p className="plans__sub plx-note">{t("ai.rules")}</p> : null}
      </div>

      {/* Why it is safe to subscribe: the dashboard's quiet icons, no tinted tiles. */}
      <div className="subs__side plx-side">
        {/* The account (tariff, next charge, card, auto-pay) moved beside the
            plans, so the plans start at the top (owner's PDF 2026-11-27, K8). */}
        {session ? <AutopayCard uid={session.id} state={autopay} onStateChange={setAutopay} planSlug={currentSlug} /> : null}
        <div className="benefit">
          <span className="benefit__ico"><IconShieldCheck /></span>
          <div>
            <b>{t("sidebar.secureTitle")}</b>
            <p>{t("sidebar.secureText")}</p>
          </div>
        </div>
        <div className="benefit">
          <span className="benefit__ico"><IconRefresh /></span>
          <div>
            <b>{t("sidebar.cancelTitle")}</b>
            <p>{t("sidebar.cancelText")}</p>
          </div>
        </div>
        <div className="benefit">
          <span className="benefit__ico"><IconHeadset /></span>
          <div>
            <b>{t("sidebar.supportTitle")}</b>
            <p>{t("sidebar.supportText")}</p>
          </div>
        </div>
        <Link
          href={role === "client" ? "/portal/client/ai" : role === "lawyer" ? "/portal/lawyer/ai" : "/portal/advocate/assistant"}
          className="btn btn--soft btn--pill btn--full plx-side__cta"
        >
          {t("sidebar.ask")}
          <ArrowRight aria-hidden />
        </Link>
      </div>
      </div>

      {plans.length ? (
        <div className="subs__bottom plx-bottom">
          <div className="ppanel" data-ai-target="plans:compare" data-ai-id="pricing.compare" data-ai-type="table">
            <div className="ppanel__h">
              <h3 className="cx-h3">{t("compare.title")}</h3>
            </div>
            <ScrollCue className="ptable__wrap">
              <table className="ptable">
                <thead>
                  <tr>
                    <th>{t("compare.rowLabel")}</th>
                    {plans.map((p) => <th key={p.id}>{planName(p)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {periods.map((x) => (
                    <tr key={x}>
                      <td>{t("compare.rowPriceFor", { period: t(`periods.${x}`) })}</td>
                      {plans.map((p) => <td key={p.id}>{sellsPeriod(p, x) ? t("compare.sum", { amount: som(periodPrice(p, x) ?? 0) }) : "—"}</td>)}
                    </tr>
                  ))}
                  {compareKeys.map((key) => (
                    <tr key={key}>
                      <td>{words.name(key)}</td>
                      {plans.map((p) => <td key={p.id}>{words.terms(p.contract?.find((e) => e.key === key))}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollCue>
          </div>
          {/* The questions have no answers of their own here: each one opens
              the help centre, where they are answered. */}
          <div className="ppanel">
            <div className="ppanel__h">
              <h3 className="cx-h3">{t("faq.title")}</h3>
              <p className="plx-faq__lead">{tl("faqLead")}</p>
            </div>
            {(t.raw("faq.items") as { q: string }[]).map((item, i) => (
              <Link className="faqrow plx-faq" key={i} href={`${rolePath}/support`}>
                <span>{item.q}</span>
                <ChevronRight aria-hidden />
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {/* ── Billing history, as the dashboard's "Jarayondagi ishlar" ─── */}
      <section className="ppanel plx-bills" data-ai-target="plans:billing" data-ai-id="pricing.billing-history" data-ai-type="section">
        <div className="ppanel__h cx-works__h">
          <h3 className="cx-h3">
            {t("billing.title")}
            {bills.length ? <span className="cx-count">{bills.length}</span> : null}
          </h3>
          {role === "client" && bills.length ? (
            <Link href="/portal/client/payments" className="cx-link">
              {tl("billingAll")}
              <ArrowRight aria-hidden />
            </Link>
          ) : null}
        </div>
        {payments.status === "loading" ? (
          <Skeleton rows={2} />
        ) : !bills.length ? (
          <EmptyState icon={<IconCard />} title={t("billing.empty")} text={t("billing.emptyText")} />
        ) : (
          <div className="alist plx-rows">
            {bills.map((p) => {
              const tone = p.status === "paid" ? "ok" : p.status === "failed" || p.status === "canceled" || p.status === "cancelled" ? "err" : p.status === "pending" ? "warn" : "blue";
              return (
                <div
                  className="creq cx-work plx-bill"
                  key={p.id}
                  data-ai-id={aiId("pricing.billing-history.item", p.id)}
                  data-ai-type="list_item"
                  data-ai-entity-type="payment"
                  data-ai-entity-id={p.id}
                >
                  <span className="plx-bill__ic" aria-hidden><CreditCard /></span>
                  <div className="creq__m">
                    <b>{humanText(p.description) || t("billing.invoice")}</b>
                    <span>{[fmtDate(p.createdAt, locale), p.workId].filter(Boolean).join(" · ")}</span>
                  </div>
                  <b className="plx-bill__sum">{som(p.amount)} {p.currency}</b>
                  <span className={`cx-pill ${tone === "err" ? "plx-pill--err" : `cx-pill--${tone}`}`}>
                    {tone === "ok" ? <CircleCheck aria-hidden /> : tone === "err" ? <CircleX aria-hidden /> : <Hourglass aria-hidden />}
                    {t.has(`states.${p.status}`) ? t(`states.${p.status}`) : humanText(p.status || "pending", "status")}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

// ── ATMOS monthly auto-pay ────────────────────────────────────────
// GM requirement: the tariff renews every month from a bound card via ATMOS.
// Backend HEAD f6c94f8 has no ATMOS provider and UserSubscription has no
// auto_renew, so the toggle is stored per user on this device
// (lexgo_autopay_<uid>) and the card row shows the profile's saved payment
// methods (/clients/me/payment-methods). loadAutopay / saveAutopay probe the
// future /clients/me/subscription and switch over the day it ships.
function AutopayCard({
  uid,
  state,
  onStateChange,
  planSlug = "",
}: {
  uid: string;
  state: AutopayState | null;
  onStateChange: Dispatch<SetStateAction<AutopayState | null>>;
  /** The current tariff's slug, for its picture ("" → a card icon). */
  planSlug?: string;
}) {
  const t = useTranslations("plans.autopay");
  const tl = useTranslations("lxPlans");
  const locale = useLocale();
  const tc = useTranslations("portal.client.profile");
  const cards = useResource(listPaymentMethods, [uid]);
  const [busy, setBusy] = useState(false);
  const [bind, setBind] = useState(false);
  const setState = onStateChange;
  useAiModal("pricing.autopay.bind-card-modal", () => setBind(true));

  async function toggle() {
    if (!state || busy) return;
    const next = !state.enabled;
    setBusy(true);
    setState({ ...state, enabled: next });
    try {
      const source = await saveAutopay(uid, next, state.subscription?.id);
      setState((s) => (s ? { ...s, enabled: next, source } : s));
      notify.success(t("saved"), { id: "plans-autopay" });
    } catch (e) {
      setState((s) => (s ? { ...s, enabled: !next } : s));
      notify.error(t("saveError"), { id: "plans-autopay", error: e });
    } finally {
      setBusy(false);
    }
  }

  const sub = state?.subscription ?? null;
  const card = cards.data.find((c) => c.isDefault) ?? cards.data[0];
  const enabled = state?.enabled ?? false;

  // One dashboard card: the tariff (with its picture), the next charge and
  // the card in a row, and the monthly auto-pay switch under them.
  return (
    <section className="lx-card plx-acct">
      <div className="subs__top plx-acct__top" data-ai-target="plans:current" data-ai-id="pricing.current" data-ai-type="section">
        <div className="subs__topcard plx-acct__cell">
          {planSlug ? (
            <span className="plx-acct__plate" style={planPlate(planSlug, true)} aria-hidden />
          ) : (
            <span className="subs__topico plx-acct__ic" aria-hidden><CreditCard /></span>
          )}
          <div>
            <span className="subs__topl">{t("currentTariff")}</span>
            <b>{sub?.planName || t("none")}</b>
            {!sub ? <span className="subs__tops">{t("noneHint")}</span> : null}
          </div>
        </div>
        <div className="subs__topcard plx-acct__cell">
          <span className="subs__topico plx-acct__ic" aria-hidden><CalendarDays /></span>
          <div>
            <span className="subs__topl">{t("nextCharge")}</span>
            <b>{sub?.renewsAt ? fmtDate(sub.renewsAt, locale) : "—"}</b>
            {!sub?.renewsAt ? <span className="subs__tops">{t("nextChargeHintEmpty")}</span> : null}
          </div>
        </div>
        <div className="subs__topcard plx-acct__cell" data-ai-private>
          <span className="subs__topico plx-acct__ic" aria-hidden><CreditCard /></span>
          <div>
            <span className="subs__topl">{t("card")}</span>
            <b>{card ? `${card.brand.toUpperCase()} •••• ${card.last4}` : t("noCard")}</b>
            {!card ? <span className="subs__tops">{t("cardHintEmpty")}</span> : null}
          </div>
        </div>
      </div>

      <div className="ppanel apay plx-acct__pay" data-ai-target="plans:autopay" data-ai-id="pricing.autopay" data-ai-type="section">
      {!state ? (
        <Skeleton rows={1} />
      ) : (
        <>
          <div className="apay__row">
            <div className="plx-acct__tg">
              <button type="button" className="apay__tg" role="switch" aria-checked={enabled} onClick={toggle} disabled={busy} data-ai-id="pricing.autopay.toggle">
                <span className="apay__sw" aria-hidden />
                <span>
                  {t("toggle")} · <span className="apay__state">{enabled ? t("on") : t("off")}</span>
                </span>
              </button>
              <small className="plx-acct__sub">{t("sub")}</small>
            </div>
            <button type="button" className="btn btn--line btn--pill btn--sm plx-acct__bind" onClick={() => setBind(true)} data-ai-id="pricing.autopay.bind-card">
              <Plus aria-hidden />
              {t("bindCard")}
            </button>
          </div>
          {state.source === "local" ? (
            <p className="apay__note"><IconInfo />{t("pendingNote")}</p>
          ) : null}
        </>
      )}
      </div>
      <Modal open={bind} onClose={() => setBind(false)} title={t("bindTitle")}>
        <BindCardForm
          note={t("bindNote")}
          labels={{ title: t("bindTitle"), brand: tc("cardBrand"), last4: tc("cardLast4"), expires: tc("cardExpires"), save: tc("save"), saving: tc("saving"), saved: tc("saved"), error: tc("notify.saveFailed"), last4Invalid: tc("last4Invalid"), cancel: tl("cancel") }}
          onCancel={() => setBind(false)}
          onSaved={() => {
            void cards.refresh();
            setBind(false);
          }}
        />
      </Modal>
    </section>
  );
}

// Registers the card in the profile's payment methods (the only card store the
// backend has); the real ATMOS tokenised binding replaces this later.
function BindCardForm({
  note,
  labels,
  onSaved,
  onCancel,
}: {
  note: string;
  labels: { title: string; brand: string; last4: string; expires: string; save: string; saving: string; saved: string; error: string; last4Invalid: string; cancel: string };
  onSaved: () => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const [brand, setBrand] = useState("uzcard");
  const [last4, setLast4] = useState("");
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [last4Err, setLast4Err] = useState("");
  const brandOpts = ["uzcard", "humo", "visa", "mastercard"].map((v) => ({ value: v, label: v.toUpperCase() }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const l4 = last4.replace(/\D/g, "").slice(-4);
    if (busy) return;
    if (l4.length !== 4) {
      setLast4Err(labels.last4Invalid);
      return;
    }
    setBusy(true);
    setLast4Err("");
    try {
      await addPaymentMethod({ brand, last4: l4, expires: expires.trim() || undefined, is_default: true });
      notify.success(labels.saved, { id: "plans-card" });
      setLast4("");
      setExpires("");
      onSaved();
    } catch (e) {
      notify.error(labels.error, { id: "plans-card", error: e });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cform plx-bind" style={{ maxWidth: "none" }} onSubmit={submit} data-ai-id="pricing.autopay.bind-card-modal" data-ai-type="modal" data-ai-label={labels.title} data-ai-private>
      {/* The dashboard's dialog intro: the picture in a white circle beside the note. */}
      <div className="plx-intro">
        <span className="plx-intro__art" style={mArt("Xavfsiz_karta")} aria-hidden />
        <p className="apay__note">{note}</p>
      </div>
      <div>
        <label>{labels.brand}</label>
        <Select value={brand} onChange={setBrand} options={brandOpts} ariaLabel={labels.brand} />
      </div>
      <div className="cform__row2">
        <div>
          <label>{labels.last4}</label>
          <input
            value={last4}
            onChange={(e) => {
              setLast4(e.target.value);
              if (last4Err) setLast4Err("");
            }}
            placeholder="1234"
            inputMode="numeric"
            maxLength={4}
            aria-invalid={last4Err ? true : undefined}
            aria-describedby={last4Err ? `${uid}-last4` : undefined}
          />
          <FieldError id={`${uid}-last4`} msg={last4Err} />
        </div>
        <div>
          <label>{labels.expires}</label>
          <input value={expires} onChange={(e) => setExpires(e.target.value)} placeholder="MM/YY" maxLength={5} />
        </div>
      </div>
      <div className="plx-acts">
        <button className="btn btn--line" type="button" onClick={onCancel} disabled={busy}>
          {labels.cancel}
        </button>
        <button className="btn btn--pri" type="submit" disabled={busy}>
          {busy ? labels.saving : labels.save}
        </button>
      </div>
    </form>
  );
}
