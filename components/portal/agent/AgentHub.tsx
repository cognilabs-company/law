"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import CheckBox from "@/components/CheckBox";
import TimePicker from "@/components/TimePicker";
import Segmented from "@/components/ui/Segmented";
import InlineAlert from "@/components/ui/InlineAlert";
import { notify } from "@/lib/toast";
import { fmtUzs } from "@/lib/money";
import { fmtDateTime, fmtDuration, fmtNum } from "@/lib/date";
import { isAborted, logApiError } from "@/lib/http";
import { IconBell, IconCoins, IconStar, IconTrendingUp, IconClipboardCheck, IconPhone, IconShield, IconLightbulb, IconAlert } from "@/components/icons";
import AgentVoice from "./AgentVoice";
import {
  getBriefingSettings,
  listAgentCalls,
  getRatingAdvice,
  getTodayBriefing,
  getTrainingConsent,
  getVoiceInfo,
  saveBriefingSettings,
  setTrainingConsent,
  settingFieldOf,
  type AgentAnalytics,
  type AgentCall,
  type Briefing,
  type BriefingPatch,
  type BriefingSettings,
  type RatingAdvice,
  type TrainingConsent,
  type VoiceInfo,
  type VoiceLang,
} from "@/lib/services/lawyerAgent";
import "./agentHub.css";

import { freeText } from "@/lib/humanText";
// One card's data: undefined while it loads, null when the server keeps that
// part switched off. A failed read is told apart, so the card can offer a retry.
function useCard<T>(load: (signal: AbortSignal) => Promise<T | null>, scope: string) {
  const [data, setData] = useState<T | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const ac = useRef<AbortController | null>(null);
  const run = useCallback(() => {
    ac.current?.abort();
    const c = new AbortController();
    ac.current = c;
    load(c.signal).then(
      (v) => {
        if (c.signal.aborted) return;
        setData(v);
        setFailed(false);
      },
      (e) => {
        if (isAborted(e) || c.signal.aborted) return;
        logApiError(scope, e);
        setFailed(true);
      },
    );
  }, [load, scope]);
  useEffect(() => {
    run();
    return () => ac.current?.abort();
  }, [run]);
  const retry = () => {
    setFailed(false);
    run();
  };
  return { data, setData, failed, retry };
}

function CardLoading({ main = false, h = 180 }: { main?: boolean; h?: number }) {
  return (
    <div className={`lx-card ${main ? "lxp-main" : "lxp-rail"} agh__load`} aria-hidden="true">
      <span className="skel__r" style={{ height: 22, width: "55%" }} />
      <span className="skel__r" style={{ height: h }} />
    </div>
  );
}

function CardFailed({ title, onRetry, aiId, main = false }: { title: string; onRetry: () => void; aiId: string; main?: boolean }) {
  const t = useTranslations("agentHub");
  return (
    <section className={`lx-card ${main ? "lxp-main" : "lxp-rail"}`}>
      <h2 className="agh__ft">{title}</h2>
      <InlineAlert tone="error" compact action={{ label: t("retry"), onClick: onRetry, aiId: `${aiId}.retry` }} aiId={`${aiId}.error`}>
        {t("loadFailed")}
      </InlineAlert>
    </section>
  );
}

// The lawyer agent's own tab on the AI page (FINAL contract 2026-12-07):
// talk to the agent, today's briefing and its settings, money waiting for
// clients and the rating block, rating advice, the agent's calls and the
// training-data consent. Each card hides itself while its server flag is off.
export default function AgentHub({ role, analytics, analyticsFailed = false, onRetry }: { role: "advocate" | "lawyer"; analytics: AgentAnalytics | null; analyticsFailed?: boolean; onRetry: () => void }) {
  const t = useTranslations("agentHub");
  const locale = useLocale();
  const voice = useCard<VoiceInfo>(getVoiceInfo, "agent voice info");
  const settings = useCard<BriefingSettings>(getBriefingSettings, "agent settings");
  const briefing = useCard<Briefing>(getTodayBriefing, "agent briefing");
  const calls = useCard<AgentCall[]>(listAgentCalls, "agent calls");
  const advice = useCard<RatingAdvice>(getRatingAdvice, "agent rating advice");
  const consent = useCard<TrainingConsent>(getTrainingConsent, "agent training consent");

  const a = analytics;
  const r = a?.rating ?? null;
  const num = (v: number | null, d = 0) => (v === null ? "—" : fmtNum(v, locale, d));
  const defaultLang: VoiceLang = locale === "ru" ? "ru" : "uz";

  return (
    <div className="lxp agh" data-ai-id="agent.hub">
      {!a && analyticsFailed ? (
        <InlineAlert tone="error" action={{ label: t("retry"), onClick: onRetry, aiId: "agent.analytics.retry" }} aiId="agent.analytics.error">
          {t("kpiFailed")}
        </InlineAlert>
      ) : null}
      {!a && !analyticsFailed ? (
        <div className="lxs-kpis lxp-kpis" aria-hidden="true">
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className="skel__r agh__kload" />
          ))}
        </div>
      ) : null}
      {a ? (
      <div className="lxs-kpis lxp-kpis" data-ai-id="agent.analytics">
        <div className="lxs-kpi is-static lxs-kpi--pri">
          <span className="lxs-kpi__top">
            <span className="lxs-kpi__ic">
              <IconCoins />
            </span>
          </span>
          <span className="lxs-kpi__l">{t("kpi.awaiting")}</span>
          <b className="lxs-kpi__v sx-num">
            {fmtUzs(a.awaitingAmount)} <small>{t("sum")}</small>
          </b>
          <span className="lxs-kpi__note">{t("kpi.awaitingNote", { n: a.awaitingOrders })}</span>
        </div>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__top">
            <span className="lxs-kpi__ic">
              <IconStar />
            </span>
          </span>
          <span className="lxs-kpi__l">{t("kpi.rating")}</span>
          <b className="lxs-kpi__v sx-num">{r && r.publicRating !== null ? num(r.publicRating, 1) : "—"}</b>
          <span className="lxs-kpi__note">{r ? t("kpi.ratingNote", { n: r.reviewsCount, avg: num(r.reviewsAverage, 1) }) : t("kpi.noRating")}</span>
        </div>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__top">
            <span className="lxs-kpi__ic">
              <IconTrendingUp />
            </span>
          </span>
          <span className="lxs-kpi__l">{t("kpi.score")}</span>
          <b className="lxs-kpi__v sx-num">{r ? num(r.overallScore, 1) : "—"}</b>
          <span className="lxs-kpi__note">{r ? t("kpi.scoreNote", { rank: num(r.rankingScore, 1), conf: r.confidence === null ? "—" : `${fmtNum(r.confidence * 100, locale)}%` }) : ""}</span>
        </div>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__top">
            <span className="lxs-kpi__ic">
              <IconClipboardCheck />
            </span>
          </span>
          <span className="lxs-kpi__l">{t("kpi.approvals")}</span>
          <b className="lxs-kpi__v sx-num">{num(a.pendingApprovals)}</b>
          <span className="lxs-kpi__note">{a.overdueTasks ? t("kpi.overdue", { n: a.overdueTasks }) : t("kpi.tasks", { n: a.openTasks ?? 0 })}</span>
        </div>
      </div>
      ) : null}

      <div className="lxs-grid lxp-grid">
        <div className="lxs-col">
          {voice.data ? <AgentVoice info={voice.data} role={role} defaultLang={defaultLang} /> : voice.failed ? <CardFailed main title={t("voice.title")} onRetry={voice.retry} aiId="agent.voice" /> : voice.data === undefined ? <CardLoading main h={96} /> : null}
          {advice.data?.tips.length ? <AdviceCard advice={advice.data} /> : advice.failed ? <CardFailed main title={t("advice.title")} onRetry={advice.retry} aiId="agent.rating-advice" /> : advice.data === undefined ? <CardLoading main /> : null}
          {advice.data?.status === "profile_missing" ? (
            <section className="lx-card lxp-main">
              <header className="lxs-h">
                <span className="lxs-h__ic" aria-hidden="true">
                  <IconLightbulb />
                </span>
                <div className="lxs-h__t">
                  <h2>{t("advice.title")}</h2>
                  <small>{t("advice.profileMissing")}</small>
                </div>
              </header>
              <Link className="btn btn--line btn--sm agh__self" href={`/portal/${role}/profile`}>
                {t("advice.fillProfile")}
              </Link>
            </section>
          ) : null}
        </div>
        <div className="lxs-col">
          {settings.data ? <BriefingCard settings={settings.data} briefing={briefing.data ?? null} onSettings={settings.setData} onBriefing={briefing.setData} /> : settings.failed ? <CardFailed title={t("briefing.title")} onRetry={() => { settings.retry(); briefing.retry(); }} aiId="agent.settings" /> : settings.data === undefined ? <CardLoading h={220} /> : null}
          {calls.data ? <CallsCard calls={calls.data} role={role} /> : calls.failed ? <CardFailed title={t("calls.title")} onRetry={calls.retry} aiId="agent.calls" /> : calls.data === undefined ? <CardLoading /> : null}
          {consent.data ? <ConsentCard consent={consent.data} onChange={consent.setData} /> : consent.failed ? <CardFailed title={t("consent.title")} onRetry={consent.retry} aiId="agent.training-consent" /> : consent.data === undefined ? <CardLoading h={120} /> : null}
        </div>
      </div>
    </div>
  );

}

function AdviceCard({ advice }: { advice: RatingAdvice }) {
  const t = useTranslations("agentHub");
  const locale = useLocale();
  const num = (v: number | null, d = 0) => (v === null ? "—" : fmtNum(v, locale, d));
  return (
    <section className="lx-card lxp-main" aria-labelledby="agh-adv" data-ai-id="agent.rating-advice">
      <header className="lxs-h">
        <span className="lxs-h__ic" aria-hidden="true">
          <IconLightbulb />
        </span>
        <div className="lxs-h__t">
          <h2 id="agh-adv">{t("advice.title")}</h2>
          <small>{t("advice.lead")}</small>
        </div>
      </header>
      <ul className="agh__tips">
        {advice.tips.map((tip) => (
          <li key={tip.key || tip.title} className={`agh__tip agh__tip--${tip.kind}`}>
            <div className="agh__tiph">
              {tip.kind === "risk" ? <IconAlert aria-hidden="true" /> : <IconTrendingUp aria-hidden="true" />}
              <b>{tip.title || tip.action}</b>
              {tip.delta !== null ? (
                <span className={`agh__delta${tip.delta < 0 ? " is-down" : ""}`}>
                  {tip.current !== null && tip.projected !== null ? t("advice.impact", { from: num(tip.current, 1), to: num(tip.projected, 1) }) : `${tip.delta > 0 ? "+" : ""}${num(tip.delta, 1)}`}
                </span>
              ) : null}
            </div>
            {tip.reason ? <p className="agh__why">{freeText(tip.reason, "reason")}</p> : null}
            {tip.action && tip.title ? (
              <p>
                <span className="agh__lbl">{t("advice.do")}</span> {tip.action}
              </p>
            ) : null}
            {tip.effect ? (
              <p>
                <span className="agh__lbl">{t("advice.effect")}</span> {tip.effect}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function BriefingCard({ settings, briefing, onSettings, onBriefing }: { settings: BriefingSettings; briefing: Briefing | null; onSettings: (s: BriefingSettings) => void; onBriefing: (b: Briefing | null) => void }) {
  const t = useTranslations("agentHub");
  const [busy, setBusy] = useState(false);
  // A counter this page has no words for is left out rather than shown raw.
  const counts = (briefing?.counts ?? []).filter((c) => t.has(`briefing.count.${c.key}`));
  async function save(p: BriefingPatch) {
    if (busy) return;
    setBusy(true);
    try {
      const next = await saveBriefingSettings(p);
      onSettings(next);
      notify.success(t("settings.saved"), { id: "agent-settings" });
      if (p.briefingOn !== undefined) getTodayBriefing().then(onBriefing, () => undefined);
    } catch (e) {
      const field = settingFieldOf(e);
      notify.error(field ? t("settings.badField") : t("settings.error"), { id: "agent-settings", error: field ? undefined : e });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="lx-card lxp-rail agh__brief" aria-labelledby="agh-brief" data-ai-id="agent.settings">
      <header className="lxs-h lxs-h--flat">
        <span className="lxs-h__ic" aria-hidden="true">
          <IconBell />
        </span>
        <div className="lxs-h__t">
          <h2 id="agh-brief">{t("briefing.title")}</h2>
          <small>{settings.briefingOn ? t("briefing.at", { time: settings.briefingTime }) : t("briefing.off")}</small>
        </div>
      </header>
      {settings.briefingOn && briefing ? (
        <div className="agh__today" data-ai-id="agent.briefing">
          {counts.length ? (
            <ul className="agh__counts">
              {counts.map((c) => (
                <li key={c.key}>
                  <b className="sx-num">{c.n}</b>
                  <span>{t(`briefing.count.${c.key}`)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="agh__lines">
            {briefing.lines.map((l, i) => (
              <p key={i} className={l.startsWith("- ") ? "is-item" : ""}>
                {l.replace(/^- /, "")}
              </p>
            ))}
          </div>
          <p className="agh__hint">{t("briefing.later")}</p>
        </div>
      ) : null}

      <CheckBox checked={settings.briefingOn} onChange={(on) => void save({ briefingOn: on })} disabled={busy}>
        {t("settings.briefingOn")}
      </CheckBox>
      {settings.briefingOn ? (
        <div className="agh__set">
          <div className="agh__row">
            <span id="agh-time">{t("settings.time")}</span>
            <TimePicker value={settings.briefingTime} onChange={(v) => { if (v && v !== settings.briefingTime) void save({ briefingTime: v }); }} placeholder="08:00" ariaLabel={t("settings.time")} disabled={busy} step={15} />
          </div>
          <div className="agh__row agh__row--col">
            <span id="agh-chan">{t("settings.channel")}</span>
            <Segmented<"push" | "voice">
              value={settings.briefingVoice ? "voice" : "push"}
              onChange={(v) => void save({ briefingVoice: v === "voice" })}
              labelledBy="agh-chan"
              size="sm"
              full
              disabled={busy}
              options={[
                { value: "push", label: t("settings.push"), aiId: "agent.settings.channel.push" },
                { value: "voice", label: t("settings.voice"), aiId: "agent.settings.channel.voice" },
              ]}
            />
          </div>
        </div>
      ) : null}
      <div className="agh__set">
        <div className="agh__row agh__row--col">
          <span>{t("settings.quiet")}</span>
          <div className="agh__pair">
            <TimePicker value={settings.quietStart} onChange={(v) => { if (v && v !== settings.quietStart) void save({ quietStart: v }); }} placeholder="22:00" ariaLabel={t("settings.quietFrom")} disabled={busy} step={15} />
            <span aria-hidden="true">—</span>
            <TimePicker value={settings.quietEnd} onChange={(v) => { if (v && v !== settings.quietEnd) void save({ quietEnd: v }); }} placeholder="07:00" ariaLabel={t("settings.quietTo")} disabled={busy} step={15} />
          </div>
          <small className="agh__hint">{t("settings.quietHint")}</small>
        </div>
      </div>
      <CheckBox checked={settings.callsEnabled} onChange={(on) => void save({ callsEnabled: on })} disabled={busy} hint={t("settings.callsHint")}>
        {t("settings.calls")}
      </CheckBox>
    </section>
  );
}

function CallsCard({ calls, role }: { calls: AgentCall[]; role: "advocate" | "lawyer" }) {
  const t = useTranslations("agentHub");
  const locale = useLocale();
  return (
    <section className="lx-card lxp-rail" aria-labelledby="agh-calls" data-ai-id="agent.calls">
      <header className="lxs-h lxs-h--flat">
        <span className="lxs-h__ic" aria-hidden="true">
          <IconPhone />
        </span>
        <div className="lxs-h__t">
          <h2 id="agh-calls">{t("calls.title")}</h2>
          <small>{t("calls.lead")}</small>
        </div>
      </header>
      {calls.length ? (
        <ul className="agh__calls">
          {calls.slice(0, 8).map((c) => (
            <li key={c.id}>
              <div>
                <b>{t.has(`calls.kind.${c.kind}`) ? t(`calls.kind.${c.kind}`) : t("calls.kind.other")}</b>
                <small>
                  {fmtDateTime(c.createdAt, locale, false)}
                  {c.durationSec ? ` · ${fmtDuration(c.durationSec, locale)}` : ""}
                </small>
                {c.summary ? <p>{c.summary}</p> : null}
              </div>
              <span className={`agh__cst agh__cst--${statusTone(c.status)}`}>{t.has(`calls.status.${c.status}`) ? t(`calls.status.${c.status}`) : t("calls.status.other")}</span>
              {c.orderId ? (
                <Link className="agh__open" href={`/portal/${role}/marketplace-orders/${encodeURIComponent(c.orderId)}`}>
                  {t("calls.order")}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="lxs-muted">{t("calls.empty")}</p>
      )}
      <p className="agh__hint">{t("calls.sip")}</p>
    </section>
  );
}

function ConsentCard({ consent, onChange }: { consent: TrainingConsent; onChange: (c: TrainingConsent) => void }) {
  const t = useTranslations("agentHub");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  async function toggle(on: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      onChange(await setTrainingConsent(on));
      notify.success(on ? t("consent.granted") : t("consent.withdrawn"), { id: "agent-consent" });
    } catch (e) {
      notify.error(t("consent.error"), { id: "agent-consent", error: e });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="lx-card lxp-rail" aria-labelledby="agh-consent" data-ai-id="agent.training-consent">
      <header className="lxs-h lxs-h--flat">
        <span className="lxs-h__ic" aria-hidden="true">
          <IconShield />
        </span>
        <div className="lxs-h__t">
          <h2 id="agh-consent">{t("consent.title")}</h2>
          <small>{t("consent.optional")}</small>
        </div>
      </header>
      <ul className="agh__bul">
        <li>{t("consent.p1")}</li>
        <li>{t("consent.p2")}</li>
        <li>{t("consent.p3")}</li>
        <li>{t("consent.p4")}</li>
      </ul>
      <CheckBox checked={consent.granted} onChange={(on) => void toggle(on)} disabled={busy}>
        {t("consent.label")}
      </CheckBox>
      {consent.granted && consent.grantedAt ? <small className="agh__hint">{t("consent.since", { date: fmtDateTime(consent.grantedAt, locale) })}</small> : null}
      {!consent.granted && consent.withdrawnAt ? <small className="agh__hint">{t("consent.off", { date: fmtDateTime(consent.withdrawnAt, locale) })}</small> : null}
    </section>
  );
}

function statusTone(s: string): "ok" | "bad" | "wait" {
  if (/answer|accept|done|complete|deliver/.test(s)) return "ok";
  if (/miss|decline|fail|cancel|expire|suppress|unavailable/.test(s)) return "bad";
  return "wait";
}

