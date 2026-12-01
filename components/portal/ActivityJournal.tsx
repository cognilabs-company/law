"use client";

import "./profile1920.css";
import "./accountSettings.css";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatChangeValue, JOURNAL_PAGE, listMyActivityPage, type ActivityChange, type JournalEntry } from "@/lib/services/accountActivity";
import { dateOnly, localDay, timeOnly } from "@/lib/date";
import { statusLabel } from "@/lib/labels";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import FilterBar from "@/components/filters/FilterBar";
import { IconChevronDown, IconClipboardCheck, IconClock, IconSearch, IconTag } from "@/components/icons";

// next: where the following page starts — the server's own offset + limit
// (it may leave refresh noise out of a page, so the rows shown can be fewer).
type State = { items: JournalEntry[]; hasMore: boolean; next: number; status: "loading" | "ready" | "error"; error?: unknown; more: "" | "busy" | "failed"; at: number };

// The personal activity journal (TEZKOR_HIMOYA_ACCOUNT_SETTINGS 2026-11-28
// §4): GET /users/me/activity, 50 at a time, appended until has_more is
// false. Days → time → section → action → the changed fields, which open
// into a Before / After list with their labels. Values are plain text
// (lib/services/accountActivity formatChangeValue): an em dash for nothing,
// Yes / No for booleans, never raw JSON or HTML, and never an API path.
// Older entries without structured changes stay readable as they are —
// nothing is made up for them.
export default function ActivityJournal(): ReactElement {
  const t = useTranslations("accountSettings.journal");
  const tl = useTranslations("portal.client.profile.log");
  const tx = useTranslations("lxProfile.auditTypes");
  const tc = useTranslations("portal.common");
  const locale = useLocale();
  const [st, setSt] = useState<State>({ items: [], hasMore: false, next: 0, status: "loading", more: "", at: 0 });
  const [attempt, setAttempt] = useState(0);
  const [section, setSection] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let alive = true;
    listMyActivityPage(0, JOURNAL_PAGE)
      .then((p) => alive && setSt({ items: p.items, hasMore: p.hasMore, next: p.offset + p.limit, status: "ready", more: "", at: Date.now() }))
      .catch((error) => alive && setSt({ items: [], hasMore: false, next: 0, status: "error", error, more: "", at: Date.now() }));
    return () => {
      alive = false;
    };
  }, [attempt]);

  const loadMore = useCallback(async () => {
    if (st.more === "busy") return;
    setSt((s) => ({ ...s, more: "busy" }));
    try {
      const p = await listMyActivityPage(st.next || st.items.length, JOURNAL_PAGE);
      setSt((s) => {
        const seen = new Set(s.items.map((x) => x.id).filter(Boolean));
        const fresh = p.items.filter((x) => !x.id || !seen.has(x.id));
        const next = p.offset + p.limit;
        // Stop when the server says so, or when it stops moving forward.
        return { ...s, items: [...s.items, ...fresh], hasMore: p.hasMore && next > s.next, next, more: "" };
      });
    } catch {
      setSt((s) => ({ ...s, more: "failed" }));
    }
  }, [st.items.length, st.more, st.next]);

  const actionLabel = useCallback(
    (e: JournalEntry) => {
      const a = e.action;
      if (locale === "uz" && e.title) return e.title;
      if (a && t.has(`actions.${a}`)) return t(`actions.${a}`);
      if (a && tl.has(a)) return tl(a);
      if (a && tx.has(a)) return tx(a);
      return e.title || a.replace(/[_.]/g, " ") || "—";
    },
    [locale, t, tl, tx],
  );

  const sections = useMemo(() => Array.from(new Set(st.items.map((x) => x.section).filter(Boolean))), [st.items]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return st.items.filter((e) => {
      if (section && e.section !== section) return false;
      if (!needle) return true;
      const hay = [actionLabel(e), e.title, e.description, e.section, ...e.changes.map((c) => `${c.label} ${c.field}`)].join(" ").toLowerCase();
      return hay.includes(needle);
    });
  }, [st.items, section, q, actionLabel]);

  // Rows grouped by the reader's local day, newest first as sent.
  const days = useMemo(() => {
    const out: { day: string; at: string; items: JournalEntry[] }[] = [];
    for (const e of rows) {
      const day = e.createdAt ? localDay(e.createdAt) : "";
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(e);
      else out.push({ day, at: e.createdAt, items: [e] });
    }
    return out;
  }, [rows]);
  // "Today" / "Yesterday" as of when the list was read.
  const today = st.at ? localDay(st.at) : "";
  const yesterday = st.at ? localDay(st.at - 86_400_000) : "";
  const dayTitle = (d: { day: string; at: string }) => (!d.day ? "—" : d.day === today ? t("today") : d.day === yesterday ? t("yesterday") : dateOnly(d.at, locale));

  const words = { yes: t("yes"), no: t("no") };
  const valueOf = (c: ActivityChange, v: unknown) => (typeof v === "string" && /(^|_)status$/.test(c.field) && v ? statusLabel(tc, v, undefined, v) : formatChangeValue(v, words));

  return (
    <div className="ppanel acs" data-ai-target="profile:account-audit" data-ai-id="profile.activity-journal" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t">
          <span className="pico">
            <IconClipboardCheck />
          </span>
          {t("title")}
          {st.status === "ready" && st.items.length ? <span className="cx-count">{rows.length}</span> : null}
        </b>
      </div>
      <p className="ppanel__note">{t("lead")}</p>
      {st.items.length ? (
        <FilterBar
          className="ppfilters"
          fields={
            sections.length > 1
              ? [{ key: "section", label: t("section"), icon: IconTag, value: section, onChange: setSection, options: [{ value: "", label: t("allSections") }, ...sections.map((s) => ({ value: s, label: s }))], empty: "" }]
              : []
          }
          search={{ value: q, onChange: setQ, placeholder: t("searchPh") }}
          count={rows.length}
        />
      ) : null}
      {st.status === "loading" ? (
        <Skeleton rows={3} />
      ) : st.status === "error" ? (
        <ErrorState error={st.error} onRetry={() => setAttempt((x) => x + 1)} compact />
      ) : !st.items.length ? (
        <EmptyState icon={<IconClock />} title={t("empty")} text={t("emptyText")} />
      ) : !rows.length ? (
        <EmptyState icon={<IconSearch />} title={t("noMatch")} text={t("noMatchText")} />
      ) : (
        <div className="ajr" data-ai-private>
          {days.map((d) => (
            <section className="ajr__day" key={d.day || "none"} aria-label={dayTitle(d)}>
              <h4 className="ajr__dayh">{dayTitle(d)}</h4>
              <ol className="ajr__list">
                {d.items.map((e, i) => {
                  const id = e.id || `${e.createdAt}-${i}`;
                  const isOpen = !!open[id];
                  const failed = /^(fail|failed|error|denied)$/i.test(e.outcome);
                  return (
                    <li className={`ajr__item${failed ? " is-failed" : ""}`} key={id}>
                      <time className="ajr__time" dateTime={e.createdAt}>
                        {e.createdAt ? timeOnly(e.createdAt, locale) : "—"}
                      </time>
                      <div className="ajr__card">
                        <div className="ajr__head">
                          {e.section ? <span className="ajr__sec">{e.section}</span> : null}
                          {failed ? <em className="acs-st acs-st--err">{t("failed")}</em> : null}
                        </div>
                        <b className="ajr__title">{actionLabel(e)}</b>
                        {locale === "uz" && e.description && e.description !== e.title ? <span className="ajr__desc">{e.description}</span> : null}
                        {e.changes.length ? (
                          <>
                            <button type="button" className="ajr__more" aria-expanded={isOpen} aria-controls={`ajr-${id}`} onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))}>
                              {isOpen ? t("hide") : t("changes", { n: e.changes.length })}
                              <IconChevronDown />
                            </button>
                            {isOpen ? (
                              <dl className="ajr__chg" id={`ajr-${id}`}>
                                {e.changes.map((c, k) => (
                                  <div className="ajr__row" key={`${c.field}-${k}`}>
                                    <dt className="ajr__lbl">{c.label || c.field.replace(/[_.]/g, " ")}</dt>
                                    <dd className="ajr__was">
                                      <small>{t("before")}</small>
                                      <span>{valueOf(c, c.before)}</span>
                                    </dd>
                                    <dd className="ajr__now">
                                      <small>{t("after")}</small>
                                      <span>{valueOf(c, c.after)}</span>
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
          {st.hasMore ? (
            <div className="ajr__foot">
              {st.more === "failed" ? <p className="ajr__err" role="alert">{t("moreFailed")}</p> : null}
              <button type="button" className="btn btn--line btn--sm" onClick={() => void loadMore()} disabled={st.more === "busy"}>
                {st.more === "busy" ? t("loadingMore") : t("loadMore")}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
