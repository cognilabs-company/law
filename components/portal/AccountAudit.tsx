"use client";

import "./profile1920.css";
import "./accountAudit.css";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { listMyActivityPage, type ActivityEntry, type ActivityChange, type LoginEvent, type UserSession } from "@/lib/services/backend";
import { useResourceOne } from "@/lib/useResource";
import DevicesPanel from "@/components/account/DevicesPanel";
import SecurityLogPanel from "@/components/account/SecurityLogPanel";
import { Skeleton, EmptyState } from "@/components/portal/DataState";
import FilterBar from "@/components/filters/FilterBar";
import {
  IconCard,
  IconClipboardCheck,
  IconClock,
  IconFileText,
  IconLock,
  IconMonitor,
  IconSearch,
  IconSmartphone,
  IconTablet,
  IconTag,
  IconUser,
} from "@/components/icons";
import { dateTimeFull } from "@/lib/date";

function fmt(s: string, locale: string) {
  if (!s) return "";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : dateTimeFull(s, locale);
}
// Rough grouping of activity actions for the filter. "file" must not match
// inside "profile" (profile_updated was filed under documents).
const GROUPS: Record<string, RegExp> = {
  auth: /login|logout|session|2fa|two_factor|password|otp|telegram/i,
  orders: /order|milestone|payment|refund|contract|case/i,
  documents: /document|(^|[^o])file|template|download|upload/i,
  profile: /profile|lawyer|consent|verification|settings|notification/i,
};
// Each group's small icon in the row's tile (the dashboard's chip rows).
const GROUP_ICON: Record<string, typeof IconLock> = {
  auth: IconLock,
  orders: IconCard,
  documents: IconFileText,
  profile: IconUser,
  other: IconClock,
};
type T = ReturnType<typeof useTranslations>;

/** A Before/After value as plain text: never HTML, never raw JSON. */
export function activityValueText(v: unknown, t: T): string {
  if (v === null || v === undefined || v === "") return t("empty");
  if (typeof v === "boolean") return v ? t("yes") : t("no");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => activityValueText(x, t)).join(", ") : t("empty");
  if (typeof v === "object") {
    const parts = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${activityValueText(x, t)}`);
    return parts.length ? parts.join("; ") : t("empty");
  }
  return String(v);
}

/** The field changes of one activity row, folded: "3 changes" → Before / After. */
export function ActivityChanges({ changes }: { changes?: ActivityChange[] }) {
  const t = useTranslations("portal.accountAudit");
  if (!changes?.length) return null;
  return (
    <details className="aud-chg">
      <summary>{t("changesN", { n: changes.length })}</summary>
      <div className="aud-chg__list" role="table">
        <div className="aud-chg__row aud-chg__row--h" role="row">
          <span role="columnheader">{t("field")}</span>
          <span role="columnheader">{t("before")}</span>
          <span role="columnheader">{t("after")}</span>
        </div>
        {changes.map((c, i) => (
          <div className="aud-chg__row" role="row" key={`${c.field}-${i}`}>
            <b role="cell">{c.label || c.field}</b>
            <span role="cell" className="aud-chg__old" data-k={t("before")}>{activityValueText(c.before, t)}</span>
            <span role="cell" className="aud-chg__new" data-k={t("after")}>{activityValueText(c.after, t)}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

/** "Last active: … · IP …": the device first, the IP only as a detail. */
export function deviceMeta(s: UserSession, t: T, locale: string): string {
  return [s.lastUsedAt ? t("lastActive", { time: fmt(s.lastUsedAt, locale) }) : "", s.ip ? t("ipShort", { ip: s.ip }) : ""].filter(Boolean).join(" · ");
}

/** One login-history row's wording: title, then device · method · IP · time. */
export function loginRowText(e: LoginEvent, t: T, locale: string): { title: string; meta: string } {
  const title = e.title || (e.failed ? t("loginFailed") : t("loginOk"));
  const method = e.method && t.has(`method.${e.method}`) ? t(`method.${e.method}`) : "";
  return { title, meta: [e.deviceName, method, e.ip ? t("ipShort", { ip: e.ip }) : "", fmt(e.createdAt, locale)].filter(Boolean).join(" · ") };
}

/** The device a session runs on, by its label ("Tezkor Himoya iOS · iPhone 15"). */
export function DeviceIcon({ label }: { label: string }) {
  if (/ipad|tablet/i.test(label)) return <IconTablet />;
  if (/iphone|android|ios|mobile|phone/i.test(label)) return <IconSmartphone />;
  return <IconMonitor />;
}
function groupOf(a: string): string {
  for (const [k, re] of Object.entries(GROUPS)) if (re.test(a)) return k;
  return "other";
}
const GROUP_KEYS = ["all", "auth", "orders", "documents", "profile", "other"];
const PAGE = 50;

// Account audit, user side: active devices and the sign-in and security log
// (contract 2026-12-03 §1-2), then the user's own activity journal (type
// filter, search, field changes, paging; 2026-12-01 §4). Shared by the
// client, seller and staff profiles.
export default function AccountAudit({ withSessions = true }: { withSessions?: boolean }) {
  const t = useTranslations("portal.accountAudit");
  const tl = useTranslations("portal.client.profile.log");
  const tx = useTranslations("lxProfile.auditTypes");
  const locale = useLocale();
  const key = 0;
  const first = useResourceOne(() => listMyActivityPage(0, PAGE), [key]);
  const [more, setMore] = useState<{ key: number; items: ActivityEntry[]; hasMore: boolean } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const extra = more && more.key === key ? more : null;
  const activity = {
    status: first.status,
    data: useMemo(() => [...(first.data?.items ?? []), ...(extra?.items ?? [])], [first.data, extra]),
  };
  const hasMore = extra ? extra.hasMore : !!first.data?.hasMore;
  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listMyActivityPage(activity.data.length, PAGE);
      setMore({ key, items: [...(extra?.items ?? []), ...page.items], hasMore: page.hasMore });
    } catch {
      /* the button stays; the next press tries again */
    } finally {
      setLoadingMore(false);
    }
  }
  const [group, setGroup] = useState("all");
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return activity.data.filter((a) => !needle || `${a.action} ${tl.has(a.action) ? tl(a.action) : ""} ${a.detail} ${a.title ?? ""} ${a.section ?? ""} ${a.titleUz ?? ""} ${a.descriptionUz ?? ""} ${(a.changes ?? []).map((c) => c.label).join(" ")}`.toLowerCase().includes(needle));
  }, [activity.data, q, tl]);
  const rows = useMemo(() => (group === "all" ? found : found.filter((a) => groupOf(a.action) === group)), [found, group]);
  const opts = GROUP_KEYS.map((g) => ({ value: g, label: `${t(`groups.${g}`)} (${g === "all" ? found.length : found.filter((a) => groupOf(a.action) === g).length})` }));
  const label = (a: string) => (tl.has(a) ? tl(a) : tx.has(a) ? tx(a) : a.replace(/[_.]/g, " ") || "—");

  return (
    <>
      {withSessions ? <DevicesPanel /> : null}
      <SecurityLogPanel />

      <div className="ppanel" data-ai-target="profile:account-audit">
        <div className="ppanel__h">
          <b className="ppanel__t">
            <span className="pico"><IconClipboardCheck /></span>
            {t("activity")}
            {activity.status === "ready" && activity.data.length ? (
              <span className="cx-count" title={t("rows", { n: rows.length })}>{rows.length}</span>
            ) : null}
          </b>
        </div>
        {activity.data.length ? (
          <FilterBar
            className="ppfilters"
            fields={[{ key: "group", label: t("filter"), icon: IconTag, value: group, onChange: setGroup, options: opts, empty: "all" }]}
            search={{ value: q, onChange: setQ, placeholder: t("searchPh") }}
            count={rows.length}
          />
        ) : null}
        {activity.status === "loading" ? <Skeleton rows={3} /> : !rows.length && activity.data.length ? (
          <EmptyState icon={<IconSearch />} title={t("noMatch")} text={t("noMatchText")} />
        ) : !rows.length ? (
          <EmptyState icon={<IconClock />} title={t("noActivity")} text={t("noActivityText")} />
        ) : (
          <div className="alist pf-list">
            {rows.slice(0, 100).map((a) => {
              const g = groupOf(a.action);
              const GIcon = GROUP_ICON[g] ?? IconClock;
              return (
                <div className={`creq pf-row aud-act${a.outcome && a.outcome !== "success" ? " aud-failed" : ""}`} key={a.id}>
                  <span className="pf-row__ic" aria-hidden="true"><GIcon /></span>
                  <div className="creq__m">
                    <b>
                      {(locale === "uz" && a.titleUz) || a.title || label(a.action)}
                      {a.outcome && a.outcome !== "success" ? <em className="aud-tag aud-tag--bad">{t("outcomeFailed")}</em> : null}
                    </b>
                    <span>{[fmt(a.createdAt, locale), (locale === "uz" && a.descriptionUz) || a.detail].filter(Boolean).join(" · ")}</span>
                    <ActivityChanges changes={a.changes} />
                  </div>
                  <div className="pf-row__end">
                    <em className="atag atag--muted pf-tag">{a.section || t(`groups.${g}`)}</em>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {hasMore && activity.status === "ready" ? (
          <div className="aud-more">
            <button type="button" className="btn btn--line btn--sm" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? t("loadingMore") : t("more")}
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
