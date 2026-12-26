"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import AdminTabs from "@/components/admin/AdminTabs";
import { useLocale, useTranslations } from "next-intl";
import StaffPerson from "@/components/ui/StaffPerson";
import { listAuditTrail, exportAuditTrailCsv, listAdminSecurityEvents, searchUsers, type ActivityEntry, type AuditFilters, type ModuleRecord } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import SearchSelect, { type SearchOption } from "@/components/SearchSelect";
import FilterBar, { type FilterField } from "@/components/filters/FilterBar";
import { ApiError, parseServerTime } from "@/lib/http";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import DatePicker from "@/components/DatePicker";
import { IconShieldCheck, IconLock, IconCheck, IconClipboardCheck, IconDownload, IconSearch, IconCalendar, IconUser, IconClipboardList, IconLayers, IconTag } from "@/components/icons";
import { dateTimeFull, shortDate } from "@/lib/date";
import { humanize } from "@/lib/labels";

import { humanText } from "@/lib/humanText";
type TextFilters = Required<Pick<AuditFilters, "userId" | "action" | "targetType" | "targetId">>;
const NO_TEXT: TextFilters = { userId: "", action: "", targetType: "", targetId: "" };
// userId is picked via SearchSelect (search by name/phone, not typed as a raw
// id) — kept out of this generic text-input loop, but still lands in the same
// `draft.userId`/`applied.userId` string the rest of the filter plumbing uses.
const TEXT_KEYS = ["action", "targetType", "targetId"] as const;
const TEXT_ICONS = { action: IconClipboardList, targetType: IconLayers, targetId: IconTag };
const isForbidden = (e: unknown) => e instanceof ApiError && e.status === 403;
const transient = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || (e.status >= 500 && e.status !== 501);

function fmt(s: string, locale: string) {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : dateTimeFull(s, locale);
}

type ChainState = "linked" | "linkedFar" | "outside" | "genesis" | "none";
const normHash = (h?: string) => (h ?? "").trim().toLowerCase();
const isGenesis = (h: string) => !h || /^0+$/.test(h) || h === "genesis";
const shortHash = (h: string) => (h.length > 12 ? `${h.slice(0, 10)}…` : h);

// Chain continuity as far as this list can show it. It only confirms that a
// row's previous_hash equals the event_hash of another row actually received;
// hashes are never recomputed, so a missing link means "not verifiable in this
// view" (date filter, paging, a record outside the list), never "tampered".
function chainStates(rows: ActivityEntry[]) {
  const ev = rows.map((r) => normHash(r.eventHash));
  const prev = rows.map((r) => normHash(r.previousHash));
  // The list order isn't documented: pick the direction whose neighbours link
  // more often, and fall back to the timestamps on a tie.
  let down = 0;
  let up = 0;
  prev.forEach((p, i) => {
    if (!p) return;
    if (i + 1 < rows.length && p === ev[i + 1]) down++;
    if (i > 0 && p === ev[i - 1]) up++;
  });
  let newestFirst = down >= up;
  if (down === up && rows.length > 1) {
    const first = parseServerTime(rows[0].createdAt);
    const last = parseServerTime(rows[rows.length - 1].createdAt);
    if (Number.isFinite(first) && Number.isFinite(last)) newestFirst = first >= last;
  }
  // How many rows carry each event hash (per-user chains and interleaved
  // writers link to rows that aren't adjacent).
  const counts = new Map<string, number>();
  for (const h of ev) if (h) counts.set(h, (counts.get(h) ?? 0) + 1);
  const states: ChainState[] = rows.map((_, i) => {
    if (!ev[i]) return "none";
    if (isGenesis(prev[i])) return "genesis";
    const j = newestFirst ? i + 1 : i - 1;
    if (j >= 0 && j < rows.length && ev[j] === prev[i]) return "linked";
    const others = (counts.get(prev[i]) ?? 0) - (ev[i] === prev[i] ? 1 : 0);
    return others > 0 ? "linkedFar" : "outside";
  });
  const count = (...s: ChainState[]) => states.filter((x) => s.includes(x)).length;
  const hashed = rows.length - count("none");
  return { states, hashed, linked: count("linked", "linkedFar"), total: hashed - count("genesis") };
}

// T3-10: anomaly alerts (suspicious logins etc.) from /admin/security-events.
// `onReady` fires once, the first time this panel's own fetch settles — the
// page below uses it (together with the main audit list's own first load)
// to hold a single skeleton until everything is ready, instead of each
// panel popping in on its own.
function Anomalies({ onReady }: { onReady?: () => void }) {
  const locale = useLocale();
  const t = useTranslations("admin.audit.anomalies");
  const tPerson = useTranslations("common.person");
  const [status, setStatus] = useState("all");
  const res = useResource(() => listAdminSecurityEvents(status === "all" ? undefined : status), [status]);
  const firedRef = useRef(false);
  useEffect(() => {
    if (res.status === "loading" || firedRef.current) return;
    firedRef.current = true;
    onReady?.();
  }, [res.status, onReady]);
  const opts = ["all", "new", "reviewed", "resolved"].map((s) => ({ value: s, label: t(`status.${s}`) }));
  const rows: ModuleRecord[] = res.data;
  const label = (r: ModuleRecord) => (t.has(`types.${r.recordType}`) ? t(`types.${r.recordType}`) : humanText(r.title || r.recordType, "type"));
  return (
    <div className="ppanel" data-ai-target="audit:anomalies">
      <div className="ppanel__h">
        <b>{t("title")}</b>
        <span className="advmuted">{res.status === "ready" ? rows.length : ""}</span>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      <FilterBar
        className="uf--tray uf--solo"
        fields={[{ key: "status", label: t("filter"), icon: IconShieldCheck, value: status, empty: "all", onChange: setStatus, options: opts, chip: null }]}
      />
      {res.status === "loading" ? (
        <Skeleton rows={2} />
      ) : res.status === "error" ? (
        <ErrorState compact title={t("error")} error={res.error} onRetry={res.refresh} />
      ) : !rows.length ? (
        <EmptyState icon={<IconShieldCheck />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <div className="alist">
          {rows.slice(0, 50).map((r) => {
            const p = r.payload as Record<string, unknown>;
            const meta = [p.previous_ip && p.current_ip ? `${String(p.previous_ip)} → ${String(p.current_ip)}` : "", fmt(r.createdAt, locale)].filter(Boolean).join(" · ");
            return (
              <div className="aitem" key={r.id}>
                <div className="aitem__m">
                  <b>{label(r)}</b>
                  <span className="aitem__meta">
                    {r.ownerUserId ? <>{t("user")} <StaffPerson id={r.ownerUserId} fallback={tPerson("unknown")} /> · </> : null}
                    {meta}
                  </span>
                </div>
                <div className="aitem__r"><em className={`atag${r.status === "new" ? "" : " atag--muted"}`}>{t.has(`status.${r.status}`) ? t(`status.${r.status}`) : humanText(r.status, "status")}</em></div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AdminAuditTrail() {
  const t = useTranslations("admin.audit");
  const tPerson = useTranslations("common.person");
  const locale = useLocale();
  const tc = useTranslations("chart");
  const tn = useTranslations("common.notify");
  // Date range (YYYY-MM-DD) applies at once; the text filters (user, action,
  // target type/id) apply on submit → GET /admin/audit-trail?…
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [draft, setDraft] = useState<TextFilters>(NO_TEXT);
  const [applied, setApplied] = useState<TextFilters>(NO_TEXT);
  const filters: AuditFilters = { dateFrom: from, dateTo: to, ...applied };
  const filterKey = JSON.stringify(filters);
  const [res, setRes] = useState<{ key: string; status: "ready" | "error" | "forbidden"; data: ActivityEntry[]; error?: unknown } | null>(null);
  const current = res && res.key === filterKey ? res : null;
  useEffect(() => {
    let alive = true;
    const f = JSON.parse(filterKey) as AuditFilters;
    listAuditTrail(f)
      .then((data) => alive && setRes({ key: filterKey, status: "ready", data }))
      .catch((e) => alive && setRes({ key: filterKey, status: isForbidden(e) ? "forbidden" : "error", data: [], error: e }));
    return () => {
      alive = false;
    };
  }, [filterKey]);
  const retryList = () => {
    const k = filterKey;
    return listAuditTrail(JSON.parse(k) as AuditFilters).then(
      (data) => setRes((cur) => (cur && cur.key !== k ? cur : { key: k, status: "ready", data })),
      (e: unknown) => setRes((cur) => (cur && cur.key !== k ? cur : { key: k, status: isForbidden(e) ? "forbidden" : "error", data: [], error: e })),
    );
  };
  const rows = useMemo(() => current?.data ?? [], [current]);
  const chain = useMemo(() => chainStates(rows), [rows]);
  const [exporting, setExporting] = useState(false);
  // Export is this page's own users.manage. Not offered while the log itself
  // answers 403, nor again after the export did (permission revoked).
  const [exportDenied, setExportDenied] = useState(false);
  const canExport = !exportDenied && current?.status !== "forbidden";
  const [names, setNames] = useState<Record<string, string>>({});
  const dirty = draft.userId.trim() !== applied.userId || TEXT_KEYS.some((k) => draft[k].trim() !== applied[k]);

  function commit() {
    setApplied({ userId: draft.userId.trim(), action: draft.action.trim(), targetType: draft.targetType.trim(), targetId: draft.targetId.trim() });
  }
  function apply(e: FormEvent) {
    e.preventDefault();
    commit();
  }
  function applyFromSheet(e: MouseEvent<HTMLFormElement>) {
    if (e.target instanceof Element && e.target.closest(".uf-card__apply")) commit();
  }
  function clearText(k: keyof TextFilters) {
    setDraft((d) => ({ ...d, [k]: "" }));
    setApplied((a) => ({ ...a, [k]: "" }));
  }
  function resetAll() {
    setFrom("");
    setTo("");
    setDraft(NO_TEXT);
    setApplied(NO_TEXT);
  }
  const findUsers = (q: string) =>
    searchUsers(q).then((list) => {
      const opts: SearchOption[] = list.map((u) => ({ value: u.id, label: u.name || u.lexgoId || u.phone, sub: u.phone }));
      setNames((cur) => {
        const next = { ...cur };
        for (const o of opts) next[o.value] = o.label;
        return next;
      });
      return opts;
    });
  // Never the raw id (UI law): the looked-up name, else the neutral word.
  const nameOf = (id: string) => names[id] || tPerson("unknown");
  const day = (iso: string) => (iso ? shortDate(iso, locale) : "…");
  const dateChip = from || to ? (from && from === to ? day(from) : `${day(from)} – ${day(to)}`) : null;

  const fields: FilterField[] = [
    {
      key: "from",
      label: t("from"),
      icon: IconCalendar,
      active: Boolean(from || to),
      chip: dateChip,
      clear: () => {
        setFrom("");
        setTo("");
      },
      node: <DatePicker value={from} onChange={setFrom} max={to || undefined} placeholder={t("from")} ariaLabel={t("from")} clearLabel={tc("clear")} />,
    },
    {
      key: "to",
      label: t("to"),
      icon: IconCalendar,
      chip: null,
      node: <DatePicker value={to} onChange={setTo} min={from || undefined} placeholder={t("to")} ariaLabel={t("to")} clearLabel={tc("clear")} />,
    },
    {
      key: "user",
      label: t("user"),
      icon: IconUser,
      active: Boolean(applied.userId),
      chip: applied.userId ? `${t("user")}: ${nameOf(applied.userId)}` : null,
      clear: () => clearText("userId"),
      node: (
        <SearchSelect
          value={draft.userId ? [draft.userId] : []}
          onChange={(v) => setDraft((d) => ({ ...d, userId: v[0] ?? "" }))}
          options={draft.userId ? [{ value: draft.userId, label: nameOf(draft.userId) }] : []}
          onSearch={findUsers}
          placeholder={t("userIdPh")}
          searchPlaceholder={t("userIdPh")}
          emptyText={t("noUsers")}
          ariaLabel={t("user")}
          removeLabel={t("reset")}
          single
        />
      ),
    },
    ...TEXT_KEYS.map((k): FilterField => ({
      key: k,
      label: t(`f.${k}`),
      icon: TEXT_ICONS[k],
      active: Boolean(applied[k]),
      chip: applied[k] ? `${t(`f.${k}`)}: ${applied[k]}` : null,
      clear: () => clearText(k),
      node: <input className="auditf__in" value={draft[k]} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} placeholder={t(`ph.${k}`)} aria-label={t(`f.${k}`)} enterKeyHint="search" />,
    })),
  ];

  // CSV of the filtered rows (GET …?export=csv, users.manage; the export itself is logged).
  async function exportCsv() {
    if (exporting) return;
    setExporting(true);
    try {
      const blob = await exportAuditTrailCsv(filters);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "lexgo-audit-trail.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      notify.dismiss("audit-export");
    } catch (e) {
      if (isForbidden(e)) setExportDenied(true);
      notify.error(t("exportFailed"), {
        id: "audit-export",
        error: e,
        map: { 403: t("forbiddenText") },
        action: transient(e) ? { label: tn("retry"), onClick: () => void exportCsv() } : undefined,
      });
    } finally {
      setExporting(false);
    }
  }
  const [copied, setCopied] = useState<string | null>(null);

  // Anomalies and the main log are two independently-fetched panels; without
  // this the page used to visibly assemble in two steps (whichever resolves
  // first pops in while the other still shows its own skeleton). Both stay
  // mounted throughout — so their fetches always run — but are hidden behind
  // one shared skeleton until each has settled at least once; after that,
  // each panel's own later refetches (e.g. changing a filter) behave exactly
  // as before.
  const [anomReady, setAnomReady] = useState(false);
  const handleAnomReady = useCallback(() => setAnomReady(true), []);
  const pageReady = anomReady && current !== null;

  function copy(key: string, hash: string) {
    navigator.clipboard?.writeText(hash).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    }).catch(() => {});
  }

  return (
    <>
    <AdminTabs set="audit" />
    {!pageReady ? (
      <div className="ppanel">
        <Skeleton rows={6} />
      </div>
    ) : null}
    <div style={pageReady ? undefined : { display: "none" }}>
    <Anomalies onReady={handleAnomReady} />
    <div className="ppanel">
      <div className="ppanel__h">
        <b>{t("title")}</b>
        <span className="audit__hact">
          <span className="advmuted">{rows.length}</span>
          {canExport ? (
            <button type="button" className="btn btn--line btn--sm" onClick={exportCsv} disabled={exporting} data-ai-target="button:export-audit">
              <IconDownload />
              {exporting ? t("exporting") : t("export")}
            </button>
          ) : null}
        </span>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      <p className="ppanel__note audit__append"><IconLock />{t("appendOnly")}</p>
      <form className="auditf" onSubmit={apply} onClickCapture={applyFromSheet}>
        <FilterBar
          className="uf--tray"
          fields={fields}
          onReset={resetAll}
          aiTarget="audit:filters"
          extra={
            <button type="submit" className="btn btn--pri" disabled={!dirty}>
              <IconSearch />
              {t("apply")}
            </button>
          }
        />
      </form>
      {!current ? (
        <Skeleton rows={5} />
      ) : current.status === "forbidden" ? (
        <EmptyState icon={<IconLock />} title={t("forbidden")} text={t("forbiddenText")} />
      ) : current.status === "error" ? (
        <ErrorState error={current.error} onRetry={retryList} />
      ) : !rows.length ? (
        <EmptyState icon={<IconShieldCheck />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <>
          <p className="ppanel__note">
            {!chain.hashed
              ? t("noHashes")
              : chain.total
                ? `${t("chainSummary", { linked: chain.linked, total: chain.total })} ${t("chainNote")}`
                : t("chainNote")}
          </p>
          <div className="alist" data-ai-target="audit:list">
            {rows.map((a, i) => {
              const rowKey = a.id || a.eventHash || String(i);
              const state = chain.states[i];
              const hash = a.eventHash;
              return (
                <div className="creq audit__row" key={rowKey}>
                  <span className="creq__st" />
                  <div className="creq__m">
                    <b>{a.action ? humanize(a.action) : "—"}{locale === "uz" && a.titleUz ? <small className="advmuted"> · {a.titleUz}</small> : null}</b>
                    <span>{[(locale === "uz" && a.descriptionUz) || a.detail, a.ip, fmt(a.createdAt, locale)].filter(Boolean).join(" · ")}</span>
                    {a.userId || a.targetType ? (
                      <span className="audit__who">
                        {a.userId ? <span>{t("user")}: <StaffPerson id={a.userId} fallback={tPerson("unknown")} /></span> : null}
                        {/* The target's type only — its id is a UUID (UI law). */}
                        {a.targetType ? <span>{t("target")}: <b>{humanize(a.targetType)}</b></span> : null}
                      </span>
                    ) : null}
                    {hash ? (
                      <span className="audit__hash">
                        <code title={`${t("hash")}: ${hash}`}>#{shortHash(hash)}</code>
                        {a.previousHash ? <code title={`${t("prevHash")}: ${a.previousHash}`}>← {shortHash(a.previousHash)}</code> : null}
                        <button
                          type="button"
                          className="audit__copy"
                          onClick={() => copy(rowKey, hash)}
                          aria-label={t("copyHash")}
                          title={copied === rowKey ? t("copied") : t("copyHash")}
                        >
                          {copied === rowKey ? <IconCheck /> : <IconClipboardCheck />}
                        </button>
                      </span>
                    ) : null}
                  </div>
                  {(chain.hashed && state) || (a.outcome && a.outcome !== "success") ? (
                    <div className="creq__side">
                      {a.outcome && a.outcome !== "success" ? (
                        <span className={`creq__badge audit__outcome audit__outcome--${/fail|deni|error|block|reject/i.test(a.outcome) ? "bad" : "ok"}`}>
                          {t.has(`outcome.${a.outcome}`) ? t(`outcome.${a.outcome}`) : /fail|deni|error|block|reject/i.test(a.outcome) ? t("outcome.failed") : t.has("outcomeOther") ? t("outcomeOther") : "—"}
                        </span>
                      ) : null}
                      {chain.hashed && state ? (
                        <span className={`creq__badge audit__chain audit__chain--${state}`} title={t(`chainHint.${state}`)}>
                          {t(`chain.${state}`)}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
    </div>
    </>
  );
}
