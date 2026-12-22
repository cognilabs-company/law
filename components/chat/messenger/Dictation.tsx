"use client";

// Live dictation in the chat composer (kd3 contract): hold the button and
// speak, the words appear in the message field as they are recognized
// (settled words in normal colour, the still-changing tail in gray), release
// and the final text stays in the field to be checked and edited. Nothing is
// ever sent on its own.
//
//   hold        push-to-talk; slide left to throw it away
//   tap         opens the panel: how it works, the language and alphabet
//               (PUT /me/stt-preferences) and a "Start" for hands-free use
//               (also the keyboard path)
//
// Shown only to accounts the backend has opened it for (GET
// /me/stt-preferences answers); when the socket fails or the server says
// live_stt_disabled, the chat's voice messages are offered instead.

import "./dictation.css";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { AudioLines, Check, X } from "lucide-react";
import { levelOf } from "@/components/VoicePill";
import { voiceDuration } from "@/lib/voiceRecorder";
import { getToken } from "@/lib/client";
import { refreshAccessToken } from "@/lib/http";
import { notify } from "@/lib/toast";
import { chooseSttVariant, markSttDisabled, useSttPrefs } from "@/lib/stt/prefs";
import { canDictate, MicError, SttSession, type MicProblem, type SttFailure } from "@/lib/stt/session";
import { dictationView, variantChip, type SttVariant } from "@/lib/stt/protocol";

const HOLD_MS = 280;
const CANCEL_PX = 90;
// The service caps a session server-side; this only stops a forgotten
// hands-free session from listening forever if the cap never arrives.
const LOCAL_CAP_MS = 5 * 60 * 1000;

type Phase = "idle" | "connecting" | "live" | "finishing";
type Mode = "hold" | "toggle";
const MIC_TEXT = { denied: "micDenied", missing: "dictMicMissing", busy: "dictMicBusy" } as const satisfies Record<MicProblem, string>;
const MIC_HOW = { denied: "dictMicDeniedHow", missing: "dictMicMissingHow", busy: "dictMicBusyHow" } as const satisfies Record<MicProblem, string>;

const noSub = () => () => {};
const no = () => false;

export type Dictation = ReturnType<typeof useDictation>;

export function useDictation(opts: {
  userId: string | undefined | null;
  text: string;
  setText: (v: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  resize: () => void;
  // The existing voice-message recorder: offered when dictation cannot run.
  onVoiceFallback?: () => void;
  scope: string;
  // The room can no longer be written to (closed, order finished, a call).
  disabled?: boolean;
}) {
  const t = useTranslations("secureChat");
  const { userId, setText, inputRef, resize, onVoiceFallback, scope, disabled = false } = opts;
  const prefs = useSttPrefs(userId);
  const supported = useSyncExternalStore(noSub, canDictate, no);
  const available = prefs.status === "on" && !!prefs.prefs && supported && !disabled;
  const variant: SttVariant | null = prefs.prefs?.variant ?? null;

  const [phase, setPhase] = useState<Phase>("idle");
  const [mode, setMode] = useState<Mode>("hold");
  const [prefix, setPrefix] = useState("");
  const [draft, setDraft] = useState({ text: "", stable: "" });
  const [panel, setPanel] = useState(false);
  const [drag, setDrag] = useState(0);
  const [coolUntil, setCoolUntil] = useState(0);
  // The running session, as state for drawing and as a ref for handlers.
  const [current, setCurrent] = useState<SttSession | null>(null);
  const sess = useRef<SttSession | null>(null);
  // What was in the field when the session began; the words go after it.
  const base = useRef("");
  const armed = useRef<SttSession | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startX = useRef(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef(opts.text);
  useEffect(() => {
    textRef.current = opts.text;
  }, [opts.text]);

  // Nothing was recognized: said in words, or a release would look like the
  // button did nothing.
  const empty = useCallback(() => notify.info(t("dictEmpty"), { id: `stt-${scope}`, body: t("dictEmptyHow") }), [t, scope]);

  // Rate limit: the button rests until the server's retry_after passes.
  useEffect(() => {
    if (!coolUntil) return;
    const left = coolUntil - Date.now();
    if (left <= 0) return;
    const id = setTimeout(() => setCoolUntil(0), left);
    return () => clearTimeout(id);
  }, [coolUntil]);
  const cooling = coolUntil > 0;

  const put = useCallback(
    (value: string) => {
      setText(value);
      requestAnimationFrame(() => {
        resize();
        const el = inputRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    },
    [setText, resize, inputRef],
  );

  const settle = useCallback(
    (base: string, spoken: string) => {
      const v = dictationView(base, spoken, spoken).value;
      put(v);
      setPhase("idle");
      setMode("hold");
      setDraft({ text: "", stable: "" });
      setDrag(0);
      sess.current = null;
      setCurrent(null);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(v.length, v.length);
      });
    },
    [put, inputRef],
  );

  const failed = useCallback(
    (f: SttFailure) => {
      const fallback = onVoiceFallback ? { label: t("dictUseVoice"), onClick: onVoiceFallback } : undefined;
      const id = `stt-${scope}`;
      switch (f.code) {
        case "live_stt_disabled":
          markSttDisabled();
          notify.info(t("dictOff"), { id, action: fallback });
          return;
        case "rate_limited": {
          const sec = Math.max(1, Math.round(f.retryAfter || 10));
          setCoolUntil(Date.now() + sec * 1000);
          notify.warning(t("dictRateLimited", { sec }), { id });
          return;
        }
        case "duplicate":
          notify.warning(t("dictDuplicate"), { id });
          return;
        case "unauthorized":
          notify.error(t("dictUnauthorized"), { id });
          return;
        default:
          notify.error(t("dictFailed"), { id, action: fallback });
      }
    },
    [onVoiceFallback, scope, t],
  );

  const makeSession = useCallback((): SttSession | null => {
    const token = getToken();
    if (!token) return null;
    const s: SttSession = new SttSession(
      token,
      {
        onPartial: (text, stable) => {
          if (sess.current !== s) return;
          setDraft({ text, stable });
          put(dictationView(base.current, text, stable).value);
        },
        onServerStop: (text) => {
          if (sess.current !== s) return;
          settle(base.current, text);
          if (text.trim()) notify.info(t("dictMaxDuration"), { id: `stt-${scope}` });
          else empty();
        },
        onFail: (f) => {
          if (sess.current !== s) return;
          // The words heard so far stay in the field.
          settle(base.current, s.text);
          failed(f);
        },
      },
      variant ?? undefined,
      () => refreshAccessToken(token),
    );
    return s;
  }, [variant, put, settle, failed, empty, t, scope]);

  const begin = useCallback(
    (m: Mode, ready?: SttSession | null) => {
      if (sess.current) return;
      const s = ready ?? makeSession();
      if (!s) {
        notify.error(t("dictUnauthorized"), { id: `stt-${scope}` });
        return;
      }
      base.current = textRef.current;
      sess.current = s;
      setCurrent(s);
      setPrefix(base.current);
      setDraft({ text: "", stable: "" });
      setMode(m);
      setPanel(false);
      setPhase("connecting");
      s.open().then(
        () => {
          if (sess.current === s && s.micOn) setPhase((p) => (p === "connecting" ? "live" : p));
        },
        (e: unknown) => {
          if (sess.current !== s) return;
          sess.current = null;
          setCurrent(null);
          setPhase("idle");
          setMode("hold");
          if (e instanceof MicError) notify.error(t(MIC_TEXT[e.problem]), { id: `stt-${scope}`, body: t(MIC_HOW[e.problem]) });
          else failed({ code: "socket", retryAfter: 0 });
        },
      );
    },
    [makeSession, failed, t, scope],
  );

  const finish = useCallback(() => {
    const s = sess.current;
    if (!s) return;
    // Released before the microphone even opened (the permission prompt took
    // the press): nothing was heard, so nothing is kept.
    if (!s.micOn && phase === "connecting") {
      s.cancel();
      sess.current = null;
      setCurrent(null);
      setPhase("idle");
      setMode("hold");
      put(base.current);
      notify.info(t("dictHoldAgain"), { id: `stt-${scope}` });
      return;
    }
    setPhase("finishing");
    setDrag(0);
    void s.end().then((text) => {
      if (sess.current !== s) return;
      settle(base.current, text);
      if (!text.trim()) empty();
    });
  }, [phase, put, settle, empty, t, scope]);

  const cancel = useCallback(() => {
    const s = sess.current;
    if (!s) return;
    s.cancel();
    sess.current = null;
    setCurrent(null);
    setPhase("idle");
    setMode("hold");
    setDrag(0);
    setDraft({ text: "", stable: "" });
    put(base.current);
  }, [put]);

  // Leaving the chat mid-sentence: nothing is kept, the microphone is freed.
  useEffect(
    () => () => {
      if (hold.current) clearTimeout(hold.current);
      armed.current?.cancel();
      sess.current?.cancel();
      sess.current = null;
    },
    [],
  );

  // The room closed under a running session: the microphone goes with it.
  useEffect(() => {
    if (!disabled) return;
    const h = setTimeout(() => {
      setPanel(false);
      cancel();
    }, 0);
    return () => clearTimeout(h);
  }, [disabled, cancel]);

  // Push-to-talk lives only while the button is held. Another window taking
  // the focus takes the release with it, so that ends it too.
  useEffect(() => {
    if (phase !== "live" || mode !== "hold") return;
    const stop = () => finish();
    const hidden = () => document.hidden && finish();
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [phase, mode, finish]);

  // A forgotten hands-free session.
  useEffect(() => {
    if (phase !== "live") return;
    const id = setInterval(() => {
      if ((sess.current?.elapsedMs ?? 0) <= LOCAL_CAP_MS) return;
      finish();
      notify.info(t("dictMaxDuration"), { id: `stt-${scope}` });
    }, 1000);
    return () => clearInterval(id);
  }, [phase, finish, t, scope]);

  // Escape throws a session away, or closes the panel.
  useEffect(() => {
    if (phase === "idle" && !panel) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (phase !== "idle") cancel();
      else {
        setPanel(false);
        buttonRef.current?.focus();
        return;
      }
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [phase, panel, cancel, inputRef]);

  const button = {
    ref: buttonRef,
    onPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
      if (!available || cooling || e.button !== 0 || phase !== "idle") return;
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* some browsers refuse capture on synthetic events */
      }
      startX.current = e.clientX;
      const s = makeSession();
      if (!s) return;
      // The audio context is created inside the press (iOS needs a gesture).
      s.prime();
      armed.current = s;
      hold.current = setTimeout(() => {
        hold.current = null;
        const ready = armed.current;
        armed.current = null;
        begin("hold", ready);
      }, HOLD_MS);
    },
    onPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
      if (mode !== "hold" || (phase !== "live" && phase !== "connecting")) return;
      // The release went to the permission prompt or another window.
      if (e.pointerType === "mouse" && !(e.buttons & 1)) return finish();
      const dx = Math.min(0, e.clientX - startX.current);
      setDrag(dx);
      if (dx < -CANCEL_PX) cancel();
    },
    onPointerUp() {
      if (hold.current) {
        // A tap: the panel, not a session.
        clearTimeout(hold.current);
        hold.current = null;
        armed.current?.cancel();
        armed.current = null;
        setPanel((v) => !v);
        return;
      }
      if (mode === "hold" && (phase === "live" || phase === "connecting")) finish();
    },
    onPointerCancel() {
      if (hold.current) {
        clearTimeout(hold.current);
        hold.current = null;
        armed.current?.cancel();
        armed.current = null;
        return;
      }
      // The browser took the pointer (a scroll, a system gesture): keep
      // what was said rather than losing it.
      if (mode === "hold" && (phase === "live" || phase === "connecting")) finish();
    },
    onClick(e: React.MouseEvent<HTMLButtonElement>) {
      if (!available) return;
      // Hands-free: the button is "Done", for a press and the keyboard alike.
      if (phase !== "idle" && mode === "toggle") return finish();
      // Keyboard (Enter / Space): pointer presses arrive with detail ≥ 1 and
      // were handled on release.
      if (e.detail === 0 && phase === "idle") setPanel((v) => !v);
    },
    onContextMenu(e: React.MouseEvent) {
      e.preventDefault();
    },
  };

  const view = dictationView(prefix, draft.text, draft.stable);
  return {
    available,
    active: phase !== "idle",
    phase,
    mode,
    variant,
    variants: prefs.prefs?.variants ?? [],
    cooling,
    panel,
    drag,
    view,
    session: current,
    button,
    closePanel: () => {
      setPanel(false);
      buttonRef.current?.focus();
    },
    startHandsFree: () => begin("toggle"),
    finish,
    cancel,
    choose: async (v: SttVariant) => {
      const ok = await chooseSttVariant(v);
      if (!ok) notify.error(t("dictSaveFailed"), { id: `stt-pref-${scope}` });
    },
  };
}

// ── the button ────────────────────────────────────────────────────────────

export function DictateButton({ d, className = "mxr__ib" }: { d: Dictation; className?: string }): ReactElement | null {
  const t = useTranslations("secureChat");
  if (!d.available) return null;
  const label = d.active && d.mode === "toggle" ? t("dictDone") : t("dictHold");
  return (
    <button
      type="button"
      className={`${className} mxr__dict`}
      data-on={d.active ? "" : undefined}
      aria-label={label}
      title={label}
      aria-expanded={d.active ? undefined : d.panel}
      disabled={d.cooling || d.phase === "finishing"}
      {...d.button}
    >
      <AudioLines aria-hidden />
      {d.variant ? (
        <span className="mxr__dictlang" aria-hidden>
          {variantChip(d.variant)}
        </span>
      ) : null}
    </button>
  );
}

// ── the gray draft over the field ─────────────────────────────────────────

// The field cannot colour part of its text, so while a session runs the
// field's own text is transparent and this copy is drawn exactly over it.
export function DictationMirror({ d, inputRef }: { d: Dictation; inputRef: RefObject<HTMLTextAreaElement | null> }): ReactElement | null {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (box.current && el) box.current.scrollTop = el.scrollTop;
  });
  if (!d.active) return null;
  return (
    <span className="mxr__mirror" ref={box} aria-hidden>
      {d.view.settled}
      <span className="mxr__ghost">{d.view.live}</span>
    </span>
  );
}

// ── the live strip above the field ────────────────────────────────────────

const FRAME_MS = 60;
const BAR_W = 3;
const BAR_GAP = 2;

export function DictationStrip({ d }: { d: Dictation }): ReactElement | null {
  const t = useTranslations("secureChat");
  const tv = useTranslations("secureChat.dictVariant");
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ms, setMs] = useState(0);
  const s = d.session;
  const live = d.phase === "live";
  // The panel's Start is gone once pressed: the focus goes on to Done.
  const done = useRef<HTMLButtonElement>(null);
  const handsFree = d.active && d.mode === "toggle";
  useEffect(() => {
    if (handsFree) done.current?.focus({ preventScroll: true });
  }, [handsFree]);

  useEffect(() => {
    if (!s || !live) return;
    const an = s.analyser();
    const buf = an ? new Uint8Array(new ArrayBuffer(an.fftSize)) : null;
    const levels: number[] = [];
    let raf = 0;
    let last = 0;
    const draw = (at: number) => {
      raf = requestAnimationFrame(draw);
      if (at - last < FRAME_MS) return;
      last = at;
      setMs(s.elapsedMs);
      const c = canvas.current;
      const ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr);
      if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      levels.push(levelOf(an, buf));
      const keep = Math.ceil(w / (BAR_W + BAR_GAP)) + 2;
      if (levels.length > keep) levels.splice(0, levels.length - keep);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = getComputedStyle(c).color;
      for (let i = 0; i < levels.length; i++) {
        const x = w - (levels.length - i) * (BAR_W + BAR_GAP);
        if (x < -BAR_W) continue;
        const bh = Math.max(3, levels[i] * h);
        ctx.globalAlpha = 0.35 + 0.65 * (i / levels.length);
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") ctx.roundRect(x, (h - bh) / 2, BAR_W, bh, BAR_W / 2);
        else ctx.rect(x, (h - bh) / 2, BAR_W, bh);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [s, live]);

  if (!d.active) return null;
  const state =
    d.phase === "connecting" ? t("dictConnecting") : d.phase === "finishing" ? t("dictFinishing") : d.mode === "hold" ? t("dictSlide") : t("dictListening");
  return (
    <div className="mxd" data-phase={d.phase} data-mode={d.mode} role="group" aria-label={t("dictTitle")} style={d.drag ? { transform: `translateX(${Math.max(d.drag, -CANCEL_PX) / 3}px)` } : undefined}>
      <span className="mxd__live">
        <i className="mxd__dot" aria-hidden />
        <b className="mxd__clock">{voiceDuration(ms)}</b>
        <canvas ref={canvas} className="mxd__wave" aria-hidden />
      </span>
      <span className="mxd__state" role="status">
        {state}
      </span>
      {d.variant ? (
        <span className="mxd__lang" title={tv(d.variant)}>
          {variantChip(d.variant)}
        </span>
      ) : null}
      {d.mode === "toggle" ? (
        <span className="mxd__acts">
          <button type="button" className="mxd__b" onClick={d.cancel} aria-label={t("dictCancel")} title={t("dictCancel")}>
            <X aria-hidden />
          </button>
          <button ref={done} type="button" className="mxd__b mxd__b--done" onClick={d.finish} disabled={d.phase === "finishing"} aria-label={t("dictDone")} title={t("dictDone")}>
            <Check aria-hidden />
          </button>
        </span>
      ) : null}
    </div>
  );
}

// ── a variant's name: the language, and under it the script ──────────────

export function VariantText({ v, className = "sttv" }: { v: SttVariant; className?: string }): ReactElement {
  const t = useTranslations("secureChat");
  const script = t.has(`dictScript.${v}`) ? t(`dictScript.${v}`) : "";
  return (
    <span className={className}>
      <span className="sttv__n">{t(`dictName.${v}`)}</span>
      {script ? <small className="sttv__s">{script}</small> : null}
    </span>
  );
}

// One choice of several: arrows move and pick, as in any radio group.
export function radioKeys(e: ReactKeyboardEvent<HTMLElement>): void {
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]"));
  const at = all.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const next = all[(at + step + all.length) % all.length];
  next.focus();
  next.click();
}

// ── the panel a tap opens ─────────────────────────────────────────────────

export function DictationPanel({ d }: { d: Dictation }): ReactElement | null {
  const t = useTranslations("secureChat");
  const tv = useTranslations("secureChat.dictVariant");
  const uid = useId();
  const open = d.panel && !d.active && d.available;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true });
  }, [open]);
  if (!open) return null;
  return (
    <>
      <div className="mxdp__back" onClick={d.closePanel} aria-hidden />
      <div ref={box} className="mxdp" role="dialog" aria-label={t("dictTitle")}>
        <div className="mxdp__head">
          <b>{t("dictTitle")}</b>
          <button type="button" className="mxdp__x" onClick={d.closePanel} aria-label={t("dictClose")} title={t("dictClose")}>
            <X aria-hidden />
          </button>
        </div>
        <div className="mxdp__body">
        <p className="mxdp__how">{t("dictHow")}</p>
        <p className="mxdp__gl" id={uid}>
          {t("dictLanguage")}
        </p>
        <div className="mxdp__opts" role="radiogroup" aria-labelledby={uid} onKeyDown={radioKeys}>
          {d.variants.map((v) => (
            <button key={v} type="button" role="radio" aria-checked={d.variant === v} aria-label={tv(v)} className="mxdp__opt" data-on={d.variant === v ? "" : undefined} tabIndex={d.variant === v ? 0 : -1} onClick={() => void d.choose(v)}>
              <span className="mxdp__chip" aria-hidden>
                {variantChip(v)}
              </span>
              <VariantText v={v} />
            </button>
          ))}
        </div>
        </div>
        <div className="mxdp__foot">
          <small>{t("dictCheck")}</small>
          <button type="button" className="mxdp__start" onClick={d.startHandsFree}>
            <AudioLines aria-hidden />
            {t("dictStart")}
          </button>
        </div>
      </div>
    </>
  );
}
