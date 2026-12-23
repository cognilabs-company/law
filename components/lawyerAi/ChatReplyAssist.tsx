"use client";

import "./lawyerAi.css";
import { useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Sparkles, X, TriangleAlert, FileText, PenLine, Search, SlidersHorizontal } from "lucide-react";
import Select from "@/components/Select";
import { isAborted } from "@/lib/http";
import { suggestReplies, renderTemplate, listTemplates, type ReplyOptions, type Suggestions, type ReplyTemplate, type LaiContext } from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { replyOptions, useLaiFeature, useLaiOwner } from "@/lib/lawyerAi/useLai";
import { placeholderRange, unresolvedPlaceholders } from "@/lib/lawyerAi/text";
import { ErrorState } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import { LaiNote, Pills, PhText, useLaiErrorText, useOptionLabel } from "./bits";

const LANGS = ["uz", "ru", "en"] as const;
const uiLang = (locale: string) => (LANGS as readonly string[]).includes(locale) ? locale : "uz";

type Props = {
  roomId: string;
  text: string;
  setText: (v: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onSized?: () => void;
};

// The chat composer's "AI javob": pick intent, tone and language, get three
// ranked drafts (5–20 s), tap one to put it in the composer. Or render one of
// the reply templates for this chat. Nothing is sent from here.
export default function ChatReplyAssist({ roomId, text, setText, inputRef, onSized }: Props): ReactElement | null {
  const on = useLaiFeature("replies") === "on";
  const t = useTranslations("lawyerAi.reply");
  const varName = useOptionLabel("variables");
  const [open, setOpen] = useState(false);
  const missing = useMemo(() => unresolvedPlaceholders(text), [text]);

  if (!on) return null;

  function put(v: string) {
    // A message the lawyer had begun is one tap away, not gone.
    const before = text;
    setText(v);
    setOpen(false);
    if (before.trim() && before !== v) notify.info(t("replaced"), { id: `lai-put-${roomId}`, action: { label: t("undo"), onClick: () => setText(before) } });
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      onSized?.();
      const first = unresolvedPlaceholders(v)[0];
      const [a, b] = first ? placeholderRange(v, first) : [v.length, v.length];
      el.setSelectionRange(a, b);
    });
  }
  function selectPh(name: string) {
    const el = inputRef.current;
    if (!el) return;
    const [a, b] = placeholderRange(text, name);
    if (a < 0) return;
    el.focus();
    el.setSelectionRange(a, b);
  }

  return (
    <>
      {open ? <ReplyPanel roomId={roomId} onClose={() => setOpen(false)} onPick={put} /> : null}
      <div className="lai-cbar">
        <button type="button" className={`lai-chip${open ? " lai-chip--on" : ""}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Sparkles aria-hidden />
          {t("button")}
        </button>
        {missing.length ? (
          <div className="lai-cbar__ph" role="group" aria-label={t("fillIn")}>
            <span>{t("fillIn")}</span>
            {missing.map((m) => (
              <button key={m} type="button" className="lai-ph lai-ph--btn" onClick={() => selectPh(m)}>
                {varName(m)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
}

function ReplyPanel({ roomId, onClose, onPick }: { roomId: string; onClose: () => void; onPick: (text: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.reply");
  const locale = useLocale();
  const owner = useLaiOwner();
  const label = useOptionLabel("intents");
  const toneLabel = useOptionLabel("tones");
  const langLabel = useOptionLabel("languages");
  const errText = useLaiErrorText();
  const [mode, setMode] = useState<"suggest" | "template">("suggest");
  const [opts, setOpts] = useState<ReplyOptions | null>(null);
  const [intent, setIntent] = useState("");
  const [tone, setTone] = useState("formal");
  const [lang, setLang] = useState(uiLang(locale));
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Suggestions | null>(null);
  const [err, setErr] = useState("");
  const [optsFail, setOptsFail] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The settings fold away once drafts are asked for: the panel is short,
  // and the drafts are what the lawyer came for.
  const [setup, setSetup] = useState(true);
  const ctl = useRef<AbortController | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  // The form comes back from its first line, and the reason with the button to
  // try again stand under it: a short panel would hide both.
  useEffect(() => {
    if (err && setup && panel.current) panel.current.scrollTop = panel.current.scrollHeight;
  }, [err, setup]);
  const context: LaiContext = { chat_room_id: roomId };

  useEffect(() => {
    let alive = true;
    replyOptions(owner)
      .then((o) => {
        if (!alive) return;
        setOpts(o);
        setIntent((cur) => cur || o.intents[0]?.key || "");
        setTone((cur) => (o.tones.some((x) => x.key === cur) ? cur : o.tones[0]?.key || "formal"));
      })
      .catch((e) => {
        if (alive && !noteLaiError("replies", e)) setOptsFail(true);
      });
    return () => {
      alive = false;
      ctl.current?.abort();
    };
  }, [owner, attempt]);

  const langs = opts?.languages.length ? opts.languages.map((l) => l.key) : [...LANGS];

  async function ask() {
    if (busy || !intent) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setBusy(true);
    setErr("");
    setRes(null);
    setSetup(false);
    try {
      const r = await suggestReplies({ context, intent, tone, language: lang, instruction }, c.signal);
      if (c.signal.aborted) return;
      setRes(r);
      if (!r.items.length) {
        setErr(t("none"));
        setSetup(true);
      }
    } catch (e) {
      if (isAborted(e) || c.signal.aborted) return;
      if (noteLaiError("replies", e)) return onClose();
      setErr(errText(e));
      setSetup(true);
    } finally {
      if (ctl.current === c) setBusy(false);
    }
  }
  function cancel() {
    ctl.current?.abort();
    setBusy(false);
    setSetup(true);
  }

  return (
    <section ref={panel} className="lai-rp" aria-label={t("title")} data-ai-id="chat.reply-assist" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); onClose(); } }}>
      <header className="lai-rp__h">
        <b>
          <Sparkles aria-hidden />
          {t("title")}
        </b>
        <div className="lai-rp__modes" role="tablist" aria-label={t("modes")}>
          <button type="button" role="tab" aria-selected={mode === "suggest"} onClick={() => setMode("suggest")}>
            <PenLine aria-hidden />
            {t("modeSuggest")}
          </button>
          <button type="button" role="tab" aria-selected={mode === "template"} onClick={() => setMode("template")}>
            <FileText aria-hidden />
            {t("modeTemplate")}
          </button>
        </div>
        <button type="button" className="lai-ib lai-rp__x" onClick={onClose} aria-label={t("close")} title={t("close")}>
          <X aria-hidden />
        </button>
      </header>

      {optsFail ? (
        <ErrorState
          title={t("optsFailed")}
          compact
          onRetry={() => {
            setOptsFail(false);
            setAttempt((n) => n + 1);
          }}
        />
      ) : mode === "template" ? (
        <TemplatePick roomId={roomId} lang={lang} setLang={setLang} langs={langs.map((k) => ({ value: k, label: langLabel(k, opts?.languages.find((l) => l.key === k)?.label) }))} onPick={onPick} />
      ) : (
        <>
          {setup ? (
            <>
              <div className="lai-rp__form">
                <div className="lai-fld">
                  <span>{t("intent")}</span>
                  <Select value={intent} onChange={setIntent} options={(opts?.intents ?? []).map((o) => ({ value: o.key, label: label(o.key, o.label) }))} ariaLabel={t("intent")} placeholder={opts ? t("intentPh") : t("optsLoading")} disabled={!opts} />
                </div>
                <div className="lai-fld">
                  <span id={`lai-tone-${roomId}`}>{t("tone")}</span>
                  <Pills value={tone} onChange={setTone} labelledBy={`lai-tone-${roomId}`} options={(opts?.tones.map((o) => o.key) ?? ["formal", "friendly"]).map((k) => ({ value: k, label: toneLabel(k, opts?.tones.find((o) => o.key === k)?.label) }))} />
                </div>
                <div className="lai-fld">
                  <span id={`lai-lang-${roomId}`}>{t("language")}</span>
                  <Pills value={lang} onChange={setLang} labelledBy={`lai-lang-${roomId}`} options={langs.map((k) => ({ value: k, label: langLabel(k, opts?.languages.find((l) => l.key === k)?.label) }))} />
                </div>
                <label className="lai-fld">
                  <span>{t("instruction")}</span>
                  <input type="text" value={instruction} maxLength={500} onChange={(e) => setInstruction(e.target.value)} placeholder={t("instructionPh")} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(); } }} />
                </label>
              </div>
              {err ? (
                <p className="lai-err" role="alert">
                  {err}
                </p>
              ) : null}
              <div className="lai-go">
                <button type="button" className="btn btn--pri btn--sm" onClick={() => void ask()} disabled={!intent}>
                  <Sparkles aria-hidden />
                  {res ? t("again") : t("ask")}
                </button>
              </div>
            </>
          ) : busy ? (
            <div className="lai-go">
              <span className="lai-wait" role="status">
                <span className="rf__spinner" aria-hidden />
                {t("loading")}
              </span>
              <button type="button" className="btn btn--line btn--sm" onClick={cancel}>
                {t("cancel")}
              </button>
            </div>
          ) : (
            <div className="lai-go">
              <button type="button" className="btn btn--line btn--sm" onClick={() => setSetup(true)}>
                <SlidersHorizontal aria-hidden />
                {t("setup")}
              </button>
              <button type="button" className="btn btn--line btn--sm" onClick={() => void ask()}>
                <Sparkles aria-hidden />
                {t("again")}
              </button>
            </div>
          )}
          {busy ? (
            <div className="lai-sug" aria-hidden>
              {[0, 1, 2].map((i) => (
                <div key={i} className="lai-sug__card lai-sug__card--sk" />
              ))}
            </div>
          ) : !setup && res && res.items.length ? (
            <>
              <p className="lai-hint">{res.mode === "template" ? `${t("fallback")} ${t("pickHint")}` : t("pickHint")}</p>
              <div className="lai-sug">
                {res.items.slice(0, 3).map((s) => (
                  <button key={s.rank} type="button" className="lai-sug__card" onClick={() => onPick(s.text)}>
                    <span className="lai-sug__n">{s.rank}</span>
                    <span className="lai-sug__t">
                      <PhText text={s.text} />
                    </span>
                    {s.rationale ? <small className="lai-sug__why">{s.rationale}</small> : null}
                    {s.riskNotes.length ? (
                      <span className="lai-risks">
                        {s.riskNotes.map((r, i) => (
                          <em key={i} className="lai-risk">
                            <TriangleAlert aria-hidden />
                            {r}
                          </em>
                        ))}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
              <LaiNote />
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

// Templates for this chat: rendered with the chat as context, so the server
// fills what it knows (client name, amounts) and lists what is missing.
function TemplatePick({ roomId, lang, setLang, langs, onPick }: { roomId: string; lang: string; setLang: (v: string) => void; langs: { value: string; label: string }[]; onPick: (text: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.reply");
  const errText = useLaiErrorText();
  const [items, setItems] = useState<ReplyTemplate[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [fail, setFail] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const varName = useOptionLabel("variables");

  useEffect(() => {
    let alive = true;
    listTemplates({ language: lang })
      .then((x) => alive && setItems(x))
      .catch((e) => {
        if (!alive) return;
        if (!noteLaiError("replies", e)) setFail(true);
      });
    return () => {
      alive = false;
    };
  }, [lang, attempt]);
  const again = () => {
    setFail(false);
    setItems(null);
    setAttempt((n) => n + 1);
  };

  const words = (x: ReplyTemplate) => x.body.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, k: string) => varName(k));
  const shown = (items ?? []).filter((x) => !q.trim() || `${x.title} ${words(x)}`.toLowerCase().includes(q.trim().toLowerCase()));

  async function use(tpl: ReplyTemplate) {
    if (busy) return;
    setBusy(tpl.key);
    setErr("");
    try {
      const r = await renderTemplate({ template_key: tpl.key, language: tpl.language || lang, context: { chat_room_id: roomId } });
      onPick(r.text || tpl.body);
    } catch (e) {
      if (!noteLaiError("replies", e)) setErr(errText(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="lai-tp">
      <div className="lai-tp__bar">
        <label className="lai-bar__q">
          <Search aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("templateSearch")} aria-label={t("templateSearch")} />
        </label>
        <Pills
          value={lang}
          label={t("language")}
          options={langs}
          onChange={(v) => {
            if (v === lang) return;
            setItems(null);
            setFail(false);
            setLang(v);
          }}
        />
      </div>
      {err ? (
        <p className="lai-err" role="alert">
          {err}
        </p>
      ) : null}
      {fail ? (
        <ErrorState title={t("templatesFailed")} compact onRetry={again} />
      ) : items === null ? (
        <div className="lai-sug" aria-hidden>
          <div className="lai-sug__card lai-sug__card--sk" />
        </div>
      ) : !shown.length ? (
        <p className="lai-hint">{q.trim() ? t("noTemplatesFound") : t("noTemplates")}</p>
      ) : (
        <ul className="lai-tp__list">
          {shown.map((x) => (
            <li key={x.key}>
              <button type="button" className="lai-tp__row" onClick={() => void use(x)} disabled={!!busy}>
                <b>{x.title || t("untitled")}</b>
                <small>
                  <PhText text={x.body} />
                </small>
                {busy === x.key ? <span className="rf__spinner" aria-hidden /> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
