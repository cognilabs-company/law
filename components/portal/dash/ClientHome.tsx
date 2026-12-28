"use client";

import "./dash1920.css";
import "./clientHome.css";
import { useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CircleCheckBig,
  CreditCard,
  Gift,
  MessageSquareText,
  Search,
  Send,
  UserRoundSearch,
  Users,
} from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { useResource } from "@/lib/useResource";
import { getMyReferral } from "@/lib/services/backend";
import { listMarketplaceOrders, type MarketOrder } from "@/lib/services/marketplace";
import { clientStageOf, useOrderStatusLabel } from "@/lib/orderStatus";
import { LEGAL_AREAS } from "@/lib/legalAreas";
import { personName } from "@/lib/labels";
import { shortDateTime } from "@/lib/date";
import { useLocale } from "next-intl";
import Modal from "@/components/admin/Modal";
import HomeSos from "@/components/sos/HomeSos";
import { Face, Tile } from "@/components/ui/fresh";
import { categoryArt } from "@/components/marketplace/categoryArt";
import { recentHref, useRecentServices } from "@/lib/recentServices";
import { useLxHeader } from "../shell/lxHeader";
import { useFitPlaceholder } from "@/lib/useFitPlaceholder";
import { IconArrowRight, IconCheck } from "@/components/icons";

// The client's dashboard (reference/design-lexgo-1920/1a_mijoz_boshqaruv.png):
// search with the legal areas, SOS, cases in progress, services, the services
// opened last, a quick AI question and the gift card. Every number is the backend's.

const FINAL = new Set(["completed", "rated", "lost", "cancelled", "canceled", "declined", "refunded"]);
const STEP: Record<string, number> = { request: 1, matching: 1, payment: 2, work: 3, done: 4 };

// The card pictures live in public/img/xizmatlar: 512px PNG sources (the
// drawing centred in the same frame on each) and the 192px WebP copies the
// page loads — the circle shows them at ~63px, and the PNGs weighed 150-185 KB
// each, which on a slow line left five empty circles for half a minute.
//
// Order: the on-duty advocate first, the services marketplace second, the
// legal documents last. "Tezkor Navbatchi Advokat" and the road-accident card
// open the Tezkor Advokat page as it is: no ?service=, so no order dialog
// pops open on arrival — choosing a service there is the client's own step.
// Every other card goes to its own place. `allDay` puts the 24/7 badge on.
type Svc = { key: "urgent" | "ai" | "docs" | "catalog" | "traffic" | "review"; img: string; href: string; allDay?: boolean };
const SERVICES: Svc[] = [
  { key: "urgent", img: "/img/xizmatlar/Tezkor_Advokat.webp", href: "/portal/client/urgent", allDay: true },
  { key: "catalog", img: "/img/xizmatlar/xizmatlar.webp", href: "/portal/client/services" },
  { key: "ai", img: "/img/xizmatlar/suniy-intelekt.webp", href: "/portal/client/ai" },
  // a road accident needs an advocate now: the Tezkor Advokat page, as is
  { key: "traffic", img: "/img/xizmatlar/Avtoavariya.webp", href: "/portal/client/urgent" },
  { key: "docs", img: "/img/xizmatlar/Huquqiy_hujjatlar.webp", href: "/portal/client/services/documents" },
  { key: "review", img: "/img/xizmatlar/Hujjat_tahlili.webp", href: "/portal/client/doc-analysis" },
];

// The questions clients actually open with, in the order they do.
const AI_PROMPTS = ["labor", "rent", "aliment", "traffic"] as const;

function firstName(name: string): string {
  return (name || "").trim().split(/\s+/)[0] ?? "";
}

export default function ClientHome() {
  const t = useTranslations("lxClient");
  const ta = useTranslations("portal.client.actions");
  const locale = useLocale();
  const router = useRouter();
  const { session } = useAuth();
  const statusLabel = useOrderStatusLabel();

  const orders = useResource(() => listMarketplaceOrders("client"), []);
  const referral = useResource(async () => [await getMyReferral()], []);

  const recent = useRecentServices();

  const active = useMemo(
    () => orders.data.filter((o) => !FINAL.has((o.status || "").toLowerCase())).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")),
    [orders.data],
  );
  useLxHeader(t("hello", { name: firstName(session?.name ?? "") }));
  // the find field's hint whole: without the verb where the full one would be cut (a phone)
  const [findPh, findRef] = useFitPlaceholder([t("areas.searchPh"), t("areas.searchPhShort")]);

  const [q, setQ] = useState("");
  const [ask, setAsk] = useState("");
  const [whoOpen, setWhoOpen] = useState(false);
  const find = (e: FormEvent) => {
    e.preventDefault();
    router.push(`/portal/client/services${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
  };
  const openAi = (text: string) => {
    const v = text.trim();
    router.push(`/portal/client/ai${v ? `?q=${encodeURIComponent(v)}` : ""}`);
  };
  const sendAsk = (e: FormEvent) => {
    e.preventDefault();
    openAi(ask);
  };
  return (
    <div className="cx">
      {/* Search and the legal areas lead the page (web guide §2). */}
      <div className="ch-top">
        <section className="ch-find" aria-labelledby="cx-areas-h" data-tour="areas">
          <h2 id="cx-areas-h" className="ch-find__t">{t("areas.title")}</h2>
          <form className="ch-find__f" onSubmit={find} role="search">
            <input ref={findRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={findPh} aria-label={t("areas.title")} enterKeyHint="search" />
            <button type="submit" className="ch-find__go" aria-label={t("areas.search")} title={t("areas.search")}>
              <Search aria-hidden />
            </button>
          </form>
          <ul className="ch-areas fx-in">
            {LEGAL_AREAS.map((a) => (
              <li key={a.key}>
                <Link href={`/portal/client/services?area=${a.key}`} className="ch-area" aria-label={t("areas.open", { area: t(`area.${a.key}.t`) })}>
                  <span className="ch-area__i" style={{ "--img": `url(${a.image})` } as CSSProperties} aria-hidden />
                  <b>{t(`area.${a.key}.t`)}</b>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <HomeSos />
      </div>

      {/* Cases in progress: the first thing a client comes back for. */}
      {orders.status === "error" || active.length ? (
        <section aria-labelledby="cx-works-h">
          <div className="ch-h">
            <h2 id="cx-works-h" className="cx-h3">{t("works.title")}</h2>
            <Link href="/portal/client/marketplace-orders" className="cx-link">
              {t("works.all")}
              <ArrowRight />
            </Link>
          </div>
          {orders.status === "error" ? (
            <div className="lx-card cx-empty">
              <b>{t("works.error")}</b>
              <button type="button" className="btn btn--line btn--sm" onClick={() => void orders.refresh()}>{t("works.retry")}</button>
            </div>
          ) : (
            <div className="ch-works fx-in">
              {active.slice(0, 3).map((o) => (
                <WorkCard key={o.id} o={o} label={statusLabel(o.status)} locale={locale} />
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* Services */}
      <section className="cx-svcs" aria-labelledby="cx-svcs-h">
        <div className="cx-head cx-head--bare">
          <div>
            <h2 id="cx-svcs-h" className="lx-h1">{t("services.title")}</h2>
          </div>
        </div>
        <ul className="cx-svcs__grid" data-tour="services">
          {SERVICES.map((s) => (
            <li key={s.key}>
              {/* The whole arch is the link — no button, as in the design. */}
              <Link href={s.href} className="cx-svc">
                {s.allDay ? (
                  <span className="cx-svc__247" title={t("services.allDay")}>
                    <span aria-hidden="true">24/7</span>
                    <span className="sr-only">{t("services.allDay")}</span>
                  </span>
                ) : null}
                <span className="cx-svc__ic" style={{ "--img": `url(${s.img})` } as CSSProperties} />
                <b className="cx-svc__t">{t(`services.${s.key}.t`)}</b>
                <span className="cx-svc__s">{t(`services.${s.key}.s`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* The services this client opened last, in this browser. */}
      {recent.length ? (
        <section aria-labelledby="cx-recent-h" data-ai-id="home.recent">
          <div className="ch-h">
            <h2 id="cx-recent-h" className="cx-h3">{t("recent.title")}</h2>
          </div>
          <ul className="ch-recent">
            {recent.map((s) => (
              <li key={s.id}>
                <Link href={recentHref(s)}>
                  <span className="ch-recent__i" style={{ "--img": `url(${categoryArt(s.category ? [s.category] : [], s.title)})` } as CSSProperties} aria-hidden />
                  {s.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* AI — a light card like the rest of the dashboard: name, one line of
          pitch, the prompt field and the questions people actually open with. */}
      <section className="lx-card cx-ai" aria-labelledby="cx-ai-h">
        <div className="cx-ai__h">
          <h2 id="cx-ai-h" className="cx-ai__badge">{t("aiHero.badge")}</h2>
          <span className="cx-ai__free">{t("aiHero.free")}</span>
          <button type="button" className="cx-ai__link" onClick={() => setWhoOpen(true)}>
            <UserRoundSearch aria-hidden="true" />
            {t("ask.who")}
          </button>
          <Link href="/portal/client/ai" className="cx-ai__link">
            {t("aiHero.open")}
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <form className="cx-ai__f" onSubmit={sendAsk} data-tour="ai-ask">
          {/* A textarea, so the long hint wraps onto a second line on a
              narrower screen instead of being cut off; Enter still sends. */}
          <textarea
            className="cx-ai__q"
            rows={2}
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                openAi(ask);
              }
            }}
            placeholder={t("aiHero.ph")}
            aria-label={t("aiHero.ph")}
          />
          <button type="submit" className="cx-ai__go">
            {t("aiHero.send")}
            <ArrowRight aria-hidden="true" />
          </button>
        </form>
        <div className="cx-ai__chips">
          <span className="cx-ai__chipsL">{t("aiHero.tryLabel")}</span>
          {AI_PROMPTS.map((k) => (
            <button key={k} type="button" className="cx-ai__chip" onClick={() => openAi(t(`aiHero.p.${k}`))}>
              {t(`aiHero.p.${k}`)}
            </button>
          ))}
        </div>
      </section>

      <section className="cx-gift" aria-labelledby="cx-gift-h">
        <span className="cx-gift__ic"><Gift /></span>
        <div className="cx-gift__m">
          <h2 id="cx-gift-h">{t("gift.title")}</h2>
          <p>{t("gift.text")}</p>
        </div>
        <div className="cx-gift__foot">
          {referral.data[0] ? (
            <Link href="/portal/client/referrals" className="cx-gift__ref">
              <Users />
              {t("gift.ref", { n: referral.data[0].joined })}
            </Link>
          ) : null}
          <Link href="/portal/client/subscription?tab=gifts" className="btn btn--sm cx-gift__cta">{t("gift.cta")}</Link>
        </div>
      </section>

      <Modal open={whoOpen} onClose={() => setWhoOpen(false)} title={t("who.title")}>
        <div className="cdwho">
          <p className="cdwho__lead">{ta("whoLead")}</p>
          <div className="cdwho__grid">
            <Link href="/portal/client/urgent" className="cdwho__c cdwho__c--adv" onClick={() => setWhoOpen(false)}>
              <WhoOption art="Tezkor_Advokat" title={ta("whoAdvocate")} sub={ta("whoAdvocateSub")} perks={[ta("whoAdvocatePerk1"), ta("whoAdvocatePerk2")]} cta={ta("whoAdvocateCta")} />
            </Link>
            <Link href="/portal/client/ai" className="cdwho__c cdwho__c--ai" onClick={() => setWhoOpen(false)}>
              <WhoOption art="suniy-intelekt" title={ta("whoAi")} sub={ta("whoAiSub")} perks={[ta("whoAiPerk1"), ta("whoAiPerk2")]} cta={ta("whoAiCta")} />
            </Link>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// The road every order takes; where it is now is the lit stop.
const ROAD = [Send, CreditCard, BriefcaseBusiness, CircleCheckBig];

function WorkCard({ o, label, locale: loc }: { o: MarketOrder; label: string; locale: string }) {
  const t = useTranslations("lxClient");
  const stage = clientStageOf(o.status) ?? "request";
  const step = STEP[stage] ?? 1;
  const tone = stage === "payment" ? "amber" : stage === "done" ? "green" : "blue";
  const who = o.lawyerName ? personName(o.lawyerName) : "";
  const chat = !!o.roomId && o.canStartChat;
  return (
    <article className={`ch-work fx-lift t-${tone}`} data-stage={stage}>
      <div>
        <Link href={`/portal/client/marketplace-orders/${o.id}`} className="ch-work__t">{o.serviceTitle || o.packageTitle || o.workId}</Link>
        <span className="ch-work__s">{o.clientMessage || t(`works.stageText.${stage === "closed" ? "request" : stage}`)}</span>
      </div>
      <ol className="ch-road" aria-label={`${label} · ${t("works.step", { n: step })}`}>
        {ROAD.map((Ic, i) => (
          <li key={i} className={i + 1 < step ? "done" : i + 1 === step ? "now" : undefined}><span aria-hidden><Ic /></span></li>
        ))}
      </ol>
      <div className="ch-work__f">
        {who ? <Face name={who} px={42} /> : <Tile tone="slate" px={42}><UserRoundSearch /></Tile>}
        <span className="ch-work__who">
          <b>{who || t("works.waiting")}</b>
          <small>{[o.workId, o.createdAt ? shortDateTime(o.createdAt, loc) : ""].filter(Boolean).join(" · ")}</small>
        </span>
        <Link
          href={chat ? `/portal/client/messages?room=${encodeURIComponent(o.roomId)}` : `/portal/client/marketplace-orders/${o.id}`}
          className="ch-work__go"
          aria-label={t(chat ? "works.chat" : "works.open")}
        >
          {chat ? <MessageSquareText /> : <ArrowUpRight />}
        </Link>
      </div>
    </article>
  );
}

function WhoOption({ art, title, sub, perks, cta }: { art: string; title: string; sub: string; perks: string[]; cta: string }) {
  return (
    <>
      <span className="cdwho__stage" aria-hidden>
        {/* the same black line drawing as the service arch it leads to */}
        <span className="cdwho__art" style={{ "--art": `url(/img/xizmatlar/${art}.webp)` } as CSSProperties} />
      </span>
      <b className="cdwho__t">{title}</b>
      <span className="cdwho__sub">{sub}</span>
      <ul className="cdwho__perks">
        {perks.map((p) => (
          <li key={p}>
            <span className="cdwho__tick" aria-hidden><IconCheck /></span>
            {p}
          </li>
        ))}
      </ul>
      <span className="btn btn--pri btn--sm btn--full cdwho__cta">
        {cta}
        <IconArrowRight />
      </span>
    </>
  );
}
