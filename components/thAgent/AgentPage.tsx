"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { listOrders, type BackendOrder } from "@/lib/services/backend";
import Select from "@/components/Select";
import Tabs, { tabDomId } from "@/components/ui/Tabs";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/portal/DataState";
import { IconBriefcase, IconCheck, IconLock, IconSparkle } from "@/components/icons";
import { useData, root, type Profile } from "./model";
import { Wait } from "./bits";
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

// The professional's TH AI Agent (contract 2026-12-21): one order picker and
// seven tabs in the cabinet's dashboard language. Changing the order or the
// tab asks first when something typed would be lost.
const TABS = ["chat", "case", "memory", "approvals", "schedule", "settings", "tasks"] as const;
type Tab = (typeof TABS)[number];

const UNSAVED = ".tha-work [data-unsaved='true']";

export default function AgentPage() {
  const { ready, session } = useAuth();
  const t = useTranslations("thAgent");
  if (!ready) return <Wait reload={() => undefined} />;
  if (!session?.token || !["advocate", "lawyer"].includes(session.role)) {
    return <EmptyState icon={<IconLock />} title={t("gate.roleTitle")} text={t("gate.roleText")} />;
  }
  return <Workspace key={session.id + session.role} token={session.token} role={session.role} />;
}

function Workspace({ token, role }: { token: string; role: string }) {
  const t = useTranslations("thAgent");
  const q = useData<Profile>(root + "/profile");
  const [orders, setOrders] = useState<BackendOrder[]>();
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [order, setOrder] = useState("");
  const [tab, setTab] = useState<Tab>("chat");
  const inbox = useInbox();

  useEffect(() => {
    let alive = true;
    listOrders()
      .then((rows) => {
        if (!alive) return;
        setOrders(rows);
        // A notification opens ?order=…&tab=…: the order is selected only
        // when it is among this professional's own orders. Never a decision.
        const sp = new URLSearchParams(window.location.search);
        const want = sp.get("order") || "";
        const wantTab = sp.get("tab") || "";
        if (want && rows.some((o) => o.id === want)) setOrder(want);
        if ((TABS as readonly string[]).includes(wantTab)) setTab(wantTab as Tab);
      })
      .catch(() => alive && setOrdersFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  async function openFromInbox(id: string, next: "case" | "approvals") {
    if ((id === order && next === tab) || !(await leave())) return;
    setOrder(id);
    setTab(next);
  }

  async function leave(): Promise<boolean> {
    if (!document.querySelector(UNSAVED)) return true;
    return confirmDialog({ title: t("leave.title"), text: t("leave.text"), confirmLabel: t("leave.ok"), cancelLabel: t("leave.stay"), tone: "danger" });
  }

  // 403/404 on the profile: the pilot gate. Ordinary order features stay
  // where they are; only the agent is closed.
  if (q.status === 403 || q.status === 404) {
    return <EmptyState icon={<IconLock />} title={t("gate.pilotTitle")} text={t("gate.pilotText")} />;
  }
  if (!q.data) return <Wait {...q} />;
  const p = q.data;
  const picked = orders?.find((o) => o.id === order);
  const options = [
    { value: "", label: ordersFailed ? t("orders.failed") : t("orders.general") },
    ...(orders ?? []).map((o) => ({ value: o.id, label: `${o.serviceName || o.title || t("orders.untitled")} · ${o.workId || o.id.slice(0, 8)}` })),
  ];

  let panel;
  if (tab === "chat") panel = <Chat key={order} order={order} role={role} token={token} guidance={p.permissions.screen_guidance} voiceApprovals={p.permissions.voice_approvals === true} />;
  else if (tab === "case") panel = order ? <CasePanel key={order} order={order} intake={p.permissions.intake} role={role} label={orderLabel(picked, t("orders.untitled"))} /> : <PickOrder />;
  else if (tab === "memory") panel = <Memory key={order} order={order} />;
  else if (tab === "approvals") panel = <Approvals inbox={inbox} orders={orders} order={order} />;
  else if (tab === "schedule") panel = <SchedulePanel />;
  else if (tab === "settings") panel = <Settings key={p.revision + String(p.telegram_linked)} value={p} reload={q.reload} />;
  else panel = <Tasks key={order} order={order} />;

  return (
    <div className="lxp tha">
      <section className="lx-card tha-bar" aria-label={t("title")}>
        <div className="tha-bar__top">
          <span className="lxs-h__ic"><IconSparkle /></span>
          <div className="tha-bar__t">
            <h2>{t("title")}</h2>
            <small>{p.enabled ? t("status.on") : t("status.off")}</small>
          </div>
          <InboxDrawer inbox={inbox} orders={orders} onOpen={(id, next) => void openFromInbox(id, next)} />
          <div className="tha-orders">
            <span id="tha-order-l" className="tha-orders__l">
              <IconBriefcase aria-hidden="true" />
              {t("orders.label")}
            </span>
            <Select
              labelId="tha-order-l"
              value={order}
              options={options}
              search={options.length > 8}
              onChange={async (v) => {
                if (v !== order && (await leave())) setOrder(v);
              }}
            />
          </div>
        </div>
        <Tabs<Tab>
          items={TABS.map((k) => ({ key: k, label: t(`tabs.${k}`) }))}
          value={tab}
          onChange={async (k) => {
            if (k !== tab && (await leave())) setTab(k);
          }}
          label={t("tabsLabel")}
          idPrefix="tha"
          controls="tha-work"
          className="tha-tabs"
        />
        {picked ? (
          <p className="tha-bar__scope" role="status">
            <IconCheck aria-hidden="true" />
            {t("orders.scope", { title: picked.serviceName || picked.title || picked.workId || picked.id.slice(0, 8) })}
          </p>
        ) : null}
      </section>
      <div id="tha-work" className="tha-work" role="tabpanel" aria-labelledby={tabDomId("tha", tab)}>
        {panel}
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
