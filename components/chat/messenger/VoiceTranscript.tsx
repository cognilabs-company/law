"use client";
// "Matnga o'girish" under a voice message in the chat: the server turns the
// sent recording into text (POST/GET …/messages/{id}/transcript) and the text
// appears under the player, for any participant. Nothing is sent from here.
// A Russian or Cyrillic version is one tap on the language chips; the text
// already there stays until the new one arrives, and also if it never does.
import "./voiceTranscript.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Captions, LoaderCircle, RotateCw } from "lucide-react";
import { maskContacts } from "@/lib/chatFilter";
import { voiceDuration } from "@/lib/voiceRecorder";
import { useSttVariant } from "@/lib/stt/prefs";
import { VT_LANGS, defaultVtLang, runVoiceTranscript, vtCached, vtRemember, type VoiceTranscript, type VtFailure, type VtLang } from "@/lib/stt/voiceTranscript";

type Shown = { transcript: VoiceTranscript; lang: VtLang };
type Failed = { failure: VtFailure; lang: VtLang; until: number };

export const vtChip = (l: VtLang) => (l === "ru" ? "RU" : l === "uz_cyrl" ? "ЎЗ" : "UZ");

export function VoiceTranscriptBox({ roomId, messageId }: { roomId: string; messageId: string }) {
  const t = useTranslations("secureChat");
  const locale = useLocale();
  const variant = useSttVariant();
  const [shown, setShown] = useState<Shown | null>(() => {
    const c = vtCached(roomId, messageId);
    return c ? { transcript: c, lang: c.lang || defaultVtLang(variant, locale) } : null;
  });
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState<VtLang | null>(null);
  const [fail, setFail] = useState<Failed | null>(null);
  // 403/404: this message cannot be transcribed, the button goes away.
  const [off, setOff] = useState(false);
  const run = useRef<AbortController | null>(null);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => () => run.current?.abort(), []);

  // A 429 says when to try again: the retry button counts down to it.
  const until = fail?.until ?? 0;
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!until) return;
    const h = setInterval(() => {
      const ms = Math.max(0, until - Date.now());
      setLeft(ms);
      if (!ms) clearInterval(h);
    }, 500);
    return () => clearInterval(h);
  }, [until]);

  // The text opens below the player: under the last message that would be
  // below the fold.
  function reveal() {
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: "nearest" }));
  }

  async function go(lang: VtLang) {
    run.current?.abort();
    setFail(null);
    const kept = vtCached(roomId, messageId, lang);
    if (kept) {
      setBusy(null);
      vtRemember(roomId, messageId, kept);
      setShown({ transcript: kept, lang });
      return;
    }
    const ac = new AbortController();
    run.current = ac;
    setBusy(lang);
    const out = await runVoiceTranscript(roomId, messageId, lang, ac.signal);
    if (!out || ac.signal.aborted) return;
    setBusy(null);
    if (out.kind === "ready") {
      vtRemember(roomId, messageId, out.transcript);
      setShown({ transcript: out.transcript, lang: out.transcript.lang || lang });
      setOpen(true);
    } else if (out.kind === "failed") {
      const wait = (out.retryIn ?? 0) * 1000;
      setLeft(wait);
      setFail({ failure: out.failure, lang, until: wait ? Date.now() + wait : 0 });
    } else if (shown) setFail({ failure: "failed", lang, until: 0 });
    else setOff(true);
    reveal();
  }

  if (off) return null;
  const problem = fail ? (
    <span className="vtx__err" role="status">
      <span className="vtx__msg">{t(`vtFail.${fail.failure}`)}</span>
      <button type="button" className="vtx__go" onClick={() => void go(fail.lang)} disabled={left > 0}>
        <RotateCw aria-hidden />
        {left > 0 ? t("vtRetryIn", { time: voiceDuration(left) }) : t("vtRetry")}
      </button>
    </span>
  ) : null;

  if (!shown)
    return (
      <span className="vtx" ref={root}>
        {busy ? (
          <span className="vtx__wait" role="status">
            <LoaderCircle aria-hidden className="vtx__spin" />
            {t("vtWait")}
          </span>
        ) : (
          problem ?? (
            <button type="button" className="vtx__go" onClick={() => void go(defaultVtLang(variant, locale))}>
              <Captions aria-hidden />
              {t("vtGo")}
            </button>
          )
        )}
      </span>
    );
  if (!open)
    return (
      <span className="vtx" ref={root}>
        <button
          type="button"
          className="vtx__go"
          onClick={() => {
            setOpen(true);
            reveal();
          }}
          aria-expanded={false}
        >
          <Captions aria-hidden />
          {t("vtShow")}
        </button>
      </span>
    );
  const lang = shown.transcript.lang || shown.lang;
  const pick = (l: VtLang) => {
    if (l === busy) return;
    if (l !== lang) return void go(l);
    // back to the one on screen: a switch still running is dropped
    run.current?.abort();
    setBusy(null);
    setFail(null);
  };
  return (
    <span className="vtx vtx--done" ref={root}>
      <span className="vtx__text" lang={lang === "ru" ? "ru" : lang === "uz_cyrl" ? "uz-Cyrl" : "uz"}>
        {maskContacts(shown.transcript.text)}
      </span>
      <span className="vtx__foot">
        <span className="vtx__langs" role="group" aria-label={t("vtLang")}>
          {VT_LANGS.map((l) => (
            <button key={l} type="button" aria-pressed={l === lang} aria-busy={l === busy || undefined} title={t(`vtLangName.${l}`)} aria-label={t(`vtLangName.${l}`)} onClick={() => pick(l)}>
              {vtChip(l)}
            </button>
          ))}
        </span>
        <button type="button" className="vtx__hide" onClick={() => setOpen(false)} aria-expanded>
          {t("vtHide")}
        </button>
      </span>
      {busy ? (
        <span className="vtx__wait" role="status">
          <LoaderCircle aria-hidden className="vtx__spin" />
          {t("vtWait")}
        </span>
      ) : (
        problem
      )}
    </span>
  );
}
