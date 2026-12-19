"use client";

import "./dash1920.css";
import "./clientHome.css";
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowRight,
  ArrowUpRight,
  CircleCheck,
  Clock,
  FileText,
  Gift,
  LifeBuoy,
  Loader,
  MapPin,
  MessageSquareText,
  Phone,
  Search,
  Siren,
  Sparkles,
  UserRoundSearch,
  Users,
  Video,
  X,
  Zap,
} from "lucide-react";
import { Link, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { useResource } from "@/lib/useResource";
import { getClientProfile, getMyReferral, listPayments, listMyUrgentRequests, type SosUsage } from "@/lib/services/backend";
import { listMySupportTickets, SUPPORT_ACTIVE_STATUSES } from "@/lib/services/support";
import { listMarketplace, listMarketplaceOrders, type MarketOrder, type MarketSeller } from "@/lib/services/marketplace";
import { clientStageOf, useOrderStatusLabel } from "@/lib/orderStatus";
import { LEGAL_AREAS } from "@/lib/legalAreas";
import { initials } from "@/lib/lawyers";
import { regionLabel, personName } from "@/lib/labels";
import { fmtDate, shortDateTime } from "@/lib/date";
import { fmtUzs } from "@/lib/money";
import { HOTLINE, HOTLINE_TEL } from "@/lib/contact";
import Select from "@/components/Select";
import Modal from "@/components/admin/Modal";
import { useLxHeader } from "../shell/lxHeader";
import { useFitPlaceholder } from "@/lib/useFitPlaceholder";
import { sellerTypeLabel, specLabel } from "@/components/marketplace/bits";
import { IconArrowRight, IconCheck } from "@/components/icons";
import { fill, homeCopy } from "./clientHomeCopy";

const FINAL = new Set(["completed", "rated", "lost", "cancelled", "canceled", "declined", "refunded", "closed", "resolved", "failed"]);
const STEP: Record<string, number> = { request: 1, matching: 1, payment: 2, work: 3, done: 4 };
const REGIONS = ["tashkent", "samarkand", "fergana", "bukhara", "namangan", "andijan", "kashkadarya", "khorezm", "jizzakh", "navoi"];
const GIFT_KEY = "lexgo_dash_gift_closed";
const AI_PROMPTS = ["labor", "rent", "aliment", "traffic"] as const;
const PAID = new Set(["paid", "succeeded", "success", "completed", "captured", "settled"]);
const PENDING = new Set(["pending", "processing", "created", "waiting", "waiting_payment", "authorized"]);

type Svc = { key: "catalog" | "ai" | "docs" | "traffic" | "review"; img: string; href: string };
const SERVICES: Svc[] = [
  { key: "catalog", img: "/img/xizmatlar/xizmatlar.webp", href: "/portal/client/lawyers?mode=services" },
  { key: "docs", img: "/img/xizmatlar/Huquqiy_hujjatlar.webp", href: "/portal/client/services" },
  { key: "review", img: "/img/xizmatlar/Hujjat_tahlili.webp", href: "/portal/client/doc-analysis" },
  { key: "ai", img: "/img/xizmatlar/suniy-intelekt.webp", href: "/portal/client/ai" },
  { key: "traffic", img: "/img/xizmatlar/Avtoavariya.webp", href: "/portal/client/urgent" },
];

function firstName(name: string): string {
  return (name || "").trim().split(/\s+/)[0] ?? "";
}

function toneOfPayment(status: string): "ok" | "warn" | "" {
  const s = (status || "").trim().toLowerCase();
  if (PAID.has(s)) return "ok";
  if (PENDING.has(s)) return "warn";
  return "";
}

export default function ClientHome() {
  const t = useTranslations("lxClient");
  const ta = useTranslations("portal.client.actions");
  const te = useTranslations("enums");
  const tm = useTranslations("marketplace");
  const locale = useLocale();
  const c = homeCopy(locale);
  const router = useRouter();
  const { session } = useAuth();
  const statusLabel = useOrderStatusLabel();

  const orders = useResource(() => listMarketplaceOrders("client"), []);
  const payments = useResource(() => listPayments(), []);
  const consults = useResource(() => listMyUrgentRequests(), []);
  const tickets = useResource(async () => (await listMySupportTickets(0, 5)).items, []);
  const experts = useResource<MarketSeller>(async () => (await listMarketplace({ sort: "recommended" })).items.slice(0, 4), []);
  const referral = useResource(async () => [await getMyReferral()], []);

  const [usage, setUsage] = useState<SosUsage | null>(null);
  useEffect(() => {
    let alive = true;
    getClientProfile()
      .then((p) => alive && setUsage(p.subscription?.sosUsage ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const active = useMemo(
    () => orders.data.filter((o) => !FINAL.has((o.status || "").toLowerCase())).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")),
    [orders.data],
  );
  const awaitingPay = useMemo(() => active.filter((o) => clientStageOf(o.status) === "payment").length, [active]);
  const recentPayments = useMemo(() => [...payments.data].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).slice(0, 3), [payments.data]);
  const recentConsults = useMemo(() => {
    const live = (r: (typeof consults.data)[number]) => !(r.finalStatuses.length ? r.finalStatuses : [...FINAL]).includes(r.status);
    return [...consults.data].sort((a, b) => Number(live(b)) - Number(live(a)) || (b.createdAt || "").localeCompare(a.createdAt || "")).slice(0, 3);
  }, [consults.data]);
  const openTickets = useMemo(() => tickets.data.filter((x) => (SUPPORT_ACTIVE_STATUSES as readonly string[]).includes(x.status)), [tickets.data]);
  const unread = useMemo(() => tickets.data.reduce((n, x) => n + (x.unreadCount || 0), 0), [tickets.data]);

  useLxHeader(t("hello", { name: firstName(session?.name ?? "") }), active.length ? t("inProgress", { n: active.length }) : undefined);
  const [findPh, findRef] = useFitPlaceholder([t("areas.searchPh"), t("areas.searchPhShort")]);

  const [q, setQ] = useState("");
  const [region, setRegion] = useState("tashkent");
  const [ask, setAsk] = useState("");
  const [whoOpen, setWhoOpen] = useState(false);
  const [giftClosed, setGiftClosed] = useState(false);
  useEffect(() => {
    const h = setTimeout(() => {
      try { setGiftClosed(localStorage.getItem(GIFT_KEY) === "1"); } catch { /* ignore */ }
    }, 0);
    return () => clearTimeout(h);
  }, []);

  const find = (e: FormEvent) => {
    e.preventDefault();
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    if (region) qs.set("region", region);
    router.push(`/portal/client/lawyers${qs.size ? `?${qs}` : ""}`);
  };
  const openAi = (text: string) => {
    const v = text.trim();
    router.push(`/portal/client/ai${v ? `?q=${encodeURIComponent(v)}` : ""}`);
  };
  const sendAsk = (e: FormEvent) => {
    e.preventDefault();
    openAi(ask);
  };

  const mins = (sec: number) => Math.max(0, Math.floor(sec / 60));
  const showMins = !!usage?.active && usage.limitSeconds > 0;

  return (
    <div className="cx ch">
      <header className="ch-intro">
        <h2>{c.intro.title}</h2>
        <p>{c.intro.lead}</p>
      </header>

      <section className="lx-card ch-sos" aria-labelledby="ch-sos-h">
        <div className="ch-sos__h">
          <div>
            <h2 id="ch-sos-h"><span className="ch-sos__dot" aria-hidden="true" />{c.sos.title}</h2>
            <p>{c.sos.lead}</p>
          </div>
          {showMins && usage ? (
            <div className="ch-mins" role="group" aria-label={fill(c.sos.minutes, { left: mins(usage.remainingSeconds), total: mins(usage.limitSeconds) })}>
              <b>{fill(c.sos.minutes, { left: mins(usage.remainingSeconds), total: mins(usage.limitSeconds) })}</b>
              <i aria-hidden="true"><span style={{ width: `${Math.min(100, Math.round((usage.remainingSeconds / usage.limitSeconds) * 100))}%` }} /></i>
              {usage.resetAt ? <span>{fill(c.sos.minutesReset, { date: fmtDate(usage.resetAt, locale) })}</span> : null}
            </div>
          ) : null}
        </div>
        <ul className="ch-paths">
          <li>
            <a className="ch-path ch-path--call" href={HOTLINE_TEL} data-ai-target="sos:call">
              <span className="ch-path__ic" aria-hidden="true"><Phone /></span>
              <span className="ch-path__tag">{c.sos.callTag}</span>
              <span className="ch-path__t">{c.sos.callT}</span>
              <span className="ch-path__s">{c.sos.callS}</span>
              <b className="ch-path__num">{HOTLINE}</b>
            </a>
          </li>
          <li>
            <Link className="ch-path" href="/portal/client/services" data-ai-target="sos:documents">
              <span className="ch-path__ic" aria-hidden="true"><FileText /></span>
              <span className="ch-path__tag">{c.sos.docsTag}</span>
              <span className="ch-path__t">{c.sos.docsT}</span>
              <span className="ch-path__s">{c.sos.docsS}</span>
            </Link>
          </li>
          <li>
            <Link className="ch-path" href="/portal/client/sos" data-ai-target="sos:attendance">
              <span className="ch-path__ic" aria-hidden="true"><Siren /></span>
              <span className="ch-path__tag">{c.sos.atTag}</span>
              <span className="ch-path__t">{c.sos.atT}</span>
              <span className="ch-path__s">{c.sos.atS}</span>
            </Link>
          </li>
        </ul>
      </section>

      <section className="ch-adv" aria-labelledby="ch-adv-h" data-tour="urgent-advokat">
        <div>
          <span className="ch-adv__badge"><Clock aria-hidden="true" />{c.adv.badge}</span>
          <h2 id="ch-adv-h">{c.adv.title}</h2>
          <p>{c.adv.text}</p>
        </div>
        <ul className="ch-adv__list">
          <li><Video aria-hidden="true" />{c.adv.p1}</li>
          <li><MessageSquareText aria-hidden="true" />{c.adv.p2}</li>
          <li><Zap aria-hidden="true" />{c.adv.p3}</li>
        </ul>
        <Link href="/portal/client/urgent" className="ch-btn ch-adv__cta">
          {c.adv.cta}
          <ArrowRight aria-hidden="true" />
        </Link>
      </section>

      <section className="ch-block" aria-labelledby="ch-svcs-h">
        <div className="ch-sec">
          <div>
            <h2 id="ch-svcs-h">{t("services.title")}</h2>
            <p>{t("services.sub")}</p>
          </div>
          <Link href="/portal/client/marketplace-orders" className="ch-more">
            {t("services.mine")}
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        <ul className="ch-svcs" data-tour="services">
          {SERVICES.map((s) => (
            <li key={s.key}>
              <Link href={s.href} className="ch-svc">
                <span className="ch-svc__ic" style={{ "--img": `url(${s.img})` } as CSSProperties} aria-hidden="true" />
                <span className="ch-svc__b">
                  <b className="ch-svc__t">{t(`services.${s.key}.t`)}</b>
                  <span className="ch-svc__s">{t(`services.${s.key}.s`)}</span>
                </span>
                <span className="ch-svc__go" aria-hidden="true"><ArrowUpRight /></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="ch-block" aria-labelledby="ch-mine-h">
        <div className="ch-sec">
          <div>
            <h2 id="ch-mine-h">{c.mine.title}</h2>
            <p>{c.mine.lead}</p>
          </div>
        </div>
        <div className="ch-mine">
          <div className="ch-col">
            <section className="lx-card ch-panel" aria-labelledby="ch-ord-h">
              <div className="ch-panel__h">
                <h3 id="ch-ord-h">
                  {c.mine.ordersT}
                  {active.length ? <span className="cx-count">{active.length}</span> : null}
                </h3>
                <Link href="/portal/client/marketplace-orders" className="ch-more">
                  {t("works.all")}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </div>
              {awaitingPay > 0 ? (
                <div className="ch-due" role="status">
                  <span>{fill(c.mine.payDue, { n: awaitingPay })}</span>
                  <Link href="/portal/client/marketplace-orders">{c.mine.payDueCta}</Link>
                </div>
              ) : null}
              {orders.status === "loading" ? (
                <div className="ch-list"><div className="ch-skel" /><div className="ch-skel" /></div>
              ) : orders.status === "error" ? (
                <div className="ch-note">
                  <b>{t("works.error")}</b>
                  <button type="button" className="ch-btn ch-btn--line ch-btn--sm" onClick={() => void orders.refresh()}>{c.mine.retry}</button>
                </div>
              ) : !active.length ? (
                <div className="ch-note">
                  <b>{t("works.empty")}</b>
                  <span>{t("works.emptyText")}</span>
                  <Link href="/portal/client/lawyers" className="ch-btn ch-btn--sm">{t("works.emptyCta")}<ArrowRight aria-hidden="true" /></Link>
                </div>
              ) : (
                <div className="cx-works__list">
                  {active.slice(0, 3).map((o) => (
                    <WorkCard key={o.id} o={o} label={statusLabel(o.status)} locale={locale} />
                  ))}
                </div>
              )}
            </section>

            <section className="lx-card ch-panel" aria-labelledby="ch-con-h">
              <div className="ch-panel__h">
                <h3 id="ch-con-h">{c.mine.consultT}</h3>
                <Link href="/portal/client/urgent" className="ch-more">
                  {c.mine.consultAll}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </div>
              {consults.status === "loading" ? (
                <div className="ch-list"><div className="ch-skel" /></div>
              ) : consults.status === "error" ? (
                <div className="ch-note">
                  <b>{c.mine.consultError}</b>
                  <button type="button" className="ch-btn ch-btn--line ch-btn--sm" onClick={() => void consults.refresh()}>{c.mine.retry}</button>
                </div>
              ) : !recentConsults.length ? (
                <div className="ch-note">
                  <span>{c.mine.consultEmpty}</span>
                  <Link href="/portal/client/urgent" className="ch-btn ch-btn--line ch-btn--sm">{c.mine.consultEmptyCta}<ArrowRight aria-hidden="true" /></Link>
                </div>
              ) : (
                <ul className="ch-list">
                  {recentConsults.map((r) => {
                    const done = (r.finalStatuses.length ? r.finalStatuses : [...FINAL]).includes(r.status);
                    return (
                      <li key={r.id}>
                        <Link href={`/portal/client/urgent?request=${encodeURIComponent(r.id)}`} className="ch-row">
                          <span className="ch-row__t">{r.serviceTitle || r.workId}</span>
                          <span className="ch-row__m">{[r.workId, r.createdAt ? shortDateTime(r.createdAt, locale) : ""].filter(Boolean).join(" · ")}</span>
                          <span className="ch-row__r">
                            <span className={`ch-chip ${done ? "" : "ch-chip--acc"}`}>{statusLabel(r.status)}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <div className="ch-col">
            <section className="lx-card ch-panel" aria-labelledby="ch-pay-h">
              <div className="ch-panel__h">
                <h3 id="ch-pay-h">{c.mine.paymentsT}</h3>
                <Link href="/portal/client/payments" className="ch-more">
                  {c.mine.paymentsAll}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </div>
              {payments.status === "loading" ? (
                <div className="ch-list"><div className="ch-skel" /><div className="ch-skel" /></div>
              ) : payments.status === "error" ? (
                <div className="ch-note">
                  <b>{c.mine.paymentsError}</b>
                  <button type="button" className="ch-btn ch-btn--line ch-btn--sm" onClick={() => void payments.refresh()}>{c.mine.retry}</button>
                </div>
              ) : !recentPayments.length ? (
                <div className="ch-note"><span>{c.mine.paymentsEmpty}</span></div>
              ) : (
                <ul className="ch-list">
                  {recentPayments.map((p) => {
                    const tone = toneOfPayment(p.status);
                    return (
                      <li key={p.id}>
                        <div className="ch-row">
                          <span className="ch-row__t">{p.description || p.workId || p.kind}</span>
                          <span className="ch-row__m">{p.createdAt ? shortDateTime(p.createdAt, locale) : ""}</span>
                          <span className="ch-row__r">
                            <span className="ch-row__amt">{fmtUzs(p.amount)} {!p.currency || p.currency === "UZS" ? c.mine.sum : p.currency}</span>
                            <span className={`ch-chip${tone ? ` ch-chip--${tone}` : ""}`}>{statusLabel(p.status)}</span>
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="lx-card ch-panel" aria-labelledby="ch-sup-h">
              <div className="ch-panel__h">
                <h3 id="ch-sup-h"><LifeBuoy size={18} aria-hidden="true" />{c.mine.supportT}</h3>
                <Link href="/portal/client/support" className="ch-more">
                  {c.mine.supportAll}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </div>
              {tickets.status === "loading" ? (
                <div className="ch-list"><div className="ch-skel" /></div>
              ) : tickets.status === "error" ? (
                <div className="ch-note">
                  <b>{c.mine.supportError}</b>
                  <button type="button" className="ch-btn ch-btn--line ch-btn--sm" onClick={() => void tickets.refresh()}>{c.mine.retry}</button>
                </div>
              ) : !openTickets.length ? (
                <div className="ch-note"><span>{c.mine.supportEmpty}</span></div>
              ) : (
                <ul className="ch-list">
                  {openTickets.slice(0, 2).map((x) => (
                    <li key={x.id}>
                      <Link href={`/portal/client/support/${x.id}`} className="ch-row">
                        <span className="ch-row__t">{x.title || x.workId}</span>
                        <span className="ch-row__m">{x.lastMessageAt ? shortDateTime(x.lastMessageAt, locale) : ""}</span>
                        <span className="ch-row__r">
                          <span className="ch-chip ch-chip--acc">{statusLabel(x.status)}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {tickets.status === "ready" && openTickets.length ? (
                <p className="ch-note" style={{ marginTop: 10 }}>
                  {fill(c.mine.supportOpen, { n: openTickets.length })}{unread ? ` · ${fill(c.mine.unread, { n: unread })}` : ""}
                </p>
              ) : null}
              <div className="ch-side-cta">
                <Link href="/portal/client/support" className="ch-btn ch-btn--sm">{c.mine.supportCta}</Link>
              </div>
            </section>
          </div>
        </div>
      </section>

      <section className="ch-block ch-more-block" aria-labelledby="ch-more-h">
        <div className="ch-sec">
          <div>
            <h2 id="ch-more-h">{c.more.title}</h2>
            <p>{c.more.lead}</p>
          </div>
        </div>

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
          <p className="cx-ai__lead">{t("aiHero.lead")}</p>
          <form className="cx-ai__f" onSubmit={sendAsk} data-tour="ai-ask">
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

        <section className="lx-card cx-areas" aria-labelledby="cx-areas-h" data-tour="areas">
          <div className="cx-head">
            <div>
              <h2 id="cx-areas-h" className="lx-h1">{t("areas.title")}</h2>
              <p className="lx-sub cx-areas__sub">{t("areas.sub")}</p>
            </div>
            <Link href="/portal/client/lawyers" className="btn btn--soft btn--pill cx-head__btn">
              {t("areas.all")}
              <ArrowRight />
            </Link>
          </div>
          <form className="cx-find" onSubmit={find} role="search">
            <label className="cx-find__q">
              <Search aria-hidden="true" />
              <input ref={findRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={findPh} aria-label={t("areas.searchPh")} />
            </label>
            <div className="cx-find__region">
              <MapPin aria-hidden="true" />
              <Select value={region} onChange={setRegion} ariaLabel={t("areas.region")} options={REGIONS.map((r) => ({ value: r, label: te(`regions.${r}`) }))} />
            </div>
            <button type="submit" className="btn btn--pri cx-find__go">
              <Search />
              {t("areas.search")}
            </button>
          </form>
          <ul className="cx-areas__grid">
            {LEGAL_AREAS.map((a) => (
              <li key={a.key}>
                <Link href={`/portal/client/lawyers?area=${a.key}`} className="cx-area" aria-label={t("areas.open", { area: t(`area.${a.key}.t`) })}>
                  <span className="cx-area__img" style={{ "--img": `url(${a.image})` } as CSSProperties} />
                  <span className="cx-area__body">
                    <span className="cx-area__txt">
                      <b>{t(`area.${a.key}.t`)}</b>
                      <small>{t(`area.${a.key}.s`)}</small>
                    </span>
                    <span className="cx-area__go" aria-hidden="true"><ArrowUpRight /></span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="lx-card cx-experts" aria-labelledby="cx-exp-h">
          <div className="cx-works__h">
            <h2 id="cx-exp-h" className="cx-h3">{t("experts.title")}</h2>
            <Link href="/portal/client/lawyers" className="cx-link">
              {t("experts.all")}
              <ArrowRight />
            </Link>
          </div>
          {experts.status === "loading" ? (
            <div className="cx-experts__grid">
              {[0, 1, 2, 3].map((n) => <div key={n} className="cx-skel cx-skel--tall" />)}
            </div>
          ) : experts.status === "error" || !experts.data.length ? (
            <div className="cx-empty">
              <span className="cx-empty__ic"><Users /></span>
              <b>{experts.status === "error" ? t("experts.error") : t("experts.empty")}</b>
              {experts.status === "error" ? null : <p>{t("experts.emptyText")}</p>}
            </div>
          ) : (
            <div className="cx-experts__grid">
              {experts.data.map((s) => (
                <article key={s.userId} className="cx-exp">
                  <div className="cx-exp__ph" role="img" aria-label={t("experts.photo", { name: personName(s.name) })}>
                    <span>{initials(personName(s.name) || "L")}</span>
                  </div>
                  <div className="cx-exp__b">
                    <Link href={`/portal/client/lawyers/${s.userId}`} className="cx-exp__name">{personName(s.name)}</Link>
                    <span className="cx-exp__role">
                      {sellerTypeLabel(tm, s.sellerType)}
                      {s.verified ? (
                        <span className="cx-ok"><CircleCheck />{t("experts.verified")}</span>
                      ) : null}
                    </span>
                    <span className="cx-tags">
                      {(s.categories.length ? s.categories.map((x) => x.title) : s.specializations.map((x) => specLabel(te, x))).slice(0, 2).map((x) => (
                        <span key={x} className="cx-tag">{x}</span>
                      ))}
                    </span>
                    {s.region ? (
                      <span className="cx-exp__geo"><MapPin />{regionLabel(te, s.region)}</span>
                    ) : null}
                    <div className="cx-exp__act">
                      <Link href={`/portal/client/lawyers/${s.userId}`} className="btn btn--pri btn--sm">{t("experts.consult")}</Link>
                      <Link href={`/portal/client/lawyers/${s.userId}#services`} className="cx-iconbtn" aria-label={t("experts.message")}><MessageSquareText /></Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {giftClosed ? (
          <section className="cx-gift cx-gift--slim" aria-label={t("gift.title")}>
            <span className="cx-gift__ic"><Gift /></span>
            <b>{t("gift.title")}</b>
            <Link href="/portal/client/subscription?tab=gifts" className="btn btn--sm cx-gift__cta">{t("gift.cta")}</Link>
          </section>
        ) : (
          <section className="cx-gift" aria-labelledby="cx-gift-h">
            <div className="cx-gift__top">
              <span className="cx-gift__ic"><Gift /></span>
              <button
                type="button"
                className="cx-gift__x"
                aria-label={t("gift.close")}
                onClick={() => {
                  setGiftClosed(true);
                  try { localStorage.setItem(GIFT_KEY, "1"); } catch { /* ignore */ }
                }}
              >
                <X />
              </button>
            </div>
            <h2 id="cx-gift-h">{t("gift.title")}</h2>
            <p>{t("gift.text")}</p>
            <div className="cx-gift__foot">
              <Link href="/portal/client/subscription?tab=gifts" className="btn cx-gift__cta">{t("gift.cta")}</Link>
              {referral.data[0] ? (
                <Link href="/portal/client/referrals" className="cx-gift__ref">
                  <Users />
                  {t("gift.ref", { n: referral.data[0].joined })}
                </Link>
              ) : null}
            </div>
          </section>
        )}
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

function WorkCard({ o, label, locale: loc }: { o: MarketOrder; label: string; locale: string }) {
  const t = useTranslations("lxClient");
  const stage = clientStageOf(o.status) ?? "request";
  const step = STEP[stage] ?? 1;
  const tone = stage === "payment" ? "warn" : stage === "done" ? "ok" : "blue";
  const who = o.lawyerName ? personName(o.lawyerName) : "";
  return (
    <article className="cx-work">
      <div className="cx-work__h">
        <Link href={`/portal/client/marketplace-orders/${o.id}`} className="cx-work__t">{o.serviceTitle || o.packageTitle || o.workId}</Link>
        <span className={`cx-pill cx-pill--${tone}`}>
          {tone === "warn" ? <Loader /> : <Sparkles />}
          {label}
        </span>
      </div>
      <span className="cx-work__meta">{[o.workId, o.createdAt ? shortDateTime(o.createdAt, loc) : ""].filter(Boolean).join(" · ")}</span>
      <span className={`cx-steps cx-steps--${tone}`} aria-hidden="true">
        {[1, 2, 3, 4].map((n) => <i key={n} className={n <= step ? "on" : ""} />)}
      </span>
      <span className="cx-work__stage">{t("works.step", { n: step })} · {o.clientMessage || t(`works.stageText.${stage === "closed" ? "request" : stage}`)}</span>
      <div className="cx-work__foot">
        <span className="cx-work__who">
          {who ? <span className="cx-av">{initials(who)}</span> : null}
          {who ? t("works.seller", { name: who }) : t("works.waiting")}
        </span>
        {o.roomId && o.canStartChat ? (
          <Link href={`/portal/client/messages?room=${encodeURIComponent(o.roomId)}`} className="cx-iconbtn" aria-label={t("works.chat")}><MessageSquareText /></Link>
        ) : (
          <Link href={`/portal/client/marketplace-orders/${o.id}`} className="cx-iconbtn" aria-label={t("works.open")}><ArrowUpRight /></Link>
        )}
      </div>
    </article>
  );
}

function WhoOption({ art, title, sub, perks, cta }: { art: string; title: string; sub: string; perks: string[]; cta: string }) {
  return (
    <>
      <span className="cdwho__stage" aria-hidden>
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
