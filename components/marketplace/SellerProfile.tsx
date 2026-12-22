"use client";

import "./profile1920.css";
import RatingBreakdown from "./RatingBreakdown";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { useAuth, hasAdminAccess } from "@/lib/auth";
import { ApiError } from "@/lib/http";
import { track } from "@/lib/productAnalytics";
import { fmtUzs } from "@/lib/money";
import { dateOnly } from "@/lib/date";
import { setReturnTo } from "@/lib/returnTo";
import {
  getMarketplaceSeller,
  getMarketplaceSellerServices,
  peekSeller,
  type MarketPromotionSurface,
  type MarketSellerDetail,
  type MarketService,
} from "@/lib/services/marketplace";
import { listActivePromotions } from "@/lib/services/promotions";
import { IconAlert, IconArrowRight, IconCheck, IconChevronLeft, IconClock, IconLock, IconRefresh } from "@/components/icons";
import PurchaseDialog from "./PurchaseDialog";
import CopilotLauncher from "@/components/copilot/CopilotLauncher";
import "@/components/portal/clientCopilot.css";
import PricingExplainer from "./PricingExplainer";
import { Stars, deliveryLabel } from "./bits";
import { SellerHero, SellerServiceRow } from "./SellerParts";
import { aiId } from "@/lib/ai/ids";
import { PH_SERVICE_ID, type ProfilePreview } from "@/lib/marketPreview";
import { useAiModal, useAiSelection } from "@/lib/ai/registry";
import { useRuntimeFacts } from "./runtime/useRuntimeFacts";
import { durationParts, guaranteesOf } from "./runtime/facts";
import { DurationChip } from "./runtime/DurationChip";
import { GuaranteeList } from "./runtime/Guarantees";
import { ServiceFacts, ServiceFactsSkeleton } from "./runtime/ServiceFacts";
import SecondOpinionEntry from "./order/SecondOpinionEntry";
import PublicAchievements from "./PublicAchievements";
import "./runtime/checkout.css";
import { useBoughtServices } from "@/lib/useBoughtServices";

type Status = "loading" | "ready" | "notfound" | "error";

// The dashboard's pictures: a black line drawing in a white circle (--art),
// a navy/blue drawing on a light plate (--img). image-catalog.md.
const artStyle = (name: string, dir = "xizmatlar") => ({ "--art": `url(/img/${dir}/${name}.webp)` }) as CSSProperties;
const plateStyle = (name: string) => ({ "--img": `url(/img/doc-catalog/${name}-sq.webp)` }) as CSSProperties;

export default function SellerProfile({ userId, variant, preview }: { userId: string; variant: "public" | "portal"; preview?: ProfilePreview }) {
  useEffect(() => {
    if (!preview && userId) track("lawyer_viewed", { properties: { lawyer_id: userId, surface: variant } });
  }, [userId, variant, preview]);
  const t = useTranslations("marketplace");
  const te = useTranslations("enums");
  const rt = useTranslations("marketplace.runtime");
  const locale = useLocale();
  const router = useRouter();
  const { session: signedIn, ready } = useAuth();
  const session = preview ? null : signedIn;
  const live = !preview;
  const listHref = variant === "portal" ? "/portal/client/lawyers" : "/lawyers";

  const [loadedSeller, setSeller] = useState<MarketSellerDetail | null>(() => {
    const s = peekSeller(userId);
    return s ? { ...s, reviews: [] } : null;
  });
  const [loadStatus, setStatus] = useState<Status>(() => (peekSeller(userId) ? "ready" : "loading"));
  const [loadedReviews, setReviewsReady] = useState(false);
  const [loadedServices, setServices] = useState<MarketService[]>(() => peekSeller(userId)?.services ?? []);
  const [chosen, setPicked] = useState("");
  const seller = preview ? preview.seller : loadedSeller;
  const status: Status = preview ? "ready" : loadStatus;
  const reviewsReady = preview ? true : loadedReviews;
  const services = preview ? preview.services : loadedServices;
  const picked = preview ? preview.picked : chosen;
  const [buying, setBuying] = useState<MarketService | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    getMarketplaceSeller(userId)
      .then((d) => {
        if (!alive) return;
        setSeller(d);
        setServices((cur) => (d.services.length ? d.services : cur));
        setStatus("ready");
        setReviewsReady(true);
      })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 404) {
          setSeller(null);
          setStatus("notfound");
        } else setStatus((s) => (s === "ready" ? s : "error"));
        setReviewsReady(true);
      });
    return () => {
      alive = false;
    };
  }, [userId, reload, live]);

  const [activePromos, setActivePromos] = useState<MarketPromotionSurface[]>([]);
  useEffect(() => {
    if (!live) return;
    const ctl = new AbortController();
    listActivePromotions({ sellerUserId: userId, limit: 5 }, ctl.signal)
      .then((list) => {
        if (!ctl.signal.aborted) setActivePromos(list.filter((p) => !p.sellerUserId || p.sellerUserId === userId));
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [userId, live]);
  const topServiceIds = useMemo(
    () => new Set(preview ? [preview.topServiceId].filter(Boolean) : activePromos.filter((p) => p.serviceId).map((p) => p.serviceId)),
    [activePromos, preview],
  );
  const profileTop = preview ? preview.top : activePromos.some((p) => p.placement === "profile_boost" || p.placement === "banner");

  const refreshServices = useCallback(() => {
    getMarketplaceSellerServices(userId)
      .then((list) => {
        setServices(list);
        setPicked((p) => (list.some((x) => x.id === p) ? p : ""));
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) setStatus("notfound");
      });
  }, [userId]);

  useEffect(() => {
    if (live) refreshServices();
  }, [refreshServices, live]);

  const isStaff = !!session && hasAdminAccess(session);
  const isSeller = !!session && session.role !== "client";
  const isOwn = !!session && session.id === userId;
  const blocked = !seller
    ? ""
    : isOwn
      ? t("detail.blockedOwn")
      : isSeller || isStaff
        ? t("detail.blockedSeller")
        : !seller.verified
          ? t("detail.blockedUnverified")
          : !seller.available
            ? t("detail.blockedBusy")
            : "";

  const selected = useMemo(() => services.find((s) => s.id === picked) ?? services[0] ?? null, [services, picked]);
  const fetched = useRuntimeFacts(selected?.id ?? "", "service_detail", { enabled: live && !!selected && selected.id !== PH_SERVICE_ID });
  const detail = preview?.facts ? { ...fetched, state: "ready" as const, config: preview.facts } : fetched;
  const detailDur = durationParts(detail.config?.duration) ? (detail.config?.duration ?? null) : null;
  const guarantees = guaranteesOf(detail.config);

  // Services this client already bought and has not finished: shown as such.
  const { bought, refresh: refreshBought } = useBoughtServices(!!session && !blocked && !preview);
  const selectedBought = selected ? (bought.get(selected.id) ?? null) : null;

  const startBuy = useCallback(
    (svc: MarketService) => {
      if (!ready) return;
      if (!session) {
        setReturnTo(`/portal/client/lawyers/${encodeURIComponent(userId)}?buy=${encodeURIComponent(svc.id)}`);
        router.push("/login");
        return;
      }
      if (blocked) return;
      setBuying(svc);
    },
    [ready, session, blocked, router, userId],
  );

  const [autoBuy, setAutoBuy] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("buy");
    if (!id) return;
    const h = setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("buy");
      window.history.replaceState(window.history.state, "", url.toString());
      setAutoBuy(id);
    }, 0);
    return () => clearTimeout(h);
  }, []);
  useEffect(() => {
    if (!autoBuy || !ready || !services.length || !seller) return;
    const svc = services.find((s) => s.id === autoBuy);
    const h = setTimeout(() => {
      setAutoBuy(null);
      if (svc) {
        setPicked(svc.id);
        if (session && !blocked) setBuying(svc);
      }
    }, 0);
    return () => clearTimeout(h);
  }, [autoBuy, ready, services, seller, session, blocked]);

  useAiSelection(seller && live ? "service_id" : "", selected?.id);
  useAiModal("marketplace.purchase-modal", () => {
    if (!ready || !session || blocked || !selected || selected.price <= 0) return;
    setBuying(selected);
  });

  if (status === "loading") {
    return (
      <section className="mk mk-prof">
        <div className="lxp-skel" aria-busy="true">
          <span className="sr-only" role="status">
            {t("detail.loading")}
          </span>
          <i className="cx-skel lxp-skel__hero" aria-hidden="true" />
          <div className="lxp-skel__body" aria-hidden="true">
            <i className="cx-skel cx-skel--tall" />
            <i className="cx-skel" />
          </div>
        </div>
      </section>
    );
  }

  if (status === "notfound" || (status === "error" && !seller)) {
    return (
      <section className="mk mk-prof">
        <div className={`mk-empty lx-card cx-empty lxp-state${status === "error" ? " lxp-state--err" : ""}`}>
          {status === "notfound" ? (
            <span className="lxp-art lxp-art--lg" style={artStyle("Boshqa_holat", "sos")} aria-hidden="true" />
          ) : (
            <span className="cx-empty__ic lxp-state__ic" aria-hidden="true">
              <IconAlert />
            </span>
          )}
          <b>{status === "notfound" ? t("detail.notFound") : t("error")}</b>
          {status === "notfound" ? <p>{t("detail.notFoundText")}</p> : null}
          <div className="mk-buy__acts">
            {status === "error" ? (
              <button
                type="button"
                className="btn btn--line btn--sm"
                onClick={() => {
                  setStatus("loading");
                  setReload((n) => n + 1);
                }}
              >
                <IconRefresh />
                {t("retry")}
              </button>
            ) : null}
            <Link href={listHref} className="btn btn--pri btn--sm">
              {t("detail.back")}
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (!seller) return null;

  const sellerAiId = aiId("marketplace.seller", seller.userId);

  return (
    <section className="mk mk-prof">
      <div className="ccp-top">
        <Link href={listHref} className="mk-back">
          <IconChevronLeft />
          {t("detail.back")}
        </Link>
        {variant === "portal" && !preview ? <CopilotLauncher surface="lawyer_marketplace" title={seller.name} context={{ label: seller.name }} /> : null}
      </div>

      <SellerHero seller={seller} top={profileTop} />

      <div className="mk-prof__body">
        <div className="mk-prof__main">
          <section id="seller-services" className="mk-panel" data-ai-target="marketplace:seller-services" data-ai-id={`${sellerAiId}.services`} data-ai-type="list">
            <div className="mkpx-row">
              <h2 className="mk-panel__t">{t("detail.services")}</h2>
              {services.length && selected?.id !== PH_SERVICE_ID ? <PricingExplainer service={selected} factors={detail.config?.pricing.factors} aiId={`${sellerAiId}.price-info`} /> : null}
            </div>
            <p className="mk-panel__l">{t("detail.servicesLead")}</p>
            {services.length ? (
              <>
                <div className="mk-svcs" role="radiogroup" aria-label={t("detail.services")}>
                  {services.map((svc) => (
                    <SellerServiceRow
                      key={svc.id}
                      svc={svc}
                      sellerUserId={seller.userId}
                      on={selected?.id === svc.id}
                      top={svc.isSponsored || topServiceIds.has(svc.id)}
                      buyDisabled={svc.price <= 0}
                      canBuy={!blocked}
                      onPick={() => setPicked(svc.id)}
                      ph={preview?.ph && svc.id === PH_SERVICE_ID ? preview.ph : undefined}
                      onBuy={() => startBuy(svc)}
                      runtime={live && svc.id !== PH_SERVICE_ID}
                      bought={bought.get(svc.id) ?? null}
                    />
                  ))}
                </div>
                {selected && detail.state === "loading" ? (
                  <ServiceFactsSkeleton label={rt("factsLoading")} />
                ) : selected && detail.config ? (
                  <ServiceFacts
                    key={selected.id}
                    config={detail.config}
                    tone="detail"
                    title={rt("factsTitle", { service: selected.title })}
                    basePrice={detail.config.pricing.recommendedPrice > 0 ? detail.config.pricing.recommendedPrice : selected.price}
                    currency={selected.currency}
                    aiId={`${sellerAiId}.service-facts`}
                  />
                ) : null}
              </>
            ) : (
              <div className="mk-empty mk-empty--flat cx-empty lxp-empty">
                <span className="lxp-art" style={artStyle("xizmatlar")} aria-hidden="true" />
                <b>{t("detail.noServices")}</b>
              </div>
            )}
          </section>

          <RatingBreakdown sellerId={userId} />
          {live ? <PublicAchievements sellerId={userId} /> : null}

          <section className="mk-panel" data-ai-target="marketplace:seller-reviews" data-ai-id={`${sellerAiId}.reviews`} data-ai-type="list">
            <h2 className="mk-panel__t">{t("detail.reviews")}</h2>
            {!reviewsReady ? (
              <div className="mk-review mk-review--ghost" aria-hidden="true" />
            ) : seller.reviews.length ? (
              <ul className="mk-reviews" data-ai-private>
                {seller.reviews.map((r, i) => (
                  <li key={r.id || i} className="mk-review">
                    <div className="mk-review__h">
                      <b>{r.author || t("detail.anonymous")}</b>
                      <Stars value={r.rating} />
                      {r.createdAt ? <time>{dateOnly(r.createdAt, locale)}</time> : null}
                    </div>
                    {r.comment ? <p>{r.comment}</p> : null}
                    {r.reply ? (
                      <blockquote>
                        <small>{t("detail.sellerReply")}</small>
                        {r.reply}
                      </blockquote>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mk-empty mk-empty--flat cx-empty lxp-empty">
                <span className="lxp-plate" style={plateStyle("Sharhlar")} aria-hidden="true" />
                <b>{t("detail.noReviews")}</b>
                <p>{t("detail.noReviewsText")}</p>
              </div>
            )}
          </section>
        </div>

        <aside className="mk-side">
          <div className="mk-side__card" data-ai-target="marketplace:buy-box" data-ai-id={`${sellerAiId}.buy-box`} data-ai-type="section">
            <small>{selected ? selected.title : t("detail.selectService")}</small>
            <b className="mk-side__price">
              {selected && selected.price > 0 ? fmtUzs(selected.price) : seller.priceFrom > 0 ? t("card.priceFrom", { price: fmtUzs(seller.priceFrom) }) : t("card.priceAsk")}
              {selected && selected.price > 0 ? <span> {te("currency")}</span> : null}
            </b>
            {detailDur ? (
              <DurationChip duration={detailDur} tone="side" start />
            ) : selected && deliveryLabel(t, selected.deliveryMinutes) ? (
              <span className="mk-side__eta">
                <IconClock />
                {deliveryLabel(t, selected.deliveryMinutes)}
              </span>
            ) : null}
            {blocked ? (
              <p className="mk-side__block">
                <IconLock />
                {blocked}
              </p>
            ) : null}
            {selectedBought ? (
              <>
                <p className="mk-side__bought">
                  <IconCheck aria-hidden="true" />
                  {selectedBought.workId ? t("detail.boughtText", { id: selectedBought.workId }) : t("detail.boughtTextNoId")}
                </p>
                <Link href={selectedBought.href} className="btn btn--line btn--full btn--lg" data-ai-id={`${sellerAiId}.bought`}>
                  {t("detail.openOrder")}
                  <IconArrowRight />
                </Link>
              </>
            ) : blocked ? null : (
            <button
              type="button"
              className="btn btn--grad btn--full btn--lg"
              disabled={!selected || !ready || selected.price <= 0}
              onClick={() => selected && startBuy(selected)}
              data-ai-id={`${sellerAiId}.buy`}
              data-ai-entity-type={selected ? "marketplace_service" : undefined}
              data-ai-entity-id={selected?.id}
            >
              {ready && !session && !preview?.signedIn ? t("detail.loginToBuy") : t("detail.buy")}
              <IconArrowRight />
            </button>
            )}
          </div>
          <div className="mk-safe" data-ai-target="marketplace:safe-deal" data-ai-id="marketplace.safe-deal" data-ai-type="section">
            {guarantees.length ? (
              <>
                <b>
                  <span className="lxp-art lxp-art--sm" style={artStyle("Kafolat")} aria-hidden="true" />
                  {rt("guaranteesTitle")}
                </b>
                <GuaranteeList items={guarantees} tone="side" />
              </>
            ) : (
              <>
                <b>
                  <span className="lxp-art lxp-art--sm" style={artStyle("Xavfsiz_tolov")} aria-hidden="true" />
                  {t("detail.safeTitle")}
                </b>
                <ul>
                  <li>{t("detail.safe1")}</li>
                  <li>{t("detail.safe2")}</li>
                  <li>{t("detail.safe3")}</li>
                </ul>
              </>
            )}
          </div>
          {live ? <SecondOpinionEntry layout="side" aiId={`${sellerAiId}.second-opinion`} /> : null}
        </aside>
      </div>

      <PurchaseDialog
        sellerUserId={seller.userId}
        sellerName={seller.name}
        sellerType={seller.sellerType}
        service={buying}
        returnPath={`/portal/client/lawyers/${encodeURIComponent(userId)}`}
        onClose={() => {
          setBuying(null);
          refreshBought();
        }}
        onStale={(what) => {
          if (what === "service") refreshServices();
          else setReload((n) => n + 1);
        }}
      />
    </section>
  );
}
