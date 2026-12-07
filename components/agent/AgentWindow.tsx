"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import RobotAvatar from "@/components/guide/RobotAvatar";
import { IconAlert, IconChevronRight, IconClose, IconHelpCircle, IconMic, IconMicOff, IconPhone, IconRefresh, IconSend, IconShieldCheck, IconSparkle } from "@/components/icons";
import { useDialogFocus } from "@/lib/useDialogFocus";
import type { AgentMsg } from "@/lib/agent/store";
import type { AgentCard } from "@/lib/agent/types";
import type { VoiceSnapshot } from "@/lib/agentVoice";
import { AgentCardView, AgentResultList } from "./AgentCards";

const MAX = 1000;
const LIVE = new Set(["connecting", "listening", "thinking", "speaking", "reconnecting"]);
const EXAMPLES = ["orders", "file", "plan", "task"] as const;

type Props = {
  msgs: AgentMsg[];
  busy: boolean;
  progress: string;
  uiOff: boolean;
  voiceOn: boolean;
  voice: VoiceSnapshot | null;
  onSend: (text: string) => void;
  onClose: () => void;
  onNew: () => void;
  onGuide?: () => void;
  onOpenCard: (card: AgentCard) => void;
  onApproval: (id: string) => void;
  onVoice: () => void;
  onMute: () => void;
};

// The docked agent window (section I): a panel on the right on a desktop,
// a bottom sheet on a phone; the page behind stays usable.
export default function AgentWindow(p: Props) {
  const t = useTranslations("agent.win");
  const tv = useTranslations("agentHub.voice");
  const [text, setText] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useDialogFocus(true, panel, { initial: input });

  const last = p.msgs.length ? p.msgs[p.msgs.length - 1].id : "";
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [last, p.busy, p.voice?.partial]);

  const live = Boolean(p.voice && LIVE.has(p.voice.status));
  const send = (v: string) => {
    const q = v.trim();
    if (!q || p.busy) return;
    p.onSend(q.slice(0, MAX));
    setText("");
  };
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(text);
    }
  };

  return (
    <div
      className="ains agt"
      role="dialog"
      aria-modal="false"
      aria-labelledby="agt-title"
      data-ai-ignore=""
      data-layer-soft=""
      ref={panel}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          p.onClose();
        }
      }}
    >
      <div className="ains__h">
        <RobotAvatar size={38} mood={p.busy || p.voice?.status === "thinking" ? "think" : p.voice?.status === "speaking" ? "talk" : "idle"} className="ains__av" />
        <div className="ains__id">
          <b id="agt-title">
            {t("title")}
            <span className="ains__badge">{t("badge")}</span>
          </b>
          <span>
            <i className="ains__dot" aria-hidden="true" />
            {t("tagline")}
          </span>
        </div>
        {p.onGuide ? (
          <button type="button" className="ains__icon" onClick={p.onGuide} aria-label={t("guide")} title={t("guide")}>
            <IconHelpCircle aria-hidden="true" />
          </button>
        ) : null}
        {p.msgs.length ? (
          <button type="button" className="ains__icon" onClick={p.onNew} aria-label={t("newChat")} title={t("newChat")}>
            <IconRefresh aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className="ains__icon" onClick={p.onClose} aria-label={t("close")} title={t("close")}>
          <IconClose aria-hidden="true" />
        </button>
      </div>

      <div className="ains__body agt__body" ref={list} aria-live="polite">
        {!p.msgs.length ? (
          <div className="ains__intro">
            <p className="ains__hello">{t("hello")}</p>
            <p className="ains__lead">{t("lead")}</p>
            {p.uiOff ? <p className="ains__advice">{t("uiOff")}</p> : null}
            <div className="ains__sugg" role="group" aria-labelledby="agt-try">
              <p className="ains__suggT" id="agt-try">
                {t("try")}
              </p>
              {EXAMPLES.map((k) => (
                <button key={k} type="button" className="ains__q" onClick={() => send(t(`examples.${k}`))} disabled={p.busy}>
                  <span className="ains__qi" aria-hidden="true">
                    <IconSparkle />
                  </span>
                  <span className="ains__qt">{t(`examples.${k}`)}</span>
                  <IconChevronRight className="ains__qa" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {p.msgs.map((m) => {
          if (m.kind === "me") return <p className="ains__me" key={m.id}>{m.text}</p>;
          if (m.kind === "err")
            return (
              <div className="ains__err" key={m.id} role="status">
                <IconAlert aria-hidden="true" />
                <span>{m.text}</span>
                {m.retry && m.id === last && !p.busy ? (
                  <button type="button" onClick={() => send(m.retry)}>
                    <IconRefresh aria-hidden="true" />
                    {t("retry")}
                  </button>
                ) : null}
              </div>
            );
          if (m.kind === "note")
            return (
              <div className="ains__ai agt-note" key={m.id} data-agent-msg="note">
                <p className="ains__who">{t("agent")}</p>
                {m.text ? <p className="ains__text">{m.text}</p> : null}
                {m.cards.map((c, i) => (
                  <AgentCardView key={`${c.id}-${i}`} card={c} onOpen={p.onOpenCard} />
                ))}
              </div>
            );
          return (
            <div className="ains__ai agt-msg" key={m.id} data-agent-msg="agent" data-mode={m.mode || undefined} data-run={m.runId || undefined}>
              <p className="ains__who">{t("agent")}</p>
              {m.text ? <p className="ains__text">{m.text}</p> : null}
              {m.cards.length ? (
                <div className="agt-cards">
                  {m.cards.map((c, i) => (
                    <AgentCardView key={`${c.kind}-${c.id || i}`} card={c} onOpen={p.onOpenCard} />
                  ))}
                </div>
              ) : null}
              {m.results.map((r) => (
                <AgentResultList key={r.id} title={r.title} items={r.items} onOpen={p.onOpenCard} />
              ))}
              {m.approvalIds.length ? (
                <div className="agt-appr" role="status">
                  <IconShieldCheck aria-hidden="true" />
                  <span>{t("approval")}</span>
                  <button type="button" className="btn btn--pri btn--sm" onClick={() => p.onApproval(m.approvalIds[0])}>
                    {t("approvalOpen")}
                  </button>
                </div>
              ) : null}
              {m.suggestions.length ? (
                <div className="ains__acts agt-sugg">
                  {m.suggestions.map((s, i) => (
                    <button key={`${s.message}-${i}`} type="button" className={`btn ${i === 0 ? "btn--pri" : "btn--line"} btn--sm`} onClick={() => send(s.message)} disabled={p.busy}>
                      {s.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}

        {p.busy ? (
          <p className="ains__wait" role="status">
            <span className="ains__dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {p.progress || t("thinking")}
          </p>
        ) : null}
      </div>

      {p.voice && (live || p.voice.error) ? (
        <div className={`agt-voice${live ? " is-live" : ""}`} data-state={p.voice.status} role="status">
          <span className="agt-voice__lvl" style={{ ["--lvl" as string]: String(p.voice.level ?? 0) }} aria-hidden="true" />
          <span className="agt-voice__t">
            <b>{tv(`status.${p.voice.status}`)}</b>
            {p.voice.partial ? <span className="agt-voice__p">{p.voice.partial}</span> : p.voice.error ? <span className="agt-voice__e">{tv(`err.${p.voice.error}`)}</span> : null}
          </span>
          {live ? (
            <>
              <button type="button" className="ains__icon" aria-pressed={p.voice.muted} onClick={p.onMute} aria-label={p.voice.muted ? tv("unmute") : tv("mute")} title={p.voice.muted ? tv("unmute") : tv("mute")}>
                {p.voice.muted ? <IconMicOff aria-hidden="true" /> : <IconMic aria-hidden="true" />}
              </button>
              <button type="button" className="ains__icon agt-voice__end" onClick={p.onVoice} aria-label={tv("end")} title={tv("end")}>
                <IconPhone aria-hidden="true" />
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="ains__foot">
        <form
          className="ains__f agt__f"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={input}
            rows={1}
            value={text}
            maxLength={MAX}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={t("placeholder")}
            aria-label={t("placeholder")}
            data-ai-id="agent.window.input"
          />
          {p.voiceOn ? (
            <button type="button" className={`agt__mic${live ? " is-live" : ""}`} onClick={p.onVoice} aria-label={live ? tv("end") : t("voice")} title={live ? tv("end") : t("voice")} aria-pressed={live}>
              {live ? <IconPhone aria-hidden="true" /> : <IconMic aria-hidden="true" />}
            </button>
          ) : null}
          <button type="submit" disabled={!text.trim() || p.busy} aria-label={t("send")} title={t("send")}>
            <IconSend aria-hidden="true" />
          </button>
        </form>
        <p className="ains__note">{t("note")}</p>
      </div>
    </div>
  );
}
