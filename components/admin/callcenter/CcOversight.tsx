"use client";

import { useMemo, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useResourceOne } from "@/lib/useResource";
import { getCockpit, COCKPIT_QUEUES, type Cockpit, type CockpitItem, type CockpitQueue } from "@/lib/services/cockpit";
import { fmtAgeMin } from "@/lib/date";
import { parseServerTime } from "@/lib/http";
import { Skeleton } from "@/components/portal/DataState";
import { IconChat, IconCalendar, IconChartBar, IconUsers } from "@/components/icons";
import "@/components/admin/adminQueue.css";

import { humanText } from "@/lib/humanText";
// Owner's PDF 2026-11-27 (S17): the duty service as the superadmin watches
// it — every operator queue's open total, how long its oldest item has
// waited, and the longest waits across all queues. Read-only: the operators
// work the queues in their own workspace. The cockpit endpoint is the
// operators' (contract 2026-10-27 §8); if it refuses this account the panel
// says so and the console below still works.

const MONEY: CockpitQueue[] = ["refunds", "payouts", "payout_recoveries"];
const HOUR = 60;
const toneOf = (min: number) => (min >= 24 * HOUR ? "bad" : min >= HOUR ? "warn" : undefined);

type Loaded = { c: Cockpit; at: number } | { error: true };

export default function CcOversight(): ReactElement {
  const t = useTranslations("admin.ccOversight");
  const tc = useTranslations("callCenter.cockpit");
  const locale = useLocale();
  const res = useResourceOne<Loaded>(() => getCockpit(3).then((c) => ({ c, at: Date.now() })).catch(() => ({ error: true as const })), []);
  const data = res.data && "c" in res.data ? res.data : null;

  const view = useMemo(() => {
    if (!data) return null;
    const age = (it: CockpitItem) => {
      const ts = parseServerTime(it.at);
      return Number.isFinite(ts) ? Math.max(0, (data.at - ts) / 60_000) : 0;
    };
    const lanes = COCKPIT_QUEUES.map((q) => {
      const lane = data.c.lanes.find((l) => l.queue === q);
      const ages = (lane?.items ?? []).map(age);
      return { queue: q, total: lane?.total ?? 0, oldest: ages.length ? Math.max(...ages) : 0 };
    });
    const total = (q: CockpitQueue) => lanes.find((l) => l.queue === q)?.total ?? 0;
    const oldest = data.c.lanes
      .flatMap((l) => l.items.map((it) => ({ it, age: age(it) })))
      .sort((a, b) => b.age - a.age)
      .slice(0, 6);
    return {
      lanes,
      max: Math.max(1, ...lanes.map((l) => l.total)),
      open: data.c.totalOpen || lanes.reduce((s, l) => s + l.total, 0),
      assignments: total("assignments"),
      complaints: total("complaints"),
      money: MONEY.reduce((s, q) => s + total(q), 0),
      late: lanes.filter((l) => l.total && l.oldest >= HOUR).length,
      oldest,
    };
  }, [data]);

  const loading = res.status === "loading";
  const n = (v: number | undefined) => (loading ? "…" : v === undefined ? "—" : v);
  const lane = (q: CockpitQueue) => (tc.has(`lane.${q}`) ? tc(`lane.${q}`) : humanText(q));

  return (
    <section className="cco" aria-label={t("title")} data-ai-target="call-center:oversight" data-ai-id="admin.call-center.oversight" data-ai-type="section" data-ai-label={t("title")}>
      <div className="adm-kpis">
        <div className="adm-kpi adm-kpi--pri"><span>{t("kpi.open")}</span><b className="sx-num">{n(view?.open)}</b></div>
        <div className="adm-kpi"><span>{lane("assignments")}</span><b className="sx-num">{n(view?.assignments)}</b></div>
        <div className="adm-kpi"><span>{lane("complaints")}</span><b className="sx-num">{n(view?.complaints)}</b></div>
        <div className="adm-kpi"><span>{t("kpi.money")}</span><b className="sx-num">{n(view?.money)}</b></div>
      </div>
      <div className="adm-split">
        <div className="ppanel adm-split__main">
          <div className="ppanel__h">
            <b>{t("lanes")}</b>
            {view && view.late ? <span className="atag atag--warn">{t("lateLanes", { n: view.late })}</span> : null}
          </div>
          {loading ? (
            <Skeleton rows={4} />
          ) : !view ? (
            <p className="ppanel__note">{t("unavailable")}</p>
          ) : (
            <ul className="cco-lanes">
              {view.lanes.map((l) => (
                <li key={l.queue} data-tone={l.total ? toneOf(l.oldest) : undefined}>
                  <span className="cco-lanes__name">{lane(l.queue)}</span>
                  <b className="sx-num">{l.total}</b>
                  <i aria-hidden="true"><em style={{ width: `${Math.round((l.total / view.max) * 100)}%` }} /></i>
                  <small>{l.total ? t("oldest", { age: fmtAgeMin(l.oldest, locale) }) : t("empty")}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
        <aside className="adm-split__side aq-side">
          <div className="ppanel">
            <div className="ppanel__h"><b>{t("longest")}</b></div>
            {loading ? (
              <Skeleton rows={3} />
            ) : !view || !view.oldest.length ? (
              <p className="ppanel__note">{view ? t("noneWaiting") : t("unavailable")}</p>
            ) : (
              <ul className="cco-old">
                {view.oldest.map(({ it, age }) => (
                  <li key={`${it.queue}-${it.id}`} data-tone={toneOf(age)}>
                    <b>{it.title || it.docTitle || it.workId || lane(it.queue)}</b>
                    <span>{[lane(it.queue), it.clientName].filter(Boolean).join(" · ")}</span>
                    <small>{t("waits", { age: fmtAgeMin(age, locale) })}</small>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="ppanel">
            <div className="ppanel__h"><b>{t("quick")}</b></div>
            <div className="cco-links">
              <Link href="/admin/call-center/support"><IconChat aria-hidden="true" />{t("go.chats")}</Link>
              <Link href="/admin/call-analytics"><IconChartBar aria-hidden="true" />{t("go.analytics")}</Link>
              <Link href="/admin/meetings"><IconCalendar aria-hidden="true" />{t("go.meetings")}</Link>
              <Link href="/admin/crm"><IconUsers aria-hidden="true" />{t("go.crm")}</Link>
            </div>
          </div>
        </aside>
      </div>
      <h2 className="cco-h">{t("console")}</h2>
    </section>
  );
}
