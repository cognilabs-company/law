"use client";

import { useMemo, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { useResourceOne } from "@/lib/useResource";
import { listSupportQueue, isActiveTicket, isWaitingTicket, isUrgentPriority, type SupportTicket } from "@/lib/services/support";
import { raMonitoring, type RaMonitoring } from "@/lib/services/remoteAssist";
import { listLegalAid, type ModuleRecord } from "@/lib/services/backend";
import { fmtAgeMin } from "@/lib/date";
import { parseServerTime } from "@/lib/http";
import { Skeleton, EmptyState } from "@/components/portal/DataState";
import { IconBell, IconChat, IconCircleCheck, IconMonitor, IconScale } from "@/components/icons";
import "@/components/admin/adminQueue.css";

// Owner's PDF 2026-11-27 (S10): "Yordam va huquq" at a glance for the
// superadmin — how many are waiting in each queue, which are late, and a way
// into every page. Each block follows its own permission; a block whose API
// refuses or is missing says so instead of showing zeros.

// A waiting chat is late after 15 minutes; an unanswered legal-aid request
// after a day. Both thresholds are named on the page.
const CHAT_LATE_MIN = 15;
const AID_LATE_MIN = 24 * 60;
const AID_OPEN = new Set(["", "new", "pending", "assigned", "in_progress"]);
const AID_NEW = new Set(["", "new", "pending"]);

type Loaded<T> = { data: T; at: number } | { error: true };
type Row = { key: string; kind: "chat" | "aid"; title: string; who: string; age: number; late: boolean; href: string };

const minutesSince = (iso: string, now: number) => {
  const t = parseServerTime(iso);
  return Number.isFinite(t) ? Math.max(0, (now - t) / 60_000) : 0;
};
const safe = <T,>(p: Promise<T>): Promise<Loaded<T>> => p.then((data) => ({ data, at: Date.now() })).catch(() => ({ error: true as const }));
const off = <T,>(): Promise<Loaded<T> | null> => Promise.resolve(null);

export default function AdminHelpOverview(): ReactElement {
  const t = useTranslations("admin.helpHub");
  const locale = useLocale();
  const { session } = useAuth();
  const canChats = can(session, "callcenter.access");
  const canRa = can(session, ["remote_assist.supervise", "remote_assist.view_audit"]);
  const canAid = can(session, "legal_aid.manage");
  const canNotify = can(session, "notifications.manage");

  const chats = useResourceOne(() => (canChats ? safe(listSupportQueue({ offset: 0, limit: 100 }).then((p) => p.items)) : off<SupportTicket[]>()), [canChats]);
  const ra = useResourceOne(() => (canRa ? safe(raMonitoring()) : off<RaMonitoring>()), [canRa]);
  const aid = useResourceOne(() => (canAid ? safe(listLegalAid()) : off<ModuleRecord[]>()), [canAid]);

  const c = chats.data && "data" in chats.data ? chats.data : null;
  const r = ra.data && "data" in ra.data ? ra.data.data : null;
  const a = aid.data && "data" in aid.data ? aid.data : null;

  const sum = useMemo(() => {
    const active = c ? c.data.filter(isActiveTicket) : [];
    const waiting = active.filter(isWaitingTicket);
    const chatRows: Row[] = c
      ? waiting.map((x) => {
          const age = minutesSince(x.lastMessageAt || x.updatedAt || x.createdAt, c.at);
          return { key: `c-${x.id}`, kind: "chat", title: x.title || x.lastMessage || x.workId, who: x.clientName, age, late: age > CHAT_LATE_MIN, href: "/admin/call-center/support" };
        })
      : [];
    const open = a ? a.data.filter((x) => AID_OPEN.has((x.status || "").toLowerCase())) : [];
    const fresh = open.filter((x) => AID_NEW.has((x.status || "").toLowerCase()));
    const aidRows: Row[] = a
      ? fresh.map((x) => {
          const age = minutesSince(x.createdAt, a.at);
          const p = x.payload ?? {};
          return { key: `a-${x.id}`, kind: "aid", title: (typeof p.details === "string" && p.details) || x.title, who: typeof p.name === "string" ? p.name : "", age, late: age > AID_LATE_MIN, href: "/admin/legal-aid" };
        })
      : [];
    const rows = [...chatRows, ...aidRows].sort((x, y) => Number(y.late) - Number(x.late) || y.age - x.age);
    return {
      active: active.length,
      waiting: waiting.length,
      urgent: active.filter((x) => isUrgentPriority(x.priority)).length,
      aidOpen: open.length,
      aidNew: fresh.length,
      late: rows.filter((x) => x.late).length,
      rows,
    };
  }, [c, a]);

  const loading = chats.status === "loading" || ra.status === "loading" || aid.status === "loading";
  const num = (v: number | null) => (loading ? "…" : v === null ? "—" : v);
  const queued = (c ? sum.waiting : 0) + (a ? sum.aidNew : 0) + (r ? r.pendingConsent : 0);
  const anyQueue = Boolean(c || a || r);

  return (
    <>
      <div className="adm-kpis" data-ai-target="help:stats" data-ai-id="admin.help.stats" data-ai-type="section" data-ai-label={t("title")}>
        <div className="adm-kpi adm-kpi--pri"><span>{t("kpi.queued")}</span><b className="sx-num">{num(anyQueue ? queued : null)}</b></div>
        <div className={`adm-kpi${sum.late ? " adm-kpi--warn" : ""}`}><span>{t("kpi.late")}</span><b className="sx-num">{num(c || a ? sum.late : null)}</b></div>
        <div className="adm-kpi"><span>{t("kpi.raActive")}</span><b className="sx-num">{num(r ? r.active : null)}</b></div>
        <div className="adm-kpi"><span>{t("kpi.aidNew")}</span><b className="sx-num">{num(a ? sum.aidNew : null)}</b></div>
      </div>
      <div className="adm-split">
        <section className="ppanel adm-split__main" aria-labelledby="hh-q">
          <div className="ppanel__h"><b id="hh-q">{t("queue.title")}</b><span className="advmuted sx-num">{loading ? "" : sum.rows.length}</span></div>
          <p className="ppanel__note">{t("queue.rule", { chat: CHAT_LATE_MIN, aid: 24 })}</p>
          {loading ? (
            <Skeleton rows={4} />
          ) : !sum.rows.length ? (
            <EmptyState icon={<IconCircleCheck />} title={t("queue.empty")} text={t("queue.emptyText")} />
          ) : (
            <ul className="aq-list" data-ai-target="help:queue">
              {sum.rows.slice(0, 12).map((x) => (
                <li key={x.key} className="aq-row aq-row--hub" data-st={x.late ? "late" : "pending"}>
                  <span className="aq-row__av" aria-hidden="true">{x.kind === "chat" ? <IconChat /> : <IconScale />}</span>
                  <div className="aq-row__m">
                    <div className="aq-row__top">
                      <b className="aq-row__name">{x.title || t("queue.noTitle")}</b>
                      <span className="atag atag--muted">{x.kind === "chat" ? t("area.chats") : t("area.aid")}</span>
                      {x.late ? <span className="atag atag--warn">{t("queue.late")}</span> : null}
                    </div>
                    <div className="aq-row__meta">
                      {x.who ? <span>{x.who}</span> : null}
                      <span>{t("queue.waiting", { age: fmtAgeMin(x.age, locale) })}</span>
                    </div>
                  </div>
                  <div className="aq-row__acts">
                    <Link className="btn btn--line btn--sm" href={x.href}>{t("open")}</Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {sum.rows.length > 12 ? <p className="ppanel__note">{t("queue.more", { n: sum.rows.length - 12 })}</p> : null}
        </section>

        <aside className="adm-split__side aq-side" data-ai-target="help:areas">
          {canChats ? (
            <Area icon={<IconChat />} title={t("area.chats")} href="/admin/call-center/support" open={t("open")} failed={chats.data !== null && "error" in chats.data} failedText={t("unavailable")} loading={chats.status === "loading"}>
              <Stat label={t("stat.waiting")} n={sum.waiting} tone={sum.waiting ? "warn" : undefined} />
              <Stat label={t("stat.inWork")} n={sum.active - sum.waiting} />
              <Stat label={t("stat.urgent")} n={sum.urgent} tone={sum.urgent ? "bad" : undefined} />
            </Area>
          ) : null}
          {canRa ? (
            <Area icon={<IconMonitor />} title={t("area.ra")} href="/admin/remote-assistance" open={t("open")} failed={ra.data !== null && "error" in ra.data} failedText={t("unavailable")} loading={ra.status === "loading"}>
              <Stat label={t("stat.active")} n={r?.active ?? 0} />
              <Stat label={t("stat.consent")} n={r?.pendingConsent ?? 0} tone={r?.pendingConsent ? "warn" : undefined} />
              <Stat label={t("stat.paused")} n={r?.paused ?? 0} />
              <Stat label={t("stat.today")} n={r?.todayTotal ?? 0} />
            </Area>
          ) : null}
          {canAid ? (
            <Area icon={<IconScale />} title={t("area.aid")} href="/admin/legal-aid" open={t("open")} failed={aid.data !== null && "error" in aid.data} failedText={t("unavailable")} loading={aid.status === "loading"}>
              <Stat label={t("stat.new")} n={sum.aidNew} tone={sum.aidNew ? "warn" : undefined} />
              <Stat label={t("stat.inWork")} n={sum.aidOpen - sum.aidNew} />
              <Stat label={t("stat.total")} n={a?.data.length ?? 0} />
            </Area>
          ) : null}
          {canNotify ? (
            <Area icon={<IconBell />} title={t("area.notify")} href="/admin/notifications" open={t("notifyOpen")} loading={false}>
              <p className="aq-area__text">{t("notifyText")}</p>
            </Area>
          ) : null}
        </aside>
      </div>
    </>
  );
}

function Area({ icon, title, href, open, failed, failedText, loading, children }: { icon: ReactElement; title: string; href: string; open: string; failed?: boolean; failedText?: string; loading: boolean; children: React.ReactNode }) {
  return (
    <section className="ppanel aq-area">
      <div className="aq-area__h">
        <span className="aq-area__ic" aria-hidden="true">{icon}</span>
        <b>{title}</b>
        <Link className="btn btn--soft btn--sm" href={href}>{open}</Link>
      </div>
      {loading ? <Skeleton rows={1} /> : failed ? <p className="aq-area__text">{failedText}</p> : <div className="aq-area__stats">{children}</div>}
    </section>
  );
}

function Stat({ label, n, tone }: { label: string; n: number; tone?: "warn" | "bad" }) {
  return (
    <div className="aq-stat" data-tone={tone}>
      <b className="sx-num">{n}</b>
      <span>{label}</span>
    </div>
  );
}
