"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { listOrders, type BackendOrder } from "@/lib/services/backend";
import Select from "@/components/Select";
import Tabs, { tabDomId } from "@/components/ui/Tabs";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/portal/DataState";
import { IconBriefcase, IconLayers, IconLock, IconRefresh } from "@/components/icons";
import { BriefcaseBusiness, CalendarClock, ListChecks, MessageSquareText, NotebookPen, Settings2, ShieldCheck } from "lucide-react";
import { root, useData, type Profile } from "./model";
import { Wait, type Aim } from "./bits";
import { Planner } from "./Planner";
import { useDesk, type WatchTarget } from "./plan";
import { Chat } from "./Chat";
import { CasePanel } from "./CasePanel";
import { Memory } from "./Memory";
import { Approvals } from "./Approvals";
import { SchedulePanel } from "./Schedule";
import { Settings } from "./Settings";
import { Tasks } from "./Tasks";
import { InboxDrawer, orderLabel, useInbox } from "./Inbox";
import "@/components/portal/dash/seller1920.css";
import "@/components/portal/pdf1920.css";
import "./thAgent.css";
import "./agent1228.css";

// The professional's TH AI Agent (contract 2026-12-21): one order picker and
// seven tabs in the cabinet's dashboard language, with the day and the work
// alerts above them (contract 2026-12-22). Changing the order or the tab asks
// first when an unsaved note or setting would be lost; chats stay mounted,
// so their drafts and a live microphone are never lost by moving around.
const TABS = ["chat", "case", "memory", "approvals", "schedule", "settings", "tasks"] as const;
type Tab = (typeof TABS)[number];
// These cover every case, whichever one is picked above.
const WIDE: readonly Tab[] = ["approvals", "schedule", "settings"];

const ICONS: Record<Tab, typeof ListChecks> = { chat: MessageSquareText, case: BriefcaseBusiness, memory: NotebookPen, approvals: ShieldCheck, schedule: CalendarClock, settings: Settings2, tasks: ListChecks };

const UNSAVED = ".tha-work [data-unsaved='true']";

export default function AgentPage() {
  const { ready, session } = useAuth();
  const t = useTranslations("thAgent");
  if (!ready) return <div className="tha"><Wait reload={() => undefined} /></div>;
  if (!session?.token || !["advocate", "lawyer"].includes(session.role)) {
    return <EmptyState icon={<IconLock />} title={t("gate.roleTitle")} text={t("gate.roleText")} />;
  }
  return <Workspace key={session.id + session.role} token={session.token} role={session.role} />;
}

function Workspace({ token, role }: { token: string; role: string }) {
  const t = useTranslations("thAgent");
  const q = useDesk<Profile>(root + "/profile");
  // Voice is switched on separately; without it there is no microphone.
  const voice = useData<{ callout?: boolean }>(q.data ? "/agent/voice/info" : null);
  const voiceReady = voice.status !== 403 && voice.status !== 404;
  const [orders, setOrders] = useState<BackendOrder[]>();
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [order, setOrder] = useState("");
  const [tab, setTab] = useState<Tab>("chat");
  const [chats, setChats] = useState<string[]>([]);
  const [aim, setAim] = useState<Aim>();
  const work = useRef<HTMLDivElement>(null);
  const params = useSearchParams();
  const link = params.toString();
  const [note, setNote] = useState("");
  const inbox = useInbox();
  if (tab === "chat" && !chats.includes(order)) setChats([...chats, order]);

  const [ordersTry, retryOrders] = useState(0);
  useEffect(() => {
    let alive = true;
    listOrders()
      .then((rows) => {
        if (!alive) return;
        setOrders(rows);
        setOrdersFailed(false);
      })
      .catch(() => alive && setOrdersFailed(true));
    return () => {
      alive = false;
    };
  }, [ordersTry]);
  const loadOrders = useCallback(() => {
    setOrdersFailed(false);
    retryOrders((n) => n + 1);
  }, []);

  // A notification opens ?order=…&tab=…, also while this page is already on
  // screen. The order is selected only when it is among this professional's
  // own orders, unsaved text is asked about first, and the address is cleaned
  // so the same notice works again. Never a decision.
  const loaded = !!orders;
  useEffect(() => {
    const sp = new URLSearchParams(link);
    if (!loaded || (!sp.has("order") && !sp.has("tab"))) return;
    const timer = setTimeout(() => {
      window.history.replaceState(null, "", window.location.pathname);
      void openLink(sp.get("order"), sp.get("tab") || "");
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per address
  }, [link, loaded]);
  async function openLink(want: string | null, wantTab: string) {
    const known = !want || !!orders?.some((o) => o.id === want);
    const next = (TABS as readonly string[]).includes(wantTab) ? (wantTab as Tab) : tab;
    const id = want === null || !known ? order : want;
    if (!(await go(id, next))) return;
    if (known) work.current?.scrollIntoView({ block: "start" });
    else setNote(t("orders.notYours"));
  }

  async function openFromInbox(id: string, next: "case" | "approvals") {
    await go(id, next);
  }

  // One way to move: ask about unsaved text, then switch and drop the row an
  // earlier alert pointed at.
  async function go(id: string, next: Tab, to?: Omit<Aim, "n">): Promise<boolean> {
    if (id !== order || next !== tab) {
      if (!(await leave())) return false;
      setNote("");
      setOrder(id);
      setTab(next);
    }
    setAim((old) => (to ? { ...to, n: (old?.n ?? 0) + 1 } : undefined));
    return true;
  }

  // A click on an alert or a day's row: the task, deadline or case it is
  // about, inside this page. Ids stay in memory, nothing goes to the URL.
  async function openTarget(to: WatchTarget) {
    let moved = false;
    if (to.type === "task") moved = await go(to.order, "tasks", { key: `task:${to.id}` });
    else if (to.type === "deadline") moved = await go(to.order, "case", { key: `deadline:${to.id}`, orElse: "deadlines" });
    else if (to.type === "order") moved = await go(to.order, to.tab);
    if (!moved) return;
    work.current?.scrollIntoView({ block: "start" });
    work.current?.focus({ preventScroll: true });
  }

  async function leave(): Promise<boolean> {
    if (!document.querySelector(UNSAVED)) return true;
    return confirmDialog({ title: t("leave.title"), text: t("leave.text"), confirmLabel: t("leave.ok"), cancelLabel: t("leave.stay"), tone: "danger" });
  }

  // Switched off on the server: no retry, it would answer the same.
  if (q.error === "off") {
    return <div className="tha"><EmptyState icon={<IconLock />} title={t("gate.offTitle")} text={t("gate.offText")} action={{ label: t("gate.toOrders"), href: `/portal/${role}/marketplace-orders` }} /></div>;
  }
  // 403/404 on the profile: the pilot gate. Ordinary order features stay
  // where they are; only the agent is closed.
  if (q.status === 403 || q.status === 404) {
    return <div className="tha"><EmptyState icon={<IconLock />} title={t("gate.pilotTitle")} text={t("gate.pilotText")} action={{ label: t("gate.toOrders"), href: `/portal/${role}/marketplace-orders` }} /></div>;
  }
  if (!q.data) return <div className="tha"><Wait {...q} /></div>;
  const p = q.data;
  const picked = orders?.find((o) => o.id === order);
  const options = [
    { value: "", label: t("orders.general") },
    // The number first: a long name is cut in the list, and two of them must still differ.
    ...(orders ?? []).map((o) => ({ value: o.id, label: `${o.workId || o.id.slice(0, 8)} · ${o.serviceName || o.title || t("orders.untitled")}` })),
  ];

  let panel;
  if (tab === "chat") panel = null;
  else if (tab === "case") panel = order ? <CasePanel key={order} order={order} aim={aim} intake={p.permissions.intake} calls={p.permissions.client_calls !== false} role={role} label={orderLabel(picked, t("orders.untitled"))} /> : <PickOrder />;
  else if (tab === "memory") panel = <Memory key={order} order={order} orders={orders} autoMemory={p.permissions.auto_memory} aim={aim} onSource={(id, note) => void go(id, "memory", { key: `note:${note}` })} />;
  else if (tab === "approvals") panel = <Approvals inbox={inbox} orders={orders} order={order} />;
  else if (tab === "schedule") panel = <SchedulePanel calls={voice.data?.callout === true} />;
  else if (tab === "settings") panel = <Settings value={p} reload={q.reload} />;
  else panel = <Tasks key={order} order={order} aim={aim} />;

  return (
    <div className="lxp tha tha-app">
      <section className="tha-bar" aria-labelledby="tha-title">
        <h2 id="tha-title" className="sr-only">{t("title")}</h2>
        <div className="tha-bar__top">
          <Tabs<Tab>
            items={TABS.map((k) => {
              const Icon = ICONS[k];
              return { key: k, label: t(`tabs.${k}`), icon: <Icon /> };
            })}
            value={tab}
            onChange={(k) => {
              if (k !== tab) void go(order, k);
            }}
            label={t("tabsLabel")}
            idPrefix="tha"
            controls="tha-work"
            className="tha-tabs"
          />
          <div className="tha-bar__r">
            <InboxDrawer inbox={inbox} orders={orders} onOpen={(id, next) => void openFromInbox(id, next)} />
            <div className="tha-orders">
              <span id="tha-order-l" className="sr-only">{t("orders.label")}</span>
              <Select
                labelId="tha-order-l"
                value={order}
                options={options}
                search={options.length > 8}
                onChange={(v) => {
                  if (v !== order) void go(v, tab);
                }}
              />
            </div>
          </div>
        </div>
        {p.enabled ? null : <p className="tha-warn" role="status">{t("status.off")}</p>}
        {ordersFailed ? (
          <div className="tha-warn tha-row" role="alert">
            <span className="tha-row__grow">{t("orders.failed")}</span>
            <button type="button" className="btn btn--line btn--sm" onClick={loadOrders}>
              <IconRefresh aria-hidden="true" />
              {t("retry")}
            </button>
          </div>
        ) : null}
        {note ? <p className="tha-warn" role="alert">{note}</p> : null}
        {picked && WIDE.includes(tab) ? (
          <p className="tha-bar__scope tha-bar__scope--all" role="status">
            <IconLayers aria-hidden="true" />
            {t("orders.scopeAll")}
          </p>
        ) : picked ? (
          <p className="tha-bar__scope sr-only" role="status">{t("orders.scope", { title: picked.serviceName || picked.title || picked.workId || picked.id.slice(0, 8) })}</p>
        ) : null}
      </section>
      <div className="tha-stage">
      <Planner orders={orders} onOpen={(to) => void openTarget(to)} />
      <div id="tha-work" ref={work} tabIndex={-1} className="tha-work" role="tabpanel" aria-labelledby={tabDomId("tha", tab)}>
        {chats.map((id) => (
          <Chat
            key={id || "general"}
            order={id}
            label={id ? orderLabel(orders?.find((o) => o.id === id), t("orders.untitled")) : ""}
            role={role}
            token={token}
            guidance={p.permissions.screen_guidance}
            voice={voiceReady}
            voiceApprovals={voiceReady && p.permissions.voice_approvals === true}
            orders={orders}
            active={tab === "chat" && id === order}
            onReturn={() => void go(id, "chat")}
            onApprovals={() => void go(id, "approvals")}
          />
        ))}
        {panel}
      </div>
      </div>
    </div>
  );
}

function PickOrder() {
  const t = useTranslations("thAgent");
  return (
    <section className="lx-card lxp-main">
      <EmptyState icon={<IconBriefcase />} title={t("case.pickTitle")} text={t("case.pickText")} />
    </section>
  );
}
