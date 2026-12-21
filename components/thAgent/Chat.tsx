"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { Link } from "@/i18n/navigation";
import CheckBox from "@/components/CheckBox";
import { IconArrowUp, IconClose, IconExternal, IconMic, IconPhone, IconSparkle, IconSquare } from "@/components/icons";
import { type Command, type Reply, errKey, safeDestination, useData, write } from "./model";
import { startVoice, type Voice } from "./voice";
import { REPORT_CALL_EVENT } from "./interview";
import { Head, Lines } from "./bits";

type Who = "me" | "agent" | "system" | "approval";
type Line = { from: Who; text: string; data?: unknown };
type Tour = { commands: Command[]; run: string };

// Guided preview: a permitted page of the professional's own portal in an
// inert frame, the pointer on the matching target. It never clicks or
// submits; a missing target or an unsafe route simply fails.
function Preview({ tour, role, close }: { tour: Tour; role: string; close: () => void }) {
  const t = useTranslations("thAgent.chat");
  const locale = useLocale();
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const command = tour.commands.find((c) => c.type === "navigate");
  const href = safeDestination(command?.href || "", role);
  const aim = tour.commands.find((c) => c.type === "highlight")?.target;
  const route = "/" + locale + href;
  useEffect(() => {
    if (!href) return;
    let n = 0;
    const timer = setInterval(() => {
      n++;
      const doc = frame.current?.contentDocument;
      const target = doc?.querySelector<HTMLElement>(aim ? `[data-ai-id="${CSS.escape(aim)}"]` : "main h1,main h2,h1");
      if (target && doc?.location.pathname === route.split("?")[0]) {
        clearInterval(timer);
        target.scrollIntoView({ block: "center" });
        const b = target.getBoundingClientRect();
        setPoint({ x: b.x + Math.min(48, b.width / 2), y: b.y + b.height / 2 });
        target.style.outline = "3px solid #1668F0";
        for (const action_id of command?.payload?.action_ids || []) void write("/agent/ui/results", { run_id: tour.run, action_id, status: "ok" }).catch(() => undefined);
      } else if (n > 40) {
        clearInterval(timer);
        setFailed(true);
      }
    }, 200);
    return () => clearInterval(timer);
  }, [href, aim, route, tour, command]);
  if (!href) return null;
  return (
    <section className="lx-card lxp-main tha-preview" aria-label={t("previewTitle")}>
      <div className="tha-row">
        <b className="tha-row__grow">{command?.text || t("previewTitle")}</b>
        <Link className="btn btn--line btn--sm" href={href} target="_blank" rel="noopener noreferrer">
          <IconExternal aria-hidden="true" />
          {t("openPage")}
        </Link>
        <button type="button" className="btn btn--line btn--sm" onClick={close}>
          <IconClose aria-hidden="true" />
          {t("closePreview")}
        </button>
      </div>
      <div className="tha-demo">
        <iframe ref={frame} src={route} title={t("previewTitle")} inert tabIndex={-1} />
        {point ? <span className="tha-pointer" style={{ left: point.x, top: point.y }} aria-hidden="true" /> : null}
      </div>
      {failed ? <p className="tha-mute" role="status">{t("previewMissing")}</p> : null}
    </section>
  );
}

export function Chat({ order, token, role, guidance, voiceApprovals }: { order: string; token: string; role: string; guidance: boolean; voiceApprovals: boolean }) {
  const t = useTranslations("thAgent.chat");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const contract = useData<{ screens: { key: string }[] }>(guidance ? "/agent/ui/contract" : null);
  const [ring, setRing] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [message, setMessage] = useState("");
  const [voiceOn, setVoiceOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [guide, setGuide] = useState(guidance);
  const [spoken, setSpoken] = useState(voiceApprovals);
  const [tour, setTour] = useState<Tour>();
  const thread = useRef<string | undefined>(undefined);
  const voice = useRef<Voice | null>(null);
  const log = useRef<HTMLDivElement>(null);

  // An incoming agent call, checked every 10 s while the general chat is idle.
  useEffect(() => {
    if (voiceOn || order) return;
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const data = await http<{ items: { id: string; state: string; ring_expires_at: string }[] }>("/agent/outreach/calls?state=ringing&limit=1");
        const call = data.items?.[0];
        if (alive) setRing(call?.state === "ringing" && Date.parse(call.ring_expires_at) > Date.now() ? call.id : "");
      } catch {
        if (alive) setRing("");
      }
    };
    void load();
    const timer = setInterval(load, 10000);
    // agent.call.incoming (e.g. an interview_report call): check at once.
    window.addEventListener(REPORT_CALL_EVENT, load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(REPORT_CALL_EVENT, load);
    };
  }, [voiceOn, order]);

  useEffect(() => () => voice.current?.stop(), []);
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const showGuide = guide && guidance;
  const ui =
    showGuide && contract.data
      ? { platform: "web", app_version: "1.0.0", role_tree: role, screens: (contract.data.screens || []).map((s) => s.key).slice(0, 64), features: ["navigate", "filters", "focus"], locale }
      : undefined;
  const context = () => ({ conversation_id: thread.current, order_id: order || undefined, ui });
  const add = (text: string, from: Who = "agent", data?: unknown) => setLines((old) => [...old, { text, from, data }]);

  async function ask(text: string) {
    if (!text.trim() || busy || voiceOn) return;
    setBusy(true);
    setMessage("");
    add(text, "me");
    setTour(undefined);
    try {
      const r = await write<Reply>("/agent/chat", { message: text, ...context() });
      if (r.conversation_id) thread.current = r.conversation_id;
      add(r.reply || t("noReply"));
      if (r.ui_render?.web?.length) setTour({ commands: r.ui_render.web, run: r.run_id });
    } catch (err) {
      add(te(errKey(err)), "system");
      // Unsent text is kept so nothing has to be typed again.
      setMessage(text);
    } finally {
      setBusy(false);
    }
  }

  function start(attempt?: string) {
    if (voice.current || busy) return;
    setVoiceOn(true);
    setRing("");
    try {
      voice.current = startVoice(token, { ...(attempt ? { call_attempt_id: attempt, ui } : context()), tts: true, important_voice_approvals: voiceApprovals && spoken }, (e) => {
        if (e.type === "callout_rejected") {
          add(t("callGone"), "system");
          voice.current?.stop();
          return;
        }
        if (!attempt && e.conversation_id) thread.current = e.conversation_id;
        if (e.type === "ready") setListening(true);
        if (e.type === "transcript" && e.text) add(e.text, "me");
        if (e.type === "agent_text" && e.text) add(e.text);
        if (e.type === "ui_action" && e.render?.web) setTour({ commands: e.render.web, run: e.run_id || "" });
        if (e.type === "approval_request") {
          const how = e.challenge && e.voice_allowed ? t("sayCode", { code: String(e.challenge).split("").join(" ") }) : t("reviewInApp");
          add([e.summary, how].filter(Boolean).join("\n"), "approval", e.preview);
        }
        if (e.type === "approval_result") add(t("decision", { status: e.status || "—" }), "approval");
        if (e.type === "app_confirmation_required") add(t("reviewInApp"), "system");
        if (e.type === "tts_degraded" || e.type === "error") add(t("voiceTrouble"), "system");
        if (e.type === "off" || e.type === "failed") {
          voice.current = null;
          setListening(false);
          setVoiceOn(false);
          if (e.type === "failed") add(t("voiceLost"), "system");
        }
      });
    } catch {
      voice.current = null;
      setVoiceOn(false);
      add(t("voiceFailed"), "system");
    }
  }

  async function decline() {
    try {
      await write(`/agent/outreach/calls/${encodeURIComponent(ring)}/decline`, {});
      setRing("");
    } catch (e) {
      add(te(errKey(e)), "system");
    }
  }

  const starters = [t("starter.plan"), t("starter.deadlines"), order ? t("starter.missing") : t("starter.clients")];
  const who = (f: Who) => (f === "me" ? t("you") : f === "system" ? t("system") : f === "approval" ? t("approval") : t("agent"));

  return (
    <div className="tha-chat-wrap" data-unsaved={voiceOn || busy || !!message.trim()}>
      <section className="lx-card lxp-main tha-chat" aria-labelledby="tha-chat-h">
        <Head id="tha-chat-h" icon={<IconSparkle />} title={t("title")} lead={order ? t("leadOrder") : t("leadGeneral")}>
          <button
            type="button"
            className="btn btn--line btn--sm"
            disabled={busy || voiceOn || !lines.length}
            onClick={() => {
              setLines([]);
              thread.current = undefined;
              setTour(undefined);
              setMessage("");
            }}
          >
            {t("newChat")}
          </button>
        </Head>

        {ring && !voiceOn && !order ? (
          <div className="tha-ring" role="alert">
            <IconPhone aria-hidden="true" />
            <b className="tha-row__grow">{t("ringing")}</b>
            <button type="button" className="btn btn--pri btn--sm" disabled={busy} onClick={() => start(ring)}>{t("answer")}</button>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void decline()}>{t("decline")}</button>
          </div>
        ) : null}

        <div className="tha-log" ref={log} role="log" aria-live="polite">
          {!lines.length ? (
            <div className="tha-empty">
              <span className="tha-empty__ic"><IconSparkle /></span>
              <b>{t("emptyTitle")}</b>
              <p>{order ? t("emptyOrder") : t("emptyGeneral")}</p>
              <div className="tha-starters">
                {starters.map((s) => (
                  <button key={s} type="button" className="tha-chip" disabled={busy || voiceOn} onClick={() => void ask(s)}>{s}</button>
                ))}
              </div>
            </div>
          ) : (
            lines.map((l, i) => (
              <article key={i} className={`tha-msg tha-msg--${l.from}`}>
                <small>{who(l.from)}</small>
                <div className="tha-msg__b">{l.text}</div>
                {l.data ? <Lines data={l.data} /> : null}
              </article>
            ))
          )}
          {busy ? <p className="tha-mute" role="status">{t("thinking")}</p> : null}
        </div>

        {voiceOn ? (
          <div className="tha-voice" role="status">
            <span className={`tha-voice__dot${listening ? " is-on" : ""}`} aria-hidden="true" />
            <b className="tha-row__grow">{listening ? t("listening") : t("connecting")}</b>
            <button type="button" className="btn btn--line btn--sm" onClick={() => voice.current?.interrupt()}>
              <IconSquare aria-hidden="true" />
              {t("interrupt")}
            </button>
            <button type="button" className="btn btn--pri btn--sm tha-end" onClick={() => voice.current?.stop()}>
              <IconPhone aria-hidden="true" />
              {t("endVoice")}
            </button>
          </div>
        ) : (
          <form
            className="tha-compose"
            onSubmit={(e) => {
              e.preventDefault();
              void ask(message);
            }}
          >
            <textarea
              disabled={busy}
              value={message}
              aria-label={t("inputLabel")}
              placeholder={t("placeholder")}
              maxLength={4000}
              rows={2}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void ask(message);
                }
              }}
            />
            <button type="button" className="tha-ico" disabled={busy} onClick={() => start()} aria-label={t("voice")} title={t("voice")}>
              <IconMic />
            </button>
            <button type="submit" className="tha-ico tha-ico--pri" disabled={!message.trim() || busy} aria-label={t("send")} title={t("send")}>
              <IconArrowUp />
            </button>
          </form>
        )}

        {guidance || voiceApprovals ? (
          <div className="tha-opts">
            {guidance ? (
              <CheckBox
                checked={guide}
                onChange={(v) => {
                  setGuide(v);
                  setTour(undefined);
                }}
              >
                {t("showOnScreen")}
              </CheckBox>
            ) : null}
            {voiceApprovals ? (
              <CheckBox checked={spoken} disabled={voiceOn} onChange={setSpoken}>
                {t("voiceCode")}
              </CheckBox>
            ) : null}
          </div>
        ) : null}
      </section>
      {showGuide && tour ? <Preview key={tour.run} tour={tour} role={role} close={() => setTour(undefined)} /> : null}
    </div>
  );
}
