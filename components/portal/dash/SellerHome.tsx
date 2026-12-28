"use client";

import "./dash1920.css";
import "./seller1920.css";
import "./home1228.css";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowRight,
  BriefcaseBusiness,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  FileText,
  Gavel,
  Hourglass,
  Inbox,
  MapPin,
  Plus,
  ScrollText,
  ShieldCheck,
  Star,
  Video,
  Wallet,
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
import { monthTitle, shortDate, shortDateTime, timeOnly, weekdays } from "@/lib/date";
import { fmtCountdown } from "@/lib/services/workspaceSos";
import { Face, Ring, Tile, type Tone } from "@/components/ui/fresh";
import { useNow } from "@/components/sos/useNow";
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
  const todayKey = dayKey(now);
  const [week, setWeek] = useState(() => monday(now));
  const [day, setDay] = useState(todayKey);
  // Today's own list and two weeks ahead stay loaded while another week is in view.
  const events = useResource<CalendarEvent>(() => {
    if (!live) return Promise.resolve([]);
    const from = new Date(Math.min(week.getTime(), monday(now).getTime()));
    const to = shift(week.getTime() > now.getTime() ? week : now, 15);
    return listCalendarEvents({ from: from.toISOString(), to: to.toISOString() });
  }, [live, week.getTime()]);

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
  const evToday = useMemo(() => events.data.filter((e) => localKey(e.startsAt) === todayKey && !DONE.has(e.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [events.data, todayKey]);
  const evNext = useMemo(() => events.data.filter((e) => localKey(e.startsAt) > todayKey && !DONE.has(e.status)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), [events.data, todayKey]);

  if (cabinet.data?.limitedAccess) return <SellerDashboard role={role} />;

  const deadlinesToday = Math.max(num(workload, "deadlines_today"), evToday.length);
  const activeCases = num(workload, "active_cases");
  const income = uzs(finance ?? {}, "earnings_month");
  const pendingPayout = uzs(finance ?? {}, "pending_payout");
  const payable = uzs(finance ?? {}, "payable");

  const show = (href: string) => !hides(href);
  // The backend's role navigation hides some pages from a plain advocate
  // (opportunities, cases): their cards stay as figures, never a dead link.
  const newOrdersHref = role === "advocate" ? `${base}/opportunities` : `${base}/marketplace`;
  const casesHref = show(`${base}/cases`) ? `${base}/cases` : `${base}/marketplace-orders`;
  const kpi = (href: string, tone: Tone, icon: ReactNode, value: ReactNode, label: string) => {
    const body = (
      <>
        <Tile tone={tone}>{icon}</Tile>
        <b className="ah-kpi__v sx-num">{value}</b>
        <span className="ah-kpi__l">{label}</span>
      </>
    );
    return href ? <Link href={href} className="ah-kpi fx-lift">{body}</Link> : <div className="ah-kpi">{body}</div>;
  };
  const active = ledger.data.filter((o) => marketStageOf(o) === "active");
  const todos = todayTodos();
  const dayEvents = day === todayKey ? evToday : events.data.filter((e) => localKey(e.startsAt) === day).sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  return (
    <div className="lxs ah">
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

      <div className="ah-kpis">
        <IncomeTile href={show(`${base}/marketplace-orders`) ? `${base}/marketplace-orders` : ""} income={income} pending={pendingPayout} />
        {/* No right to answer orders (cabinet available_actions.accept_orders
            false): the count stays readable, the way into the orders page
            (hidden from the menu too) does not. */}
        {kpi(acceptOrders && show(newOrdersHref) ? newOrdersHref : "", waiting.length ? "amber" : "blue", <Inbox />, orders.status === "loading" ? "…" : waiting.length, t("kpi.newOrders"))}
        {kpi(show(`${base}/calendar`) ? `${base}/calendar` : "", "violet", <CalendarClock />, deadlinesToday, t("kpi.deadlines"))}
        {kpi(casesHref, "teal", <BriefcaseBusiness />, activeCases, t("kpi.active"))}
      </div>

      <div className="ah-grid">
        <div className="ah-main">
          {/* Waiting for an answer: the one that runs out first is the screen's
              main thing; one quiet line while there is nothing. */}
          <section className={`lx-card ah-wait${waiting.length ? " is-on" : ""}`} aria-labelledby="lxs-wait-h">
            {orders.status === "loading" ? (
              <div className="cx-skel" />
            ) : orders.status === "error" ? (
              <p className="ah-none">{t("wait.error")} <button type="button" className="btn btn--line btn--sm" onClick={() => void orders.refresh()}>{t("wait.retry")}</button></p>
            ) : !waiting.length ? (
              <h2 id="lxs-wait-h" className="ah-calm"><Tile tone="green" px={34}><Check /></Tile>{t("wait.empty")}</h2>
            ) : (
              <>
                <div className="ah-h">
                  <h2 id="lxs-wait-h" className="ah-t">{t("wait.title")}</h2>
                  <span className="fx-pill t-amber sx-num">{waiting.length}</span>
                  {waiting.length > 4 ? <Link href={newOrdersHref} className="ah-all">{t("wait.all")}<ArrowRight aria-hidden /></Link> : null}
                </div>
                <WaitList key={waiting[0].id} rows={waiting.slice(0, 4)} base={base} region={(o) => (o.region ? regionLabel(te, o.region) : "")} onDone={() => void orders.refresh()} />
              </>
            )}
          </section>

          {/* The work in hand */}
          <section className="lx-card" aria-labelledby="sh-act-h">
            <div className="ah-h">
              <h2 id="sh-act-h" className="ah-t">{t("kpi.active")}</h2>
              <Link href={`${base}/marketplace-orders`} className="ah-all" aria-label={t("wait.all")}><ArrowRight aria-hidden /></Link>
            </div>
            {active.length ? (
              <ul className="ah-jobs fx-in">
                {active.slice(0, 4).map((o) => (
                  <li key={o.id}>
                    <Link href={`${base}/marketplace-orders/${o.id}`} className="ah-job">
                      <Face name={o.clientName || o.workId} px={42} />
                      <span className="ah-job__t"><b>{o.serviceTitle || o.packageTitle || o.workId}</b><small>{[o.clientName, o.workId].filter(Boolean).join(" · ")}</small></span>
                      <span className="ah-job__e">
                        <b className="sx-num">{o.price ? fmtUzs(o.price) : "—"}</b>
                        <small>{shortDateTime(o.expectedCompletedAt || o.createdAt, locale).split(",")[0]}</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ah-none">{ledger.status === "loading" ? "…" : tmo("emptyFilter")}</p>
            )}
          </section>

          <div className="ah-pays">
            <MoneyCard orders={ledger.data} status={ledger.status} payable={payable} base={base} />
            {/* The payout ledger (/payouts/me): it lived in the old dashboard and
                was lost in the 1920 rebuild — the only place a seller sees it. */}
            <PayoutsCard />
          </div>
        </div>

        <aside className="ah-rail">
          {/* The week, and the picked day hour by hour */}
          <section className="lx-card ah-cal" aria-labelledby="lxs-cal-h">
            <div className="ah-h">
              <h2 id="lxs-cal-h" className="ah-t">{monthTitle(shift(week, 3).getFullYear(), shift(week, 3).getMonth(), locale)}</h2>
              <span className="ah-cal__nav">
                <button type="button" aria-label={t("cal.prevWeek")} onClick={() => goWeek(-7)}><ChevronLeft /></button>
                <button type="button" aria-label={t("cal.nextWeek")} onClick={() => goWeek(7)}><ChevronRight /></button>
              </span>
            </div>
            <WeekStrip week={week} day={day} today={todayKey} events={events.data} locale={locale} onPick={setDay} />
            <Agenda key={day} rows={dayEvents} href={`${base}/calendar`} empty={day === todayKey ? t("kpi.noDeadlines") : t("due.empty")} now={now.getTime()} />
            {day === todayKey && evNext.length ? (
              <>
                <h3 className="ah-sub">{t("due.upcoming", { n: evNext.length })}</h3>
                <Agenda rows={evNext.slice(0, 3)} href={`${base}/calendar`} dated empty="" now={now.getTime()} />
              </>
            ) : null}
          </section>

          {todos.length ? (
            <section className="lx-card" aria-labelledby="lxs-t-h">
              <h2 id="lxs-t-h" className="ah-t">{t("tasks.title")}</h2>
              <ul className="ah-todo">
                {todos.map((x) => (
                  <li key={x.key}>
                    <Link href={x.href}><Tile tone={x.tone} px={36}><x.Icon /></Tile><span><b>{x.title}</b>{x.sub ? <small>{x.sub}</small> : null}</span><ChevronRight aria-hidden /></Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <RatingCard href={`${base}/profile?tab=work#rating`} rating={rating.data[0] ?? null} reviews={reviews.data} performance={performance} workload={workload} profileCases={cabinet.data?.profile.totalCases ?? 0} />

          {show(`${base}/services`) ? (
            <Link href={`${base}/services?new=1`} className="ah-add"><Plus aria-hidden />{t("promo.cta")}</Link>
          ) : null}
        </aside>
      </div>
    </div>
  );

  function goWeek(by: number) {
    const next = shift(week, by);
    setWeek(next);
    setDay(monday(now).getTime() === next.getTime() ? todayKey : dayKey(next));
  }

  function todayTodos(): Todo[] {
    const out: Todo[] = [];
    if (gate.closed && gate.missing.length) out.push({ key: "rules", title: t("tasks.rules"), sub: t("tasks.rulesSub", { n: gate.missing.length }), href: `${base}/services`, Icon: ScrollText, tone: "amber" });
    if (session && session.twoFactorEnabled === false) out.push({ key: "2fa", title: t("tasks.twofa"), sub: t("tasks.twofaSub"), href: `${base}/profile`, Icon: ShieldCheck, tone: "green" });
    for (const x of tasks.data) {
      if (out.length >= 4) break;
      if (DONE.has((x.status || "").toLowerCase())) continue;
      if (x.dueDate && x.dueDate.slice(0, 10) > todayKey) continue;
      out.push({ key: `t-${x.id}`, title: x.title, sub: x.caseTitle || t("tasks.task"), href: `${base}/tasks`, Icon: CircleCheck, tone: "blue" });
    }
    return out.slice(0, 4);
  }
}

type Todo = { key: string; title: string; sub: string; href: string; Icon: LucideIcon; tone: Tone };

const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const monday = (d: Date) => shift(d, -((d.getDay() + 6) % 7));

// This month's income, and under it how much is still on its way.
function IncomeTile({ href, income, pending }: { href: string; income: number; pending: number }) {
  const t = useTranslations("lxSeller");
  const all = income + pending;
  const body = (
    <>
      <span className="ah-inc__l"><Wallet aria-hidden />{t("kpi.income")}</span>
      <b className="ah-inc__v sx-num">{fmtUzs(income)} <small>{t("money.som")}</small></b>
      {pending > 0 ? (
        <>
          <span className="ah-inc__bar" aria-hidden><i style={{ width: `${all ? Math.max(4, Math.round((100 * income) / all)) : 0}%` }} /></span>
          <span className="ah-inc__s">{t("kpi.pending", { sum: `${fmtUzs(pending)} ${t("money.som")}` })}</span>
        </>
      ) : null}
    </>
  );
  return href ? <Link href={href} className="ah-inc fx-lift">{body}</Link> : <div className="ah-inc">{body}</div>;
}

// The order that runs out first is open; another one opens in its place.
function WaitList({ rows, base, region, onDone }: { rows: BackendOrder[]; base: string; region: (o: BackendOrder) => string; onDone: () => void }) {
  const [picked, setPicked] = useState<string>();
  const now = useNow(rows.some((o) => o.confirmationDeadlineAt));
  // One whose time has run out can no longer be the first thing to answer.
  const over = (o: BackendOrder) => !!o.confirmationDeadlineAt && new Date(o.confirmationDeadlineAt).getTime() <= now;
  const list = [...rows.filter((o) => !over(o)), ...rows.filter(over)];
  const open = picked ?? list[0].id;
  return (
    <div className="ah-wait__list">
      {list.map((o) => (
        <WaitRow key={o.id} o={o} base={base} now={now} region={region(o)} open={open === o.id} onOpen={() => setPicked(open === o.id ? "" : o.id)} onDone={onDone} />
      ))}
    </div>
  );
}

// The answer window: from the order's arrival to its deadline, half an hour
// when the order does not say when it came.
const WINDOW = 30 * 60_000;
function WaitRow({ o, base, now, region, open, onOpen, onDone }: { o: BackendOrder; base: string; now: number; region: string; open: boolean; onOpen: () => void; onDone: () => void }) {
  const t = useTranslations("lxSeller");
  const [full, setFull] = useState(false);
  const question = o.title && o.title !== o.serviceName ? o.title : "";
  const end = o.confirmationDeadlineAt ? new Date(o.confirmationDeadlineAt).getTime() : NaN;
  const left = Number.isFinite(end) ? Math.max(0, end - now) : null;
  const from = end - new Date(o.createdAt).getTime();
  const share = left === null ? 1 : left / Math.max(left, from > 0 && from <= 24 * 3600_000 ? from : WINDOW);
  const paid = PAID.has((o.paymentStatus || "").toLowerCase());
  const tone: Tone = left !== null && left < 5 * 60_000 ? "rose" : "amber";
  const time = left === null ? "" : left > 0 ? fmtCountdown(Math.floor(left / 1000)) : t("wait.over");
  const id = `ah-w-${o.id}`;
  return (
    <article className={`ah-ask${open ? " is-open" : ""}`} data-over={left === 0 || undefined}>
      <button type="button" className="ah-ask__h" aria-expanded={open} aria-controls={id} onClick={onOpen}>
        <Ring value={share} tone={tone} px={open ? 72 : 52} width={open ? 8 : 8}>{left === null ? <Hourglass /> : left > 0 ? <span className="ah-ask__clock" aria-hidden>{time}</span> : <Hourglass />}</Ring>
        <span className="ah-ask__t">
          <b>{o.serviceName || o.title}</b>
          <small>
            {region ? <span><MapPin aria-hidden />{region}</span> : null}
            <span className={paid ? "is-paid" : undefined}>{paid ? <Check aria-hidden /> : <Hourglass aria-hidden />}{paid ? t("wait.paid") : t("wait.unpaid")}</span>
          </small>
          {time ? <span className="sr-only">{left ? t("kpi.left", { time }) : time}</span> : null}
        </span>
        {o.budget ? <b className="ah-ask__p sx-num">{o.budget} <small>{t("money.som")}</small></b> : null}
        <ChevronDown className="ah-ask__chev" aria-hidden />
      </button>
      {open ? (
        <div className="ah-ask__b" id={id}>
          {question ? (
            <button type="button" className={`ah-ask__q${full ? " is-full" : ""}`} aria-expanded={full} onClick={() => setFull((v) => !v)}><span>{question}</span></button>
          ) : null}
          <div className="ah-ask__f">
            <OrderActions orderId={o.id} onDone={onDone} aiBase={`dashboard.orders.${o.id}`} />
            <Link href={`${base}/marketplace-orders/${o.id}`} className="ah-ask__id">{o.workId || t("wait.details")}<ArrowRight aria-hidden /></Link>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function WeekStrip({ week, day, today, events, locale, onPick }: { week: Date; day: string; today: string; events: CalendarEvent[]; locale: string; onPick: (k: string) => void }) {
  const names = weekdays(locale);
  const n = new Map<string, number>();
  for (const e of events) n.set(localKey(e.startsAt), (n.get(localKey(e.startsAt)) ?? 0) + 1);
  return (
    <div className="ah-week">
      {names.map((w, i) => {
        const d = shift(week, i);
        const key = dayKey(d);
        return (
          <button key={key} type="button" className={`ah-week__d${key === today ? " is-today" : ""}`} aria-pressed={key === day} aria-current={key === today ? "date" : undefined} aria-label={shortDate(key, locale)} onClick={() => onPick(key)}>
            <small aria-hidden>{w}</small>
            <b aria-hidden>{d.getDate()}</b>
            <span aria-hidden>{Array.from({ length: Math.min(3, n.get(key) ?? 0) }, (_, k) => <i key={k} />)}</span>
          </button>
        );
      })}
    </div>
  );
}

const KIND: Record<string, [LucideIcon, Tone]> = { meeting: [Video, "blue"], court: [Gavel, "violet"], deadline: [Hourglass, "amber"], task: [FileText, "teal"] };

function Agenda({ rows, href, empty, dated, now }: { rows: CalendarEvent[]; href: string; empty: string; dated?: boolean; now: number }) {
  const locale = useLocale();
  if (!rows.length) return empty ? <p className="ah-none"><CalendarDays aria-hidden />{empty}</p> : null;
  return (
    <ol className="ah-day fx-in">
      {rows.slice(0, 6).map((e) => {
        const [Icon, tone] = KIND[e.type] ?? [CalendarClock, "slate" as Tone];
        const past = new Date(e.startsAt).getTime() < now;
        return (
          <li key={e.id} className={past ? "is-past" : undefined}>
            <Link href={href}>
              <span className="ah-day__at sx-num">{dated ? <>{shortDate(localKey(e.startsAt), locale)}<small>{timeOnly(e.startsAt, locale)}</small></> : timeOnly(e.startsAt, locale)}</span>
              <Tile tone={tone} px={32}><Icon /></Tile>
              <b>{e.title}</b>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

function PayRow({ paid, title, sub, sum, state, href }: { paid: boolean; title: string; sub: string; sum: number; state: string; href?: string }) {
  const t = useTranslations("lxSeller");
  const body = (
    <>
      <Tile tone={paid ? "green" : "amber"} px={34}>{paid ? <Check /> : <Hourglass />}</Tile>
      <span className="ah-pay__t"><b>{title}</b><small>{sub}</small></span>
      <span className="ah-pay__e"><b className="sx-num">{fmtUzs(sum)} {t("money.som")}</b><small className={paid ? "is-ok" : "is-wait"}>{state}</small></span>
    </>
  );
  return <li>{href ? <Link className="ah-pay" href={href}>{body}</Link> : <div className="ah-pay">{body}</div>}</li>;
}

function More({ n, all, set }: { n: number; all: boolean; set: (v: boolean) => void }) {
  const t = useTranslations("lxSeller");
  return n > 0 ? (
    <button type="button" className="ah-more" onClick={() => set(!all)} aria-expanded={all}>{all ? t("money.less") : t("money.more", { n })}<ChevronDown aria-hidden /></button>
  ) : null;
}

const ROWS = 3;
function MoneyCard({ orders, status, payable, base }: { orders: MarketOrder[]; status: string; payable: number; base: string }) {
  const t = useTranslations("lxSeller");
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const rows = useMemo(() => orders.filter((o) => o.price > 0).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")), [orders]);
  return (
    <section className="lx-card ah-money" aria-labelledby="lxs-m-h">
      <h2 id="lxs-m-h" className="ah-t">{t("money.title")}</h2>
      <p className="ah-sum t-green"><span>{t("money.payable")}</span><b className="sx-num">{fmtUzs(payable)} <small>{t("money.som")}</small></b></p>
      {rows.length ? (
        <ul className="ah-list">
          {(all ? rows : rows.slice(0, ROWS)).map((o) => {
            const paid = PAID.has((o.paymentStatus || "").toLowerCase());
            return <PayRow key={o.id} paid={paid} title={o.workId || o.serviceTitle} sub={shortDateTime(o.createdAt, locale).split(",")[0]} sum={o.price} state={paid ? t("money.paid") : t("money.waiting")} href={`${base}/marketplace-orders/${o.id}`} />;
          })}
        </ul>
      ) : (
        <p className="ah-none">{status === "loading" ? "…" : t("money.empty")}</p>
      )}
      <More n={rows.length - ROWS} all={all} set={setAll} />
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
  const busy = res.status === "loading";
  return (
    <section className="lx-card ah-money" aria-labelledby="lxs-p-h" data-ai-target="seller-dashboard:payouts">
      <h2 id="lxs-p-h" className="ah-t">{t("title")}</h2>
      {res.status !== "error" ? (
      <div className="ah-sum2">
        <p className="ah-sum t-amber"><span>{t("pending")}</span><b className="sx-num">{busy ? "…" : fmtUzs(pending)} <small>{t("som")}</small></b></p>
        <p className="ah-sum t-green"><span>{t("paid")}</span><b className="sx-num">{busy ? "…" : fmtUzs(paid)} <small>{t("som")}</small></b></p>
      </div>
      ) : null}
      {res.status === "error" ? (
        <p className="ah-none">{tl("wait.error")} <button type="button" className="btn btn--line btn--sm" onClick={() => void res.refresh()}>{tl("wait.retry")}</button></p>
      ) : null}
      {rows.length ? (
        <ul className="ah-list">
          {(all ? rows : rows.slice(0, ROWS)).map((p) => (
            <PayRow key={p.id} paid={isPaid(p.status)} title={p.period || "—"} sub={shortDateTime(p.createdAt, locale).split(",")[0]} sum={p.amount} state={label(p.status.toLowerCase())} />
          ))}
        </ul>
      ) : null}
      <More n={rows.length - ROWS} all={all} set={setAll} />
      <p className="ah-next"><CalendarDays aria-hidden />{t("nextPayout", { date: nextThursday(locale) })}{pending < MIN_PAYOUT ? `. ${pending > 0 ? t("belowMin", { min: fmtUzs(MIN_PAYOUT) }) : t("rule", { min: fmtUzs(MIN_PAYOUT) })}` : ""}</p>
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
    <Link href={href} className="lx-card ah-rate fx-lift" aria-label={t("rate.title")}>
      <Ring value={(score ?? 0) / 5} tone="amber" px={84} width={8}>{score !== null ? score.toFixed(1).replace(".", locale === "en" ? "." : ",") : <Star />}</Ring>
      <span className="ah-rate__m">
        <b>{score !== null ? t("rate.based", { n: count }) : rating?.unratedText || t("rate.notRated")}</b>
        <span className="ah-rate__f">
          <span><b className="sx-num">{avgMin ? t("rate.min", { n: Math.round(avgMin) }) : "—"}</b><small>{t("rate.response")}</small></span>
          <span><b className="sx-num">{fmtUzs(done)}</b><small>{t("rate.done")}</small></span>
        </span>
      </span>
    </Link>
  );
}
