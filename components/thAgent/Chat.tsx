import { useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { http } from "@/lib/http";
import { Link } from "@/i18n/navigation";
import {
  ArrowUp,
  AudioLines,
  Mic,
  MousePointer2,
  PhoneOff,
  Square,
  X,
} from "lucide-react";
import {
  type Command,
  type Reply,
  safeDestination,
  useData,
  write,
  explain,
} from "./model";
import { startVoice } from "./voice";
import { Details } from "./Panels";

type Line = { from: string; text: string; data?: unknown };
type Tour = { commands: Command[]; run: string };
function Preview({
  tour,
  role,
  close,
}: {
  tour: Tour;
  role: string;
  close: () => void;
}) {
  const locale = useLocale();
  const [point, set] = useState<{ x: number; y: number }>();
  const [failure, fail] = useState(false);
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
      const target = doc?.querySelector<HTMLElement>(
        aim ? '[data-ai-id="' + CSS.escape(aim) + '"]' : "main h1,main h2,h1",
      );
      if (target && doc?.location.pathname === route.split("?")[0]) {
        clearInterval(timer);
        target.scrollIntoView({ block: "center" });
        const b = target.getBoundingClientRect();
        set({ x: b.x + Math.min(48, b.width / 2), y: b.y + b.height / 2 });
        target.style.outline = "3px solid #6477ff";
        for (const action_id of command?.payload?.action_ids || [])
          void write("/agent/ui/results", {
            run_id: tour.run,
            action_id,
            status: "ok",
          }).catch(() => undefined);
      } else if (n > 40) {
        clearInterval(timer);
        fail(true);
      }
    }, 200);
    return () => clearInterval(timer);
  }, [href, aim, route, tour, command]);
  if (!href) return null;
  return (
    <section className="tha-card">
      <div className="tha-line">
        <Link href={href} target="_blank" rel="noopener noreferrer">
          {command?.text || "Sahifani ochish"} ↗
        </Link>
        <button onClick={close}>
          <X size={15} />
          Yopish
        </button>
      </div>
      <div className="tha-demo">
        <iframe
          ref={frame}
          src={route}
          title="Agent ko‘rsatmasi"
          inert
          tabIndex={-1}
        />
        {point && (
          <MousePointer2
            className="tha-pointer"
            style={{ left: point.x, top: point.y }}
            fill="#465fff"
            color="white"
            size={30}
          />
        )}
      </div>
      {failure && <p>Nishon topilmadi. Sahifani alohida ochib ko‘ring.</p>}
    </section>
  );
}

export function Chat({
  order,
  token,
  role,
  guidance,
  voiceApprovals,
}: {
  order: string;
  token: string;
  role: string;
  guidance: boolean;
  voiceApprovals: boolean;
}) {
  const contract = useData<{ screens: { key: string }[] }>(
    "/agent/ui/contract",
  );
  const [ring, offer] = useState("");
  const [lines, log] = useState<Line[]>([]);
  const [message, set] = useState("");
  const [voiceMode, mode] = useState(false);
  const [busy, wait] = useState(false);
  const [ready, listen] = useState(false);
  const [guide, show] = useState(guidance);
  const [important, opt] = useState(voiceApprovals);
  const [tour, preview] = useState<Tour>();
  const thread = useRef<string | undefined>(undefined);
  const voice = useRef<ReturnType<typeof startVoice> | null>(null);
  const messages = useRef<HTMLDivElement>(null);
  const locale = useLocale();
  useEffect(() => {
    if (voiceMode || order) return;
    let active = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const data = await http<{
          items: { id: string; state: string; ring_expires_at: string }[];
        }>("/agent/outreach/calls?state=ringing&limit=1");
        const call = data.items[0];
        if (active)
          offer(
            call?.state === "ringing" &&
              Date.parse(call.ring_expires_at) > Date.now()
              ? call.id
              : "",
          );
      } catch {
        if (active) offer("");
      }
    };
    void load();
    const timer = setInterval(load, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [voiceMode, order]);
  const showGuide = guide && guidance;
  const ui =
    showGuide && contract.data
      ? {
          platform: "web",
          app_version: "1.0.0",
          role_tree: role,
          screens: contract.data.screens.map((s) => s.key).slice(0, 64),
          features: ["navigate", "filters", "focus"],
          locale,
        }
      : undefined;
  function context() {
    return {
      conversation_id: thread.current,
      order_id: order || undefined,
      ui,
    };
  }
  useEffect(
    () => () => {
      voice.current?.stop();
    },
    [],
  );
  useEffect(() => {
    const el = messages.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  function append(text: string, from = "TH AI Agent", data?: unknown) {
    log((old) => [...old, { text, from, data }]);
  }
  async function ask(text: string) {
    if (!text.trim() || busy || voiceMode) return;
    wait(true);
    set("");
    append(text, "Siz");
    preview(undefined);
    try {
      const r = await write<Reply>("/agent/chat", {
        message: text,
        ...context(),
      });
      thread.current = r.conversation_id;
      append(
        r.reply ||
          "Natijani tekshiring. Agar tasdiq kerak bo‘lsa, Tasdiqlar bo‘limiga o‘ting.",
      );
      if (r.ui_render?.web?.length)
        preview({ commands: r.ui_render.web, run: r.run_id });
    } catch (err) {
      append(explain(err), "Tizim");
      set(text);
    } finally {
      wait(false);
    }
  }
  function start(attempt?: string) {
    if (voice.current || busy) return;
    mode(true);
    offer("");
    try {
      voice.current = startVoice(
        token,
        {
          ...(attempt ? { call_attempt_id: attempt, ui } : context()),
          tts: true,
          important_voice_approvals: voiceApprovals && important,
        },
        (e) => {
          if (e.type === "callout_rejected") {
            append(
              "Qo‘ng‘iroq vaqti tugagan yoki boshqa qurilmada qabul qilingan.",
              "Tizim",
            );
            voice.current?.stop();
            return;
          }
          if (!attempt && e.conversation_id) thread.current = e.conversation_id;
          if (e.type === "ready") listen(true);
          if (e.type === "transcript" && e.text) append(e.text, "Siz");
          if (e.type === "agent_text" && e.text) append(e.text);
          if (e.type === "ui_action" && e.render?.web)
            preview({ commands: e.render.web, run: e.run_id || "" });
          if (e.type === "approval_request")
            append(
              [
                e.summary,
                e.challenge && e.voice_allowed
                  ? "Tasdiqlash uchun «tasdiqlayman " +
                    String(e.challenge).split("").join(" ") +
                    "» deb ayting."
                  : "Tasdiqlar bo‘limida tekshiring.",
              ]
                .filter(Boolean)
                .join("\n"),
              "Ruxsat so‘rovi",
              e.preview,
            );
          if (e.type === "approval_result")
            append(
              "Qaror holati · " + (e.status || "Yangilandi"),
              "Tasdiqlash",
            );
          if (e.type === "app_confirmation_required")
            append("Ushbu amalni Tasdiqlar bo‘limida tekshiring.", "Tizim");
          if (e.type === "tts_degraded" || e.type === "error")
            append(
              "Ovozli xizmatni tekshiring. Matn bilan davom etishingiz mumkin.",
              "Tizim",
            );
          if (e.type === "off" || e.type === "failed") {
            voice.current = null;
            listen(false);
            mode(false);
            if (e.type === "failed")
              append(
                "Ovozli aloqa uzildi. Mikrofon ruxsati va ulanishni tekshiring.",
                "Tizim",
              );
          }
        },
      );
    } catch {
      mode(false);
      append("Ovozli suhbatni ochib bo‘lmadi.", "Tizim");
    }
  }
  return (
    <div className="tha-chat" data-unsaved={voiceMode || busy || !!message}>
      <section className="tha-card">
        <div className="tha-line">
          <h2>TH AI Agent</h2>
          <button
            disabled={busy || voiceMode}
            onClick={() => {
              log([]);
              thread.current = undefined;
              preview(undefined);
              set("");
            }}
          >
            Yangi suhbat
          </button>
        </div>
        <div className="tha-log" ref={messages} role="log">
          {!lines.length && (
            <div className="tha-empty">
              <AudioLines size={42} />
              <h2>Bugun nimadan boshlaymiz?</h2>
              <p>
                {order
                  ? "Faqat tanlangan ish bo‘yicha savol bering."
                  : "Ishlaringizni tartiblang yoki yuqoridan mijoz ishini tanlang."}
              </p>
              {[
                "Bugungi rejamni ko‘rsat",
                "Qaysi ishlarimning muddati yaqin?",
                order
                  ? "Ish bo‘yicha qanday hujjatlar yetishmayapti?"
                  : "Mijozlar sahifasini ko‘rsat",
              ].map((s) => (
                <button
                  key={s}
                  disabled={busy || voiceMode}
                  onClick={() => ask(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {lines.map((l, i) => (
            <article key={i} data-self={l.from === "Siz"}>
              <small>{l.from}</small>
              <div>{l.text}</div>
              <Details data={l.data} />
            </article>
          ))}
          {busy && <p>Javob tayyorlanmoqda…</p>}
        </div>
        {ring && !voiceMode && !order && (
          <div className="tha-line" role="alert">
            <strong>TH AI Agent qo‘ng‘iroq qilmoqda</strong>
            <button
              disabled={busy}
              className="tha-main"
              onClick={() => start(ring)}
            >
              Javob berish
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                try {
                  await write("/agent/outreach/calls/" + ring + "/decline", {});
                  offer("");
                } catch (e) {
                  append(explain(e), "Tizim");
                }
              }}
            >
              Rad etish
            </button>
          </div>
        )}
        {voiceMode ? (
          <div className="tha-line" role="status">
            <strong>{ready ? "Tinglayapman…" : "Ulanmoqda…"}</strong>
            <button onClick={() => voice.current?.interrupt()}>
              <Square size={14} />
              Ovozni to‘xtatish
            </button>
            <button onClick={() => voice.current?.stop()}>
              <PhoneOff size={16} />
              Yakunlash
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
              aria-label="Savolingiz"
              placeholder="Agentga yozing…"
              maxLength={4000}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void ask(message);
                }
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => start()}
              aria-label="Ovozli suhbat"
            >
              <Mic size={20} />
            </button>
            <button
              className="tha-main"
              disabled={!message.trim() || busy}
              aria-label="Yuborish"
            >
              <ArrowUp size={20} />
            </button>
          </form>
        )}
        <div className="tha-line">
          {guidance && (
            <label className="tha-check">
              <input
                type="checkbox"
                checked={guide}
                onChange={(e) => {
                  show(e.target.checked);
                  preview(undefined);
                }}
              />
              Ekranda ko‘rsatish
            </label>
          )}
          {voiceApprovals && <label className="tha-check">
            <input
              disabled={voiceMode}
              type="checkbox"
              checked={important}
              onChange={(e) => opt(e.target.checked)}
            />
            Shu suhbatda ovozli kod bilan tasdiqlash
          </label>}
        </div>
      </section>
      {showGuide && tour && (
        <Preview
          key={tour.run}
          tour={tour}
          role={role}
          close={() => preview(undefined)}
        />
      )}
    </div>
  );
}
