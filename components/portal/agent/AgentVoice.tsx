"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Segmented from "@/components/ui/Segmented";
import InlineAlert from "@/components/ui/InlineAlert";
import { IconMic, IconMicOff, IconPhone, IconClose, IconSparkle } from "@/components/icons";
import { AgentVoiceSession, type VoiceSnapshot } from "@/lib/agentVoice";
import { focusApproval, onAgentCall, takePendingAgentCall } from "@/lib/agentBus";
import type { VoiceInfo, VoiceLang } from "@/lib/services/lawyerAgent";

const LIVE = new Set(["connecting", "listening", "thinking", "speaking", "reconnecting"]);

// FINAL contract §1/§2/§11: talk to the AI agent in the browser. The
// microphone opens only when the lawyer presses the button (or answers the
// agent's call) and closes when the conversation ends. Text always shows;
// audio plays when the server speaks.
export default function AgentVoice({ info, role, defaultLang }: { info: VoiceInfo; role: "advocate" | "lawyer"; defaultLang: VoiceLang }) {
  const t = useTranslations("agentHub.voice");
  const [lang, setLang] = useState<VoiceLang>(info.languages.includes(defaultLang) ? defaultLang : info.languages[0]);
  const [snap, setSnap] = useState<VoiceSnapshot | null>(null);
  const sess = useRef<AgentVoiceSession | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  function begin(callId = "") {
    sess.current?.stop();
    const s = new AgentVoiceSession({ wsPath: info.wsPath, language: lang, callId, ttsRate: info.ttsRate, onApproval: (id) => focusApproval(id) });
    sess.current = s;
    s.subscribe(setSnap);
    void s.start();
  }

  // An agent call answered from the ring card (§2).
  useEffect(() => {
    const waiting = takePendingAgentCall();
    if (waiting) begin(waiting);
    const off = onAgentCall((id) => begin(id));
    return () => {
      off();
      sess.current?.stop();
      sess.current = null;
    };
    // begin() reads the current language; the call hand-off is wired once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [snap?.lines.length, snap?.partial]);

  const live = !!snap && LIVE.has(snap.status);
  const status = snap?.status ?? "idle";
  const cur = snap?.language ?? lang;

  function pickLang(l: VoiceLang) {
    setLang(l);
    sess.current?.setLanguage(l);
  }

  return (
    <section className="lx-card lxp-main agv" aria-labelledby="agv-h" data-ai-id="agent.voice" data-state={status}>
      <header className="lxs-h">
        <span className="lxs-h__ic" aria-hidden="true">
          <IconMic />
        </span>
        <div className="lxs-h__t">
          <h2 id="agv-h">{t("title")}</h2>
          <small>{t("lead")}</small>
        </div>
        {info.languages.length > 1 ? (
          <Segmented<VoiceLang>
            value={cur}
            onChange={pickLang}
            size="sm"
            label={t("language")}
            options={info.languages.map((l) => ({ value: l, label: t(`lang.${l}`), aiId: `agent.voice.lang.${l}` }))}
          />
        ) : null}
      </header>

      <div className="agv__stage">
        <button
          type="button"
          className={`agv__orb${live ? " is-live" : ""}`}
          onClick={(e) => {
            // The second press of a double click does not hang up what the first began.
            if (e.detail > 1) return;
            if (live) sess.current?.stop();
            else begin();
          }}
          aria-label={live ? t("end") : t("start")}
          data-ai-id={live ? "agent.voice.end" : "agent.voice.start"}
          style={{ ["--lvl" as string]: String(snap?.level ?? 0) }}
        >
          {live ? <IconPhone /> : <IconMic />}
        </button>
        <div className="agv__st">
          <b aria-live="polite">{t(`status.${status}`)}</b>
          <span>{live ? t(status === "connecting" || status === "reconnecting" ? "hintWait" : "hintLive") : status === "failed" || status === "ended" ? t("hintAgain") : t("hintIdle")}</span>
        </div>
        {live ? (
          <div className="agv__acts">
            <button type="button" className="btn btn--line btn--sm" aria-pressed={snap?.muted} onClick={() => sess.current?.setMuted(!snap?.muted)} data-ai-id="agent.voice.mute">
              {snap?.muted ? <IconMicOff /> : <IconMic />}
              {snap?.muted ? t("unmute") : t("mute")}
            </button>
            <button type="button" className="btn btn--sm agv__hang" onClick={() => sess.current?.stop()}>
              <IconClose />
              {t("end")}
            </button>
          </div>
        ) : null}
      </div>

      {snap?.error ? (
        <InlineAlert tone={status === "failed" ? "error" : "warn"} compact aiId="agent.voice.error">
          {t(`err.${snap.error}`)}
        </InlineAlert>
      ) : null}

      {snap?.approval ? (
        <InlineAlert
          tone="warn"
          title={t("approvalTitle")}
          aiId="agent.voice.approval"
          action={{ label: t("approvalOpen"), onClick: () => focusApproval(snap.approval!.id), aiId: "agent.voice.approval.open" }}
        >
          {snap.approval.summary ? <span className="agv__q">{snap.approval.summary}</span> : null}
          {snap.approval.appOnly ? t("approvalAppOnly") : t("approvalVoice")}
        </InlineAlert>
      ) : null}

      {snap?.orderToConfirm ? (
        <InlineAlert tone="info" aiId="agent.voice.order" action={<Link className="btn btn--pri btn--sm" href={`/portal/${role}/marketplace-orders/${encodeURIComponent(snap.orderToConfirm)}`}>{t("orderOpen")}</Link>}>
          {t("orderConfirm")}
        </InlineAlert>
      ) : null}

      {snap && (snap.lines.length || snap.partial) ? (
        <div className="agv__log" ref={logRef} aria-live="polite" data-ai-id="agent.voice.log">
          {snap.lines.map((l) => (
            <p key={l.id} className={`agv__line agv__line--${l.who}${l.tone === "error" ? " is-err" : ""}`}>
              <small>{l.who === "me" ? t("you") : t("agent")}</small>
              {l.text}
            </p>
          ))}
          {snap.partial ? (
            <p className="agv__line agv__line--me is-partial">
              <small>{t("you")}</small>
              {snap.partial}
            </p>
          ) : null}
        </div>
      ) : null}

      {snap?.summary ? (
        <div className="agv__sum" data-ai-id="agent.voice.summary">
          <b>
            <IconSparkle aria-hidden="true" />
            {t("summary")}
          </b>
          <p>{snap.summary}</p>
        </div>
      ) : null}

      <p className="agv__note">{t("privacy")}</p>
    </section>
  );
}
