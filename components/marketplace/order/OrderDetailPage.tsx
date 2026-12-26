"use client";

import SupportPhone from "@/components/support/SupportPhone";
import "@/components/admin/studio/sx/sx-core.css";
import "./order.css";
import "./orderLook.css";
import "./orderDetail1920.css";
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { agreementSigned } from "@/lib/services/serviceWorkflow";
import { useAuth } from "@/lib/auth";
import { SxEmpty } from "@/components/admin/studio/sx/layout/Empty";
import { SxNote } from "@/components/admin/studio/sx/layout/Note";
import { SxButton, SxLinkButton } from "@/components/admin/studio/sx/Button";
import { awaitingSeller, clickPaymentDue, normMarketOrder, type MarketOrder, type MarketPhase } from "@/lib/services/marketplace";
import { normOrderChecklist, type OrderStart } from "@/lib/services/marketRuntime";
import { ComplaintPanel, RatingPanel, ResultBlock, SupplementalPanel } from "../OrderExtras";
import CancellationRequest from "./CancellationRequest";
import WarrantyPanel from "./WarrantyPanel";
import AwaitingSeller from "./AwaitingSeller";
import ReplacementPending from "./ReplacementPending";
import ReassignmentHistory from "./ReassignmentHistory";
import SellerAssignment from "./SellerAssignment";
import ResolutionPanel from "./ResolutionPanel";
import ReworkNotice from "./ReworkNotice";
import NegotiationPanel from "./NegotiationPanel";
import OrderClickPay from "./OrderClickPay";
import { useNotedNegotiation } from "./negotiationStore";
import OrderActions from "./OrderActions";
import OrderChecklist from "./OrderChecklist";
import OrderDocuments from "./OrderDocuments";
import OrderFacts from "./OrderFacts";
import OrderRouteCard from "../map/OrderRouteCard";
import OrderPricing from "./OrderPricing";
import PayoutStages from "./PayoutStages";
import OrderRules from "./OrderRules";
import OrderHeader from "./OrderHeader";
import SecondOpinion from "./SecondOpinion";
import StartWork from "./StartWork";
import StayInLexGo from "./StayInLexGo";
import { AcceptanceStatus, AgreementPanel } from "./ServiceWorkflow";
import ClientUpdatePanel from "./ClientUpdatePanel";
import { AtmosPayPanel } from "@/components/payments/AtmosPay";
import { ArrowLeftIcon, RefreshCwIcon, ClipboardListIcon, SearchIcon, SxIconScope, CircleAlertIcon, artStyle } from "./icons";
import { SECTION_ID, orderAiBase, type OrderSectionProps, type OrderView } from "./types";
import { useOrderDetail, type OrderDetail } from "./useOrderDetail";
import { useOrderPayouts } from "./useOrderPayouts";
import type { Payout } from "@/lib/services/payouts";
import IntakeLauncher from "@/components/lawyerAi/IntakeLauncher";

function focusSection(id: string): boolean {
  if (typeof document === "undefined") return false;
  const el = document.getElementById(id);
  if (!el) return false;
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "start" });
  el.focus({ preventScroll: true });
  return true;
}

function hashTarget(): string {
  if (typeof window === "undefined") return "";
  const h = window.location.hash.replace(/^#/, "");
  return (Object.values(SECTION_ID) as string[]).includes(h) ? h : "";
}

function Skeleton({ label }: { label: string }): ReactElement {
  return (
    <div className="mod-sk" aria-busy="true">
      <p className="sx-vh" role="status">
        {label}
      </p>
      <div className="mod-sk__head" aria-hidden="true">
        <span className="sx-sk mod-sk__line" data-w="30" />
        <span className="sx-sk mod-sk__line" data-w="60" data-h="lg" />
        <span className="sx-sk mod-sk__rail" />
      </div>
      <div className="mod__grid" aria-hidden="true">
        <div className="mod__main">
          <span className="sx-sk mod-sk__panel" />
          <span className="sx-sk mod-sk__panel" />
        </div>
        <div className="mod-sk__aside">
          <span className="sx-sk mod-sk__panel" data-h="sm" />
        </div>
      </div>
    </div>
  );
}

function Sections({ d, o, phase, view, aiBase, listHref, preview, payouts }: { d: OrderDetail; o: MarketOrder; phase: MarketPhase; view: OrderView; aiBase: string; listHref: string; preview: boolean; payouts: readonly Payout[] | null }): ReactElement {
  const to = useTranslations("marketplace.orders");
  const t = useTranslations("marketplace.orderDetail");
  const tl = useTranslations("lxOrder");
  const client = view === "client";
  const [agreementReady, setAgreementReady] = useState<boolean | null>(null);
  const section: OrderSectionProps = { o, phase, view, aiBase, runtime: d.runtime, onChanged: (patch) => d.patchOrder(patch ?? {}) };
  const checklist = <OrderChecklist key="checklist" o={o} phase={phase} view={view} aiBase={aiBase} checklist={d.checklist} state={d.checklistState} onChange={d.setChecklist} onRetry={() => d.refresh("checklist")} payouts={client ? null : payouts} />;
  const documents = <OrderDocuments key="documents" o={o} phase={phase} view={view} aiBase={aiBase} runtime={d.runtime} listHref={listHref} />;
  // A preview has no real order to fetch an offer or log a view against.
  const opinion = client && !preview ? <SecondOpinion key="opinion" o={o} phase={phase} aiBase={aiBase} opinion={d.opinion} state={d.opinionState} onRetry={() => d.refresh("opinion")} onOrderStale={() => d.refresh("order")} /> : null;
  const cancel = <CancellationRequest key="cancel" {...section} lastSignal={d.lastSignal} />;
  const warranty = client ? <WarrantyPanel key="warranty" {...section} /> : null;
  const resolution = client && !preview ? <ResolutionPanel key="resolution" {...section} onRefresh={() => d.refresh("order")} /> : null;
  // Sent back to work after a complaint: said first, on both sides.
  const rework = !preview && phase === "in_progress" ? <ReworkNotice key="rework" o={o} view={view} signal={d.lastSignal} /> : null;
  const supplemental = <SupplementalPanel key="supplemental" o={o} view={view} />;
  const retain = client ? <StayInLexGo key="retain" phase={phase} runtime={d.runtime} aiBase={aiBase} /> : null;
  // Every specialist change, on both sides (contract 2026-10-26 §10).
  const reassigned = <ReassignmentHistory key="reassign-history" o={o} view={view} aiBase={aiBase} />;
  const onStarted = (r: OrderStart) => {
    d.patchOrder({
      status: r.status || "in_progress",
      startedAt: r.startedAt,
      expectedCompletedAt: r.expectedCompletedAt,
      duration: r.duration.value > 0 ? r.duration : o.duration,
      roomId: r.chat?.roomId || o.roomId,
      canStartChat: !!(r.chat?.roomId || o.roomId),
      chatReadOnly: r.chat?.readOnly ?? false,
      canStart: false,
    });
    if (r.checklist.length) d.setChecklist(normOrderChecklist(r.raw, o.id));
    d.refresh("all");
  };
  // Contract 2026-12-15: the private agreement before the work starts, and
  // the delivered result's acceptance state.
  // Start waits for both signatures when the agreement is required: the
  // panel says whether they are there (null while it does not know).
  const agreement = !preview ? <AgreementPanel key="agreement" o={o} view={view} aiBase={aiBase} onReady={setAgreementReady} onChanged={() => d.refresh("order")} /> : null;
  const acceptance = !preview ? <AcceptanceStatus key="acceptance" o={o} view={view} onRefresh={() => d.refresh("order")} /> : null;
  // Not known yet (still loading, or its list failed): the order's own word
  // on a required agreement decides, so Start never opens by accident.
  const startBlocked = !preview && (agreementReady === null ? !!o.agreement?.required && !agreementSigned(o.agreement.status) : !agreementReady && (o.agreement?.required ?? true));
  // FINAL agent contract §7: a status message for the client, drafted by the
  // agent and sent only after the lawyer approves it — needs the order's chat.
  const update = !client && !preview && o.roomId ? <ClientUpdatePanel key="client-update" orderId={o.id} aiBase={aiBase} /> : null;
  const start = !client ? <StartWork key="start" o={o} aiBase={aiBase} runtime={d.runtime} onStarted={onStarted} onRefresh={() => d.refresh("order")} agreementBlocked={startBlocked} onShowAgreement={() => focusSection(SECTION_ID.agreement)} /> : null;

  let parts: ReactNode[] = [];
  // The call center is resolving a declined or expired assignment: nothing
  // else applies until the client chooses or the operator acts.
  if (o.status === "resolution_required") {
    parts = [documents];
  } else if (phase === "pending" && awaitingSeller(o)) {
    // Paid in full and with the seller to accept (contract 2026-10-27 §4).
    parts = [
      // An order the call center handed to another specialist: no seller
      // named until they accept (§9). Every order is paid here now, so the
      // handover is what decides, not the payment.
      client ? (
        o.waitingReplacement || o.reassignments.length > 0 ? (
          <ReplacementPending key="replacement" o={o} onRefresh={() => d.refresh("order")} />
        ) : (
          <AwaitingSeller key="awaiting" o={o} onRefresh={() => d.refresh("order")} />
        )
      ) : (
        <SellerAssignment key="assignment" o={o} aiBase={aiBase} onRefresh={() => d.refresh("order")} />
      ),
      documents,
    ];
  } else if (phase === "pending") {
    // Paid with Click: "Pay with Click" on the order itself until the backend
    // says paid (Click web contract 2026-11-17 §7). Bought with ATMOS and not
    // paid yet: pay, reopen or renew the checkout right here, after a refresh
    // or a new sign-in too. The Telegram note is for orders paid that way only.
    const clickOrder = o.fullPayment?.provider === "click";
    const atmos = client && !preview && o.payment && o.payment.provider === "atmos" && o.paymentStatus !== "paid" ? o.payment : null;
    parts = [
      client && !preview && clickPaymentDue(o) ? <OrderClickPay key="click" o={o} aiBase={aiBase} onChanged={() => d.refresh("order")} /> : null,
      atmos ? (
        <AtmosPayPanel
          key={`atmos-${atmos.id}`}
          orderId={o.id}
          payment={{ id: atmos.id, amount: atmos.amount, currency: atmos.currency }}
          title={o.serviceTitle || o.packageTitle}
          onSettled={() => d.refresh("order")}
          aiId={`${aiBase}.atmos`}
        />
      ) : null,
      <NegotiationPanel key="negotiation" {...section} />,
      client && !clickOrder && !atmos ? (
        <SxNote key="wait" tone="info">
          {to("waitNote")}
        </SxNote>
      ) : null,
      documents,
    ];
  } else if (phase === "paid") {
    parts = [
      agreement,
      start,
      client ? (
        <SxNote key="wait" tone="info">
          {t("start.waitClient")}
        </SxNote>
      ) : null,
      update,
      documents,
      supplemental,
      retain,
      warranty,
      !client || o.canRequestCancellation ? cancel : null,
    ];
  } else if (phase === "in_progress") {
    parts = [start, checklist, agreement, update, documents, supplemental, opinion, retain, warranty, !client || o.canRequestCancellation ? cancel : null];
  } else if (phase === "review") {
    parts = [cancel, checklist, update, documents, opinion, retain];
  } else if (phase === "completed" || phase === "rated") {
    parts = [
      acceptance,
      <section key="result" id={SECTION_ID.result} tabIndex={-1} className="mod-sec mod-sec--legacy">
        {client && (o.resultText || o.resultFiles.length) ? <span className="mod-sec__art odx-art" style={artStyle("Hujjat_tayyor")} aria-hidden="true" /> : null}
        <ResultBlock o={o} />
      </section>,
      client ? (
        <section key="rating" id={SECTION_ID.rating} tabIndex={-1} className="mod-sec mod-sec--legacy">
          <RatingPanel o={o} onRated={() => d.refresh("order")} onExpired={() => d.refresh("order")} />
          <ComplaintPanel o={o} onFiled={() => d.refresh("order")} onExpired={() => d.refresh("order")} />
        </section>
      ) : null,
      warranty,
      checklist,
      opinion,
      o.agreement ? agreement : null,
      documents,
      cancel,
    ];
  } else {
    parts = [
      cancel,
      client ? (
        // The dashboard's empty state: what happened, and the one way on.
        <div key="find" className="mod-find odx-empty">
          <span className="odx-empty__art odx-art" style={artStyle("Boshqa_mutaxassis")} aria-hidden="true" />
          <b className="odx-empty__t">{tl("cancelled.title")}</b>
          {/* The backend's own words about why, when it gives them (Click web contract §7). */}
          <p className="odx-empty__p">{o.clientMessage || tl("cancelled.text")}</p>
          <SxLinkButton variant="primary" icon={SearchIcon} href="/portal/client/services" aiId={`${aiBase}.find-other`}>
            {t("cancelledFind")}
          </SxLinkButton>
        </div>
      ) : null,
    ];
  }
  return <div className="mod__main">{[rework, resolution, ...parts, reassigned]}</div>;
}

export default function OrderDetailPage({ orderId, view, listHref }: { orderId: string; view: OrderView; listHref: string }): ReactElement {
  const d = useOrderDetail(orderId, view);
  const owner = useAuth().session?.id ?? "";
  const noted = useNotedNegotiation(orderId, owner);
  return <OrderDetailView orderId={orderId} view={view} listHref={listHref} d={d} noted={noted} />;
}

// The page itself, drawn from an order's loaded state. The Studio preview
// hands it a draft's state, so a service is checked on the very page its
// client and its lawyer will work on.
export function OrderDetailView({
  orderId,
  view,
  listHref,
  d,
  noted = null,
  preview = false,
}: {
  orderId: string;
  view: OrderView;
  listHref: string;
  d: OrderDetail;
  noted?: ReturnType<typeof useNotedNegotiation>;
  preview?: boolean;
}): ReactElement {
  const t = useTranslations("marketplace.orderDetail");
  const th = useTranslations("svc.checkout");
  const aiBase = orderAiBase(view);
  const phase = d.phase;
  const o = d.order;
  const title = o?.serviceTitle || o?.packageTitle || "";
  const hashDone = useRef(false);
  const placeholder = useMemo(
    () => (view === "seller" && noted ? normMarketOrder({ id: orderId, status: "pending_payment", payment_status: "pending", price: noted.raw.current_price ?? noted.raw.order_price ?? 0, negotiation: noted.raw }) : null),
    [view, noted, orderId],
  );

  const ready = d.status === "ready" && !!o && !!phase;
  // The seller's payout rows, read once for the payout card and the
  // checklist's stage groups; re-read as the checklist moves.
  const settled = d.checklist ? d.checklist.items.filter((i) => i.status !== "pending").length : 0;
  const payouts = useOrderPayouts(orderId, `${o?.status}:${o?.paymentStatus}:${d.changed}:${settled}`, view === "seller" && !preview && ready);
  const work = phase === "in_progress" || phase === "review" || phase === "completed" || phase === "rated";
  const sectionsSettled = d.checklistState !== "loading" && d.opinionState !== "loading" && !(work && d.checklistState === "idle") && !(work && view === "client" && d.opinionState === "idle");

  useEffect(() => {
    hashDone.current = false;
  }, [orderId]);

  useEffect(() => {
    if (!ready || hashDone.current) return;
    const id = hashTarget();
    if (!id) {
      hashDone.current = true;
      return;
    }
    if (!d.fresh || !sectionsSettled) return;
    focusSection(id);
    hashDone.current = true;
  }, [ready, sectionsSettled, d.fresh, d.checklistState, d.opinionState, phase]);

  useEffect(() => {
    const onHash = () => {
      const id = hashTarget();
      if (id) focusSection(id);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  let body: ReactNode;
  if (d.status === "loading" || (d.status === "ready" && !o)) {
    body = <Skeleton label={t("loading")} />;
  } else if (d.status === "missing") {
    if (placeholder) {
      body = (
        <>
          <div className="mod-head mod-head--reduced">
            <div className="mod-head__bar">
              <SxLinkButton variant="ghost" size="sm" icon={ArrowLeftIcon} href={listHref} aiId={`${aiBase}.back`}>
                {t("backSeller")}
              </SxLinkButton>
            </div>
          </div>
          <SxNote tone="info">{t("missingNegotiation")}</SxNote>
          <NegotiationPanel o={placeholder} phase="pending" view={view} aiBase={aiBase} runtime={null} onChanged={() => d.refresh("order")} />
        </>
      );
    } else {
      body = (
        <div className="mod-empty">
          <SxEmpty
            icon={ClipboardListIcon}
            title={t("missingTitle")}
            text={view === "seller" ? t("missingSeller") : t("missingText")}
            action={
              <SxLinkButton variant="primary" icon={ArrowLeftIcon} href={listHref} aiId={`${aiBase}.back`}>
                {view === "client" ? t("backClient") : t("backSeller")}
              </SxLinkButton>
            }
          />
        </div>
      );
    }
  } else if (d.status === "error" || !o || !phase) {
    body = (
      <div className="mod-empty">
        <SxEmpty
          icon={CircleAlertIcon}
          tone="error"
          title={t("error")}
          action={
            <SxButton variant="primary" icon={RefreshCwIcon} onClick={() => d.refresh("all")} aiId={`${aiBase}.retry`}>
              {t("retry")}
            </SxButton>
          }
        />
      </div>
    );
  } else {
    body = (
      <>
        <OrderHeader o={o} phase={phase} view={view} aiBase={aiBase} listHref={listHref} runtime={d.runtime} refreshing={d.refreshing} onRefresh={() => d.refresh("all")} />
        <div className="mod__grid">
          <Sections d={d} o={o} phase={phase} view={view} aiBase={aiBase} listHref={listHref} preview={preview} payouts={payouts.ready ? payouts.rows : null} />
          <aside className="mod__aside">
            <div className="mod__actions">
              <OrderActions o={o} phase={phase} view={view} aiBase={aiBase} listHref={listHref} checklist={d.checklist} onChanged={(patch) => d.patchOrder(patch ?? {})} onShowChecklist={() => {
                  d.refresh("checklist");
                  focusSection(SECTION_ID.checklist);
                }}
              />
            </div>
            {view === "seller" ? <IntakeLauncher context={{ order_id: o.id }} title={o.clientName || o.serviceTitle || o.workId || undefined} /> : null}
            <OrderRouteCard o={o} view={view} aiBase={aiBase} />
            <div className="mod__facts">
              <OrderFacts o={o} view={view} aiBase={aiBase} runtime={d.runtime} onRefresh={() => d.refresh("order")} />
              {o.pricing ? <OrderPricing pricing={o.pricing} view={view} currency={o.currency} aiBase={aiBase} orderId={o.id} refreshKey={`${o.status}:${o.paymentStatus}:${d.changed}`} /> : null}
              {view === "seller" ? <PayoutStages data={payouts} items={d.checklistState === "ready" || d.checklistState === "none" ? (d.checklist?.items ?? []) : null} aiBase={aiBase} /> : null}
              <OrderRules view={view} runtime={d.runtime} aiBase={aiBase} />
            </div>
            {view === "client" ? (
              <p className="mod__help">
                {th("help")} <SupportPhone icon={false} aiId={`${aiBase}.support-phone`} />
              </p>
            ) : null}
          </aside>
        </div>
      </>
    );
  }

  return (
    <SxIconScope>
      <div
        className="sx mod"
        data-view={view}
        data-phase={phase ?? "loading"}
        data-ai-id={aiBase}
        data-ai-type="section"
        data-ai-label={title || undefined}
        data-ai-entity-type="marketplace_order"
        data-ai-entity-id={orderId}
        data-ai-private
      >
        {body}
        <p className="sx-vh" role="status" aria-live="polite">
          {d.changed > 0 ? <span key={d.changed}>{t("updated")}</span> : null}
        </p>
      </div>
    </SxIconScope>
  );
}
