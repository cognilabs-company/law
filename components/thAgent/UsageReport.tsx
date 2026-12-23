"use client";

import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtNum, fmtPct } from "@/lib/date";
import Segmented from "@/components/ui/Segmented";
import { EmptyState, ErrorState } from "@/components/portal/DataState";
import { IconChartBar, IconLock, IconRefresh } from "@/components/icons";
import CeoTabs, { canSeeCeoPlatform } from "@/components/admin/exec/CeoTabs";
import "@/components/admin/exec/exec.css";
import { ApiError } from "@/lib/http";
import { agentMinutes, root, unchangedShare, useData, type Report } from "./model";
import "./thAgent.css";

const SPANS = ["7", "30", "90"] as const;

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <section className="ceo-sec" aria-labelledby={`thu-${id}`}>
      <header className="ceo-sec__h">
        <div className="ceo-sec__tt">
          <h2 id={`thu-${id}`}>{title}</h2>
          {lead ? <p>{lead}</p> : null}
        </div>
      </header>
      <div className="ceo-sec__b">{children}</div>
    </section>
  );
}

// TH AI Agent adoption for executives (GET /agent/assistant/usage?days=N,
// Asia/Tashkent days). Usage time is recorded agent work plus voice per
// active professional-day — not screen time. A missing value is "—", never 0;
// the texts with no baseline stay apart from edited and unchanged.
export default function UsageReport() {
  const { session, ready } = useAuth();
  const t = useTranslations("thAgent.usage");
  const allowed = canSeeCeoPlatform(session);
  if (ready && !allowed) {
    return (
      <div className="ceo">
        <EmptyState icon={<IconLock />} title={t("deniedTitle")} text={t("deniedText")} />
      </div>
    );
  }
  return <Body enabled={ready && allowed} />;
}

function Body({ enabled }: { enabled: boolean }) {
  const t = useTranslations("thAgent.usage");
  const locale = useLocale();
  const [days, setDays] = useState<(typeof SPANS)[number]>("30");
  const q = useData<Report>(enabled ? `${root}/usage?days=${days}` : null);
  const r = q.data;
  const num = (n: number | null | undefined, d = 0) => (n == null || !Number.isFinite(n) ? "—" : fmtNum(n, locale, d) || "0");
  const min = (n: number | null | undefined) => agentMinutes(n, locale, t("min"));
  const share = r ? unchangedShare(r) : null;
  const top = Math.max(1, ...(r?.daily ?? []).map((d) => d.completed));

  let body: ReactNode;
  if (!r && !q.error) {
    body = (
      <div className="ceo-sk" aria-hidden="true">
        <div className="ceo-sk__figs"><span /><span /><span /><span /><span /></div>
        <div className="ceo-sk__sec"><span className="ceo-sk__h" /><span className="ceo-sk__row" /><span className="ceo-sk__row" /></div>
      </div>
    );
  } else if (!r && (q.status === 403 || q.status === 404)) {
    body = <EmptyState icon={<IconLock />} title={t("deniedTitle")} text={t("deniedText")} />;
  } else if (!r) {
    body = <ErrorState error={new ApiError(q.status || 0)} onRetry={q.reload} title={t("failed")} />;
  } else {
    const kpis: [string, number | null][] = [
      ["activeNow", r.active_now],
      ["users", r.active_users],
      ["advocates", r.advocates],
      ["jurists", r.jurists],
      ["runs", r.runs],
      ["completed", r.completed],
      ["perDay", r.daily_average],
      ["tasks", r.tasks],
      ["voiceUsers", r.voice_users],
    ];
    body = (
      <>
        <dl className="ceo-kpis ex-kpis thu-kpis">
          {kpis.map(([k, v]) => (
            <div key={k}>
              <dt>{t(`kpi.${k}`)}</dt>
              <dd className="ceo-kpis__v">{num(v, k === "perDay" ? 2 : 0)}</dd>
              <dd className="ceo-kpis__s">{t(`kpiNote.${k}`)}</dd>
            </div>
          ))}
        </dl>

        <Section id="time" title={t("timeTitle")} lead={t("timeLead")}>
          <dl className="ceo-figs thu-figs">
            {(["avg_agent_minutes", "avg_advocate_minutes", "avg_jurist_minutes", "avg_voice_minutes"] as const).map((k) => (
              <div key={k}>
                <dt>{t(`time.${k}`)}</dt>
                <dd>{min(r[k])}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section id="edits" title={t("editsTitle")} lead={t("editsLead")}>
          <dl className="ceo-figs thu-figs">
            <div><dt>{t("unchanged")}</dt><dd>{num(r.unchanged)}</dd></div>
            <div><dt>{t("edited")}</dt><dd>{num(r.edited)}</dd></div>
            <div><dt>{t("unknown")}</dt><dd>{num(r.unknown_baseline)}</dd></div>
            <div><dt>{t("avgChange")}</dt><dd>{r.avg_change_percent == null ? "—" : fmtPct(r.avg_change_percent, locale, 1)}</dd></div>
          </dl>
          {share == null ? (
            <p className="ex-muted ex-gap">{t("noCompare")}</p>
          ) : (
            <div className="thu-share ex-gap">
              <div className="thu-bar" role="img" aria-label={t("shareAria", { n: share })}>
                <i style={{ width: `${share}%` }} />
              </div>
              <p className="ex-muted">{t("share", { n: share })}</p>
            </div>
          )}
        </Section>

        <Section id="daily" title={t("dailyTitle")} lead={t("dailyLead")}>
          {r.daily?.length ? (
            <div className="ceo-tablewrap">
              <table className="ceo-table thu-table">
                <caption className="sr-only">{t("dailyTitle")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("col.date")}</th>
                    <th scope="col" className="ex-num">{t("col.users")}</th>
                    <th scope="col" className="ex-num">{t("col.runs")}</th>
                    <th scope="col">{t("col.completed")}</th>
                    <th scope="col" className="ex-num">{t("col.voice")}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.daily.map((d) => (
                    <tr key={d.date}>
                      <th scope="row">{fmtDate(d.date, locale)}</th>
                      <td className="ex-num">{num(d.users)}</td>
                      <td className="ex-num">{num(d.runs)}</td>
                      <td>
                        <span className="thu-day">
                          <span className="ex-num">{num(d.completed)}</span>
                          <span className="thu-bar thu-bar--sm" aria-hidden="true"><i style={{ width: `${Math.round((100 * d.completed) / top)}%` }} /></span>
                        </span>
                      </td>
                      <td className="ex-num">{num(d.voice_minutes, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="ex-muted">{t("noDays")}</p>
          )}
        </Section>
      </>
    );
  }

  return (
    <div className="ceo ex-ceo thu">
      <CeoTabs current="agent" />
      <article className="ceo-sheet is-ready" aria-busy={!r && !q.error}>
        <header className="ceo-head ex-head">
          <div className="ex-head__row">
            <div>
              <h1 className="ex-title">{t("title")}</h1>
              <p className="ceo-head__meta">{t("meta", { days })}</p>
            </div>
            <button type="button" className="btn btn--line btn--sm" onClick={q.reload}>
              <IconRefresh aria-hidden="true" />
              {t("refresh")}
            </button>
          </div>
          <div className="ceo-range">
            <Segmented value={days} onChange={setDays} label={t("period")} size="sm" options={SPANS.map((d) => ({ value: d, label: t("days", { n: Number(d) }) }))} />
          </div>
        </header>
        {body}
        {r ? <p className="ex-muted ex-gap thu-foot"><IconChartBar aria-hidden="true" /> {t("foot")}</p> : null}
      </article>
    </div>
  );
}
