"use client";

import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import { useRegionOptions } from "@/lib/useRegions";
import { useServiceViewed } from "@/lib/useServiceViewed";
import { useRememberService } from "@/lib/recentServices";
import { useFlowCaps } from "./order/useFlowCaps";
import { travelIntakeReady, type TravelIntake } from "@/lib/services/serviceWorkflow";
import "./profile1920.css";
import "./purchaseTravel.css";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import { Notice } from "@/components/admin/AdminBits";
import { IconAlert, IconCard, IconChat, IconCheck, IconChevronDown, IconChevronLeft, IconClock, IconClose, IconExternal, IconHourglass, IconInfo, IconPhone, IconRefresh, IconSend, IconUsers, IconVideo } from "@/components/icons";
import { ApiError, errDetail, isForbidden } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { setReturnTo } from "@/lib/returnTo";
import {
  CONTACT_SPEEDS,
  PACKAGE_SELLER_ERRORS,
  PAYMENT_PROVIDER_ERRORS,
  PROVIDER_LIST_ERRORS,
  PURCHASE_PROVIDERS,
  PREFERRED_CHANNELS,
  PRICE_OPTION_ERRORS,
  activePurchaseOf,
  findLostMarketPurchase,
  purchaseAnswerLost,
  marketChatHref,
  marketErrorCode,
  phaseOfStatus,
  listMarketplaceOrders,
  requestMarketplaceMatch,
  requestMarketplacePurchase,
  requestPackagePurchase,
  type ActivePurchase,
  type ContactSpeed,
  type MarketPurchase,
  type MarketService,
  type MarketTrackPhase,
  type PreferredChannel,
  type PurchaseAttachment,
  type PurchaseProvider,
  type PurchaseUrgency,
  type PurchaseVoice,
} from "@/lib/services/marketplace";
import IntakeAttachments from "./IntakeAttachments";
import { useMarketOrderTracker } from "@/lib/useMarketOrderTracker";
import { clockOf, useCountdown } from "@/lib/useCountdown";
import { deliveryLabel } from "./bits";
import { useAiField, useAiSelection } from "@/lib/ai/registry";
import { trackPromoContact } from "@/lib/services/promoEvents";
import PriceOptions, { EMPTY_PRICE, type PriceState } from "./PriceOptions";
import { useMarketError } from "./useMarketError";
import { useRuntimeFacts } from "./runtime/useRuntimeFacts";
import { durationParts, guaranteesOf, rulesOf } from "./runtime/facts";
import { RuleList } from "./runtime/RuleList";
import { DurationChip } from "./runtime/DurationChip";
import { GuaranteeList } from "./runtime/Guarantees";
import { UsageSteps } from "./runtime/UsageSteps";
import { FactorList } from "./runtime/FactorList";
import "./runtime/checkout.css";
import ContactAdvocate from "./order/ContactAdvocate";
import ContactGuardNote, { useContactStrip } from "@/components/ui/ContactGuardNote";
import { findContacts } from "@/lib/contactGuard";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { refreshCheckoutProviders, useCheckoutProviders } from "@/lib/useCheckoutProviders";
import { ClickMark, ClickPayPanel } from "@/components/payments/ClickPay";
import { AtmosPayPanel, SUPPORT_HREF } from "@/components/payments/AtmosPay";
import {
  ATMOS_ERROR_CODES,
  ATMOS_LIST_STALE,
  ATMOS_MAYBE_CREATED,
  ATMOS_RETRYABLE,
  ATMOS_SUPPORT,
  atmosErrorOf,
  recentPendingOrder,
  type AtmosError,
} from "@/lib/services/atmosCheckout";

import { humanText } from "@/lib/humanText";
export type PackagePurchaseTarget = { id: string; purchaseUrl: string; duration: string };

const CHANNEL_ICON = { chat: IconChat, audio: IconPhone, video: IconVideo, meeting: IconUsers } as const;
const NOTE_MAX = 1000;
// Enterprise contract 2026-10-27 §4: the request, the full payment (100%),
// the seller taking the paid order within 30 minutes, then work. No 10%
// advance any more.
const STEPS = ["request", "pay", "accept", "chat"] as const;
const STEP_OF: Record<MarketTrackPhase, number> = { pending: 1, accepting: 2, paid: 3, resolution: 2, chat: 3, completed: 4, cancelled: 1 };
const PROVIDER_ICON = { click: IconCard, atmos: IconCard } as const;
const URGENCY_OF: Record<ContactSpeed, PurchaseUrgency> = { within_15_min: "today", within_1_hour: "today", today: "today", tomorrow: "tomorrow" };
export const CLIENT_ORDERS_HREF = "/portal/client/marketplace-orders";
// The order's picture, as the dashboard draws its services (image-catalog.md):
// a line drawing in a white circle, a package on its light plate.
const ART_STYLE = (name: string) => ({ "--art": `url(/img/xizmatlar/${name}.webp)` }) as CSSProperties;
const PLATE_STYLE = { "--img": "url(/img/doc-catalog/Paketlar-sq.webp)" } as CSSProperties;

export default function PurchaseDialog({
  sellerUserId,
  sellerName,
  sellerType,
  service,
  returnPath,
  pkg,
  onBack,
  onClose,
  onStale,
  auto,
  region,
}: {
  // No seller picked: the backend matches one; the client may still pick
  // themselves instead.
  auto?: { onChooseMyself: () => void };
  sellerUserId: string;
  sellerName: string;
  // "advokat" | "yurist" when the caller knows it: how the seller is named.
  sellerType?: string;
  service: MarketService | null;
  returnPath: string;
  pkg?: PackagePurchaseTarget;
  onBack?: () => void;
  onClose: () => void;
  onStale: (what: "seller" | "service") => void;
  region?: string;
}) {
  const ts = useTranslations("swf.purchase");
  const t = useTranslations("marketplace.purchase");
  const ta = useTranslations("atmosPay");
  const tm = useTranslations("marketplace");
  const te = useTranslations("enums");
  const tcm = useTranslations("common");
  const router = useRouter();
  const role = sellerType === "advokat" || sellerType === "yurist" ? sellerType : "other";
  const [note, setNote] = useState("");
  // Contract 2026-12-15 §4: travel asked before checkout, only when on.
  const flowCaps = useFlowCaps();
  const regionOpts = useRegionOptions();
  const [travel, setTravel] = useState<TravelIntake>({ required: false, region: "", acknowledged: false });
  const [travelTried, setTravelTried] = useState(false);
  const travelBox = useRef<HTMLFieldSetElement>(null);
  // Contacts never reach the seller: taken out as they are typed.
  const noteStrip = useContactStrip((v) => setNote(v.slice(0, NOTE_MAX)));
  const [channel, setChannel] = useState<PreferredChannel>("chat");
  const [chOpen, setChOpen] = useState(false);
  const [speed, setSpeed] = useState<ContactSpeed | "">("");
  // The client's own pick; until they make one, Click when the backend has
  // it on (Click integration §1), else the first method offered.
  const [picked, setProvider] = useState<PurchaseProvider | "">("");
  // Only what the backend has switched on, under its own labels.
  const pays = useCheckoutProviders();
  // ATMOS is wired to the service and package purchase only (ATMOS
  // contract), not to the backend's own seller matching.
  const offered = PURCHASE_PROVIDERS.filter((pv) => pays.options.some((o) => o.provider === pv) && !(auto && pv === "atmos"));
  // Nothing offered (the list is still loading or failed): no provider is
  // named and the backend picks Click, or ATMOS when Click is off (§1.1).
  const provider: PurchaseProvider | "" = picked && offered.includes(picked) ? picked : offered.includes("click") ? "click" : (offered[0] ?? "");
  // The other method on offer, for when the chosen one cannot take the payment.
  const altOf = (pv: string): PurchaseProvider | "" => offered.find((o) => o !== pv) ?? "";
  const bothOn = offered.length > 1;
  const providerName = (pv: string) => pays.labelOf(pv) || (t.has(`providers.${pv}.name`) ? t(`providers.${pv}.name`) : humanText(pv));
  // The chosen online provider cannot take the payment right now.
  const [provErr, setProvErr] = useState("");
  // ATMOS refused or did not answer: what to say, and whether a retry
  // (after the duplicate check) or support is offered.
  const [atmosErr, setAtmosErr] = useState<AtmosError | null>(null);
  const [guarding, setGuarding] = useState(false);
  const triedAt = useRef(0);
  const [files, setFiles] = useState<PurchaseAttachment[]>([]);
  const [voices, setVoices] = useState<(PurchaseVoice & { url: string })[]>([]);
  const [attaching, setAttaching] = useState(false);
  const onAttachBusy = useCallback((b: boolean) => setAttaching(b), []);
  const [busy, setBusy] = useState(false);
  // Set inside the click itself, before any render: a second press (a double
  // click, Enter held) never sends a second request (Click web contract §9).
  const sending = useRef(false);
  // When a request was lost on the way (no answer, the network dropped): the
  // order may exist, so the next send looks for it first (§8).
  const lostAt = useRef(0);
  const [err, setErr] = useState("");
  // The backend refused this account the purchase (403): the reason stays,
  // the submit buttons go.
  const [refused, setRefused] = useState(false);
  const [done, setDone] = useState<MarketPurchase | null>(null);
  const [active, setActive] = useState<ActivePurchase | null>(null);
  const [price, setPrice] = useState<PriceState>(EMPTY_PRICE);
  const [optReload, setOptReload] = useState(0);
  // The Click panel has had the backend's final word on the payment; until
  // then it alone reads the order (§5), and the tracker below waits.
  const [clickSettled, setClickSettled] = useState(false);
  const marketErr = useMarketError();
  // The total and the send live in the dialog's pinned footer (outside the
  // form, tied to it by id); a refusal or a provider fallback appears at the
  // end of the form, so it is brought into view when it does.
  const formId = useId();
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (err || provErr || atmosErr) alertRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [err, provErr, atmosErr]);

  useServiceViewed(service && !pkg ? service.id : "");
  useRememberService(pkg ? null : service, auto ? "" : sellerUserId, auto ? "" : sellerName);

  const key = service ? `${pkg ? "pkg" : "svc"}:${service.id}:${sellerUserId}` : "";
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setNote("");
    setTravel({ required: false, region: "", acknowledged: false });
    setTravelTried(false);
    setChannel("chat");
    setChOpen(false);
    setSpeed("");
    setProvider("");
    setProvErr("");
    setAtmosErr(null);
    setFiles([]);
    setVoices([]);
    setErr("");
    setRefused(false);
    setDone(null);
    setActive(null);
    setPrice(EMPTY_PRICE);
    setClickSettled(false);
  }

  const aiForm = !!service && !done && !active;
  useAiField(aiForm ? "marketplace.purchase.channel" : "", {
    get: () => channel,
    set: (v) => {
      const w = v.trim().toLowerCase();
      const hit = PREFERRED_CHANNELS.find((c) => c === w || t(`channels.${c}`).toLowerCase() === w);
      if (hit) setChannel(hit);
    },
  });
  useAiField(aiForm ? "marketplace.purchase.note" : "", {
    get: () => note,
    set: (v) => setNote(v.slice(0, NOTE_MAX)),
    sensitive: true,
    fillable: true,
  });
  useAiField(aiForm ? "marketplace.purchase.contact-speed" : "", {
    get: () => speed,
    set: (v) => {
      const w = v.trim().toLowerCase();
      const hit = CONTACT_SPEEDS.find((c) => c === w || t(`speeds.${c}`).toLowerCase() === w);
      if (hit) setSpeed(hit);
    },
  });
  useAiSelection(aiForm ? "preferred_channel" : "", channel);

  const tracked = done ?? active;
  const clickWatching = !!done?.payment && done.payment.provider === "click" && done.payment.status !== "paid" && !!done.orderId && !clickSettled;
  const track = useMarketOrderTracker(service && tracked ? tracked.orderId : "", service && tracked ? tracked.workId : "", service && tracked ? tracked.status : "", !!done?.accepting, clickWatching);
  const checkout = useRuntimeFacts(service?.id ?? "", "checkout", { enabled: !!service && !pkg });
  // The seller's acceptance window, as the backend set it.
  const left = useCountdown(track?.phase === "accepting" ? track.deadlineAt || (done?.accepting ? done.deadlineAt : "") : "", () => track?.recheck());

  if (!service) return <Modal open={false} onClose={onClose} title="">{null}</Modal>;
  const noteHits = findContacts(note);

  const phase: MarketTrackPhase | null = tracked ? (track?.phase ?? phaseOfStatus(tracked.status)) : null;
  const step = phase ? STEP_OF[phase] : 0;
  const failed = phase === "cancelled";
  const slow = !!track && (track.slow || track.offline);
  const ended = !!track?.ended;
  const live = !!track && !slow && !ended && (phase === "accepting" || phase === "pending" || phase === "paid");
  const isActive = !done && !!active;

  function retry() {
    setDone(null);
    setActive(null);
    setErr("");
    setClickSettled(false);
    setAtmosErr(null);
  }

  // An order already open for this (§8): straight to it — an unpaid one is
  // paid from its own page.
  function toExisting(act: ActivePurchase) {
    setActive(act);
    if (act.orderId) router.push(`${CLIENT_ORDERS_HREF}/${encodeURIComponent(act.orderId)}`);
  }

  // The order a failed or timed-out ATMOS request may already have made
  // (ATMOS contract: load the client's orders before retrying).
  async function findCreated(): Promise<ActivePurchase | null> {
    if (!service) return null;
    try {
      const list = await listMarketplaceOrders("client");
      const o = recentPendingOrder(list, { serviceId: service.id, packageId: pkg?.id, sellerUserId }, triedAt.current || Date.now());
      return o ? { orderId: o.id, workId: o.workId, status: o.status } : null;
    } catch {
      return null;
    }
  }

  async function atmosFailed(e: unknown) {
    const ae = atmosErrorOf(e);
    if (ATMOS_LIST_STALE.includes(ae.key)) {
      // ATMOS goes from the list; Click stays on offer when it is on.
      refreshCheckoutProviders();
      setProvErr("atmos");
      return;
    }
    if (ATMOS_MAYBE_CREATED.includes(ae.key)) {
      const found = await findCreated();
      if (found) {
        setActive(found);
        return;
      }
    }
    setAtmosErr(ae);
  }

  async function retryAtmos() {
    if (busy || guarding) return;
    setGuarding(true);
    const found = await findCreated();
    setGuarding(false);
    if (found) {
      setAtmosErr(null);
      setActive(found);
      return;
    }
    void submit("atmos");
  }

  async function submit(via: PurchaseProvider | "" = provider) {
    if (sending.current || busy || done || refused || !service || price.pending || price.failed || attaching) return;
    if (findContacts(note).length) return;
    if (flowCaps.travel && !travelIntakeReady(travel)) {
      setTravelTried(true);
      // The send did nothing: the first travel field to fix gets the focus.
      requestAnimationFrame(() => {
        const el = travelBox.current?.querySelector<HTMLElement>('[data-invalid="true"] .dsel__btn, input[aria-invalid="true"]');
        el?.scrollIntoView?.({ block: "center" });
        el?.focus({ preventScroll: true });
      });
      return;
    }
    if (note.length > NOTE_MAX) {
      setErr(t("noteTooLong"));
      return;
    }
    sending.current = true;
    setBusy(true);
    setErr("");
    setProvErr("");
    setAtmosErr(null);
    if (via === "atmos" && !triedAt.current) triedAt.current = Date.now();
    try {
      if (lostAt.current) {
        const lost = await findLostMarketPurchase({ serviceId: service.id, sellerUserId: auto ? "" : sellerUserId, since: lostAt.current });
        lostAt.current = 0;
        if (lost) {
          toExisting(lost);
          return;
        }
      }
      const input = { paymentProvider: via || undefined, note, preferredChannel: channel, contactSpeed: speed, preferredTime: speed ? t(`speeds.${speed}`) : "", selectedOptionIds: price.ids, urgency: speed ? URGENCY_OF[speed] : ("" as const), attachments: files, voiceMessages: voices.map(({ fileId, seconds }) => ({ fileId, seconds })), region, travel: flowCaps.travel ? travel : null };
      const r = auto
        ? await requestMarketplaceMatch(service.id, input)
        : pkg
          ? await requestPackagePurchase(pkg.purchaseUrl, input, { packageId: pkg.id, lawyerUserId: sellerUserId })
          : await requestMarketplacePurchase(sellerUserId, service.id, input);
      setDone(r);
      if (!auto) trackPromoContact(sellerUserId, "purchase");
    } catch (e) {
      const act = activePurchaseOf(e);
      if (act) {
        toExisting(act);
      } else if (isForbidden(e)) {
        setErr(marketErr(e, t("error")));
        setRefused(true);
      } else if (e instanceof ApiError && e.status === 401) {
        setReturnTo(returnPath);
        router.push("/login");
      } else if (via === "atmos" && (ATMOS_ERROR_CODES.includes(marketErrorCode(e)) || !(e instanceof ApiError) || e.status === 0 || e.status >= 500 || marketErrorCode(e) === "payment_not_payable")) {
        // ATMOS reads the client's orders itself before anything is resent.
        await atmosFailed(e);
      } else if (purchaseAnswerLost(e)) {
        // No answer: the order may have been made. Nothing new is sent
        // before the client's orders are checked for it.
        lostAt.current = lostAt.current || Date.now();
        setErr(t("networkLost"));
      } else if (PAYMENT_PROVIDER_ERRORS.includes(marketErrorCode(e)) && via && bothOn) {
        // A controlled message and the other provider instead of a dead end
        // (2026-11-21 contract §1: Click and ATMOS only).
        if (PROVIDER_LIST_ERRORS.includes(marketErrorCode(e))) refreshCheckoutProviders();
        setProvErr(via);
      } else if (marketErrorCode(e) === "seller_travel_not_consented") {
        setErr(ts("sellerNoTravel", { role }));
      } else if (marketErrorCode(e) === "region_invalid") {
        setErr(tcm("apiErrors.region_invalid"));
      } else if (marketErrorCode(e)) {
        const code = marketErrorCode(e);
        setErr(marketErr(e, t("error")));
        if (PRICE_OPTION_ERRORS.includes(code)) setOptReload((n) => n + 1);
        if (PACKAGE_SELLER_ERRORS.includes(code)) onStale("seller");
      } else if (pkg && e instanceof ApiError && e.status === 404) {
        setErr(errDetail(e) || t("staleSeller"));
        onStale("seller");
      } else if (e instanceof ApiError && e.status === 404) {
        const noService = /ko'rsatmaydi/i.test(e.detail || "");
        setErr(noService ? t("staleService") : t("staleSeller"));
        onStale(noService ? "service" : "seller");
      } else if (e instanceof ApiError && e.status === 422) {
        setErr(Object.values(e.fieldErrors)[0] || errDetail(e) || t("error"));
      } else if (e instanceof ApiError && e.status >= 500) {
        // A server failure's own text ("Internal error") is not for the client.
        setErr(t("error"));
      } else {
        setErr(errDetail(e) || t("error"));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const rtDur = !pkg && durationParts(checkout.config?.duration) ? (checkout.config?.duration ?? null) : null;
  const delivery = pkg?.duration || (rtDur ? "" : deliveryLabel(tm, service.deliveryMinutes));
  const guarantees = pkg ? [] : guaranteesOf(checkout.config);
  const steps = pkg ? [] : (checkout.config?.usageSteps ?? []);
  const factors = pkg ? [] : (checkout.config?.pricing.factors ?? []);
  // The client's own rules, read before paying; executor rules never reach
  // the buyer.
  const clientRules = pkg ? [] : rulesOf(checkout.config, "client");
  const basePrice = price.quote?.basePrice || service.price;
  const chatHref = track?.roomId && tracked ? marketChatHref({ roomId: track.roomId, workId: tracked.workId, serviceTitle: service.title }) : "";

  // The chosen provider is off: the other one, when it is on.
  const altPay = provErr ? altOf(provErr) : "";
  const paidVia = (done?.payment?.provider || provider || pays.fallback) as string;
  const payUrl = done?.payment?.url && done.payment.status !== "paid" ? done.payment.url : "";
  const paidSure = !!track?.paid || done?.payment?.status === "paid";
  // Click (integration §4): the payment is approved in Click Up and watched
  // here; the order moves on only when the backend says it is paid.
  const clickPay = paidVia === "click" && done?.payment && (phase === "pending" || phase === "accepting" || phase === "paid" || phase === "chat") ? done.payment : null;
  // ATMOS (its contract): the same, watched through the order itself.
  const atmosPay = paidVia === "atmos" && done?.payment && done.orderId && (phase === "pending" || phase === "accepting" || phase === "paid" || phase === "chat") ? done.payment : null;
  const clickPending = (!!clickPay || !!atmosPay) && phase === "pending";
  const titles: Record<MarketTrackPhase, string> = {
    accepting: isActive ? t("active") : paidSure ? t("acceptTitle") : t("sentTitle"),
    pending: isActive ? t("active") : t("payTitle"),
    paid: isActive ? t("activePaid") : t("paidTitle"),
    resolution: t("resolveTitle"),
    chat: isActive ? t("activePaid") : t("chatTitle"),
    completed: t("completedTitle"),
    cancelled: t("rejectedTitle"),
  };
  const leads: Record<MarketTrackPhase, string> = {
    // The backend's own words for the client come first.
    accepting: done?.message || t("acceptLead"),
    pending: track?.slow ? t("slow") : t("payLeadOnline", { provider: providerName(paidVia) }),
    paid: track?.slow ? t("paidNoRoom") : "",
    resolution: t("resolveLead"),
    chat: t("chatLead"),
    completed: "",
    // The backend's own words about a closed order come first (§7).
    cancelled: track?.message || t("rejectedLead"),
  };
  const receiptTitle = phase ? titles[phase] : "";
  const receiptLead = phase ? leads[phase] : "";

  // A refused duplicate goes straight to the order already open (§14).
  const ordersHref = isActive && active?.orderId ? `${CLIENT_ORDERS_HREF}/${encodeURIComponent(active.orderId)}` : CLIENT_ORDERS_HREF;
  const ordersLink = (primary: boolean) => (
    <Link
      key="orders"
      href={ordersHref}
      className={`btn ${primary ? "btn--grad" : "btn--line"}`}
      data-ai-id={isActive ? "marketplace.purchase.active-order" : "marketplace.purchase.to-orders"}
    >
      {isActive ? t("activeOpen") : t("toOrders")}
    </Link>
  );
  const recheckButton = (primary: boolean) => (
    <button key="recheck" type="button" className={`btn ${primary ? "btn--grad" : "btn--line"}`} onClick={() => track?.recheck()} data-ai-id="marketplace.purchase.recheck">
      <IconRefresh />
      {t("recheck")}
    </button>
  );
  const closeButton = (
    <button key="close" type="button" className="btn btn--line" onClick={onClose}>
      {t("close")}
    </button>
  );

  const actions =
    phase === "chat" && chatHref
      ? [
          <ContactAdvocate
            key="contact"
            tone="site"
            chatHref={chatHref}
            roomId={track?.roomId ?? ""}
            callTitle={service.title || tracked?.workId || "Tezkor Himoya"}
            counterpartId={sellerUserId}
            orderId={tracked?.orderId ?? ""}
            calls={tracked?.orderId ? undefined : "unavailable"}
            aiId="marketplace.purchase.contact"
            chatAiId="marketplace.purchase.open-chat"
          />,
          ordersLink(false),
        ]
      : phase === "cancelled"
        ? [
            <button key="retry" type="button" className="btn btn--grad" onClick={retry} data-ai-id="marketplace.purchase.retry">
              <IconSend />
              {t("retry")}
            </button>,
            closeButton,
          ]
        : ended
          ? [ordersLink(true)]
          : clickPending
            ? [ordersLink(false), closeButton]
          : phase === "pending" && payUrl && done?.payment
            ? [
                <button key="pay" type="button" className="btn btn--grad" onClick={() => goToPaymentPage(payUrl, done.payment?.id, done.payment?.amount)} data-ai-id="marketplace.purchase.pay">
                  <IconExternal />
                  {t("payProceed", { provider: providerName(paidVia) })}
                </button>,
                ordersLink(false),
              ]
            : phase === "pending" && slow
            ? [recheckButton(true), ordersLink(false)]
            : phase === "paid" && slow
              ? [ordersLink(true), recheckButton(false)]
              : [ordersLink(true), closeButton];

  const currency = service.currency === "UZS" ? te("currency") : service.currency;
  // The price and the send, pinned under the form (the dashboard's order
  // form, u-form): what the client pays stays in sight while they read.
  const footer = phase ? undefined : (
    <div className="mk-buy__foot">
      <div className="mk-buy__total">
        <small>{t("totalFull")}</small>
        <b>
          {fmtUzs(price.quote?.totalPrice || service.price)} <span>{currency}</span>
        </b>
      </div>
      {refused ? null : (
        <button
          type="submit"
          form={formId}
          className="btn btn--grad btn--lg mk-buy__send"
          disabled={busy || price.pending || price.failed || attaching}
          data-ai-target="button:marketplace-purchase-submit"
          data-ai-id="marketplace.purchase.submit"
          data-ai-entity-type={pkg ? "marketplace_package" : "marketplace_service"}
          data-ai-entity-id={service.id}
        >
          {busy ? t("sending") : price.pending ? t("pricing") : auto ? t("autoSubmit") : t("submit")}
        </button>
      )}
      {auto ? (
        <button type="button" className="btn btn--line mk-buy__self" onClick={auto.onChooseMyself} disabled={busy} data-ai-id="marketplace.purchase.choose-myself">
          {t("chooseMyself")}
        </button>
      ) : null}
    </div>
  );

  return (
    <Modal open onClose={onClose} title={t("title")} footer={footer}>
      <div className="mk-buy" data-ai-id="marketplace.purchase-modal" data-ai-type="modal" data-ai-label={t("title")} data-ai-entity-type={pkg ? "marketplace_package" : "marketplace_service"} data-ai-entity-id={service.id}>
        <ol className={`mk-steps lxp-steps${phase ? " mk-steps--calm" : ""}`} aria-label={t("title")}>
          {STEPS.map((s, i) => {
            const fail = failed && i === step;
            return (
              <li key={s} className={fail ? "is-fail" : i < step ? "is-done" : i === step ? "is-now" : ""} aria-current={i === step ? "step" : undefined}>
                <small className="lxp-steps__t">
                  <em className="lxp-steps__n">{`${i + 1}/${STEPS.length} · `}</em>
                  {t(`steps.${s}`)}
                </small>
              </li>
            );
          })}
        </ol>

        <div className={`mk-buy__ticket lxp-ticket${phase ? "" : " lxp-ticket--form"}`}>
          {pkg ? (
            <span className="lxp-plate lxp-ticket__art" style={PLATE_STYLE} aria-hidden="true" />
          ) : (
            <span className="lxp-art lxp-ticket__art" style={ART_STYLE(auto ? "Muammo_tahlili" : "xizmatlar")} aria-hidden="true" />
          )}
          <div className="lxp-ticket__info">
            <small>{t("seller")}</small>
            <b>{auto ? t("autoSeller") : sellerName}</b>
            <p>{service.title}</p>
            {rtDur ? (
              <DurationChip duration={rtDur} tone="ticket" start />
            ) : delivery ? (
              <span className="mk-buy__eta">
                <IconClock />
                {delivery}
              </span>
            ) : null}
            {guarantees.length ? <GuaranteeList items={guarantees} tone="ticket" aiId="marketplace.purchase.guarantees" /> : null}
          </div>
          {phase ? (
            <div className="mk-buy__sum">
              <small>{t("totalFull")}</small>
              <b>{fmtUzs(done?.amount || price.quote?.totalPrice || service.price)}</b>
              <span>{currency}</span>
            </div>
          ) : null}
        </div>

        {phase ? (
          <div
            className={`mk-receipt mk-receipt--${phase}${phase === "pending" && isActive ? " mk-receipt--warn" : ""}`}
            data-ai-id="marketplace.purchase.status"
            data-ai-type="section"
            data-ai-label={receiptTitle}
          >
            <div className="mk-receipt__msg" role="status">
              <div key={phase} className="mk-receipt__in">
                {clickPending ? null : isActive ? (
                  <span className="mk-receipt__stamp lxp-stamp lxp-stamp--info" aria-hidden="true">
                    <IconInfo />
                  </span>
                ) : phase === "pending" || phase === "accepting" || phase === "resolution" ? (
                  <span className={`mk-receipt__stamp mk-receipt__stamp--wait lxp-stamp lxp-stamp--warn${live ? "" : " is-idle"}`} aria-hidden="true">
                    <IconHourglass />
                  </span>
                ) : phase === "cancelled" ? (
                  <span className="mk-receipt__stamp mk-receipt__stamp--off lxp-stamp lxp-stamp--err" aria-hidden="true">
                    <IconClose />
                  </span>
                ) : (
                  <span className={`mk-receipt__stamp lxp-stamp lxp-stamp--ok${phase === "completed" ? "" : " mk-receipt__stamp--win"}`} aria-hidden="true">
                    <IconCheck />
                  </span>
                )}
                {clickPending ? null : <b className="mk-receipt__t">{receiptTitle}</b>}
                {tracked?.workId ? <span className="wid">{tracked.workId}</span> : null}
                {phase === "accepting" ? (
                  <span className={`mk-pending cx-pill cx-pill--warn${live ? "" : " mk-pending--idle"}`}>
                    <i aria-hidden="true" />
                    <IconClock aria-hidden="true" />
                    {left ? t("acceptWaitClock", { time: clockOf(left) }) : left === 0 ? t("acceptOver") : t("acceptWait")}
                  </span>
                ) : phase === "pending" && !clickPending ? (
                  <span className={`mk-pending cx-pill cx-pill--warn${live ? "" : " mk-pending--idle"}`}>
                    <i aria-hidden="true" />
                    <IconClock aria-hidden="true" />
                    {t("pending")}
                  </span>
                ) : phase === "paid" ? (
                  <span className={`mk-pending mk-pending--ok cx-pill cx-pill--ok${live ? "" : " mk-pending--idle"}`}>
                    <i aria-hidden="true" />
                    <IconCheck aria-hidden="true" />
                    {t("paidPreparing")}
                  </span>
                ) : null}
                {receiptLead && !clickPending ? <p>{receiptLead}</p> : null}
                {phase === "accepting" ? <p className="mk-receipt__note">{t("acceptNote")}</p> : null}
              </div>
              {live && !clickPending ? (
                <div className="mk-live">
                  <span className="mk-live__main">
                    <i aria-hidden="true" />
                    {t("live")}
                  </span>
                  <span className="mk-live__note">{t("liveNote")}</span>
                </div>
              ) : null}
              {track?.offline && !ended && (phase === "pending" || phase === "paid") ? (
                <div className="mk-live mk-live--off">
                  <IconAlert aria-hidden="true" />
                  <span>{t("offline")}</span>
                </div>
              ) : null}
            </div>
            {clickPay ? (
              <ClickPayPanel
                key={clickPay.id}
                payment={clickPay}
                orderId={done?.orderId || undefined}
                title={service.title}
                compactPaid={phase !== "pending"}
                onSettled={() => {
                  setClickSettled(true);
                  track?.recheck();
                }}
                aiId="marketplace.purchase.click"
              />
            ) : null}
            {atmosPay && done ? (
              <AtmosPayPanel
                key={atmosPay.id}
                orderId={done.orderId}
                payment={atmosPay}
                title={service.title}
                compactPaid={phase !== "pending"}
                onSettled={() => track?.recheck()}
                aiId="marketplace.purchase.atmos"
              />
            ) : null}
            <div className="mk-buy__acts">{actions}</div>
          </div>
        ) : (
          <form
            id={formId}
            className="mk-buy__form"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {onBack ? (
              <button type="button" className="mk-buy__back" onClick={onBack} data-ai-id="marketplace.purchase.change-seller">
                <IconChevronLeft aria-hidden />
                {t("changeSeller")}
              </button>
            ) : null}
            <div className="mk-buy__compose">
              <label className="mk-in mk-buy__main" data-ai-target="marketplace:purchase-note" data-ai-private>
                <span>{t("note")}</span>
                <textarea
                  value={note}
                  onChange={(e) => noteStrip.change(e.target.value, e)}
                  onBlur={() => noteStrip.blur(note)}
                  placeholder={t("notePh")}
                  maxLength={NOTE_MAX}
                  rows={4}
                  data-ai-id="marketplace.purchase.note"
                  data-ai-label={t("note")}
                  data-ai-private
                />
                <em>{note.length}/{NOTE_MAX}</em>
              </label>
              <IntakeAttachments files={files} voices={voices} onFiles={setFiles} onVoices={setVoices} onBusy={onAttachBusy} compact />
            </div>
            <ContactGuardNote hits={noteHits} removed={noteStrip.removed} verifiedLine={false} peer="specialist" />
            {flowCaps.travel ? (
              <fieldset ref={travelBox} className="mk-buy__ch mk-travel" data-ai-id="marketplace.purchase.travel">
                <legend>{ts("question", { role })}</legend>
                <div className="mk-seg mk-seg--two">
                  {[false, true].map((v) => (
                    <button key={String(v)} type="button" className="mk-seg__b" aria-pressed={travel.required === v} onClick={() => setTravel((x) => ({ ...x, required: v }))} data-ai-id={`marketplace.purchase.travel.${v ? "yes" : "no"}`}>
                      {v ? ts("yes") : ts("no")}
                    </button>
                  ))}
                </div>
                {travel.required ? (
                  <>
                    <div className="mk-in mk-travel__field">
                      <span id={`${formId}-trr`}>{ts("region")}</span>
                      <Select
                        value={travel.region}
                        labelId={`${formId}-trr`}
                        placeholder={ts("regionPh")}
                        onChange={(v) => setTravel((x) => ({ ...x, region: v }))}
                        options={regionOpts}
                        invalid={travelTried && !travel.region}
                        describedBy={travelTried && !travel.region ? `${formId}-trre` : undefined}
                      />
                      {travelTried && !travel.region ? (
                        <p className="mk-travel__err" id={`${formId}-trre`} role="alert">
                          <IconAlert aria-hidden="true" />
                          <span>{ts("regionRequired")}</span>
                        </p>
                      ) : null}
                    </div>
                    <p className="mk-travel__note">
                      <IconInfo aria-hidden="true" />
                      <span>{ts("costs", { role })}</span>
                    </p>
                    <CheckBox checked={travel.acknowledged} onChange={(on) => setTravel((x) => ({ ...x, acknowledged: on }))} invalid={travelTried && !travel.acknowledged}>
                      {ts("ack")}
                    </CheckBox>
                    {travelTried && !travel.acknowledged ? (
                      <p className="mk-travel__err" role="alert">
                        <IconAlert aria-hidden="true" />
                        <span>{ts("ackRequired")}</span>
                      </p>
                    ) : null}
                  </>
                ) : null}
              </fieldset>
            ) : null}
            <fieldset className="mk-buy__ch" data-ai-target="marketplace:purchase-contact-speed" data-ai-id="marketplace.purchase.contact-speed" data-ai-type="select" data-ai-label={t("speed")}>
              <legend>{t("speed")}</legend>
              <div className="mk-seg mk-seg--speed">
                {CONTACT_SPEEDS.map((c) => (
                  <button key={c} type="button" className="mk-seg__b" aria-pressed={speed === c} onClick={() => setSpeed(speed === c ? "" : c)} data-ai-id={`marketplace.purchase.contact-speed.${c}`}>
                    <IconClock />
                    {t(`speeds.${c}`)}
                  </button>
                ))}
              </div>
            </fieldset>
            <PriceOptions target={pkg ? "package" : "service"} targetId={service.id} lawyerUserId={pkg || auto ? undefined : sellerUserId} reload={optReload} onChange={setPrice} />
            {factors.length || steps.length || clientRules.length ? (
              <div className="mk-buy__facts" data-ai-id="marketplace.purchase.service-facts" data-ai-type="section">
                {factors.length ? <FactorList factors={factors} basePrice={basePrice} currency={service.currency} level={3} /> : null}
                {steps.length ? <UsageSteps steps={steps} idBase={`mkbuy-${service.id}-st`} level={3} /> : null}
                {clientRules.length ? <RuleList rules={clientRules} side="client" idBase={`mkbuy-${service.id}-rl`} level={3} limit={2} /> : null}
              </div>
            ) : null}
            <div className={`mk-buy__chx${chOpen ? " is-open" : ""}`}>
              <button type="button" className="mk-buy__chx-t" aria-expanded={chOpen} aria-controls="mk-buy-channel" onClick={() => setChOpen((v) => !v)} data-ai-id="marketplace.purchase.channel-toggle">
                <span className="mk-buy__chx-l">{t("channelMore")}</span>
                <span className="mk-buy__chx-v">{t(`channels.${channel}`)}</span>
                <IconChevronDown aria-hidden="true" className="mk-buy__chx-c" />
              </button>
              {chOpen ? (
                <fieldset id="mk-buy-channel" className="mk-buy__ch" data-ai-target="marketplace:purchase-channel" data-ai-id="marketplace.purchase.channel" data-ai-type="select">
                  <legend className="sr-only">{t("channel")}</legend>
                  <p className="mk-buy__chx-h">{t("channelHint")}</p>
                  <div className="mk-seg mk-seg--ch">
                    {PREFERRED_CHANNELS.map((c) => {
                      const Icon = CHANNEL_ICON[c];
                      return (
                        <button key={c} type="button" className="mk-seg__b" aria-pressed={channel === c} onClick={() => setChannel(c)} data-ai-id={`marketplace.purchase.channel.${c}`}>
                          <Icon />
                          {t(`channels.${c}`)}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              ) : null}
            </div>
            <fieldset className="mk-pay" data-ai-id="marketplace.purchase.provider" data-ai-type="select" data-ai-label={t("providerTitle")}>
              <legend>{t("providerTitle")}</legend>
              <div className="mk-pay__opts">
                {offered.map((pv) => {
                  const Icon = PROVIDER_ICON[pv];
                  const mark = pv === "click" ? <ClickMark className="ckp-opt-mark" /> : <Icon />;
                  return (
                    <button
                      key={pv}
                      type="button"
                      className="mk-pay__opt"
                      data-p={pv}
                      aria-pressed={provider === pv}
                      onClick={() => {
                        setProvider(pv);
                        setProvErr("");
                        setAtmosErr(null);
                      }}
                      data-ai-id={`marketplace.purchase.provider.${pv}`}
                    >
                      <span className="mk-pay__ic" aria-hidden="true">
                        {mark}
                      </span>
                      <span className="mk-pay__m">
                        <b>{providerName(pv)}</b>
                        <small>{t(`providers.${pv}.hint`)}</small>
                      </span>
                      <span className="mk-pay__tick" aria-hidden="true">
                        <IconCheck />
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <p className="mk-buy__note">{auto ? t("autoNote") : t("totalNote")}</p>
            <div ref={alertRef} className="mk-buy__alerts">
            {provErr && !refused ? (
              <div className="mk-pay__fallback" role="alert" data-ai-id="marketplace.purchase.provider-off">
                <IconAlert aria-hidden="true" />
                <span>
                  <b>{t("providerOff", { provider: providerName(provErr) })}</b>
                  {altPay ? t("providerOffText", { provider: providerName(altPay) }) : t("providerOffLater")}
                </span>
                {altPay ? (
                  <button
                    type="button"
                    className="btn btn--grad btn--sm"
                    disabled={busy}
                    onClick={() => {
                      setProvider(altPay);
                      void submit(altPay);
                    }}
                    data-ai-id="marketplace.purchase.provider-fallback"
                  >
                    <IconCard />
                    {t("payProceed", { provider: providerName(altPay) })}
                  </button>
                ) : null}
              </div>
            ) : null}
            {atmosErr && !refused ? (
              <div className="mk-pay__fallback" role="alert" data-ai-id="marketplace.purchase.atmos-error">
                <IconAlert aria-hidden="true" />
                <span>
                  <b>{atmosErr.key === "rejected" && atmosErr.message ? `${ta("errors.rejected")} ${atmosErr.message}` : ta(`errors.${atmosErr.key}`)}</b>
                </span>
                {ATMOS_RETRYABLE.includes(atmosErr.key) ? (
                  <button type="button" className="btn btn--grad btn--sm" disabled={busy || guarding} onClick={() => void retryAtmos()} data-ai-id="marketplace.purchase.atmos-retry">
                    <IconRefresh />
                    {guarding ? ta("checking") : ta("retry")}
                  </button>
                ) : null}
                {ATMOS_SUPPORT.includes(atmosErr.key) ? (
                  <Link href={SUPPORT_HREF} className="btn btn--line btn--sm" data-ai-id="marketplace.purchase.atmos-support">
                    {ta("support")}
                  </Link>
                ) : null}
              </div>
            ) : null}
            {err ? <Notice ok={false} msg={err} /> : null}
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
