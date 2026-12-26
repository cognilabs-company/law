"use client";

import "./dash1920.css";
import "./seller1920.css";
import "../../marketplace/order/orderList.css";
import "../../marketplace/order/sellerOrders.css";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  BadgeCheck,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Hourglass,
  Plus,
  ScrollText,
  ShieldCheck,
  Star,
  type LucideIcon,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { useResource } from "@/lib/useResource";
import {
  listCalendarEvents,
  listMyPayouts,
  listMyTasks,
  listOpenOrders,
  type BackendOrder,
  type CalendarEvent,
} from "@/lib/services/backend";
import { getMarketplaceSeller, listMarketplaceOrders, marketSignalOf, marketStageOf, type MarketOrder } from "@/lib/services/marketplace";
import { subscribeUserEvents } from "@/lib/userSocket";
import { MIN_PAYOUT, PAYOUT_PAID, nextThursday } from "../SellerPayouts";
import { getMySellerRating, type SellerRating } from "@/lib/services/sellerRating";
import { useRulesGate } from "@/lib/services/rulesGate";
import { fmtUzs, uzs } from "@/lib/money";
import { fmtDuration, monthTitle, shortDateTime, timeOnly, weekdays } from "@/lib/date";
import { regionLabel } from "@/lib/labels";
import { useRoleNav } from "../../RoleNavHost";
import { useSellerCabinet } from "../SellerCabinet";
import SellerDashboard from "../SellerDashboard";
import OrderActions from "../OrderActions";
import DutyHome from "@/components/sos/DutyHome";
import LicenseNudge from "../LicenseNudge";
import OrgInvitations from "../OrgInvitations";
import AgentApprovals from "../AgentApprovals";
import { useLxHeader } from "../shell/lxHeader";

import { humanText } from "@/lib/humanText";
// The advocate's and the lawyer's dashboard (reference/design-lexgo-1920/
// 2a_advokat_boshqaruv.png, 2b_yurist_boshqaruv.png): the same layout for
// both roles, only the route prefix and one shortcut differ. Every figure
// comes from the seller cabinet and the endpoints it already uses.

const num = (o: Record<string, unknown> | undefined, k: string): number => {
  const x = o?.[k];
  const n = typeof x === "number" ? x : parseFloat(String(x));
  return Number.isFinite(n) ? n : 0;
};
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const localKey = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : dayKey(d);
};
const PAID = new Set(["paid", "succeeded", "success", "completed", "captured"]);
const DONE = new Set(["done", "completed", "cancelled", "canceled", "archived"]);

export default function SellerHome({ role }: { role: "advocate" | "lawyer" }) {
  const t = useTranslations("lxSeller");
  const te = useTranslations("enums");
  const tmo = useTranslations("marketplace.orders");
  const locale = useLocale();
  const { session } = useAuth();
  const cabinet = useSellerCabinet();
  const { hides } = useRoleNav();
  const base = `/portal/${role}`;
  const first = (session?.name ?? "").trim().split(/\s+/)[0] ?? "";
  useLxHeader(t("welcome", { name: first }));

  const live = !!cabinet.data && !cabinet.data.limitedAccess;
  const acceptOrders = cabinet.data ? cabinet.data.actions.acceptOrders : true;
  const orders = useResource(() => (live ? listOpenOrders() : Promise.resolve([] as BackendOrder[])), [live]);
  const ledger = useResource(() => (live ? listMarketplaceOrders("seller") : Promise.resolve([] as MarketOrder[])), [live]);
  const tasks = useResource(() => (live ? listMyTasks() : Promise.resolve([])), [live]);
  const rating = useResource<SellerRating>(async () => {
    if (!live) return [];
    const r = await getMySellerRating();
    return r ? [r] : [];
  }, [live]);
  const reviews = useResource(async () => (live && session?.id ? (await getMarketplaceSeller(session.id)).reviews : []), [live, session?.id]);

  const now = useMemo(() => new Date(), []);
  const [month, setMonth] = useState(() => ({ y: now.getFullYear(), m: now.getMonth() }));
  const events = useResource<CalendarEvent>(() => {
    if (!live) return Promise.resolve([]);
    const from = new Date(month.y, month.m, 1);
    const to = new Date(month.y, month.m + 2, 0, 23, 59);
    return listCalendarEvents({ from: from.toISOString(), to: to.toISOString() });
  }, [live, month.y, month.m]);

  const gate = useRulesGate(session?.id ?? "");
  const workload = cabinet.data?.stats.workload;
  const finance = cabinet.data?.stats.finance;
  const performance = cabinet.data?.stats.performance;

  // §8 (2026-11-21): an order the call center gave to another lawyer leaves
  // "waiting for you" at once, Accept/Decline with it, then the list is re-read.
  const [revoked, setRevoked] = useState<ReadonlySet<string>>(() => new Set());
  const refreshOrders = orders.refresh;
  useEffect(
    () =>
      subscribeUserEvents((ev) => {
        const sig = marketSignalOf(ev);
        if (!sig || sig.kind !== "reassigned" || sig.sub !== "revoked" || !sig.orderId) return;
        setRevoked((r) => new Set(r).add(sig.orderId));
        void refreshOrders();
      }),
    [refreshOrders],
  );
  const waiting = useMemo(
    () => orders.data.filter((o) => !revoked.has(o.id)).slice().sort((a, b) => (a.confirmationDeadlineAt || "9").localeCompare(b.confirmationDeadlineAt || "9")),
    [orders.data, revoked],
  );
  const todayKey = dayKey(now);
  const evToday = useMemo(() => events.data.filter((e) => localKey(e.startsAt) === todayKey && !DONE.has(e.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [events.data, todayKey]);
  const evNext = useMemo(() => events.data.filter((e) => localKey(e.startsAt) > todayKey && !DONE.has(e.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [events.data, todayKey]);
  const evDone = useMemo(() => events.data.filter((e) => DONE.has(e.status) || (localKey(e.startsAt) < todayKey && localKey(e.startsAt) >= dayKey(new Date(now.getFullYear(), now.getMonth(), 1)))), [events.data, todayKey, now]);
  const [dueTab, setDueTab] = useState<"today" | "upcoming" | "done">("today");
  const dueList = dueTab === "today" ? evToday : dueTab === "upcoming" ? evNext : evDone;
  const nearestToday = evToday.find((e) => new Date(e.startsAt).getTime() >= now.getTime()) ?? evToday[0];

  if (cabinet.data?.limitedAccess) return <SellerDashboard role={role} />;

  const deadlinesToday = Math.max(num(workload, "deadlines_today"), evToday.length);
  const activeCases = num(workload, "active_cases");
  const income = uzs(finance ?? {}, "earnings_month");
  const pendingPayout = uzs(finance ?? {}, "pending_payout");
  const payable = uzs(finance ?? {}, "payable");
  const firstWait = waiting[0];
  const firstLeft = firstWait?.confirmationDeadlineAt ? new Date(firstWait.confirmationDeadlineAt).getTime() - now.getTime() : null;

  const show = (href: string) => !hides(href);
  // The backend's role navigation hides some pages from a plain advocate
  // (opportunities, cases): their cards stay as figures, never a dead link.
  const newOrdersHref = role === "advocate" ? `${base}/opportunities` : `${base}/marketplace`;
  const kpiLink = (href: string, body: ReactNode) =>
    show(href) ? <Link href={href} className="lxs-kpi">{body}</Link> : <div className="lxs-kpi is-static">{body}</div>;

  const newOrdersCard = (
    <>
      <span className="lxs-kpi__l">{t("kpi.newOrders")}</span>
      <b className="lxs-kpi__v">{orders.status === "loading" ? "…" : waiting.length}</b>
      <span className={`lxs-kpi__note${firstLeft !== null && firstLeft > 0 ? " is-hot" : ""}`}>
        {firstLeft !== null && firstLeft > 0 ? `${t("kpi.nearest")} ${t("kpi.left", { time: fmtDuration(firstLeft / 1000, locale) })}` : waiting.length ? "" : t("kpi.noneWaiting")}
      </span>
    </>
  );

  const active = ledger.data.filter((o) => marketStageOf(o) === "active");
  const todos = todayTodos();

  return (
    <div className="lxs sh">
      {/* Whether new work can come, and the SOS offers and work, before
          everything routine (§2.5, §3). */}
      <DutyHome role={role} />
      {/* Shown only while the advocate's license still needs to be sent. */}
      {role === "advocate" ? <LicenseNudge /> : null}
      {/* Waiting invitations to an organization (backend dc210de); nothing
          when there are none. */}
      {/* Not asked for at all where the role policy hides organizations. */}
      {!hides(`${base}/organization`) ? <OrgInvitations compact /> : null}
      {/* What the AI agent waits to have approved (hidden while it is off). */}
      {!hides(`${base}/assistant`) ? <AgentApprovals compact role={role} /> : null}

      <div className="lxs-kpis">
        {/* No right to answer orders (cabinet available_actions.accept_orders
            false): the count stays readable, the way into the orders page
            (hidden from the menu too) does not. */}
        {acceptOrders && show(newOrdersHref) ? (
          <Link href={newOrdersHref} className="lxs-kpi">{newOrdersCard}</Link>
        ) : (
          <div className="lxs-kpi is-static">{newOrdersCard}</div>
        )}
        {kpiLink(`${base}/calendar`, (
          <>
            <span className="lxs-kpi__l">{t("kpi.deadlines")}</span>
            <b className="lxs-kpi__v">{deadlinesToday}</b>
            <span className="lxs-kpi__note">{nearestToday ? t("kpi.nearestAt", { time: timeOnly(nearestToday.startsAt, locale) }) : t("kpi.noDeadlines")}</span>
          </>
        ))}
        {kpiLink(show(`${base}/cases`) ? `${base}/cases` : `${base}/marketplace-orders`, (
          <>
            <span className="lxs-kpi__l">{t("kpi.active")}</span>
            <b className="lxs-kpi__v">{activeCases}</b>
            <span className="lxs-kpi__note">{t("kpi.seeCases")}</span>
          </>
        ))}
        {kpiLink(`${base}/marketplace-orders`, (
          <>
            <span className="lxs-kpi__l">{t("kpi.income")}</span>
            <b className="lxs-kpi__v">{fmtUzs(income)} <small>{t("money.som")}</small></b>
            <span className="lxs-kpi__note">{t("kpi.pending", { sum: `${fmtUzs(pendingPayout)} ${t("money.som")}` })}</span>
          </>
        ))}
      </div>

      <div className="sh-grid">
        <div className="sh-main">
          {/* Waiting for an answer: one quiet line while there is nothing. */}
          <section className={waiting.length ? "so so-new" : "lx-card"} aria-labelledby="lxs-wait-h">
            <div className="sh-h">
              <h2 id="lxs-wait-h" className="lxs-h3">{t("wait.title")}</h2>
              {waiting.length ? <span className="lxs-count sx-num">{waiting.length}</span> : null}
              {waiting.length > 3 ? <Link href={newOrdersHref} className="sh-all">{t("wait.all")}</Link> : null}
            </div>
            {orders.status === "loading" ? (
              <div className="cx-skel" />
            ) : orders.status === "error" ? (
              <p className="sh-none">{t("wait.error")} <button type="button" className="btn btn--line btn--sm" onClick={() => void orders.refresh()}>{t("wait.retry")}</button></p>
            ) : !waiting.length ? (
              <p className="sh-none">{t("wait.empty")}</p>
            ) : (
              <div className="so-new__list">
                {waiting.slice(0, 3).map((o) => (
                  <WaitRow key={o.id} o={o} base={base} now={now.getTime()} regionText={o.region ? regionLabel(te, o.region) : ""} onDone={() => void orders.refresh()} />
                ))}
              </div>
            )}
          </section>

          {/* The work in hand */}
          <section className="lx-card" aria-labelledby="sh-act-h">
            <div className="sh-h">
              <h2 id="sh-act-h" className="lxs-h3">{t("kpi.active")}</h2>
              <Link href={`${base}/marketplace-orders`} className="sh-all">{t("wait.all")}</Link>
            </div>
            {active.length ? (
              <ul className="sh-rows">
                {active.slice(0, 5).map((o) => (
                  <li key={o.id}>
                    <Link href={`${base}/marketplace-orders/${o.id}`} className="sh-row">
                      <span className="sh-row__t"><b>{o.serviceTitle || o.packageTitle || o.workId}</b><small>{[o.clientName, o.workId].filter(Boolean).join(" · ")}</small></span>
                      <span className="sh-row__d">{shortDateTime(o.expectedCompletedAt || o.createdAt, locale)}</span>
                      <b className="sh-row__p sx-num">{o.price ? fmtUzs(o.price) : "—"} <small>{t("money.som")}</small></b>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sh-none">{ledger.status === "loading" ? "…" : tmo("emptyFilter")}</p>
            )}
          </section>

          <MoneyCard orders={ledger.data} status={ledger.status} pending={pendingPayout} payable={payable} base={base} />
          {/* The payout ledger (/payouts/me): it lived in the old dashboard and
              was lost in the 1920 rebuild — the only place a seller sees it. */}
          <PayoutsCard />
        </div>

        <aside className="sh-rail">
          {/* The month and what is due, in one card */}
          <section className="lx-card lxs-cal" aria-labelledby="lxs-cal-h">
            <div className="lxs-cal__h">
              <h2 id="lxs-cal-h" className="lxs-h3">{monthTitle(month.y, month.m, locale)}</h2>
              <div className="lxs-cal__nav">
                <button type="button" aria-label={t("cal.prev")} onClick={() => setMonth((v) => (v.m ? { y: v.y, m: v.m - 1 } : { y: v.y - 1, m: 11 }))}><ChevronLeft /></button>
                <button type="button" aria-label={t("cal.next")} onClick={() => setMonth((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))}><ChevronRight /></button>
              </div>
            </div>
            <MonthGrid y={month.y} m={month.m} today={todayKey} events={events.data} locale={locale} base={base} />
            <div className="lxs-seg" role="tablist" aria-label={t("due.title")}>
              {(["today", "upcoming", "done"] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={dueTab === k} className={dueTab === k ? "on" : ""} onClick={() => setDueTab(k)}>
                  {t(`due.${k}`, { n: k === "today" ? evToday.length : k === "upcoming" ? evNext.length : evDone.length })}
                </button>
              ))}
            </div>
            {dueList.length ? (
              <ul className="sh-due">
                {dueList.slice(0, 5).map((e) => {
                  const ms = new Date(e.startsAt).getTime() - now.getTime();
                  return (
                    <li key={e.id}>
                      <Link href={`${base}/calendar`}>
                        <span className={dueTab === "today" && ms > 0 && ms < 3 * 3600_000 ? "is-hot" : undefined}>
                          {dueTab === "today" ? timeOnly(e.startsAt, locale) : shortDateTime(e.startsAt, locale).split(",")[0]}
                        </span>
                        <b>{e.title}</b>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="sh-none">{t("due.empty")}</p>
            )}
          </section>

          {todos.length ? (
            <section className="lx-card" aria-labelledby="lxs-t-h">
              <div className="sh-h">
                <h2 id="lxs-t-h" className="lxs-h3">{t("tasks.title")}</h2>
                <span className="lxs-count">{todos.length}</span>
              </div>
              <ul className="sh-todo">
                {todos.map((x) => (
                  <li key={x.key}>
                    <Link href={x.href}><x.Icon /><span><b>{x.title}</b>{x.sub ? <small>{x.sub}</small> : null}</span></Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <RatingCard href={`${base}/profile?tab=work#rating`} rating={rating.data[0] ?? null} reviews={reviews.data} performance={performance} workload={workload} profileCases={cabinet.data?.profile.totalCases ?? 0} />

          {show(`${base}/services`) ? (
            <Link href={`${base}/services?new=1`} className="btn btn--line sh-add"><Plus />{t("promo.cta")}</Link>
          ) : null}
        </aside>
      </div>
    </div>
  );

  function todayTodos(): { key: string; title: string; sub: string; href: string; Icon: LucideIcon }[] {
    const out: { key: string; title: string; sub: string; href: string; Icon: LucideIcon }[] = [];
    if (deadlinesToday) out.push({ key: "dl", title: t("tasks.deadlines", { n: deadlinesToday }), sub: nearestToday ? t("tasks.deadlinesSub", { time: timeOnly(nearestToday.startsAt, locale) }) : "", href: `${base}/calendar`, Icon: CalendarClock });
    if (gate.closed && gate.missing.length) out.push({ key: "rules", title: t("tasks.rules"), sub: t("tasks.rulesSub", { n: gate.missing.length }), href: `${base}/services`, Icon: ScrollText });
    if (session && session.twoFactorEnabled === false) out.push({ key: "2fa", title: t("tasks.twofa"), sub: t("tasks.twofaSub"), href: `${base}/profile`, Icon: ShieldCheck });
    for (const x of tasks.data) {
      if (out.length >= 4) break;
      if (DONE.has((x.status || "").toLowerCase())) continue;
      if (x.dueDate && x.dueDate.slice(0, 10) > todayKey) continue;
      out.push({ key: `t-${x.id}`, title: x.title, sub: x.caseTitle || t("tasks.task"), href: `${base}/tasks`, Icon: CircleCheck });
    }
    return out.slice(0, 4);
  }
}

// An order that waits for this seller's answer: the same row as on the
// orders page (components/marketplace/order/sellerOrders.css).
function WaitRow({ o, base, now, regionText, onDone }: { o: BackendOrder; base: string; now: number; regionText: string; onDone: () => void }) {
  const t = useTranslations("lxSeller");
  const locale = useLocale();
  const question = o.title && o.title !== o.serviceName ? o.title : "";
  const end = o.confirmationDeadlineAt ? new Date(o.confirmationDeadlineAt).getTime() : NaN;
  const left = Number.isFinite(end) ? end - now : null;
  const paid = PAID.has((o.paymentStatus || "").toLowerCase());
  return (
    <article className="mko-req" data-over={(left !== null && left <= 0) || undefined}>
      {left !== null ? (
        <span className="mko-req__clock sx-num"><Clock3 aria-hidden="true" />{left > 0 ? t("kpi.left", { time: fmtDuration(left / 1000, locale) }) : t("wait.over")}</span>
      ) : null}
      <Link href={`${base}/marketplace-orders/${o.id}`} className="mko-req__title">{o.serviceName || o.title}</Link>
      <p className="mko-req__meta so-meta">{[regionText, paid ? t("wait.paid") : t("wait.unpaid"), o.workId].filter(Boolean).map((x) => <span key={x}>{x}</span>)}</p>
      {question ? <p className="so-note">{question}</p> : null}
      <div className="mko-req__foot">
        {o.budget ? <b className="mko-price sx-num">{o.budget} <small>{t("money.som")}</small></b> : null}
        <OrderActions orderId={o.id} onDone={onDone} aiBase={`dashboard.orders.${o.id}`} />
      </div>
    </article>
  );
}

function MonthGrid({ y, m, today, events, locale, base }: { y: number; m: number; today: string; events: CalendarEvent[]; locale: string; base: string }) {
  const days = new Date(y, m + 1, 0).getDate();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const marks = new Set(events.map((e) => localKey(e.startsAt)));
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  return (
    <div className="lxs-month">
      {weekdays(locale).map((w) => <span key={w} className="lxs-month__w">{w}</span>)}
      {cells.map((d, i) => {
        if (!d) return <span key={`e${i}`} />;
        const key = dayKey(new Date(y, m, d));
        const isToday = key === today;
        const has = marks.has(key);
        return (
          <Link key={key} href={`${base}/calendar`} className={`lxs-month__d${isToday ? " is-today" : ""}${has ? " has-ev" : ""}`} aria-current={isToday ? "date" : undefined}>
            {d}
            {has ? <i aria-hidden="true" /> : null}
          </Link>
        );
      })}
    </div>
  );
}

function MoneyCard({ orders, status, pending, payable, base }: { orders: MarketOrder[]; status: string; pending: number; payable: number; base: string }) {
  const t = useTranslations("lxSeller");
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const rows = useMemo(() => orders.filter((o) => o.price > 0).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")), [orders]);
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <section className="lx-card lxs-money" aria-labelledby="lxs-m-h">
      <div className="sh-h">
        <h2 id="lxs-m-h" className="lxs-h3">{t("money.title")}</h2>
        <p className="sh-sums">
          <span>{t("money.pending")}: <b className="sx-num">{fmtUzs(pending)}</b> {t("money.som")}</span>
          <span>{t("money.payable")}: <b className="sx-num">{fmtUzs(payable)}</b> {t("money.som")}</span>
        </p>
      </div>
      <div className="lxs-table" role="table">
        <div className="lxs-table__h" role="row">
          <span role="columnheader">{t("money.date")}</span>
          <span role="columnheader">{t("money.work")}</span>
          <span role="columnheader" className="r">{t("money.sum")}</span>
          <span role="columnheader" className="r">{t("money.status")}</span>
        </div>
        {shown.length ? (
          shown.map((o) => {
            const paid = PAID.has((o.paymentStatus || "").toLowerCase());
            return (
              <Link key={o.id} href={`${base}/marketplace-orders/${o.id}`} className="lxs-table__r" role="row">
                <span role="cell" className="lxs-muted">{shortDateTime(o.createdAt, locale).split(",")[0]}</span>
                <span role="cell"><b>{o.workId || o.serviceTitle}</b></span>
                <span role="cell" className="r"><b>{fmtUzs(o.price)} {t("money.som")}</b></span>
                <span role="cell" className="r"><span className={`lxs-pay${paid ? "" : " is-wait"}`}>{paid ? <BadgeCheck /> : <Hourglass />}{paid ? t("money.paid") : t("money.waiting")}</span></span>
              </Link>
            );
          })
        ) : (
          <p className="lxs-muted lxs-table__empty">{status === "loading" ? "…" : t("money.empty")}</p>
        )}
        {rows.length > 5 ? (
          <button type="button" className="lxs-table__more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? t("money.less") : t("money.more", { n: rows.length - 5 })}
            <ChevronDown />
          </button>
        ) : null}
      </div>
    </section>
  );
}

// What the platform owes and has paid the seller: weekly payouts on Thursday,
// the minimum, and each payout record (S-30, T2-06).
function PayoutsCard() {
  const t = useTranslations("portal.sellerDash.payouts");
  const tl = useTranslations("lxSeller");
  const locale = useLocale();
  const res = useResource(listMyPayouts, []);
  const [all, setAll] = useState(false);
  const rows = res.data;
  const isPaid = (s: string) => PAYOUT_PAID.has(s.toLowerCase());
  const pending = rows.filter((p) => !isPaid(p.status)).reduce((s, p) => s + p.amount, 0);
  const paid = rows.filter((p) => isPaid(p.status)).reduce((s, p) => s + p.amount, 0);
  const label = (s: string) => (t.has(`status.${s}`) ? t(`status.${s}`) : humanText(s, "status"));
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <section className="lx-card lxs-money lxs-payouts" aria-labelledby="lxs-p-h" data-ai-target="seller-dashboard:payouts">
      <div className="sh-h">
        <h2 id="lxs-p-h" className="lxs-h3">{t("title")}</h2>
        <p className="sh-sums">
          <span>{t("pending")}: <b className="sx-num">{res.status === "loading" ? "…" : fmtUzs(pending)}</b> {t("som")}</span>
          <span>{t("paid")}: <b className="sx-num">{res.status === "loading" ? "…" : fmtUzs(paid)}</b> {t("som")}</span>
        </p>
      </div>
      <p className="lxs-muted">{t("nextPayout", { date: nextThursday(locale) })}. {pending > 0 && pending < MIN_PAYOUT ? t("belowMin", { min: fmtUzs(MIN_PAYOUT) }) : t("rule", { min: fmtUzs(MIN_PAYOUT) })}</p>
      {res.status === "error" ? (
        <p className="sh-none">{tl("wait.error")} <button type="button" className="btn btn--line btn--sm" onClick={() => void res.refresh()}>{tl("wait.retry")}</button></p>
      ) : null}
      {shown.length ? (
      <div className="lxs-table" role="table">
        <div className="lxs-table__h" role="row">
          <span role="columnheader">{t("date")}</span>
          <span role="columnheader">{t("period")}</span>
          <span role="columnheader" className="r">{t("amount")}</span>
          <span role="columnheader" className="r">{t("statusCol")}</span>
        </div>
        {shown.map((p) => (
            <div key={p.id} className="lxs-table__r lxs-table__r--static" role="row">
              <span role="cell" className="lxs-muted">{shortDateTime(p.createdAt, locale).split(",")[0]}</span>
              <span role="cell">{p.period || "—"}</span>
              <span role="cell" className="r"><b>{fmtUzs(p.amount)} {t("som")}</b></span>
              <span role="cell" className="r">
                <span className={`lxs-pay${isPaid(p.status) ? "" : " is-wait"}`} title={label(p.status.toLowerCase())}>
                  {isPaid(p.status) ? <BadgeCheck aria-hidden /> : <Hourglass aria-hidden />}
                  <span className="lxs-pay__t">{label(p.status.toLowerCase())}</span>
                </span>
              </span>
            </div>
          ))}
        {rows.length > 5 ? (
          <button type="button" className="lxs-table__more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
            {all ? tl("money.less") : tl("money.more", { n: rows.length - 5 })}
            <ChevronDown />
          </button>
        ) : null}
      </div>
      ) : null}
    </section>
  );
}

function RatingCard({ href, rating, reviews, performance, workload, profileCases }: { href: string; rating: SellerRating | null; reviews: { rating: number }[]; performance?: Record<string, unknown>; workload?: Record<string, unknown>; profileCases: number }) {
  const t = useTranslations("lxSeller");
  const locale = useLocale();
  // An unrated seller reads as such, never as the formula's placeholder score.
  const score = rating && rating.rated ? rating.publicRating : null;
  const count = rating?.reviews ?? reviews.length;
  const avgMin = num(performance, "avg_response_minutes") || (rating?.responseSeconds ? rating.responseSeconds / 60 : 0);
  const done = rating?.completed || num(workload, "completed_cases") || profileCases;
  return (
    <section className="lx-card" aria-labelledby="lxs-r-h">
      <div className="sh-h">
        <h2 id="lxs-r-h" className="lxs-h3">{t("rate.title")}</h2>
        <Link href={href} className="sh-all">{t("rate.more")}</Link>
      </div>
      <dl className="sh-rate">
        <div>
          <dt>{score !== null ? t("rate.based", { n: count }) : rating?.unratedText || t("rate.notRated")}</dt>
          <dd>{score !== null ? <><Star aria-hidden="true" />{score.toFixed(1).replace(".", locale === "en" ? "." : ",")}</> : "—"}</dd>
        </div>
        <div><dt>{t("rate.response")}</dt><dd>{avgMin ? t("rate.min", { n: Math.round(avgMin) }) : "—"}</dd></div>
        <div><dt>{t("rate.done")}</dt><dd className="sx-num">{fmtUzs(done)}</dd></div>
      </dl>
    </section>
  );
}

