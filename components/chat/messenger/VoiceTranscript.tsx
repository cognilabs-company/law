"use client";
// "Matnga o'girish" under a voice message in the chat: the server turns the
// sent recording into text (POST/GET …/messages/{id}/transcript) and the text
// appears under the player, for any participant. Nothing is sent from here.
// A Russian or Cyrillic version is one tap on the language chips.
import "./voiceTranscript.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Captions, LoaderCircle, RotateCw } from "lucide-react";
import { maskContacts } from "@/lib/chatFilter";
import { useSttVariant } from "@/lib/stt/prefs";
import { VT_LANGS, defaultVtLang, runVoiceTranscript, vtCached, vtRemember, type VoiceTranscript, type VtFailure, type VtLang } from "@/lib/stt/voiceTranscript";

type State =
  | { kind: "idle" }
  | { kind: "wait"; lang: VtLang }
  | { kind: "ready"; transcript: VoiceTranscript; lang: VtLang; open: boolean }
  | { kind: "failed"; failure: VtFailure; lang: VtLang; retryIn: number }
  | { kind: "off" };

export const vtChip = (l: VtLang) => (l === "ru" ? "RU" : l === "uz_cyrl" ? "ЎЗ" : "UZ");

export function VoiceTranscriptBox({ roomId, messageId }: { roomId: string; messageId: string }) {
  const t = useTranslations("secureChat");
  const locale = useLocale();
  const variant = useSttVariant();
  const [st, setSt] = useState<State>(() => {
    const c = vtCached(roomId, messageId);
    return c ? { kind: "ready", transcript: c, lang: c.lang || defaultVtLang(variant, locale), open: true } : { kind: "idle" };
  });
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  // A 429 says when to try again: the retry button waits that long.
  const retryIn = st.kind === "failed" ? st.retryIn : 0;
  useEffect(() => {
    if (retryIn <= 0) return;
    const h = setTimeout(() => setSt((s) => (s.kind === "failed" ? { ...s, retryIn: 0 } : s)), retryIn * 1000);
    return () => clearTimeout(h);
  }, [retryIn]);

  async function go(lang: VtLang) {
    run.current?.abort();
    const ac = new AbortController();
    run.current = ac;
    setSt({ kind: "wait", lang });
    const out = await runVoiceTranscript(roomId, messageId, lang, ac.signal);
    if (!out || ac.signal.aborted) return;
    if (out.kind === "ready") {
      vtRemember(roomId, messageId, out.transcript);
      setSt({ kind: "ready", transcript: out.transcript, lang: out.transcript.lang || lang, open: true });
    } else if (out.kind === "failed") setSt({ kind: "failed", failure: out.failure, lang, retryIn: out.retryIn ?? 0 });
    else setSt({ kind: "off" });
  }

  if (st.kind === "off") return null;
  if (st.kind === "idle" || (st.kind === "ready" && !st.open))
    return (
      <span className="vtx">
        <button
          type="button"
          className="vtx__go"
          onClick={() => (st.kind === "ready" ? setSt({ ...st, open: true }) : void go(defaultVtLang(variant, locale)))}
          aria-expanded={st.kind === "ready" ? false : undefined}
        >
          <Captions aria-hidden />
          {st.kind === "ready" ? t("vtShow") : t("vtGo")}
        </button>
      </span>
    );
  if (st.kind === "wait")
    return (
      <span className="vtx">
        <span className="vtx__wait" role="status">
          <LoaderCircle aria-hidden className="vtx__spin" />
          {t("vtWait")}
        </span>
      </span>
    );
  if (st.kind === "failed")
    return (
      <span className="vtx vtx--err" role="status">
        <span className="vtx__msg">{t(`vtFail.${st.failure}`)}</span>
        <button type="button" className="vtx__go" onClick={() => void go(st.lang)} disabled={st.retryIn > 0}>
          <RotateCw aria-hidden />
          {st.retryIn > 0 ? t("vtRetryLater") : t("vtRetry")}
        </button>
      </span>
    );
  const shown = st.transcript.lang || st.lang;
  return (
    <span className="vtx vtx--done">
      <span className="vtx__text" lang={shown === "ru" ? "ru" : shown === "uz_cyrl" ? "uz-Cyrl" : "uz"}>
        {maskContacts(st.transcript.text)}
      </span>
      <span className="vtx__foot">
        <span className="vtx__langs" role="group" aria-label={t("vtLang")}>
          {VT_LANGS.map((l) => (
            <button key={l} type="button" aria-pressed={l === shown} title={t(`vtLangName.${l}`)} aria-label={t(`vtLangName.${l}`)} onClick={() => l !== shown && void go(l)}>
              {vtChip(l)}
            </button>
          ))}
        </span>
        <button type="button" className="vtx__hide" onClick={() => setSt({ ...st, open: false })} aria-expanded>
          {t("vtHide")}
        </button>
      </span>
    </span>
  );
}
