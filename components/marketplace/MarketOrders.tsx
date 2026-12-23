"use client";

import "@/components/portal/ordersList1920.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, ArrowUpRight, CircleCheck, CircleX, Clock, Coins, Loader, Pause, RefreshCw, Search, ShoppingBag, Sparkles, TriangleAlert } from "lucide-react";
import { clientStageOf } from "@/lib/orderStatus";
import { initials } from "@/lib/lawyers";
import { personName } from "@/lib/labels";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import { Notice } from "@/components/admin/AdminBits";
import { IconArrowRight, IconChat, IconCheck, IconClock, IconCoins, IconPackage, IconPause, IconPhone, IconRefresh, IconSearch, IconSparkle, IconVideo, IconClose, IconUser } from "@/components/icons";
import { errDetail, isForbidden } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { shortDateTime } from "@/lib/date";
import { matchesSearch } from "@/lib/searchText";
import { onUserSocketResync } from "@/lib/userSocket";
import { startCall } from "@/lib/services/backend";
import { aiId, aiSeg } from "@/lib/ai/ids";
import { useAuth } from "@/lib/auth";
import { useAiField, useAiSelection } from "@/lib/ai/registry";
import { useAiReveal } from "@/lib/guide/targets";
import {
  MARKET_EVENT,
  cancelMarketplaceOrder,
  listMarketplaceOrders,
  listSellerAssignments,
  marketChatHref,
  marketPhaseOf,
  awaitingSeller,
  isReworkOrder,
  marketStageOf,
  orderDetailHref,
  rememberMarketOrders,
  type MarketOrder,
  type MarketStage,
} from "@/lib/services/marketplace";
import CompleteOrderDialog from "./CompleteOrderDialog";
import CopilotLauncher from "@/components/copilot/CopilotLauncher";
import SupplementalDialog from "./SupplementalDialog";
import { OptionLines, RatingPanel, ResultBlock, SupplementalPanel } from "./OrderExtras";
import { dealAmount as dealOf } from "./order/negotiationRules";
import ContactAdvocate, { callStateOf } from "./order/ContactAdvocate";
import { useContactSpeedText } from "./order/contactSpeed";
import { clientPhoneShow, lawyerPhoneShow, telHref } from "./order/phone";
import { markRefused, useRefused } from "./order/refused";
import "./order/cards.css";
import "./order/orderList.css";
import "@/components/portal/dash/seller1920.css";
import "@/components/portal/pdf1920.css";
import SellerOrderActions from "@/components/portal/OrderActions";
import { clockOf, useCountdown } from "@/lib/useCountdown";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { useFitPlaceholder } from "@/lib/useFitPlaceholder";
import { dateOnly } from "@/lib/date";
import { inRange, orderParams, presetRange, tashkentRange, type DateFilter } from "@/lib/agent/params";
import { dropAgentQuery, useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters } from "@/lib/agent/selection";

type View = "client" | "seller";
type Tab = "all" | MarketStage;

const DEAL_OPEN = /^(pending|open|proposed|created|waiting|counter)/;

const EVENT_SETTLE_MS = 500;
const SEARCH_MAX = 100;

const aiBaseOf = (view: View) => (view === "client" ? "marketplace.orders" : "advocate.marketplace-orders");

const TABS: Tab[] = ["all", "pending", "active", "completed", "cancelled"];
const STAGE_RANK: Record<Exclude<Tab, "all">, number> = { pending: 0, active: 1, completed: 2, cancelled: 3 };

const lower = (s: string) => s.trim().toLowerCase();

// The parameters an agent navigation may carry (LexGo Agent web guide §F).
const AGENT_KEYS = ["status", "payment_status", "date", "date_from", "date_to", "client", "q", "focus"] as const;
const DATE_KEYS = ["date", "date_from", "date_to"] as const;

// "today" / "YYYY-MM-DD" / "YYYY-MM-DD..YYYY-MM-DD" from the AI field.
function dateFieldValue(v: string): DateFilter | null {
  const w = v.trim().toLowerCase();
  if (w === "today" || w === "yesterday" || w === "week" || w === "month") {
    const r = presetRange(w);
    return r ? { label: w, range: r } : null;
  }
  const [a, b] = w.split(/\s*(?:\.\.|–|—|\/)\s*/);
  const r = tashkentRange(a ?? "", b ?? a ?? "");
  return r ? { label: "", range: r } : null;
}

const haystackOf = (o: MarketOrder, view: View) => [o.serviceTitle, o.workId, view === "client" ? o.lawyerName : o.clientName].join(" ");

export default function MarketOrders({ view }: { view: View }) {
  const t = useTranslations("marketplace.orders");
  const tl = useTranslations("lxOrders");
  const ta = useTranslations("agent");
  const tas = useTranslations("agent.status");
  // The client's list is drawn in the client dashboard's vocabulary
  // (components/portal/ordersList1920.css); the seller's keeps its own look.
  const client = view === "client";
  // the hint whole: just "Qidirish" where the full one would be cut (a phone)
  const [qPh, qRef] = useFitPlaceholder([view === "client" ? t("searchPhClient") : t("searchPhSeller"), t("searchPhShort")]);
  const locale = useLocale();
  const pathname = usePathname();
  const [orders, setOrders] = useState<MarketOrder[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [cancelFor, setCancelFor] = useState<MarketOrder | null>(null);
  const [completeFor, setCompleteFor] = useState<MarketOrder | null>(null);
  const [supFor, setSupFor] = useState<MarketOrder | null>(null);
  const [flash, setFlash] = useState("");
  // Filters only an agent navigation sets (a date range, one client, a
  // payment state); the lawyer removes them with the chip's ×.
  const [agentDate, setAgentDate] = useState<DateFilter | null>(null);
  const [agentClient, setAgentClient] = useState("");
  const [agentPay, setAgentPay] = useState("");
  const refusedFor = useRefused();
  const seq = useRef(0);
  const owner = useAuth().session?.id ?? "";
  const ownerRef = useRef(owner);
  useEffect(() => {
    ownerRef.current = owner;
  });

  const load = useCallback(
    async (soft: boolean) => {
      const my = ++seq.current;
      if (soft) setRefreshing(true);
      try {
        const base = await listMarketplaceOrders(view);
        // New assignments the seller list does not carry yet come first.
        const extra = view === "seller" ? await listSellerAssignments(new Set(base.map((o) => o.id))).catch(() => []) : [];
        const list = [...extra, ...base];
        if (my !== seq.current) return;
        rememberMarketOrders(list, ownerRef.current);
        setOrders(list);
        setStatus("ready");
      } catch {
        if (my !== seq.current) return;
        setStatus((s) => (s === "ready" ? s : "error"));
      } finally {
        if (my === seq.current) setRefreshing(false);
      }
    },
    [view],
  );

  useEffect(() => {
    const h = setTimeout(() => void load(false), 0);
    return () => clearTimeout(h);
  }, [load]);

  useEffect(() => {
    let timer = 0;
    const soft = () => void load(true);
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(soft, EVENT_SETTLE_MS);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") soft();
    };
    window.addEventListener(MARKET_EVENT, settle);
    document.addEventListener("visibilitychange", onVis);
    const off = onUserSocketResync(soft);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(MARKET_EVENT, settle);
      document.removeEventListener("visibilitychange", onVis);
      off();
    };
  }, [load]);

  useEffect(() => {
    if (!flash) return;
    const h = setTimeout(() => setFlash(""), 3500);
    return () => clearTimeout(h);
  }, [flash]);

  const tabs = TABS;
  // This month's completed, paid work — the seller's income line.
  const monthIncome = useMemo(() => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return orders.filter((o) => marketStageOf(o) === "completed" && (o.createdAt || "").slice(0, 7) === ym).reduce((n, o) => n + (o.price || 0), 0);
  }, [orders]);
  const term = q.trim();
  const searched = useMemo(
    () =>
      orders.filter(
        (o) =>
          (!term || matchesSearch(haystackOf(o, view), term)) &&
          (!agentDate || inRange(o.createdAt, agentDate.range)) &&
          (!agentClient || o.clientUserId === agentClient) &&
          (!agentPay || (o.paymentStatus || "").toLowerCase() === agentPay),
      ),
    [orders, term, view, agentDate, agentClient, agentPay],
  );
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: searched.length, pending: 0, active: 0, completed: 0, cancelled: 0 };
    for (const o of searched) c[marketStageOf(o)]++;
    return c;
  }, [searched]);
  // A seller's new requests sit in their own strip above the list.
  const fresh = view === "seller" ? searched.filter((o) => awaitingSeller(o)) : [];
  const listed = view === "seller" ? searched.filter((o) => !awaitingSeller(o)) : searched;
  // "All" puts the work that needs the seller first: new, then running,
  // then finished, and the cancelled ones last (owner's PDF 2026-11-27).
  const shown = useMemo(() => {
    const rows = tab === "all" ? listed : listed.filter((o) => marketStageOf(o) === tab);
    if (tab !== "all") return rows;
    return rows.map((o, i) => ({ o, i, r: STAGE_RANK[marketStageOf(o)] })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.o);
  }, [listed, tab]);
  const ai = aiBaseOf(view);

  const tabOf = (v: string): Tab | null => {
    const w = lower(v);
    if (!w) return "all";
    return tabs.find((k) => k === w || lower(t(`tabs.${k}`)) === w || (k !== "all" && lower(t(`stage.${k}`)) === w)) ?? null;
  };
  const resetFilters = () => {
    setTab("all");
    setQ("");
    setAgentDate(null);
    setAgentClient("");
    setAgentPay("");
    if (view === "seller") dropAgentQuery(AGENT_KEYS);
  };

  // An agent navigation (?status=&date=today&date_from=&date_to=&client=&q=):
  // applied once; only what the link carries changes.
  useAgentQuery(view === "seller" ? AGENT_KEYS : [], (sp) => {
    const p = orderParams(sp);
    if (p.status) setTab(p.status);
    if (sp.has("q")) setQ(p.q.slice(0, SEARCH_MAX));
    if (sp.has("date") || sp.has("date_from") || sp.has("date_to")) setAgentDate(p.date);
    if (sp.has("client")) setAgentClient(p.client);
    if (sp.has("payment_status")) setAgentPay(p.paymentStatus);
  });
  useAgentFilters(
    view === "seller"
      ? {
          status: tab,
          q: term,
          date: agentDate?.label || "",
          date_from: agentDate?.range.from,
          date_to: agentDate?.range.to,
          client: agentClient,
          payment_status: agentPay,
        }
      : {},
  );
  useAiField(view === "seller" ? `${ai}.date` : "", {
    get: () => (agentDate ? agentDate.label || `${agentDate.range.from}..${agentDate.range.to}` : ""),
    set: (v) => setAgentDate(v.trim() ? dateFieldValue(v) : null),
  });
  const clearDate = () => {
    setAgentDate(null);
    dropAgentQuery(DATE_KEYS);
  };
  const clearClient = () => {
    setAgentClient("");
    dropAgentQuery(["client"]);
  };
  const clearPay = () => {
    setAgentPay("");
    dropAgentQuery(["payment_status"]);
  };
  const dateLabel = !agentDate
    ? ""
    : agentDate.label
      ? ta(`filter.${agentDate.label}`)
      : agentDate.range.from === agentDate.range.to
        ? ta("filter.day", { date: dateOnly(agentDate.range.from, locale) })
        : ta("filter.range", { from: dateOnly(agentDate.range.from, locale), to: dateOnly(agentDate.range.to, locale) });
  const clientLabel = agentClient ? orders.find((o) => o.clientUserId === agentClient)?.clientName || "" : "";
  const agentChips =
    view === "seller" && (agentDate || agentClient || agentPay) ? (
      <div className="agt-chips" role="group" aria-label={ta("filter.label")} data-ai-id={`${ai}.agent-filters`}>
        {agentDate ? (
          <span className="agt-chip" data-ai-id={`${ai}.date`} data-date-from={agentDate.range.from} data-date-to={agentDate.range.to}>
            <IconClock aria-hidden="true" />
            <span>{dateLabel}</span>
            <button type="button" onClick={clearDate} aria-label={`${ta("filter.clear")}: ${dateLabel}`} title={ta("filter.clear")}>
              <IconClose aria-hidden="true" />
            </button>
          </span>
        ) : null}
        {agentClient ? (
          <span className="agt-chip">
            <IconUser aria-hidden="true" />
            <span>{clientLabel ? ta("filter.client", { name: clientLabel }) : ta("filter.clientAny")}</span>
            <button type="button" onClick={clearClient} aria-label={ta("filter.clear")} title={ta("filter.clear")}>
              <IconClose aria-hidden="true" />
            </button>
          </span>
        ) : null}
        {agentPay ? (
          <span className="agt-chip">
            <IconCoins aria-hidden="true" />
            <span>{ta("filter.payment", { status: tas.has(agentPay) ? tas(agentPay) : agentPay })}</span>
            <button type="button" onClick={clearPay} aria-label={ta("filter.clear")} title={ta("filter.clear")}>
              <IconClose aria-hidden="true" />
            </button>
          </span>
        ) : null}
      </div>
    ) : null;

  useAiSelection(view === "client" ? "marketplace_orders_tab" : "seller_orders_tab", tab);
  useAiField(`${ai}.tabs`, {
    get: () => tab,
    set: (v) => {
      const next = tabOf(v);
      if (next) setTab(next);
    },
  });
  useAiField(`${ai}.search`, {
    get: () => q,
    set: (v) => setQ(v.slice(0, SEARCH_MAX)),
  });
  useAiReveal(/^(advocate\.marketplace-orders|marketplace\.orders)\.item\./, (id) => {
    const seg = id.split(".")[3] ?? "";
    if (shown.some((o) => aiSeg(o.id) === seg) || !orders.some((o) => aiSeg(o.id) === seg)) return;
    resetFilters();
  });
  useAiReveal(new RegExp(`^${ai.replace(/\./g, "\\.")}\\.tab\\.([a-z]+)$`), (id) => {
    const next = tabOf(id.slice(id.lastIndexOf(".") + 1));
    if (next) setTab(next);
  });


  const patch = (id: string, next: Partial<MarketOrder>) => setOrders((cur) => cur.map((o) => (o.id === id ? { ...o, ...next, canCancel: false, canComplete: false } : o)));

  const body = (
    <>
      {flash ? (
        <div className="mk-flash" role="status">
          <IconCheck />
          {flash}
        </div>
      ) : null}

      <div className="mko-bar" data-ai-id={`${ai}.filters`} data-ai-target="orders:filters">
        <div className="mko-tabs" role="tablist" aria-label={t("filterStatus")} data-ai-id={`${ai}.tabs`}>
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              className="mko-tab"
              data-tone={k}
              onClick={() => setTab(k)}
              data-ai-id={`${ai}.tab.${k}`}
            >
              {view === "seller" && k === "pending" ? t("tabs.new") : t(`tabs.${k}`)}
              <span className="mko-tab__n sx-num">{counts[k]}</span>
            </button>
          ))}
        </div>
        <label className="mko-search">
          <IconSearch aria-hidden="true" />
          <input
            type="search"
            value={q}
            maxLength={SEARCH_MAX}
            onChange={(e) => setQ(e.target.value.slice(0, SEARCH_MAX))}
            ref={qRef}
            placeholder={qPh}
            aria-label={t("searchLabel")}
            data-ai-id={`${ai}.search`}
          />
        </label>
      </div>
      {agentChips}


      {status === "loading" ? (
        <div className="mk-olist">
          {[0, 1, 2].map((i) => (
            <div key={i} className="mk-order mk-order--ghost" aria-hidden="true" />
          ))}
        </div>
      ) : status === "error" ? (
        <div className={`mk-empty${client ? " cx-empty" : ""}`}>
          {client ? <span className="cx-empty__ic"><TriangleAlert aria-hidden /></span> : null}
          <b>{t("error")}</b>
          <button
            type="button"
            className="btn btn--line btn--sm"
            onClick={() => {
              setStatus("loading");
              void load(false);
            }}
          >
            <IconRefresh />
            {t("retry")}
          </button>
        </div>
      ) : !orders.length ? (
        <div className={`mk-empty${client ? " cx-empty" : ""}`} data-ai-target={view === "client" ? "client:marketplace-orders" : "seller:marketplace-orders"} data-ai-id={`${ai}.list`} data-ai-type="list">
          {client ? <span className="cx-empty__ic"><ShoppingBag aria-hidden /></span> : <IconSparkle />}
          <b>{view === "client" ? t("emptyClient") : t("emptySeller")}</b>
          <span>{view === "client" ? t("emptyClientText") : t("emptySellerText")}</span>
          {view === "client" ? (
            <Link href="/portal/client/lawyers" className="btn btn--pri btn--sm">
              {t("browse")}
              <ArrowRight aria-hidden />
            </Link>
          ) : null}
        </div>
      ) : !shown.length && !fresh.length ? (
        <div className={`mk-empty mk-empty--flat${client ? " cx-empty" : ""}`} data-ai-target={view === "client" ? "client:marketplace-orders" : "seller:marketplace-orders"} data-ai-id={`${ai}.list`} data-ai-type="list">
          {client ? <span className="cx-empty__ic"><Search aria-hidden /></span> : null}
          <span>{t("emptyFilter")}</span>
          {client ? (
            <button type="button" className="btn btn--line btn--sm" onClick={resetFilters}>
              {tl("orders.clearFilter")}
            </button>
          ) : null}
        </div>
      ) : !shown.length ? null : (
        <div
          className={`mko-list${refreshing ? " is-busy" : ""}`}
          data-ai-target={view === "client" ? "client:marketplace-orders" : "seller:marketplace-orders"}
          data-ai-id={`${ai}.list`}
          data-ai-type="list"
          data-ai-label={view === "client" ? t("clientTitle") : t("sellerTitle")}
        >
          {shown.map((o) =>
            client ? (
              <ClientOrderCard key={o.id} o={o} locale={locale} listHref={pathname} onCancel={() => setCancelFor(o)} onRated={() => void load(true)} />
            ) : (
              <OrderCard
                key={o.id}
                o={o}
                view={view}
                locale={locale}
                listHref={pathname}
                onCancel={() => setCancelFor(o)}
                onComplete={() => setCompleteFor(o)}
                onSupplemental={() => setSupFor(o)}
                onRated={() => void load(true)}
              />
            ),
          )}
        </div>
      )}

    </>
  );
  const dialogs = (
    <>
      <ActionDialog
        aiId={`${ai}.cancel-modal`}
        order={cancelFor}
        title={t("cancelTitle")}
        lead={t("cancelLead")}
        label={t("reason")}
        placeholder={t("reasonPh")}
        confirm={t("cancelConfirm")}
        busyLabel={t("cancelling")}
        errLabel={t("cancelError")}
        keep={t("keep")}
        danger
        onClose={() => setCancelFor(null)}
        refused={(o) => refusedFor(o.id, "cancel")}
        run={async (o, text) => {
          const r = await cancelMarketplaceOrder(o.id, text, o.urls.cancel).catch((e: unknown) => {
            // Refused: the dialog keeps the message, the Cancel action goes.
            if (isForbidden(e)) markRefused(o.id, "cancel");
            throw e;
          });
          patch(o.id, { status: r.status, paymentStatus: r.paymentStatus });
          setFlash(t("updated"));
          void load(true);
        }}
      />
      <CompleteOrderDialog
        order={completeFor}
        detailHref={completeFor ? orderDetailHref(pathname, completeFor.id) : undefined}
        onClose={() => setCompleteFor(null)}
        onDone={(st) => {
          if (completeFor) patch(completeFor.id, { status: st });
          setFlash(t("updated"));
          void load(true);
        }}
      />
      <SupplementalDialog
        order={supFor}
        onClose={() => setSupFor(null)}
        onSent={(s) => {
          if (supFor && s) setOrders((cur) => cur.map((x) => (x.id === supFor.id ? { ...x, supplemental: s, workPaused: s.status === "pending" } : x)));
          setFlash(t("supplementalSent"));
          void load(true);
        }}
      />
    </>
  );

  if (client) {
    return (
      <section className="mk mk-orders mko-lx">
      {(
        // The shell already titles the page; this is the card's own head, as
        // the dashboard's "Jarayondagi ishlar": a small title with its count
        // and the one tool on the right.
        <div className="mko-lx__head">
          <div className="mko-lx__headt">
            <h2 className="cx-h3">
              {tl("orders.listTitle")}
              {status === "ready" ? <span className="cx-count">{orders.length}</span> : null}
            </h2>
            <p className="lx-sub">{t("clientLead")}</p>
          </div>
          <button
            type="button"
            className="cx-iconbtn mko-lx__refresh"
            onClick={() => void load(true)}
            disabled={refreshing || status === "loading"}
            aria-label={t("refresh")}
            title={t("refresh")}
          >
            <RefreshCw className={refreshing ? "mk-spin" : undefined} aria-hidden />
          </button>
        </div>
      )}
        {body}
        {dialogs}
      </section>
    );
  }

  // Seller layout (owner's PDF 2026-11-27, K1 — redesign in the dashboard's
  // language): the numbers first, the list in its own card, and what waits
  // for an answer in the right column.
  const stageBars = (["pending", "active", "completed", "cancelled"] as const).map((k) => ({ k, n: counts[k] }));
  const maxBar = Math.max(1, ...stageBars.map((x) => x.n));
  return (
    <section className="mk mk-orders mk-orders--seller lxp">
      <div className="lxs-kpis lxp-kpis">
        <button type="button" className="lxs-kpi lxs-kpi--pri" onClick={() => setTab("pending")}>
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><ShoppingBag /></span><span className="lxs-kpi__go"><ArrowUpRight /></span></span>
          <span className="lxs-kpi__l">{t("kpi.new")}</span>
          <b className="lxs-kpi__v sx-num">{status === "ready" ? fresh.length : "…"}</b>
          <span className="lxs-kpi__note">{counts.pending ? t("kpi.payWaiting", { n: counts.pending }) : fresh.length ? t("kpi.newWaiting", { n: fresh.length }) : t("kpi.newNone")}</span>
        </button>
        <button type="button" className="lxs-kpi" onClick={() => setTab("active")}>
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><Loader /></span><span className="lxs-kpi__go"><ArrowUpRight /></span></span>
          <span className="lxs-kpi__l">{t("kpi.active")}</span>
          <b className="lxs-kpi__v sx-num">{status === "ready" ? counts.active : "…"}</b>
          <span className="lxs-kpi__note"><Clock />{t("kpi.activeNote")}</span>
        </button>
        <button type="button" className="lxs-kpi" onClick={() => setTab("completed")}>
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><CircleCheck /></span><span className="lxs-kpi__go"><ArrowUpRight /></span></span>
          <span className="lxs-kpi__l">{t("kpi.done")}</span>
          <b className="lxs-kpi__v sx-num">{status === "ready" ? counts.completed : "…"}</b>
          <span className="lxs-kpi__note"><CircleX />{t("kpi.cancelled", { n: counts.cancelled })}</span>
        </button>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><Coins /></span></span>
          <span className="lxs-kpi__l">{t("kpi.income")}</span>
          <b className="lxs-kpi__v sx-num">{fmtUzs(monthIncome)} <small>{t("kpi.som")}</small></b>
          <span className="lxs-kpi__note">{t("kpi.incomeNote")}</span>
        </div>
      </div>

      <div className="lxs-grid lxp-grid">
        <section className="lx-card lxp-main" aria-labelledby="lxp-orders-h">
          <div className="lxs-h">
            <span className="lxs-h__ic"><ShoppingBag /></span>
            <div className="lxs-h__t">
              <h2 id="lxp-orders-h">{t("listTitle")} <span className="lxs-count sx-num">{status === "ready" ? listed.length : "…"}</span></h2>
              <small>{t("sellerLead")}</small>
            </div>
            <CopilotLauncher surface="lawyer_work_queue" context={{ label: t("sellerTitle"), status_filter: tab, count: status === "ready" ? shown.length : undefined }} />
            <button type="button" className="cx-iconbtn" onClick={() => void load(true)} disabled={refreshing || status === "loading"} aria-label={t("refresh")} title={t("refresh")}>
              <RefreshCw className={refreshing ? "mk-spin" : undefined} aria-hidden />
            </button>
          </div>
          {body}
        </section>

        <aside className="lxs-col">
          <section className="lx-card lxp-rail" aria-labelledby="lxp-wait-h">
            <div className="lxs-row-h">
              <h2 id="lxp-wait-h" className="lxs-h3">{t("newTitle")}</h2>
              <span className="lxs-count sx-num">{fresh.length}</span>
            </div>
            {fresh.length ? (
              <div className="mko-new__list lxp-new">
                {fresh.map((o) => (
                  <NewRequest key={o.id} o={o} listHref={pathname} onDone={() => void load(true)} />
                ))}
              </div>
            ) : (
              <p className="lxs-muted">{t("kpi.newNone")}</p>
            )}
          </section>
          <section className="lx-card lxp-rail" aria-labelledby="lxp-st-h">
            <h2 id="lxp-st-h" className="lxs-h3">{t("byStage")}</h2>
            <ul className="lxp-bars">
              {stageBars.map((b) => (
                <li key={b.k}>
                  <button type="button" className={`lxp-bar lxp-bar--${b.k}`} aria-pressed={tab === b.k} onClick={() => setTab(b.k)}>
                    <span>{b.k === "pending" ? t("tabs.new") : t(`tabs.${b.k}`)}</span>
                    <b className="sx-num">{b.n}</b>
                    <i aria-hidden="true"><em style={{ width: `${Math.round((b.n / maxBar) * 100)}%` }} /></i>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
      {dialogs}
    </section>
  );
}

// The dashboard's four steps (components/portal/dash/ClientHome.tsx WorkCard)
// and the status pill's tone per list stage.
const STEP: Record<string, number> = { request: 1, matching: 1, payment: 2, work: 3, done: 4 };
const TONE: Record<MarketStage, "warn" | "blue" | "ok" | "mute"> = { pending: "warn", active: "blue", completed: "ok", cancelled: "mute" };

// A client's order, drawn as the dashboard's in-progress work card: a chip
// card with the title and its status pill, the grey "MP-… · date" line, the
// four-step bar and its sentence, the order's own facts and blocks, then who
// has it, the price and the actions — the chat as the dashboard's square
// icon button, the way in as its arrow.
function ClientOrderCard({
  o,
  locale,
  listHref,
  onCancel,
  onRated,
}: {
  o: MarketOrder;
  locale: string;
  listHref: string;
  onCancel: () => void;
  onRated: () => void;
}) {
  const t = useTranslations("marketplace.orders");
  const tod = useTranslations("marketplace.orderDetail.card");
  const tph = useTranslations("marketplace.orderDetail.phase");
  const tch = useTranslations("marketplace.purchase.channels");
  const tpk = useTranslations("portal.client.packages");
  const te = useTranslations("enums");
  const tl = useTranslations("lxOrders");
  const speedText = useContactSpeedText();
  const router = useRouter();
  const stage = marketStageOf(o);
  const phase = marketPhaseOf(o);
  const dealOpen = phase === "pending" && !!o.negotiation && DEAL_OPEN.test(o.negotiation.status);
  const dealAmount = o.negotiation ? dealOf(o.negotiation) : 0;
  const awaiting = awaitingSeller(o);
  const stageLabel = awaiting ? t("awaitingClient") : phase === "paid" ? tph("paid") : t(`stage.${stage}`);
  const currency = !o.currency || o.currency === "UZS" ? te("currency") : o.currency;
  const [calling, setCalling] = useState<"" | "audio" | "video">("");
  const [callErr, setCallErr] = useState("");
  const refusedFor = useRefused();
  const who = personName(o.lawyerName);
  const chatHref = marketChatHref(o);
  const contact = o.canStartChat;
  const speed = speedText(o);
  const item = o.id ? aiId(`${aiBaseOf("client")}.item`, o.id) : undefined;
  const sub = (s: string) => (item ? `${item}.${s}` : undefined);
  const cs = clientStageOf(o.status) ?? (stage === "completed" ? "done" : stage === "active" ? "work" : stage === "pending" ? "payment" : "closed");
  const step = STEP[cs] ?? 0;
  const tone = TONE[stage];

  // The contact menu floats over the cards below it, so a press anywhere
  // else closes it (its own Escape and toggle still work).
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const btn = foot.current?.querySelector<HTMLButtonElement>(".mkc.is-open > .mkc__trigger");
      const box = btn?.parentElement;
      if (btn && box && !box.contains(e.target as Node)) btn.click();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  async function call(kind: "audio" | "video") {
    if (calling || !o.roomId) return;
    setCalling(kind);
    setCallErr("");
    try {
      const c = await startCall(o.roomId, kind, o.serviceTitle || o.workId || "Tezkor Himoya", o.lawyerUserId ? { participantUserIds: [o.lawyerUserId] } : undefined);
      router.push(`/portal/chat/${encodeURIComponent(o.roomId)}?join=${encodeURIComponent(c.id)}`);
    } catch (e) {
      setCallErr(errDetail(e) || t("callError"));
      setCalling("");
      if (isForbidden(e)) markRefused(o.id, "call");
    }
  }

  const title = o.serviceTitle || o.packageTitle || "—";
  const facts = [
    o.lawyerPhone && lawyerPhoneShow(o) === "show" ? { k: "tel", icon: <IconPhone aria-hidden="true" />, text: <a href={telHref(o.lawyerPhone)}>{o.lawyerPhone}</a> } : null,
    o.preferredChannel ? { k: "ch", icon: <IconChat aria-hidden="true" />, text: tch.has(o.preferredChannel) ? tch(o.preferredChannel) : o.preferredChannel } : null,
    speed || o.preferredTime ? { k: "speed", icon: <IconClock aria-hidden="true" />, text: speed || o.preferredTime } : null,
  ].filter(Boolean) as { k: string; icon: React.ReactNode; text: React.ReactNode }[];
  const chips = [
    isReworkOrder(o) ? { k: "rework", tone: "warn", icon: <RefreshCw aria-hidden />, text: t("rework") } : null,
    o.workPaused ? { k: "paused", tone: "warn", icon: <Pause aria-hidden />, text: t("paused") } : null,
    phase === "review" ? { k: "review", tone: "warn", icon: <Pause aria-hidden />, text: tod("review") } : null,
    phase === "in_progress" && o.expectedCompletedAt ? { k: "due", tone: "blue", icon: <Clock aria-hidden />, text: tod("due", { date: shortDateTime(o.expectedCompletedAt, locale) }) } : null,
    dealOpen && dealAmount > 0 ? { k: "deal", tone: "blue", icon: <Coins aria-hidden />, text: tod("negotiation", { amount: `${fmtUzs(dealAmount)} ${currency}` }) } : null,
  ].filter(Boolean) as { k: string; tone: string; icon: React.ReactNode; text: string }[];
  const detail = o.serviceTitle || o.packageTitle || o.workId ? tod("detailNamed", { service: o.serviceTitle || o.packageTitle || o.workId }) : tod("detail");

  return (
    <article
      className="mko-card cx-work mko-lx__card"
      data-stage={stage}
      data-ai-target={o.id ? `orders.item.${o.id}` : undefined}
      data-ai-id={item}
      data-ai-type="card"
      data-ai-entity-type="marketplace_order"
      data-ai-entity-id={o.id || undefined}
      data-ai-label={[o.serviceTitle, stageLabel].filter(Boolean).join(" · ")}
      data-ai-private
    >
      <div className="cx-work__h">
        <h3 className="mko-card__title">
          {o.id ? (
            <Link href={orderDetailHref(listHref, o.id)} className="mko-card__link cx-work__t">
              {title}
            </Link>
          ) : (
            title
          )}
        </h3>
        <span className={`mko-stage cx-pill cx-pill--${tone}`} data-stage={stage}>
          {tone === "warn" ? <Loader aria-hidden /> : tone === "ok" ? <CircleCheck aria-hidden /> : tone === "mute" ? <CircleX aria-hidden /> : <Sparkles aria-hidden />}
          {stageLabel}
        </span>
      </div>
      <span className="cx-work__meta">{[o.workId, o.createdAt ? shortDateTime(o.createdAt, locale) : ""].filter(Boolean).join(" · ")}</span>
      {chips.length ? (
        <div className="mko-card__chips mko-lx__chips">
          {chips.map((c) => (
            <span key={c.k} className={`mko-chip cx-pill cx-pill--${c.tone}`}>
              {c.icon}
              {c.text}
            </span>
          ))}
        </div>
      ) : null}
      {step ? (
        <>
          <span className={`cx-steps cx-steps--${tone === "mute" ? "blue" : tone}`} aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <i key={n} className={n <= step ? "on" : ""} />
            ))}
          </span>
          <span className="cx-work__stage">
            {tl("step", { n: step })} · {o.clientMessage || tl(`stageText.${cs}`)}
          </span>
        </>
      ) : null}

      <div className="mko-card__body">
        {o.packageTitle || o.packageTier ? (
          <span className="mko-pkg">
            <IconPackage aria-hidden="true" />
            {[o.packageTitle, o.packageTier && tpk.has(`tiers.${o.packageTier}`) ? tpk(`tiers.${o.packageTier}`) : o.packageTier].filter(Boolean).join(" · ")}
          </span>
        ) : null}
        <OptionLines options={o.selectedOptions} title={t("optionsTitle")} />
        {facts.length ? (
          <ul className="mko-facts">
            {facts.map((f) => (
              <li key={f.k}>
                {f.icon}
                <span>{f.text}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {o.note ? <p className="mko-note">{o.note}</p> : null}
        {stage === "pending" && !awaiting ? <p className="mko-hint">{t("waitNote")}</p> : null}
        <SupplementalPanel o={o} view="client" />
        {stage === "completed" ? <ResultBlock o={o} /> : null}
        {stage === "completed" ? <RatingPanel o={o} onRated={onRated} /> : null}
        {callErr ? <Notice ok={false} msg={callErr} /> : null}
      </div>

      <div className="cx-work__foot mko-lx__foot" ref={foot}>
        <span className="cx-work__who">
          {who ? <span className="cx-av" aria-hidden>{initials(who)}</span> : null}
          {who ? tl("who", { name: who }) : null}
        </span>
        <div className="mko-card__acts mko-lx__acts">
          <b className="mko-price sx-num">
            {o.price ? fmtUzs(o.price) : "—"} <small>{currency}</small>
          </b>
          {o.canCancel && stage === "pending" && !refusedFor(o.id, "cancel") ? (
            <button type="button" className="btn btn--line btn--sm mk-danger" onClick={onCancel} data-ai-id={sub("cancel")} data-ai-label={t("cancel")}>
              <IconClose />
              {t("cancel")}
            </button>
          ) : null}
          {!contact && o.canCreateCall && o.callsAllowed && stage !== "cancelled" && stage !== "completed" && !refusedFor(o.id, "call") ? (
            <span className="mk-callgrp" role="group" aria-label={t("call")} data-ai-id={sub("call")} data-ai-type="call_button" data-ai-label={t("call")}>
              {o.callTypes.includes("audio") ? (
                <button type="button" className="btn btn--line btn--sm" disabled={!!calling} onClick={() => void call("audio")}>
                  <IconPhone />
                  {calling === "audio" ? t("calling") : t("audio")}
                </button>
              ) : null}
              {o.callTypes.includes("video") ? (
                <button type="button" className="btn btn--line btn--sm" disabled={!!calling} onClick={() => void call("video")}>
                  <IconVideo />
                  {calling === "video" ? t("calling") : t("video")}
                </button>
              ) : null}
            </span>
          ) : null}
          {contact ? (
            <ContactAdvocate tone="site" size="sm" chatHref={chatHref} roomId={o.roomId} callTitle={o.serviceTitle || o.workId || "Tezkor Himoya"} counterpartId={o.lawyerUserId} calls={stage === "cancelled" || stage === "completed" ? "closed" : refusedFor(o.id, "call") ? "unavailable" : callStateOf(o)} callTypes={o.callTypes} aiId={sub("contact") ?? "marketplace.orders.item.contact"} chatAiId={sub("chat")} />
          ) : null}
          {o.id ? (
            <Link href={orderDetailHref(listHref, o.id)} className="mko-more cx-iconbtn" aria-label={detail} title={tod("detail")} data-ai-id={sub("detail")} data-ai-label={tod("detail")}>
              <ArrowUpRight aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function OrderCard({
  o,
  view,
  locale,
  listHref,
  onCancel,
  onComplete,
  onSupplemental,
  onRated,
}: {
  o: MarketOrder;
  view: View;
  locale: string;
  listHref: string;
  onCancel: () => void;
  onComplete: () => void;
  onSupplemental: () => void;
  onRated: () => void;
}) {
  const t = useTranslations("marketplace.orders");
  const tod = useTranslations("marketplace.orderDetail.card");
  const tph = useTranslations("marketplace.orderDetail.phase");
  const tch = useTranslations("marketplace.purchase.channels");
  const tpk = useTranslations("portal.client.packages");
  const te = useTranslations("enums");
  const speedText = useContactSpeedText();
  const router = useRouter();
  const stage = marketStageOf(o);
  const phase = marketPhaseOf(o);
  const dealOpen = phase === "pending" && !!o.negotiation && DEAL_OPEN.test(o.negotiation.status);
  const dealAmount = o.negotiation ? dealOf(o.negotiation) : 0;
  // Still with the seller to take: not a payment wait, and for the seller
  // it is a new request to answer.
  const awaiting = awaitingSeller(o);
  const stageLabel = awaiting ? (view === "seller" ? t("awaitingSeller") : t("awaitingClient")) : phase === "paid" ? tph("paid") : t(`stage.${stage}`);
  const currency = !o.currency || o.currency === "UZS" ? te("currency") : o.currency;
  const [calling, setCalling] = useState<"" | "audio" | "video">("");
  const [callErr, setCallErr] = useState("");
  const refusedFor = useRefused();
  const counterpart = view === "client" ? o.lawyerName : o.clientName;
  const counterpartId = view === "client" ? o.lawyerUserId : o.clientUserId;
  const phoneShow = clientPhoneShow(o);
  const chatHref = marketChatHref(o);
  const contact = view === "client" && o.canStartChat;
  const speed = speedText(o);
  const item = o.id ? aiId(`${aiBaseOf(view)}.item`, o.id) : undefined;
  const sub = (s: string) => (item ? `${item}.${s}` : undefined);

  async function call(kind: "audio" | "video") {
    if (calling || !o.roomId) return;
    setCalling(kind);
    setCallErr("");
    try {
      const c = await startCall(o.roomId, kind, o.serviceTitle || o.workId || "Tezkor Himoya", counterpartId ? { participantUserIds: [counterpartId] } : undefined);
      router.push(`/portal/chat/${encodeURIComponent(o.roomId)}?join=${encodeURIComponent(c.id)}`);
    } catch (e) {
      setCallErr(errDetail(e) || t("callError"));
      setCalling("");
      if (isForbidden(e)) markRefused(o.id, "call");
    }
  }

  const title = o.serviceTitle || o.packageTitle || "—";
  const facts = [
    counterpart ? { k: "who", icon: <IconUser aria-hidden="true" />, text: counterpart } : null,
    view === "seller" && phoneShow === "show" ? { k: "tel", icon: <IconPhone aria-hidden="true" />, text: <a href={telHref(o.clientPhone)}>{o.clientPhone}</a> } : null,
    view === "client" && o.lawyerPhone && lawyerPhoneShow(o) === "show" ? { k: "tel", icon: <IconPhone aria-hidden="true" />, text: <a href={telHref(o.lawyerPhone)}>{o.lawyerPhone}</a> } : null,
    o.preferredChannel ? { k: "ch", icon: <IconChat aria-hidden="true" />, text: tch.has(o.preferredChannel) ? tch(o.preferredChannel) : o.preferredChannel } : null,
    speed || o.preferredTime ? { k: "speed", icon: <IconClock aria-hidden="true" />, text: speed || o.preferredTime } : null,
    o.createdAt ? { k: "at", icon: null, text: shortDateTime(o.createdAt, locale) } : null,
  ].filter(Boolean) as { k: string; icon: React.ReactNode; text: React.ReactNode }[];

  return (
    <article
      className="mko-card"
      data-stage={stage}
      data-ai-target={o.id ? `orders.item.${o.id}` : undefined}
      data-ai-id={item}
      data-ai-type="card"
      data-ai-entity-type="marketplace_order"
      data-ai-entity-id={o.id || undefined}
      data-ai-label={[o.serviceTitle, stageLabel].filter(Boolean).join(" · ")}
      data-ai-private
    >
      <div className="mko-card__head">
        <div className="mko-card__chips">
          {o.workId ? <span className="mko-wid">{o.workId}</span> : null}
          <span className="mko-stage" data-stage={stage}>
            <i aria-hidden="true" />
            {stageLabel}
          </span>
          {isReworkOrder(o) ? (
            <span className="mko-chip" data-tone="warn">
              <IconRefresh aria-hidden="true" />
              {t("rework")}
            </span>
          ) : null}
          {o.workPaused ? (
            <span className="mko-chip" data-tone="warn">
              <IconPause aria-hidden="true" />
              {t("paused")}
            </span>
          ) : null}
          {phase === "review" ? (
            <span className="mko-chip" data-tone="warn">
              <IconPause aria-hidden="true" />
              {tod("review")}
            </span>
          ) : null}
          {phase === "in_progress" && o.expectedCompletedAt ? (
            <span className="mko-chip">
              <IconClock aria-hidden="true" />
              {tod("due", { date: shortDateTime(o.expectedCompletedAt, locale) })}
            </span>
          ) : null}
          {dealOpen && dealAmount > 0 ? (
            <span className="mko-chip" data-tone="deal">
              <IconCoins aria-hidden="true" />
              {tod("negotiation", { amount: `${fmtUzs(dealAmount)} ${currency}` })}
            </span>
          ) : null}
        </div>
        <b className="mko-price sx-num">
          {o.price ? fmtUzs(o.price) : "—"} <small>{currency}</small>
        </b>
      </div>

      <div className="mko-card__body">
      <h3 className="mko-card__title">
        {o.id ? (
          <Link href={orderDetailHref(listHref, o.id)} className="mko-card__link">
            {title}
          </Link>
        ) : (
          title
        )}
      </h3>
      {o.packageTitle || o.packageTier ? (
        <span className="mko-pkg">
          <IconPackage aria-hidden="true" />
          {[o.packageTitle, o.packageTier && tpk.has(`tiers.${o.packageTier}`) ? tpk(`tiers.${o.packageTier}`) : o.packageTier].filter(Boolean).join(" · ")}
        </span>
      ) : null}
      <OptionLines options={o.selectedOptions} title={t("optionsTitle")} />

      {facts.length ? (
        <ul className="mko-facts">
          {facts.map((f) => (
            <li key={f.k}>
              {f.icon}
              <span>{f.text}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {o.note ? <p className="mko-note">{o.note}</p> : null}

      {stage === "pending" && view === "client" && !awaiting ? <p className="mko-hint">{t("waitNote")}</p> : null}

      <SupplementalPanel o={o} view={view} />
      {stage === "completed" ? <ResultBlock o={o} /> : null}
      {stage === "completed" && view === "client" ? <RatingPanel o={o} onRated={onRated} /> : null}

      {callErr ? <Notice ok={false} msg={callErr} /> : null}
      </div>

      <div className="mko-card__acts">
        {contact ? (
          <ContactAdvocate tone="site" size="sm" chatHref={chatHref} roomId={o.roomId} callTitle={o.serviceTitle || o.workId || "Tezkor Himoya"} counterpartId={counterpartId} calls={stage === "cancelled" || stage === "completed" ? "closed" : refusedFor(o.id, "call") ? "unavailable" : callStateOf(o)} callTypes={o.callTypes} aiId={sub("contact") ?? "marketplace.orders.item.contact"} chatAiId={sub("chat")} />
        ) : o.canStartChat ? (
          <Link href={chatHref} className="btn btn--pri btn--sm" data-ai-id={sub("chat")} data-ai-label={t("openChat")}>
            <IconChat />
            {t("openChat")}
          </Link>
        ) : null}
        {!contact && o.canCreateCall && o.callsAllowed && stage !== "cancelled" && stage !== "completed" && !refusedFor(o.id, "call") ? (
          <span className="mk-callgrp" role="group" aria-label={t("call")} data-ai-id={sub("call")} data-ai-type="call_button" data-ai-label={t("call")}>
            {o.callTypes.includes("audio") ? (
              <button type="button" className="btn btn--line btn--sm" disabled={!!calling} onClick={() => void call("audio")}>
                <IconPhone />
                {calling === "audio" ? t("calling") : t("audio")}
              </button>
            ) : null}
            {o.callTypes.includes("video") ? (
              <button type="button" className="btn btn--line btn--sm" disabled={!!calling} onClick={() => void call("video")}>
                <IconVideo />
                {calling === "video" ? t("calling") : t("video")}
              </button>
            ) : null}
          </span>
        ) : null}
        {view === "seller" && stage === "active" && !o.workPaused && (o.serviceId || o.packageId) && !refusedFor(o.id, "supplemental") ? (
          <button type="button" className="btn btn--line btn--sm" onClick={onSupplemental} data-ai-id={sub("supplemental")} data-ai-label={t("supplemental")}>
            <IconCoins />
            {t("supplemental")}
          </button>
        ) : null}
        {view === "seller" && o.canComplete && stage === "active" && !(phase === "paid" && o.canStart) && !refusedFor(o.id, "complete") ? (
          <button type="button" className="btn btn--grad btn--sm" disabled={o.workPaused} title={o.workPaused ? t("pausedHint") : undefined} onClick={onComplete} data-ai-id={sub("complete")} data-ai-label={t("complete")}>
            <IconCheck />
            {t("complete")}
          </button>
        ) : null}
        {view === "client" && o.canCancel && stage === "pending" && !refusedFor(o.id, "cancel") ? (
          <button type="button" className="btn btn--line btn--sm mk-danger" onClick={onCancel} data-ai-id={sub("cancel")} data-ai-label={t("cancel")}>
            <IconClose />
            {t("cancel")}
          </button>
        ) : null}
        {o.id ? (
          <Link href={orderDetailHref(listHref, o.id)} className="mko-more" aria-label={o.serviceTitle || o.packageTitle || o.workId ? tod("detailNamed", { service: o.serviceTitle || o.packageTitle || o.workId }) : undefined} data-ai-id={sub("detail")} data-ai-label={tod("detail")}>
            {tod("detail")}
            <IconArrowRight aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </article>
  );
}

// A request assigned to this seller and not answered yet: the time left,
// what the client wants, and accept or decline right here.
function NewRequest({ o, listHref, onDone }: { o: MarketOrder; listHref: string; onDone: () => void }) {
  const t = useTranslations("marketplace.orders");
  const tch = useTranslations("marketplace.purchase.channels");
  const te = useTranslations("enums");
  const speedText = useContactSpeedText();
  const left = useCountdown(o.assignment?.deadlineAt ?? "", onDone);
  const speed = speedText(o);
  return (
    <article className="mko-req" data-over={left === 0 || undefined} data-ai-id={aiId("advocate.marketplace-orders.new", o.id)} data-ai-type="card" data-ai-private>
      <div className="mko-req__top">
        {o.workId ? <span className="mko-wid">{o.workId}</span> : null}
        {left !== null ? (
          <span className="mko-req__clock sx-num" role="timer">
            <IconClock aria-hidden="true" />
            {left > 0 ? clockOf(left) : t("newOver")}
          </span>
        ) : null}
      </div>
      <Link href={orderDetailHref(listHref, o.id)} className="mko-req__title">
        {o.serviceTitle || o.packageTitle || "—"}
      </Link>
      <p className="mko-req__meta">
        {[o.clientName, o.preferredChannel ? (tch.has(o.preferredChannel) ? tch(o.preferredChannel) : o.preferredChannel) : "", speed].filter(Boolean).join(" · ")}
      </p>
      {o.note ? <p className="mko-note">{o.note}</p> : null}
      <div className="mko-req__foot">
        <b className="mko-price sx-num">
          {o.price ? fmtUzs(o.price) : "—"} <small>{!o.currency || o.currency === "UZS" ? te("currency") : o.currency}</small>
        </b>
        {left !== 0 ? <SellerOrderActions orderId={o.id} aiBase={aiId("advocate.marketplace-orders.new", o.id)} onDone={() => onDone()} /> : null}
      </div>
    </article>
  );
}

function ActionDialog({
  aiId: modalAiId,
  order,
  title,
  lead,
  label,
  placeholder,
  confirm,
  busyLabel,
  errLabel,
  keep,
  danger,
  onClose,
  refused,
  run,
}: {
  aiId: string;
  order: MarketOrder | null;
  title: string;
  lead: string;
  label: string;
  placeholder: string;
  confirm: string;
  busyLabel: string;
  errLabel: string;
  keep: string;
  danger?: boolean;
  onClose: () => void;
  // The action was refused for this order: the confirm button is not offered.
  refused?: (o: MarketOrder) => boolean;
  run: (o: MarketOrder, text: string) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const once = useSameTickGuard();
  const [err, setErr] = useState("");
  const key = order?.id ?? "";
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setText("");
    setErr("");
  }
  if (!order) return <Modal open={false} onClose={onClose} title="">{null}</Modal>;
  const target = order;

  async function go() {
    if (busy || !once()) return;
    setBusy(true);
    setErr("");
    try {
      await run(target, text);
      onClose();
    } catch (e) {
      setErr(errDetail(e) || errLabel);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={title}>
      <div className="mk-act olx-act" data-ai-id={modalAiId} data-ai-type="modal" data-ai-label={title} data-ai-private>
        {/* the order it is about: its name, and the work id as grey meta */}
        <div className="mk-act__head">
          <b>{target.serviceTitle}</b>
          {target.workId ? <span className="wid">{target.workId}</span> : null}
        </div>
        <p>{lead}</p>
        <label className="mk-in">
          <span>{label}</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} rows={3} maxLength={500} />
        </label>
        {err ? <Notice ok={false} msg={err} /> : null}
        {/* the dialog's foot: the way back first, the action on the right */}
        <div className="mk-buy__acts olx-act__foot">
          <button type="button" className="btn btn--line" disabled={busy} onClick={onClose}>
            {keep}
          </button>
          {refused?.(target) ? null : (
            <button type="button" className={`btn ${danger ? "btn--line mk-danger olx-danger" : "btn--grad"}`} disabled={busy} onClick={() => void go()}>
              {busy ? busyLabel : confirm}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
