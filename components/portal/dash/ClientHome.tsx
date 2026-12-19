"use client";

import "./dash1920.css";
import "./clientHome.css";
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowRight,
  Car,
  ChevronRight,
  CircleCheck,
  Clock,
  FileText,
  Gift,
  LayoutGrid,
  MapPin,
  MessageSquareText,
  Phone,
  ScanSearch,
  Search,
  Siren,
  Sparkles,
  UserRoundSearch,
  Users,
  Video,
  X,
  type LucideIcon,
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

type Svc = { key: "catalog" | "ai" | "docs" | "traffic" | "review"; Icon: LucideIcon; href: string };
const SERVICES: Svc[] = [
  { key: "catalog", Icon: LayoutGrid, href: "/portal/client/lawyers?mode=services" },
  { key: "docs", Icon: FileText, href: "/portal/client/services" },
  { key: "review", Icon: ScanSearch, href: "/portal/client/doc-analysis" },
  { key: "ai", Icon: Sparkles, href: "/portal/client/ai" },
  { key: "traffic", Icon: Car, href: "/portal/client/urgent" },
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
    const qs = new URLSearchParams({ mode: "services" });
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
  const minsText = usage ? fill(c.sos.minutes, { left: mins(usage.remainingSeconds), total: mins(usage.limitSeconds) }) : "";

  return (
    <div className="ch">
      <div className="ch-layout">
        <div className="ch-col ch-col--main">
          <section className="ch-card ch-find" aria-labelledby="ch-find-h">
            <h2 id="ch-find-h">{c.intro.title}</h2>
            <p>{c.intro.lead}</p>
            <form className="ch-bar" onSubmit={find} role="search">
              <label className="ch-bar__q">
                <Search aria-hidden="true" />
                <input ref={findRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={findPh} aria-label={t("areas.searchPh")} />
              </label>
              <label className="ch-bar__r">
                <MapPin aria-hidden="true" />
                <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label={t("areas.region")}>
                  {REGIONS.map((r) => <option key={r} value={r}>{te(`regions.${r}`)}</option>)}
                </select>
              </label>
              <button type="submit" className="ch-bar__go">
                {t("areas.search")}
                <ArrowRight aria-hidden="true" />
              </button>
            </form>
            <div className="ch-quick">
              <span>{c.ui.popular}</span>
              {LEGAL_AREAS.slice(0, 4).map((a) => (
                <Link key={a.key} href={`/portal/client/lawyers?mode=services&area=${a.key}`}>{t(`area.${a.key}.t`)}</Link>
              ))}
            </div>
          </section>

          {active.length || orders.status === "error" || orders.status === "loading" ? (
            <section className="ch-card ch-resume" aria-labelledby="ch-ord-h">
              <div className="ch-ch">
                <div className="ch-ch__t">
                  <h2 id="ch-ord-h">
                    {active.length ? c.ui.resume : c.mine.ordersT}
                    {active.length ? <span className="ch-count">{active.length}</span> : null}
                  </h2>
                </div>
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
                <div className="ch-skels"><div className="ch-skel" /><div className="ch-skel" /></div>
              ) : orders.status === "error" ? (
                <div className="ch-note">
                  <b>{t("works.error")}</b>
                  <button type="button" className="ch-btn ch-btn--line" onClick={() => void orders.refresh()}>{c.mine.retry}</button>
                </div>
              ) : (
                <ul className="ch-orders">
                  {active.slice(0, 3).map((o) => (
                    <li key={o.id}><WorkRow o={o} label={statusLabel(o.status)} locale={locale} /></li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          <section className="ch-card ch-svcs" aria-labelledby="ch-svcs-h">
            <div className="ch-ch">
              <div className="ch-ch__t">
                <h2 id="ch-svcs-h">{t("services.title")}</h2>
                <p>{t("services.sub")}</p>
              </div>
              <Link href="/portal/client/marketplace-orders" className="ch-more">
                {t("services.mine")}
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>
            <ul className="ch-cat ch-cat--lg" data-tour="services">
              {SERVICES.map((s) => (
                <li key={s.key}>
                  <Link href={s.href} className="ch-item">
                    <span className="ch-item__ic" aria-hidden="true"><s.Icon /></span>
                    <span className="ch-item__b">
                      <b>{t(`services.${s.key}.t`)}</b>
                      <span>{t(`services.${s.key}.s`)}</span>
                    </span>
                    <ChevronRight className="ch-item__go" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="ch-card ch-areas" aria-labelledby="ch-areas-h" data-tour="areas">
            <div className="ch-ch">
              <div className="ch-ch__t">
                <h2 id="ch-areas-h">{t("areas.title")}</h2>
                <p>{t("areas.sub")}</p>
              </div>
              <Link href="/portal/client/lawyers" className="ch-more">
                {t("areas.all")}
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>
            <ul className="ch-cat">
              {LEGAL_AREAS.map((a) => (
                <li key={a.key}>
                  <Link href={`/portal/client/lawyers?mode=services&area=${a.key}`} className="ch-item" aria-label={t("areas.open", { area: t(`area.${a.key}.t`) })}>
                    <span className="ch-item__ic" aria-hidden="true"><a.Icon /></span>
                    <span className="ch-item__b">
                      <b>{t(`area.${a.key}.t`)}</b>
                      <span>{t(`area.${a.key}.s`)}</span>
                    </span>
                    <ChevronRight className="ch-item__go" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="ch-card ch-expsec" aria-labelledby="ch-exp-h">
            <div className="ch-ch">
              <div className="ch-ch__t">
                <h2 id="ch-exp-h">{t("experts.title")}</h2>
              </div>
              <Link href="/portal/client/lawyers" className="ch-more">
                {t("experts.all")}
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>
            {experts.status === "loading" ? (
              <div className="ch-skels"><div className="ch-skel" /><div className="ch-skel" /></div>
            ) : experts.status === "error" || !experts.data.length ? (
              <div className="ch-note">
                <b>{experts.status === "error" ? t("experts.error") : t("experts.empty")}</b>
                {experts.status === "error" ? null : <span>{t("experts.emptyText")}</span>}
              </div>
            ) : (
              <ul className="ch-experts">
                {experts.data.map((s) => (
                  <li key={s.userId} className="ch-exp">
                    <span className="ch-exp__av" role="img" aria-label={t("experts.photo", { name: personName(s.name) })}>{initials(personName(s.name) || "L")}</span>
                    <div className="ch-exp__b">
                      <Link href={`/portal/client/lawyers/${s.userId}`} className="ch-exp__name">{personName(s.name)}</Link>
                      <span className="ch-exp__m">
                        {sellerTypeLabel(tm, s.sellerType)}
                        {s.verified ? <span className="ch-ok"><CircleCheck aria-hidden="true" />{t("experts.verified")}</span> : null}
                        {s.region ? <span className="ch-geo"><MapPin aria-hidden="true" />{regionLabel(te, s.region)}</span> : null}
                      </span>
                      <span className="ch-exp__tags">
                        {(s.categories.length ? s.categories.map((x) => x.title) : s.specializations.map((x) => specLabel(te, x))).slice(0, 2).join(" · ")}
                      </span>
                    </div>
                    <div className="ch-exp__act">
                      <Link href={`/portal/client/lawyers/${s.userId}`} className="ch-btn ch-btn--line">{t("experts.consult")}</Link>
                      <Link href={`/portal/client/lawyers/${s.userId}#services`} className="ch-icon" aria-label={t("experts.message")}><MessageSquareText aria-hidden="true" /></Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="ch-col ch-col--side">
          <aside className="ch-card ch-sos" aria-labelledby="ch-sos-h">
            <div className="ch-ch">
              <div className="ch-ch__t">
                <h2 id="ch-sos-h"><span className="ch-sos__dot" aria-hidden="true" />{c.sos.title}</h2>
              </div>
            </div>
            <div className="ch-sos__body">
              <p className="ch-sos__lead">{c.sos.lead}</p>
              <ul className="ch-paths">
                <li>
                  <a className="ch-path ch-path--call" href={HOTLINE_TEL} data-ai-target="sos:call">
                    <span className="ch-path__ic" aria-hidden="true"><Phone /></span>
                    <span className="ch-path__b">
                      <span className="ch-path__t">{c.sos.callT}</span>
                      <span className="ch-path__s">{c.sos.callS}</span>
                      <b className="ch-path__num">{HOTLINE}</b>
                    </span>
                  </a>
                </li>
                <li>
                  <Link className="ch-path" href="/workspace/web/urgent-documents" data-ai-target="sos:documents">
                    <span className="ch-path__ic" aria-hidden="true"><FileText /></span>
                    <span className="ch-path__b">
                      <span className="ch-path__t">{c.sos.docsT}</span>
                      <span className="ch-path__s">{c.sos.docsS}</span>
                    </span>
                    <ChevronRight className="ch-path__go" aria-hidden="true" />
                  </Link>
                </li>
                <li>
                  <Link className="ch-path" href="/portal/client/sos" data-ai-target="sos:attendance">
                    <span className="ch-path__ic" aria-hidden="true"><Siren /></span>
                    <span className="ch-path__b">
                      <span className="ch-path__t">{c.sos.atT}</span>
                      <span className="ch-path__s">{c.sos.atS}</span>
                    </span>
                    <ChevronRight className="ch-path__go" aria-hidden="true" />
                  </Link>
                </li>
              </ul>
              {showMins && usage ? (
                <div className="ch-mins" role="group" aria-label={minsText}>
                  <b>{minsText}</b>
                  <i aria-hidden="true"><span style={{ width: `${Math.min(100, Math.round((usage.remainingSeconds / usage.limitSeconds) * 100))}%` }} /></i>
                  {usage.resetAt ? <span>{fill(c.sos.minutesReset, { date: fmtDate(usage.resetAt, locale) })}</span> : null}
                </div>
              ) : null}
              <Link href="/portal/client/urgent" className="ch-adv" data-tour="urgent-advokat">
                <span className="ch-adv__ic" aria-hidden="true"><Video /></span>
                <span className="ch-adv__b">
                  <b>{c.adv.title}</b>
                  <span><Clock aria-hidden="true" />{c.adv.badge}</span>
                </span>
                <ChevronRight className="ch-path__go" aria-hidden="true" />
              </Link>
            </div>
          </aside>

          <section className="ch-card ch-ai" aria-labelledby="ch-ai-h">
            <div className="ch-ch">
              <div className="ch-ch__t">
                <h2 id="ch-ai-h">{t("aiHero.badge")}<span className="ch-tag ch-tag--acc">{t("aiHero.free")}</span></h2>
              </div>
            </div>
            <p className="ch-ai__lead">{t("aiHero.lead")}</p>
            <form className="ch-ask" onSubmit={sendAsk} data-tour="ai-ask">
              <textarea
                rows={3}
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
              <button type="submit" className="ch-btn">
                {t("aiHero.send")}
                <ArrowRight aria-hidden="true" />
              </button>
            </form>
            <div className="ch-try">
              <span>{t("aiHero.tryLabel")}</span>
              {AI_PROMPTS.map((k) => (
                <button key={k} type="button" onClick={() => openAi(t(`aiHero.p.${k}`))}>{t(`aiHero.p.${k}`)}</button>
              ))}
            </div>
            <div className="ch-ai__links">
              <button type="button" className="ch-more" onClick={() => setWhoOpen(true)}>
                <UserRoundSearch aria-hidden="true" />
                {t("ask.who")}
              </button>
              <Link href="/portal/client/ai" className="ch-more">
                {t("aiHero.open")}
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>
          </section>

          <section className="ch-card ch-pay" aria-labelledby="ch-pay-h">
            <div className="ch-ch">
              <h3 id="ch-pay-h">{c.mine.paymentsT}</h3>
              <Link href="/portal/client/payments" className="ch-more">{c.mine.paymentsAll}<ArrowRight aria-hidden="true" /></Link>
            </div>
            {payments.status === "loading" ? (
              <div className="ch-skels"><div className="ch-skel" /><div className="ch-skel" /></div>
            ) : payments.status === "error" ? (
              <div className="ch-note">
                <b>{c.mine.paymentsError}</b>
                <button type="button" className="ch-btn ch-btn--line" onClick={() => void payments.refresh()}>{c.mine.retry}</button>
              </div>
            ) : !recentPayments.length ? (
              <div className="ch-note"><span>{c.mine.paymentsEmpty}</span></div>
            ) : (
              <ul className="ch-list">
                {recentPayments.map((p) => {
                  const tone = toneOfPayment(p.status);
                  return (
                    <li key={p.id} className="ch-row">
                      <span className="ch-row__t">{p.description || p.workId || p.kind}</span>
                      <span className="ch-row__amt">{fmtUzs(p.amount)} {!p.currency || p.currency === "UZS" ? c.mine.sum : p.currency}</span>
                      <span className="ch-row__m">{p.createdAt ? shortDateTime(p.createdAt, locale) : ""}</span>
                      <span className={`ch-tag${tone ? ` ch-tag--${tone}` : ""}`}>{statusLabel(p.status)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="ch-card ch-con" aria-labelledby="ch-con-h">
            <div className="ch-ch">
              <h3 id="ch-con-h">{c.mine.consultT}</h3>
              <Link href="/portal/client/urgent" className="ch-more">{c.mine.consultAll}<ArrowRight aria-hidden="true" /></Link>
            </div>
            {consults.status === "loading" ? (
              <div className="ch-skels"><div className="ch-skel" /></div>
            ) : consults.status === "error" ? (
              <div className="ch-note">
                <b>{c.mine.consultError}</b>
                <button type="button" className="ch-btn ch-btn--line" onClick={() => void consults.refresh()}>{c.mine.retry}</button>
              </div>
            ) : !recentConsults.length ? (
              <div className="ch-note">
                <span>{c.mine.consultEmpty}</span>
                <Link href="/portal/client/urgent" className="ch-btn ch-btn--line">{c.mine.consultEmptyCta}<ArrowRight aria-hidden="true" /></Link>
              </div>
            ) : (
              <ul className="ch-list">
                {recentConsults.map((r) => {
                  const done = (r.finalStatuses.length ? r.finalStatuses : [...FINAL]).includes(r.status);
                  return (
                    <li key={r.id}>
                      <Link href={`/portal/client/urgent?request=${encodeURIComponent(r.id)}`} className="ch-row ch-row--link">
                        <span className="ch-row__t">{r.serviceTitle || r.workId}</span>
                        <span className={`ch-tag ${done ? "" : "ch-tag--acc"}`}>{statusLabel(r.status)}</span>
                        <span className="ch-row__m">{[r.workId, r.createdAt ? shortDateTime(r.createdAt, locale) : ""].filter(Boolean).join(" · ")}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="ch-card ch-sup" aria-labelledby="ch-sup-h">
            <div className="ch-ch">
              <h3 id="ch-sup-h">{c.mine.supportT}</h3>
              <Link href="/portal/client/support" className="ch-more">{c.mine.supportAll}<ArrowRight aria-hidden="true" /></Link>
            </div>
            {tickets.status === "loading" ? (
              <div className="ch-skels"><div className="ch-skel" /></div>
            ) : tickets.status === "error" ? (
              <div className="ch-note">
                <b>{c.mine.supportError}</b>
                <button type="button" className="ch-btn ch-btn--line" onClick={() => void tickets.refresh()}>{c.mine.retry}</button>
              </div>
            ) : !openTickets.length ? (
              <div className="ch-note"><span>{c.mine.supportEmpty}</span></div>
            ) : (
              <ul className="ch-list">
                {openTickets.slice(0, 2).map((x) => (
                  <li key={x.id}>
                    <Link href={`/portal/client/support/${x.id}`} className="ch-row ch-row--link">
                      <span className="ch-row__t">{x.title || x.workId}</span>
                      <span className="ch-tag ch-tag--acc">{statusLabel(x.status)}</span>
                      <span className="ch-row__m">{x.lastMessageAt ? shortDateTime(x.lastMessageAt, locale) : ""}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {tickets.status === "ready" && openTickets.length ? (
              <p className="ch-foot">
                {fill(c.mine.supportOpen, { n: openTickets.length })}{unread ? ` · ${fill(c.mine.unread, { n: unread })}` : ""}
              </p>
            ) : null}
            <Link href="/portal/client/support" className="ch-btn ch-btn--line ch-ledger__cta">{c.mine.supportCta}</Link>
          </section>

          {giftClosed ? (
            <section className="ch-card ch-gift ch-gift--slim" aria-label={t("gift.title")}>
              <Gift aria-hidden="true" />
              <b>{t("gift.title")}</b>
              <Link href="/portal/client/subscription?tab=gifts" className="ch-more">{t("gift.cta")}<ArrowRight aria-hidden="true" /></Link>
            </section>
          ) : (
            <section className="ch-card ch-gift" aria-labelledby="ch-gift-h">
              <Gift className="ch-gift__ic" aria-hidden="true" />
              <div className="ch-gift__b">
                <h2 id="ch-gift-h">{t("gift.title")}</h2>
                <p>{t("gift.text")}</p>
                <div className="ch-gift__foot">
                  <Link href="/portal/client/subscription?tab=gifts" className="ch-btn">{t("gift.cta")}</Link>
                  {referral.data[0] ? (
                    <Link href="/portal/client/referrals" className="ch-more">
                      <Users aria-hidden="true" />
                      {t("gift.ref", { n: referral.data[0].joined })}
                    </Link>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                className="ch-icon"
                aria-label={t("gift.close")}
                onClick={() => {
                  setGiftClosed(true);
                  try { localStorage.setItem(GIFT_KEY, "1"); } catch { /* ignore */ }
                }}
              >
                <X aria-hidden="true" />
              </button>
            </section>
          )}
        </div>
      </div>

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

function WorkRow({ o, label, locale: loc }: { o: MarketOrder; label: string; locale: string }) {
  const t = useTranslations("lxClient");
  const c = homeCopy(loc);
  const stage = clientStageOf(o.status) ?? "request";
  const step = STEP[stage] ?? 1;
  const tone = stage === "payment" ? "warn" : stage === "done" ? "ok" : "acc";
  const who = o.lawyerName ? personName(o.lawyerName) : "";
  const href = `/portal/client/marketplace-orders/${o.id}`;
  return (
    <article className="ch-order">
      <div className="ch-order__top">
        <Link href={href} className="ch-order__t">{o.serviceTitle || o.packageTitle || o.workId}</Link>
        <span className={`ch-tag ch-tag--${tone}`}>{label}</span>
      </div>
      <span className="ch-order__m">{[o.workId, o.createdAt ? shortDateTime(o.createdAt, loc) : ""].filter(Boolean).join(" · ")}</span>
      <span className="ch-steps" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => <i key={n} className={n <= step ? "on" : ""} />)}
      </span>
      <span className="ch-order__s">{t("works.step", { n: step })} · {o.clientMessage || t(`works.stageText.${stage === "closed" ? "request" : stage}`)}</span>
      <div className="ch-order__foot">
        <span className="ch-order__who">
          {who ? <span className="ch-av">{initials(who)}</span> : null}
          {who ? t("works.seller", { name: who }) : t("works.waiting")}
        </span>
        <span className="ch-order__act">
          {o.roomId && o.canStartChat ? (
            <Link href={`/portal/client/messages?room=${encodeURIComponent(o.roomId)}`} className="ch-icon" aria-label={t("works.chat")}><MessageSquareText aria-hidden="true" /></Link>
          ) : null}
          <Link href={href} className="ch-btn">{c.svc.open}<ArrowRight aria-hidden="true" /></Link>
        </span>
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
