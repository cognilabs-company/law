"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import CheckBox from "@/components/CheckBox";
import TimePicker from "@/components/TimePicker";
import Segmented from "@/components/ui/Segmented";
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

// The lawyer agent's own tab on the AI page (FINAL contract 2026-12-07):
// talk to the agent, today's briefing and its settings, money waiting for
// clients and the rating block, rating advice, the agent's calls and the
// training-data consent. Each card hides itself while its server flag is off.
export default function AgentHub({ role, analytics }: { role: "advocate" | "lawyer"; analytics: AgentAnalytics }) {
  const t = useTranslations("agentHub");
  const locale = useLocale();
  const [voice, setVoice] = useState<VoiceInfo | null>(null);
  const [settings, setSettings] = useState<BriefingSettings | null>(null);
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [calls, setCalls] = useState<AgentCall[] | null>(null);
  const [advice, setAdvice] = useState<RatingAdvice | null>(null);
  const [consent, setConsent] = useState<TrainingConsent | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    const soft = <T,>(p: Promise<T>, set: (v: T) => void, scope: string) =>
      p.then(set, (e) => {
        if (!isAborted(e)) logApiError(scope, e);
      });
    soft(getVoiceInfo(ac.signal), setVoice, "agent voice info");
    soft(getBriefingSettings(ac.signal), setSettings, "agent settings");
    soft(getTodayBriefing(ac.signal), setBriefing, "agent briefing");
    soft(listAgentCalls(ac.signal), setCalls, "agent calls");
    soft(getRatingAdvice(ac.signal), setAdvice, "agent rating advice");
    soft(getTrainingConsent(ac.signal), setConsent, "agent training consent");
    return () => ac.abort();
  }, []);

  const a = analytics;
  const r = a.rating;
  const num = (v: number | null, d = 0) => (v === null ? "—" : fmtNum(v, locale, d));
  const defaultLang: VoiceLang = locale === "ru" ? "ru" : "uz";

  return (
    <div className="lxp agh" data-ai-id="agent.hub">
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

      <div className="lxs-grid lxp-grid">
        <div className="lxs-col">
          {voice ? <AgentVoice info={voice} role={role} defaultLang={defaultLang} /> : null}
          {advice && advice.tips.length ? <AdviceCard advice={advice} /> : null}
          {advice && advice.status === "profile_missing" ? (
            <section className="lx-card lxp-main">
              <p className="lxs-muted">{t("advice.profileMissing")}</p>
              <Link className="btn btn--line btn--sm agh__self" href={`/portal/${role}/profile`}>
                {t("advice.fillProfile")}
              </Link>
            </section>
          ) : null}
        </div>
        <div className="lxs-col">
          {settings ? <BriefingCard settings={settings} briefing={briefing} onSettings={setSettings} onBriefing={setBriefing} /> : null}
          {calls ? <CallsCard calls={calls} role={role} /> : null}
          {consent ? <ConsentCard consent={consent} onChange={setConsent} /> : null}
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
            {tip.reason ? <p className="agh__why">{tip.reason}</p> : null}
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
          {briefing.counts.length ? (
            <ul className="agh__counts">
              {briefing.counts.map((c) => (
                <li key={c.key}>
                  <b className="sx-num">{c.n}</b>
                  <span>{t.has(`briefing.count.${c.key}`) ? t(`briefing.count.${c.key}`) : c.key.replace(/_/g, " ")}</span>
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
              <span className={`agh__cst agh__cst--${statusTone(c.status)}`}>{t.has(`calls.status.${c.status}`) ? t(`calls.status.${c.status}`) : c.status || "—"}</span>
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

