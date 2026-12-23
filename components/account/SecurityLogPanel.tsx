"use client";

import "@/components/portal/profile1920.css";
import "@/components/portal/accountAudit.css";
import "./security.css";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import DatePicker from "@/components/DatePicker";
import { IconAlert, IconCalendar, IconCircleCheck, IconCircleX, IconSearch, IconShieldCheck, IconTag } from "@/components/icons";
import { dateTimeFull, fmtDate } from "@/lib/date";
import { getSecurityLog, SECURITY_CATEGORIES, type SecurityLogItem, type SecurityStatus } from "@/lib/services/security";

type T = ReturnType<typeof useTranslations>;
const PAGE = 20;
const STATUS_ICON: Record<SecurityStatus, typeof IconAlert> = { ok: IconCircleCheck, failed: IconCircleX, warning: IconAlert };

/**
 * One row's words. Uzbek pages show the server's title and description as
 * they are (§2: already readable Uzbek); Russian and English pages say the
 * title by event type and the method in their own language, so no Uzbek
 * sentence lands on them.
 */
export function securityRowText(e: SecurityLogItem, t: T, locale: string): { title: string; text: string; meta: string } {
  const typeTitle = e.type && t.has(`types.${e.type}`) ? t(`types.${e.type}`) : "";
  const method = e.authMethod && t.has(`method.${e.authMethod}`) ? t(`method.${e.authMethod}`) : "";
  const uz = locale === "uz";
  const title = (uz && e.title) || typeTitle || e.title || t("types.other");
  const text = uz ? e.description || method : method || (typeTitle ? "" : e.description);
  const kind = e.deviceType !== "unknown" ? t(`deviceType.${e.deviceType}`) : uz ? e.deviceTypeLabel : "";
  const device = e.deviceName ? (kind ? `${e.deviceName} (${kind})` : e.deviceName) : "";
  return { title, text, meta: [device, dateTimeFull(e.createdAt, locale)].filter(Boolean).join(" · ") };
}

type Pages = { filter: string; items: SecurityLogItem[]; hasMore: boolean; categories: { key: string; label: string }[] };

// Sign-in and security log (contract 2026-12-03 §2, replaces "security
// events"): category and date filters, 20 rows a page, green / red / amber
// by status. No IP anywhere.
export default function SecurityLogPanel() {
  const t = useTranslations("accountSecurity.log");
  const locale = useLocale();
  const [category, setCategory] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [key, setKey] = useState(0);
  const filter = `${category}|${from}|${to}|${key}`;
  const [pages, setPages] = useState<Pages | null>(null);
  const [failed, setFailed] = useState("");
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getSecurityLog({ category, from, to, limit: PAGE, offset: 0 })
      .then((p) => alive && (setPages({ filter, items: p.items, hasMore: p.hasMore, categories: p.categories }), setFailed("")))
      .catch(() => alive && setFailed(filter));
    return () => {
      alive = false;
    };
  }, [category, from, to, filter]);

  const cur = pages && pages.filter === filter ? pages : null;
  const loading = !cur && failed !== filter;
  async function more() {
    if (!cur || moreBusy) return;
    setMoreBusy(true);
    try {
      const p = await getSecurityLog({ category, from, to, limit: PAGE, offset: cur.items.length });
      setPages({ ...cur, items: [...cur.items, ...p.items], hasMore: p.hasMore });
    } catch {
      /* the button stays; pressing again retries */
    } finally {
      setMoreBusy(false);
    }
  }

  const known = useMemo(() => {
    const server = new Map((pages?.categories ?? []).map((c) => [c.key, c.label]));
    const keys = [...new Set([...SECURITY_CATEGORIES, ...server.keys()])];
    return keys.map((k) => ({ value: k, label: t.has(`cat.${k}`) ? t(`cat.${k}`) : server.get(k) || k }));
  }, [pages?.categories, t]);
  const fields: FilterField[] = [
    { key: "category", label: t("category"), icon: IconTag, value: category, onChange: setCategory, options: [{ value: "", label: t("all") }, ...known], empty: "", aiId: "profile.security-log.category" },
    {
      key: "from",
      label: t("from"),
      icon: IconCalendar,
      node: <DatePicker value={from} onChange={setFrom} max={to || undefined} placeholder={t("datePh")} ariaLabel={t("from")} />,
      active: Boolean(from),
      clear: () => setFrom(""),
      chip: `${t("from")}: ${fmtDate(from, locale)}`,
      aiId: "profile.security-log.from",
    },
    {
      key: "to",
      label: t("to"),
      icon: IconCalendar,
      node: <DatePicker value={to} onChange={setTo} min={from || undefined} placeholder={t("datePh")} ariaLabel={t("to")} />,
      active: Boolean(to),
      clear: () => setTo(""),
      chip: `${t("to")}: ${fmtDate(to, locale)}`,
      aiId: "profile.security-log.to",
    },
  ];
  const filtered = Boolean(category || from || to);
  const rows = cur?.items ?? [];

  return (
    <div className="ppanel secx-log" data-ai-target="profile:security-events" data-ai-id="profile.login-history" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconShieldCheck />
          </span>
          {t("title")}
        </b>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      <FilterBar className="ppfilters" fields={fields} onReset={() => (setCategory(""), setFrom(""), setTo(""))} aiId="profile.security-log.filters" />
      {loading ? (
        <Skeleton rows={3} />
      ) : failed === filter ? (
        <ErrorState title={t("loadFailed")} onRetry={() => setKey((k) => k + 1)} compact />
      ) : !rows.length ? (
        filtered ? <EmptyState size="sm" icon={<IconSearch />} title={t("emptyFiltered")} text={t("emptyFilteredText")} /> : <EmptyState size="sm" icon={<IconShieldCheck />} title={t("empty")} />
      ) : (
        <div className="alist pf-list" data-ai-private>
          {rows.map((e, i) => {
            const row = securityRowText(e, t, locale);
            const Icon = STATUS_ICON[e.status];
            return (
              <div className={`creq pf-row secx-ev secx-ev--${e.status}`} key={e.id || i} data-type={e.type}>
                <span className="pf-row__ic" aria-hidden="true">
                  <Icon />
                </span>
                <div className="creq__m">
                  <b>{row.title}</b>
                  {row.text ? <span className="secx-ev__text">{row.text}</span> : null}
                  <span>{row.meta}</span>
                </div>
                <div className="pf-row__end">
                  <em className={`aud-tag secx-st secx-st--${e.status}`}>{t(`status.${e.status}`)}</em>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {cur?.hasMore ? (
        <div className="aud-more">
          <button type="button" className="btn btn--line btn--sm" onClick={() => void more()} disabled={moreBusy}>
            {moreBusy ? t("loadingMore") : t("more")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
