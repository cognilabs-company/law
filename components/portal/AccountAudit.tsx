"use client";

import "./profile1920.css";
import "./accountAudit.css";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { listLoginHistory, listMyActivityPage, listSessions, revokeSession, type ActivityEntry, type ActivityChange, type LoginEvent, type UserSession } from "@/lib/services/backend";
import { useResource, useResourceOne } from "@/lib/useResource";
import { useAuth } from "@/lib/auth";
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
  IconShieldCheck,
  IconSmartphone,
  IconTablet,
  IconTag,
  IconUser,
} from "@/components/icons";
import { dateOnly, dateTimeFull, localDay, timeOnly } from "@/lib/date";
import { IconAlert, IconCircleCheck } from "@/components/icons";
import { ApiError } from "@/lib/http";
import { notify } from "@/lib/toast";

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
  profile: /profile|personal|lawyer|consent|verification|settings|notification/i,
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
  const locale = useLocale() as Lang;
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
            <b role="cell">{c.labels?.[locale] || c.label || c.field}</b>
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

type Lang = "uz" | "ru" | "en";
// The backend writes its titles in Uzbek (title, title_uz). A title_<lang>
// of the reader's language wins; on ru/en pages our own label for a known
// type comes before the Uzbek text, so those pages never switch language.
const LOGIN_TYPES = /^(login|login_failed)$/;

/** One login-history row's wording: title, then device · method · IP · time. */
export function loginRowText(e: LoginEvent, t: T, locale: string): { title: string; meta: string } {
  const ours = e.failed ? t("loginFailed") : LOGIN_TYPES.test(e.type) || !e.type ? t("loginOk") : t.has(`types.${e.type}`) ? t(`types.${e.type}`) : "";
  const title = e.titles?.[locale as Lang] || (locale === "uz" ? e.title || ours : ours || e.title) || t("loginOk");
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
const PAGE = 50;

/** An activity row's words in the reader's language: the title (the action)
 *  and a line of detail, dropped when it only repeats the title. `known` is
 *  our own label for the action ("" when there is none). On ru/en pages the
 *  server's Uzbek description shows only when no field changes say it. */
export function activityWords(a: ActivityEntry, locale: string, known: string): { title: string; text: string } {
  const own = a.titles?.[locale as Lang];
  const title = own || (locale === "uz" ? a.titleUz || a.title || known : known || a.title || a.titleUz) || a.action.replace(/[_.]/g, " ").trim() || "—";
  const text =
    a.descriptions?.[locale as Lang] || (locale === "uz" ? a.descriptionUz : "") || a.detail || (locale !== "uz" && !a.changes?.length ? a.descriptionUz : "") || "";
  return { title, text: text.trim() === title.trim() ? "" : text };
}

/** The journal as a timeline (contract 2026-12-01 §4): rows under their day,
 *  newest first, each row reading time → section → action → changes. */
export function activityDays<E extends { createdAt: string }>(rows: E[]): { day: string; rows: E[] }[] {
  const out: { day: string; rows: E[] }[] = [];
  for (const r of rows) {
    const day = localDay(r.createdAt);
    const last = out[out.length - 1];
    if (last && last.day === day) last.rows.push(r);
    else out.push({ day, rows: [r] });
  }
  return out;
}
/** "Bugun" / "Kecha" / "28 Noy 2026" for a day key from activityDays. */
export function dayTitle(day: string, t: T, locale: string, now: Date = new Date()): string {
  if (!day) return t("noDate");
  const today = localDay(now);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (day === today) return t("today");
  if (day === localDay(y)) return t("yesterday");
  return dateOnly(`${day}T12:00:00`, locale);
}

// Account audit (contract 2026-12-01 §2-4, user side): active devices, the
// login history and the user's own activity journal (a timeline by day with
// a section filter, search, field changes and paging). Shared by the client,
// seller and staff profiles.
export default function AccountAudit({ withSessions = true }: { withSessions?: boolean }) {
  const t = useTranslations("portal.accountAudit");
  const tl = useTranslations("portal.client.profile.log");
  const tx = useTranslations("lxProfile.auditTypes");
  const locale = useLocale();
  const { logout } = useAuth();
  const [key, setKey] = useState(0);
  const first = useResourceOne(() => listMyActivityPage(0, PAGE), [key]);
  const [more, setMore] = useState<{ key: number; items: ActivityEntry[]; hasMore: boolean } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const extra = more && more.key === key ? more : null;
  const activity = {
    status: first.status,
    data: useMemo(() => [...(first.data?.items ?? []), ...(extra?.items ?? [])], [first.data, extra]),
  };
  const hasMore = extra ? extra.hasMore : !!first.data?.hasMore;
  const security = useResource(() => listLoginHistory().catch(() => [] as LoginEvent[]), [key]);
  const sessions = useResource(() => (withSessions ? listSessions() : Promise.resolve([])), [key, withSessions]);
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
  const known = (a: string) => (t.has(`types.${a}`) ? t(`types.${a}`) : tl.has(a) ? tl(a) : tx.has(a) ? tx(a) : "");
  // The section the server names is where it happened ("Kasbiy profil");
  // an older row without one falls back to our rough group of its action.
  const sectionOf = (a: ActivityEntry) => a.sections?.[locale as Lang] || a.section || t(`groups.${groupOf(a.action)}`);
  // A few pages of rows at most: filtering on every render is cheap.
  const needle = q.trim().toLowerCase();
  const found = !needle
    ? activity.data
    : activity.data.filter((a) => {
        const w = activityWords(a, locale, known(a.action));
        const changes = (a.changes ?? []).map((c) => `${c.label} ${activityValueText(c.before, t)} ${activityValueText(c.after, t)}`).join(" ");
        return `${a.action} ${w.title} ${w.text} ${sectionOf(a)} ${changes}`.toLowerCase().includes(needle);
      });
  const sections = [...new Set(found.map(sectionOf))];
  const opts = [
    { value: "all", label: `${t("groups.all")} (${found.length})` },
    ...sections.map((s) => ({ value: `s:${s}`, label: `${s} (${found.filter((a) => sectionOf(a) === s).length})` })),
  ];
  // A section the search left out no longer filters: every match shows.
  const active = opts.some((o) => o.value === group) ? group : "all";
  const rows = active === "all" ? found : found.filter((a) => `s:${sectionOf(a)}` === active);

  const [revoking, setRevoking] = useState("");
  async function revoke(id: string) {
    if (revoking) return;
    const cur = sessions.data.find((x) => x.id === id)?.current;
    setRevoking(id);
    try {
      await revokeSession(id);
      if (cur) { logout(); return; }
      setKey((k) => k + 1);
    } catch (e) {
      // Already signed out elsewhere: the list just catches up.
      if (e instanceof ApiError && e.status === 404) setKey((k) => k + 1);
      else notify.error(t("revokeFailed"), { id: `session-revoke-${id}`, error: e });
    } finally {
      setRevoking("");
    }
  }

  return (
    <>
      {withSessions ? (
        <div className="ppanel" data-ai-target="profile:sessions">
          <div className="ppanel__h">
            <b className="ppanel__t">
              <span className="pico"><IconMonitor /></span>
              {t("sessions")}
              {sessions.status === "ready" && sessions.data.length ? <span className="cx-count">{sessions.data.length}</span> : null}
            </b>
          </div>
          <p className="ppanel__note">{t("devicesLead")}</p>
          {sessions.status === "loading" ? <Skeleton rows={2} /> : !sessions.data.length ? (
            <EmptyState size="sm" icon={<IconMonitor />} title={t("noSessions")} />
          ) : (
            <div className="alist pf-list" data-ai-private>
              {sessions.data.map((s) => (
                <div className={`creq pf-row${s.current ? " is-current" : ""}`} key={s.id}>
                  <span className="pf-row__ic" aria-hidden="true"><DeviceIcon label={`${s.deviceName} ${s.deviceLabel}`} /></span>
                  <div className="creq__m">
                    <b>
                      {s.deviceName || t("device")}
                      {s.current ? <em className="csess__now">{t("thisDevice")}</em> : null}
                      {s.identitySource === "session_family" ? <em className="aud-tag" title={t("legacyHint")}>{t("legacy")}</em> : null}
                    </b>
                    <span>{deviceMeta(s, t, locale)}</span>
                  </div>
                  <div className="pf-row__end">
                    <button className="btn btn--line btn--sm" type="button" onClick={() => void revoke(s.id)} disabled={!!revoking} aria-busy={revoking === s.id || undefined}>{t("revoke")}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <div className="ppanel" data-ai-target="profile:security-events" data-ai-id="profile.login-history" data-ai-type="section">
        <div className="ppanel__h">
          <b className="ppanel__t">
            <span className="pico"><IconShieldCheck /></span>
            {t("security")}
            {security.status === "ready" && security.data.length ? <span className="cx-count">{security.data.length}</span> : null}
          </b>
        </div>
        <p className="ppanel__note">{t("securityLead")}</p>
        {security.status === "loading" ? <Skeleton rows={2} /> : !security.data.length ? (
          <EmptyState size="sm" icon={<IconShieldCheck />} title={t("noSecurity")} />
        ) : (
          <div className="alist pf-list" data-ai-private>
            {security.data.slice(0, 30).map((e, i) => {
              const row = loginRowText(e, t, locale);
              return (
                <div className={`creq pf-row${e.failed ? " aud-failed" : ""}`} key={e.id || i}>
                  <span className="pf-row__ic" aria-hidden="true">{e.failed ? <IconAlert /> : <IconCircleCheck />}</span>
                  <div className="creq__m">
                    <b>{row.title}</b>
                    <span>{row.meta}</span>
                  </div>
                  <div className="pf-row__end">
                    <em className={`aud-tag${e.failed ? " aud-tag--bad" : " aud-tag--ok"}`}>{e.failed ? t("failedTag") : t("okTag")}</em>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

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
            fields={[{ key: "group", label: t("filter"), icon: IconTag, value: active, onChange: setGroup, options: opts, empty: "all" }]}
            search={{ value: q, onChange: setQ, placeholder: t("searchPh") }}
            count={rows.length}
          />
        ) : null}
        {activity.status === "loading" ? <Skeleton rows={3} /> : !rows.length && activity.data.length ? (
          <EmptyState icon={<IconSearch />} title={t("noMatch")} text={t("noMatchText")} />
        ) : !rows.length ? (
          <EmptyState icon={<IconClock />} title={t("noActivity")} text={t("noActivityText")} />
        ) : (
          <div className="alist pf-list aud-tl">
            {activityDays(rows).map((d) => (
              <section className="aud-day" key={d.day || "none"} aria-label={dayTitle(d.day, t, locale)}>
                <h3 className="aud-day__t">{dayTitle(d.day, t, locale)}</h3>
                {d.rows.map((a) => {
                  const g = groupOf(a.action);
                  const GIcon = GROUP_ICON[g] ?? IconClock;
                  const failed = !!a.outcome && a.outcome !== "success";
                  const w = activityWords(a, locale, known(a.action));
                  const time = a.createdAt ? timeOnly(a.createdAt, locale) : "";
                  return (
                    <div className={`creq pf-row aud-act${failed ? " aud-failed" : ""}`} key={a.id}>
                      <span className="pf-row__ic" aria-hidden="true"><GIcon /></span>
                      <div className="creq__m">
                        <small className="aud-when">
                          {time ? <time dateTime={a.createdAt} title={fmt(a.createdAt, locale)}>{time}</time> : null}
                          <span>{sectionOf(a)}</span>
                        </small>
                        <b>
                          {w.title}
                          {failed ? <em className="aud-tag aud-tag--bad">{t("outcomeFailed")}</em> : null}
                        </b>
                        {w.text ? <span>{w.text}</span> : null}
                        <ActivityChanges changes={a.changes} />
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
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
