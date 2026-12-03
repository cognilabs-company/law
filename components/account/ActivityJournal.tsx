"use client";

import "@/components/portal/profile1920.css";
import "@/components/portal/accountAudit.css";
import "./activityJournal.css";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import DatePicker from "@/components/DatePicker";
import {
  IconCalendar,
  IconCard,
  IconChat,
  IconClipboardCheck,
  IconClock,
  IconCoins,
  IconDownload,
  IconFileText,
  IconLock,
  IconMonitor,
  IconSearch,
  IconSmartphone,
  IconStore,
  IconTablet,
  IconTag,
  IconUser,
  IconUsers,
} from "@/components/icons";
import { dateTimeFull, fmtDate } from "@/lib/date";
import { saveBlob } from "@/lib/download";
import { notify } from "@/lib/toast";
import { logApiError } from "@/lib/http";
import type { ActivityEntry } from "@/lib/services/backend";
import { exportActivity, hasObjectHistory, listActivity, listActivitySections, type ActivityFilter, type ActivityScope, type ActivitySection } from "@/lib/services/activity";
import ObjectHistoryButton from "./ObjectHistory";

type T = ReturnType<typeof useTranslations>;
const PAGE = 50;

// Each section's small icon in the row's tile (the dashboard's chip rows).
const SECTION_ICONS = { order: IconCard, file: IconFileText, service: IconStore, money: IconCoins, chat: IconChat, people: IconUsers, security: IconLock, profile: IconUser, other: IconClock } as const;
const SECTION_OF: [RegExp, keyof typeof SECTION_ICONS][] = [
  [/buyurtma|order/i, "order"],
  [/fayl|file|hujjat|document/i, "file"],
  [/xizmat|service/i, "service"],
  [/to'?lov|tolov|payment|moliya|finance/i, "money"],
  [/xabar|chat|message|qo'?ng'?iroq|call/i, "chat"],
  [/mijoz|client|tashkilot|org/i, "people"],
  [/xavfsiz|kirish|security|auth/i, "security"],
  [/profil|profile|sozlama|setting/i, "profile"],
];
function sectionKind(e: ActivityEntry): keyof typeof SECTION_ICONS {
  const key = `${e.sectionKey ?? ""} ${e.section ?? ""} ${e.action}`;
  return SECTION_OF.find(([re]) => re.test(key))?.[1] ?? "other";
}

/** A change value as plain text: the backend's ready words, never raw JSON. */
export function journalValue(v: unknown, t: T): string {
  if (v === null || v === undefined || v === "") return t("none");
  if (typeof v === "boolean") return v ? t("yes") : t("no");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => journalValue(x, t)).join(", ") : t("none");
  if (typeof v === "object") {
    const parts = Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${journalValue(x, t)}`);
    return parts.length ? parts.join("; ") : t("none");
  }
  return String(v);
}

/** The section's name: this page's own word for a known key, else the backend's label. */
export function sectionName(key: string | undefined, label: string | undefined, t: T): string {
  if (key && t.has(`sections.${key}`)) return t(`sections.${key}`);
  return label || key || "";
}

/** One row's meta line: when, on which device, with whom. */
export function journalMeta(e: ActivityEntry, t: T, locale: string): string {
  const when = locale === "uz" && e.createdAtLocal ? e.createdAtLocal : e.createdAt ? dateTimeFull(e.createdAt, locale) : e.createdAtLocal || "";
  const kind = e.device?.type && t.has(`device.${e.device.type}`) ? t(`device.${e.device.type}`) : e.device?.typeLabel || "";
  const device = e.device?.name ? (kind && kind !== e.device.name ? `${e.device.name} (${kind})` : e.device.name) : kind;
  const role = e.subject?.role && t.has(`role.${e.subject.role}`) ? t(`role.${e.subject.role}`) : e.subject?.roleLabel || "";
  const who = e.subject?.name ? (role ? `${role}: ${e.subject.name}` : e.subject.name) : "";
  return [when, device, who].filter(Boolean).join(" · ");
}

function DeviceGlyph({ type }: { type?: string }) {
  if (type === "phone") return <IconSmartphone />;
  if (type === "tablet") return <IconTablet />;
  return <IconMonitor />;
}

/** One journal row: title, description, when / device / with whom, the changes, the section and a "Tarix" link. */
export function JournalRow({ e, history = true }: { e: ActivityEntry; history?: boolean }) {
  const t = useTranslations("activityJournal");
  const locale = useLocale();
  const Icon = SECTION_ICONS[sectionKind(e)];
  const failed = !!e.outcome && e.outcome !== "success";
  const section = sectionName(e.sectionKey, e.section, t);
  const changes = e.changes ?? [];
  return (
    <div className={`creq pf-row aud-act ajr-row${failed ? " aud-failed" : ""}`} data-action={e.action} data-section={e.sectionKey || undefined}>
      <span className="pf-row__ic" aria-hidden="true">
        <Icon />
      </span>
      <div className="creq__m">
        <b>
          {e.title || e.titleUz || e.action.replace(/[_.]/g, " ") || "—"}
          {failed ? <em className="aud-tag aud-tag--bad">{(locale === "uz" && e.outcomeLabel) || t("failed")}</em> : null}
        </b>
        {e.detail ? <span className="ajr-row__d">{e.detail}</span> : null}
        <span className="ajr-row__meta">
          {e.device ? (
            <i className="ajr-row__dev" aria-hidden="true">
              <DeviceGlyph type={e.device.type} />
            </i>
          ) : null}
          {journalMeta(e, t, locale)}
        </span>
        {changes.length ? (
          <ul className="ajr-chg" aria-label={t("changes")}>
            {changes.map((c, i) => (
              <li key={`${c.field}-${i}`}>
                <b>{c.label || c.field}:</b> <span className="ajr-chg__old">{journalValue(c.before, t)}</span>
                <span className="ajr-chg__to" aria-label={t("changedTo")}>
                  {" → "}
                </span>
                <span className="ajr-chg__new">{journalValue(c.after, t)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="pf-row__end ajr-row__end">
        {section ? <em className="atag atag--muted pf-tag">{section}</em> : null}
        {history && e.object && hasObjectHistory(e.object.type) && e.object.id ? <ObjectHistoryButton type={e.object.type} id={e.object.id} label={e.object.label} compact /> : null}
      </div>
    </div>
  );
}

type Loaded = { key: string; items: ActivityEntry[]; hasMore: boolean; next: number };

// The activity journal (part 2 contract 2026-12-03 §4): every action with
// who / when / where / what changed, filtered on the server by section,
// dates and a search, paged by next_offset, and exported to Excel with the
// same filters. `scope` picks the journal: mine, an organization member's
// (the owner's view), or a user's for staff.
export default function ActivityJournal({ scope, title, aiId = "profile.activity" }: { scope: ActivityScope; title?: string; aiId?: string }) {
  const t = useTranslations("activityJournal");
  const locale = useLocale();
  const [section, setSection] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const scopeKey = scope.kind === "me" ? "me" : scope.kind === "member" ? `m:${scope.orgId}:${scope.memberId}` : `a:${scope.userId}`;
  const filter = useMemo<ActivityFilter>(() => ({ section, from, to, q: query }), [section, from, to, query]);
  const key = `${scopeKey}|${section}|${from}|${to}|${query}|${retry}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState("");
  const [moreBusy, setMoreBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [sections, setSections] = useState<{ key: string; items: ActivitySection[]; total: number } | null>(null);

  // The search goes to the server a moment after typing stops.
  useEffect(() => {
    const tm = window.setTimeout(() => setQuery(q.trim()), 350);
    return () => window.clearTimeout(tm);
  }, [q]);

  useEffect(() => {
    const ctl = new AbortController();
    listActivity(scope, filter, 0, PAGE, ctl.signal)
      .then((p) => {
        setData({ key, items: p.items, hasMore: p.hasMore, next: p.nextOffset });
        setFailed("");
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        logApiError("activity.journal", e);
        setFailed(key);
      });
    return () => ctl.abort();
    // `scope` is keyed by scopeKey; `filter` by its parts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The section chips with their counts come from the server for my own
  // journal; another person's journal names the sections it has loaded.
  useEffect(() => {
    if (scope.kind !== "me") return;
    const ctl = new AbortController();
    listActivitySections(ctl.signal)
      .then((s) => setSections({ key: `${scopeKey}|${retry}`, ...s }))
      .catch(() => undefined);
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, retry]);

  const cur = data && data.key === key ? data : null;
  const loading = !cur && failed !== key;
  const rows = cur?.items ?? [];
  const filtered = Boolean(section || from || to || query);

  const sectionOpts = useMemo(() => {
    const own = sections?.items.length ? sections.items : [];
    const seen = new Map<string, { label: string; count: number | null }>();
    for (const s of own) seen.set(s.key, { label: s.label, count: s.count });
    if (!own.length) for (const e of data?.items ?? []) if (e.sectionKey && !seen.has(e.sectionKey)) seen.set(e.sectionKey, { label: e.section || e.sectionKey, count: null });
    const total = sections?.total ?? null;
    return [
      { value: "", label: total !== null ? `${t("all")} (${total})` : t("all") },
      ...[...seen.entries()].map(([k, v]) => ({ value: k, label: v.count !== null ? `${sectionName(k, v.label, t)} (${v.count})` : sectionName(k, v.label, t) })),
    ];
  }, [sections, data?.items, t]);

  async function more() {
    if (!cur || moreBusy) return;
    setMoreBusy(true);
    try {
      const p = await listActivity(scope, filter, cur.next, PAGE);
      setData({ ...cur, items: [...cur.items, ...p.items], hasMore: p.hasMore, next: p.nextOffset });
    } catch (e) {
      notify.error(t("moreFailed"), { id: "activity-more", error: e });
    } finally {
      setMoreBusy(false);
    }
  }

  async function excel() {
    if (exporting) return;
    setExporting(true);
    try {
      const { blob, name } = await exportActivity(scope, filter);
      saveBlob(blob, name || `faoliyat-jurnali-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (e) {
      notify.error(t("exportFailed"), { id: "activity-export", error: e });
    } finally {
      setExporting(false);
    }
  }

  const fields: FilterField[] = [
    { key: "section", label: t("section"), icon: IconTag, value: section, onChange: setSection, options: sectionOpts, empty: "", aiId: `${aiId}.section` },
    {
      key: "from",
      label: t("from"),
      icon: IconCalendar,
      node: <DatePicker value={from} onChange={setFrom} max={to || undefined} placeholder={t("datePh")} ariaLabel={t("from")} />,
      active: Boolean(from),
      clear: () => setFrom(""),
      chip: `${t("from")}: ${fmtDate(from, locale)}`,
      aiId: `${aiId}.from`,
    },
    {
      key: "to",
      label: t("to"),
      icon: IconCalendar,
      node: <DatePicker value={to} onChange={setTo} min={from || undefined} placeholder={t("datePh")} ariaLabel={t("to")} />,
      active: Boolean(to),
      clear: () => setTo(""),
      chip: `${t("to")}: ${fmtDate(to, locale)}`,
      aiId: `${aiId}.to`,
    },
  ];

  return (
    <div className="ppanel ajr" data-ai-target="profile:account-audit" data-ai-id={aiId} data-ai-type="section">
      <div className="ppanel__h ajr__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconClipboardCheck />
          </span>
          {title || t("title")}
          {cur && rows.length ? <span className="cx-count">{rows.length}{cur.hasMore ? "+" : ""}</span> : null}
        </b>
        <button type="button" className="btn btn--line btn--sm ajr__xls" onClick={() => void excel()} disabled={exporting} data-ai-id={`${aiId}.export`}>
          <IconDownload aria-hidden="true" />
          {exporting ? t("exporting") : t("export")}
        </button>
      </div>
      <p className="ppanel__note">{scope.kind === "me" ? t("lead") : t("leadOther")}</p>
      <FilterBar
        className="ppfilters"
        fields={fields}
        search={{ value: q, onChange: setQ, placeholder: t("searchPh"), aiId: `${aiId}.search` }}
        onReset={() => (setSection(""), setFrom(""), setTo(""), setQ(""))}
        aiId={`${aiId}.filters`}
      />
      {loading ? (
        <Skeleton rows={3} />
      ) : failed === key ? (
        <ErrorState title={t("loadFailed")} onRetry={() => setRetry((n) => n + 1)} compact />
      ) : !rows.length ? (
        filtered ? <EmptyState size="sm" icon={<IconSearch />} title={t("noMatch")} text={t("noMatchText")} /> : <EmptyState size="sm" icon={<IconClock />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <div className="alist pf-list" data-ai-private>
          {rows.map((e, i) => (
            <JournalRow key={e.id || i} e={e} history={scope.kind === "me"} />
          ))}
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
