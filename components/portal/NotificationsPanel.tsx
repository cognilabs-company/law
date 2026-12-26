"use client";

import "@/components/chat/messenger/comms1920.css";
import { can } from "@/lib/permissions";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { hasAdminAccess, isCallCenterUser, useAuth } from "@/lib/auth";
import { shortDateTime } from "@/lib/date";
import { markNotificationRead, markAllNotificationsRead, type NotificationDelivery } from "@/lib/services/backend";
import { readAllInternalNotifications, readInternalNotification } from "@/lib/services/hrmOps";
import { listNotificationsRich, getNotificationCategoryCounts, richNotificationOf, NOTIF_PAGE, type RichNotification, type NotifCategoryCounts } from "@/lib/services/notify";
import { subscribeUserEvents } from "@/lib/userSocket";
import { setUnreadCount } from "@/lib/unread";
import { NOTIF_CATEGORIES, templateVars, notifLink, type NotifTab, type NotifCategory } from "@/lib/notifications";
import { serverTexts } from "@/lib/notifTexts";
import { useOrderStatusLabel } from "@/lib/orderStatus";
import { humanizeSlug } from "@/lib/lawyers";
import { useAiField, useAiSelection } from "@/lib/ai/registry";
import { aiId, aiSeg } from "@/lib/ai/ids";
import { useAiReveal } from "@/lib/guide/targets";
import { useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters } from "@/lib/agent/selection";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import { notify } from "@/lib/toast";
import { Skeleton, EmptyState, ErrorState } from "./DataState";
import { IconArrowRight, IconBell, IconCard, IconCheckDouble, IconLayers, IconRefresh, IconSearch } from "@/components/icons";
import ClickPayDialog, { ClickMark } from "@/components/payments/ClickPay";
import { notifPaymentOf, type ClickPayment } from "@/lib/services/clickCheckout";
import { goToPaymentPage } from "@/lib/services/paymentProviders";

// Fired whenever notifications are read so the header bell can refresh its
// unread count without a full reload.
export const NOTIF_READ_EVENT = "lexgo:notif-read";
function announceRead() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTIF_READ_EVENT));
}

// End users only see delivery on external channels they can check. SMS is a
// critical-event fallback that may never be sent, and in-app is what they are
// reading, so neither is shown.
const INBOX_CHANNELS = ["push", "telegram", "email"];
// Channels listed under a folded event ("via Push, Telegram").
const VIA_CHANNELS = ["push", "telegram", "email", "sms", "secure_chat", "meeting_invite"];

const ITEM_AI = "advocate.notifications.item";

type ReadFilter = "all" | "unread" | "read";
const READ_FILTERS: ReadFilter[] = ["all", "unread", "read"];

const aiNorm = (v: string) => v.toLowerCase().replace(/[ʻʼ'‘’`]/g, "").replace(/\s*\(.*\)$/, "").replace(/\s+/g, " ").trim();

function aiPick(opts: { value: string; label: string }[], raw: string): string | null {
  const w = aiNorm(raw);
  if (!w) return opts[0]?.value ?? null;
  const hit = opts.find((o) => aiNorm(o.value) === w) ?? opts.find((o) => aiNorm(o.label) === w) ?? opts.find((o) => w.length > 2 && aiNorm(o.label).includes(w));
  return hit ? hit.value : null;
}

// Each category's picture: the dashboard's line drawings (public/img/xizmatlar),
// shown in a white circle at the start of the row as Tezkor Advokat's
// request rows do.
const CAT_ART: Record<NotifCategory, string> = {
  orders: "xizmatlar",
  payments: "Xavfsiz_karta",
  chat: "Chat_konsultatsiya",
  documents: "Huquqiy_hujjatlar",
  system: "Kafolat",
  marketing: "Sovga",
};
const artOf = (c: NotifCategory): CSSProperties => ({ "--art": `url(/img/xizmatlar/${CAT_ART[c] ?? "xizmatlar"}.webp)` }) as CSSProperties;

// Delivery chips ("Telegram · Waiting for delivery"); queued/not configured
// read as waiting, unknown statuses stay neutral. `channels` limits which
// channels are shown; entries without a status are skipped.
export function DeliveryChips({ items, channels }: { items: NotificationDelivery[]; channels?: string[] }) {
  const t = useTranslations("portal.notifications");
  const shown = items.filter((x) => x.status && (!channels || channels.includes(x.channel)));
  if (!shown.length) return null;
  const chLabel = (c: string) => (t.has(`channel.${c}`) ? t(`channel.${c}`) : humanizeSlug(c));
  const stLabel = (x: NotificationDelivery) =>
    x.tone === "unknown" ? humanizeSlug(x.status) || t("delivery.unknown") : t(`delivery.${x.tone}`);
  return (
    <span className="ntchs" aria-label={t("deliveryLabel")}>
      {shown.map((x) => (
        <span key={x.channel} className={`ntch ntch--${x.tone}`}>
          {chLabel(x.channel)} · {stLabel(x)}
        </span>
      ))}
    </span>
  );
}

// A template whose {order} came back empty leaves a hole behind it — a
// double space, or the "()" the two order templates wrap it in. That happens
// whenever a notification predates the work-id migration
// (LEXGO_PUBLIC_WORK_IDS_FRONTEND.md), and the MD forbids filling the hole
// with a slice of the UUID, so the sentence is closed up instead.
function tidy(s: string): string {
  return s
    .replace(/\(\s*\)/g, "")
    .replace(/«\s*»/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,:;!?])/g, "$1")
    .trim();
}

// Title/body shown for a row: the client-side template for the event when
// one exists (portal.notifications.events.<event>), else the backend text.
export function useNotifText() {
  const t = useTranslations("portal.notifications");
  const statusLabel = useOrderStatusLabel();
  return useCallback(
    (n: RichNotification): { title: string; body: string } => {
      const ev = n.event;
      const fixed = serverTexts(ev, n.title, n.body);
      if (fixed.title || fixed.body) {
        return {
          title: fixed.title ? t(`server.${fixed.title.key}`, fixed.title.vars) : n.title,
          body: fixed.body ? t(`server.${fixed.body.key}`, fixed.body.vars) : n.body,
        };
      }
      if (!ev || !(t.has(`events.${ev}.title`) || t.has(`events.${ev}.body`))) return { title: n.title, body: n.body };
      const vars = templateVars(n.data, n.title, n.body);
      vars.status = vars.status ? statusLabel(vars.status) : "—";
      vars.paymentStatus = vars.paymentStatus
        ? t.has(`paymentStatus.${vars.paymentStatus}`) ? t(`paymentStatus.${vars.paymentStatus}`) : humanizeSlug(vars.paymentStatus)
        : "—";
      if (ev === "secure_chat_message" && n.data.is_blocked === true) vars.body = t("events.secure_chat_message.blocked");
      return {
        title: t.has(`events.${ev}.title`) ? tidy(t(`events.${ev}.title`, vars)) : n.title,
        body: t.has(`events.${ev}.body`) ? tidy(t(`events.${ev}.body`, vars)) : n.body,
      };
    },
    [t, statusLabel],
  );
}

// `internal`: the HRM workspace's inbox, whose reads go through the
// internal routes (2026-10-14 contract §12).
export default function NotificationsPanel({ internal = false }: { internal?: boolean } = {}) {
  const readOneCall = internal ? readInternalNotification : markNotificationRead;
  const readAllCall = internal ? readAllInternalNotifications : markAllNotificationsRead;
  const t = useTranslations("portal.notifications");
  const tl = useTranslations("lxComms");
  const locale = useLocale();
  const { session } = useAuth();
  const role = session?.role ?? "";
  // Click §8: a payment the operator opened (SOS) is paid from its notice.
  const tcp = useTranslations("clickPay");
  const [payN, setPayN] = useState<{ payment: ClickPayment; title: string; at: number } | null>(null);
  const staff = hasAdminAccess(session);
  const callCenter = isCallCenterUser(session);
  const textOf = useNotifText();
  const fmt = (s: string) => shortDateTime(s, locale);
  const [items, setItems] = useState<RichNotification[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<NotifTab>("all");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<ReadFilter>("all");
  // Per-category unread counts for the tab badges (GET /notifications/categories,
  // 2026-09-19 backend) — kept separate from `items` since it's a global
  // aggregate, not scoped to the current tab/read filter.
  const [catCounts, setCatCounts] = useState<NotifCategoryCounts | null>(null);
  const loadCounts = useCallback(() => {
    getNotificationCategoryCounts().then(setCatCounts).catch(() => {});
  }, []);

  // Server-side filtering (2026-09-19 backend): category and unread_only are
  // real query params now, so the tab/read-filter switch refetches instead of
  // filtering an already-fetched full list. Back to "loading" as soon as the
  // filter changes (during render, not in the effect below, so there is no
  // extra cascading render — same pattern as lib/useResource.ts).
  const filterKey = `${tab}|${filter}`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  // One page at a time (limit/offset, default 20) — the unbounded call used to
  // pull ~500KB for a busy account. `more` is false once a short page lands.
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey);
    setStatus("loading");
    setMore(false);
  }
  useEffect(() => {
    let alive = true;
    listNotificationsRich({ category: tab === "all" ? undefined : tab, unreadOnly: filter === "unread", limit: NOTIF_PAGE, offset: 0 })
      .then((d) => alive && (setItems(d), setMore(d.length >= NOTIF_PAGE), setStatus("ready")))
      .catch(() => alive && setStatus("error"));
    return () => { alive = false; };
  }, [tab, filter]);

  // Realtime. A new notification is pushed onto the top of the list instead of
  // the page re-fetching itself, and read/read-all echoes (which may come from
  // another tab or device) flip the rows here too.
  useEffect(() => {
    return subscribeUserEvents((e) => {
      const d = e as Record<string, unknown>;
      if (e.event === "notification.created") {
        const n = Number(d.unread_count);
        if (Number.isFinite(n)) setUnreadCount(n);
        const row = richNotificationOf(d.notification ?? d);
        if (!row) return;
        // The open view may be narrowed to one category or to unread only;
        // an arrival that does not belong in it stays out of the list.
        if (tab !== "all" && row.category !== tab) return;
        if (filter === "read") return;
        setItems((cur) => (cur.some((x) => x.id === row.id) ? cur : [row, ...cur]));
        setStatus("ready");
        loadCounts();
        return;
      }
      if (e.event === "notification.read") {
        const id = String(d.notification_id ?? "");
        if (id) setItems((cur) => cur.map((x) => (x.id === id || x.ids.includes(id) ? { ...x, read: true } : x)));
        loadCounts();
        return;
      }
      if (e.event === "notifications.read_all") {
        setItems((cur) => cur.map((x) => ({ ...x, read: true })));
        loadCounts();
      }
    });
  }, [tab, filter, loadCounts]);

  async function loadMore() {
    if (loadingMore || !more) return;
    setLoadingMore(true);
    try {
      const next = await listNotificationsRich({
        category: tab === "all" ? undefined : tab,
        unreadOnly: filter === "unread",
        limit: NOTIF_PAGE,
        offset: items.length,
      });
      setItems((cur) => {
        const seen = new Set(cur.map((x) => x.id));
        return [...cur, ...next.filter((x) => !seen.has(x.id))];
      });
      setMore(next.length >= NOTIF_PAGE);
    } catch {
      setMore(false);
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(loadCounts, [loadCounts]);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const d = await listNotificationsRich({ category: tab === "all" ? undefined : tab, unreadOnly: filter === "unread", limit: NOTIF_PAGE, offset: 0 });
      setItems(d);
      setMore(d.length >= NOTIF_PAGE);
      setStatus("ready");
      notify.dismiss("notif-refresh");
      loadCounts();
    } catch (e) {
      if (!items.length) setStatus("error");
      else notify.error(t("loadError"), { id: "notif-refresh", error: e });
    } finally {
      setRefreshing(false);
    }
  }

  // Rows with their display text, so search and rendering agree.
  const rows = useMemo(() => items.map((n) => ({ n, ...textOf(n) })), [items, textOf]);
  // Tab badges come from the server aggregate, not the currently-fetched
  // (already tab/read-filtered) `items` — it always reflects every category.
  const unreadBy: Record<NotifTab, number> = {
    all: catCounts ? Object.values(catCounts).reduce((a, b) => a + b, 0) : 0,
    orders: catCounts?.orders ?? 0,
    payments: catCounts?.payments ?? 0,
    chat: catCounts?.chat ?? 0,
    documents: catCounts?.documents ?? 0,
    system: catCounts?.system ?? 0,
    marketing: catCounts?.marketing ?? 0,
  };
  const needle = q.trim().toLowerCase();
  // Category and unread_only are already applied server-side; only the free-text
  // search and the "read only" filter (no server param for that) run here.
  const shown = rows.filter(({ n, title, body }) => {
    if (filter === "read" && !n.read) return false;
    if (!needle) return true;
    return [title, body, n.title, n.body, n.event].some((s) => s.toLowerCase().includes(needle));
  });
  const shownUnread = shown.filter(({ n }) => !n.read);
  const narrowed = tab !== "all" || !!needle || filter !== "all";

  // Read actions update the list in place — no refetch, so the page doesn't
  // flash/scroll — and notify the bell to refresh its badge.
  async function readOne(n: RichNotification) {
    if (n.read) return;
    setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    announceRead();
    try {
      // A folded event marks every per-channel row it stands for.
      await Promise.all((n.ids.length ? n.ids : [n.id]).map((id) => readOneCall(id)));
    } catch {
      /* ignore — optimistic */
    } finally {
      loadCounts();
    }
  }
  async function readAll() {
    if (!shownUnread.length) return;
    const ids = new Set(shownUnread.map(({ n }) => n.id));
    setItems((list) => list.map((x) => (ids.has(x.id) ? { ...x, read: true } : x)));
    announceRead();
    try {
      // Only "every notification" maps to the read-all endpoint; a narrowed
      // view marks just the rows it shows.
      if (!narrowed || (tab === "all" && !needle && filter === "unread")) await readAllCall();
      else await Promise.all(shownUnread.flatMap(({ n }) => (n.ids.length ? n.ids : [n.id])).map((id) => readOneCall(id)));
    } catch {
      /* ignore — optimistic */
    } finally {
      loadCounts();
    }
  }

  const chLabel = (c: string) => (t.has(`channel.${c}`) ? t(`channel.${c}`) : humanizeSlug(c));
  const catLabel = (c: NotifCategory) => t(`tabs.${c}`);
  const filterOpts = READ_FILTERS.map((v) => ({ value: v, label: t(`filter.${v}`) }));
  const catOpts = NOTIF_CATEGORIES.map((c) => ({ value: c, label: unreadBy[c] ? t("catNew", { label: t(`tabs.${c}`), n: unreadBy[c] }) : t(`tabs.${c}`) }));
  const filterFields: FilterField[] = [
    {
      key: "category",
      label: t("fCategory"),
      icon: IconLayers,
      value: tab,
      onChange: (v) => setTab(v as NotifTab),
      options: catOpts,
      empty: "all",
      chip: t(`tabs.${tab}`),
      aiId: "notifications.filters.category",
    },
    {
      key: "read",
      label: t("fRead"),
      icon: IconCheckDouble,
      value: filter,
      onChange: (v) => setFilter(v as ReadFilter),
      options: filterOpts,
      empty: "all",
      aiId: "notifications.filters.read",
    },
  ];
  useAiField("notifications.search.input", { get: () => q, set: setQ });
  useAiField("notifications.filters.category", {
    get: () => tab,
    set: (v) => {
      const next = aiPick(catOpts, v);
      if (next !== null) setTab(next as NotifTab);
    },
  });
  useAiField("notifications.filters.read", {
    get: () => filter,
    set: (v) => {
      const next = aiPick(filterOpts, v);
      if (next !== null) setFilter(next as ReadFilter);
    },
  });
  useAiSelection("notifications_category", tab === "all" ? "" : tab);
  useAiSelection("notifications_read", filter === "all" ? "" : filter);

  // The agent wants a notification (?focus= or a highlight) the open view
  // hides: back to every notification. A fresh page already shows them all.
  const showAll = (id: string) => {
    if (shown.some(({ n }) => aiSeg(n.id) === aiSeg(id))) return;
    if (tab !== "all") setTab("all");
    if (filter !== "all") setFilter("all");
    if (q) setQ("");
  };
  useAgentQuery(["focus"], (sp) => showAll(sp.get("focus") ?? ""));
  useAiReveal(/^advocate\.notifications\.item\./, (id) => showAll(id.slice(ITEM_AI.length + 1)));
  useAgentFilters({ category: tab === "all" ? "" : tab, read: filter === "all" ? "" : filter, q: q.trim() });

  // The page's title is the shell header's ("Bildirishnomalar"): the card
  // opens with what is new and the actions, as the dashboard's sections do.
  return (
    <div className="ppanel ntl">
      <ClickPayDialog open={!!payN} payment={payN?.payment ?? null} title={payN?.title} urlIssuedAt={payN?.at} aiId="notifications.click" onClose={() => setPayN(null)} />
      <div className="ppanel__h ntl__h">
        <p className="lx-sub ntl__sum" role="status">
          {unreadBy.all ? <><i className="ntl__dot" aria-hidden />{t("unreadN", { n: unreadBy.all })}</> : catCounts ? tl("notifAllRead") : null}
        </p>
        <span className="ahdr ntl__acts">
          <button className="cx-iconbtn ntl__refresh" type="button" onClick={refresh} disabled={refreshing} aria-label={t("refresh")} title={t("refresh")}>
            <IconRefresh className={refreshing ? "mx-spin" : undefined} />
          </button>
          {shownUnread.length ? (
            <button className="btn btn--soft btn--pill btn--sm ntl__all" type="button" onClick={readAll} data-ai-target="button:notifications-read-all">
              <IconCheckDouble />
              {narrowed ? t("markShown") : t("markAll")}
            </button>
          ) : null}
        </span>
      </div>

      <FilterBar
        className="ppfilters"
        fields={filterFields}
        search={{
          value: q,
          onChange: setQ,
          placeholder: t("searchPh"),
          aiId: "notifications.search.input",
          aiTarget: "notifications:search",
          aiLabel: t("searchPh"),
        }}
        count={status === "ready" && !more ? shown.length : undefined}
        aiId="notifications.filters"
        aiTarget="notifications:filters"
      />

      {status === "loading" ? (
        <Skeleton rows={4} />
      ) : status === "error" ? (
        <ErrorState title={t("loadError")} onRetry={refresh} />
      ) : !items.length ? (
        // An account with nothing yet is told so — no made-up rows standing
        // in for real ones. A view narrowed to unread says that instead.
        <EmptyState icon={<IconBell />} title={filter === "unread" && tab === "all" && !needle ? tl("notifUnreadNone") : t("empty")} text={t("emptyText")} />
      ) : !shown.length ? (
        <EmptyState icon={<IconSearch />} title={t("noMatch")} text={t("noMatchText")} />
      ) : (
        <div className="ntlist" data-ai-target="notifications:list">
          {shown.map(({ n, title, body }) => {
            const link = notifLink(n.event, n.category, n.data, role, staff, callCenter, (code) => can(session, code));
            const pay = role === "client" ? notifPaymentOf(n.data) : null;
            const via = n.channels.filter((c) => VIA_CHANNELS.includes(c)).map(chLabel);
            return (
              <div key={n.id} className={`ntrow${n.read ? "" : " ntrow--unread"}${link ? " ntrow--go" : ""}`} data-ai-id={n.id ? aiId(ITEM_AI, n.id) : undefined}>
                <button
                  type="button"
                  className={`ntitem${n.read ? "" : " ntitem--unread"}`}
                  onClick={() => readOne(n)}
                >
                  <span className="ntitem__art" style={artOf(n.category)} aria-hidden />
                  <div className="ntitem__m">
                    <div className="ntitem__top">
                      <span className="ntitem__dot" aria-hidden />
                      <b>{title}</b>
                      <i className={`atag ntitem__cat ntitem__cat--${n.category} cx-tag`}>{catLabel(n.category)}</i>
                    </div>
                    {body ? <span>{body}</span> : null}
                    <DeliveryChips items={n.deliveries} channels={INBOX_CHANNELS} />
                    <em>
                      {fmt(n.createdAt)}
                      {via.length ? ` · ${t("viaChannels", { list: via.join(", ") })}` : ""}
                    </em>
                  </div>
                </button>
                {pay ? (
                  <button
                    type="button"
                    className="cx-link ntitem__go ntitem__pay"
                    onClick={() => {
                      void readOne(n);
                      // ATMOS opens its own page; Click keeps its dialog.
                      if (pay.provider === "atmos") goToPaymentPage(pay.url, pay.id, pay.amount);
                      else setPayN({ payment: pay, title, at: Date.parse(n.createdAt) || 0 });
                    }}
                    data-ai-id={`notifications.pay.${n.id}`}
                  >
                    {pay.provider === "atmos" ? <IconCard className="ckp-opt-mark" aria-hidden="true" /> : <ClickMark className="ckp-opt-mark" />}
                    {tcp("pay")}
                  </button>
                ) : link ? (
                  <Link href={link} className="cx-link ntitem__go" onClick={() => readOne(n)}>
                    {n.event === "meeting_in_progress" ? t("join") : t("open")}
                    <IconArrowRight aria-hidden />
                  </Link>
                ) : null}
              </div>
            );
          })}
          {more ? (
            <button type="button" className="btn btn--line btn--full ntmore" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? t("loadingMore") : t("loadMore")}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
