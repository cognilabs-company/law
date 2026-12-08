"use client";

import "./lawyerAi.css";
import { useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Sparkles, X, TriangleAlert, FileText, PenLine } from "lucide-react";
import Select from "@/components/Select";
import { isAborted } from "@/lib/http";
import { suggestReplies, renderTemplate, listTemplates, type ReplyOptions, type Suggestions, type ReplyTemplate, type LaiContext } from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { replyOptions, useLaiFeature, useLaiOwner } from "@/lib/lawyerAi/useLai";
import { placeholderRange, unresolvedPlaceholders } from "@/lib/lawyerAi/text";
import { LaiNote, PhText, useLaiErrorText } from "./bits";

const LANGS = ["uz", "ru", "en"] as const;
const uiLang = (locale: string) => (LANGS as readonly string[]).includes(locale) ? locale : "uz";

// Label of a server option in the page's language: our own words when we
// have them, else the server's label, else the key made readable.
export function useOptionLabel(group: "intents" | "tones" | "categories" | "variables" | "languages" | "areas") {
  const t = useTranslations("lawyerAi.opt");
  return (key: string, serverLabel = "") => (t.has(`${group}.${key}`) ? t(`${group}.${key}`) : serverLabel || key.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()));
}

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
  const [open, setOpen] = useState(false);
  const missing = useMemo(() => unresolvedPlaceholders(text), [text]);

  if (!on) return null;

  function put(v: string) {
    setText(v);
    setOpen(false);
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
                {`{{${m}}}`}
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
  const ctl = useRef<AbortController | null>(null);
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
        if (alive && !noteLaiError("replies", e)) setErr(errText(e));
      });
    return () => {
      alive = false;
      ctl.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner]);

  const langs = opts?.languages.length ? opts.languages.map((l) => l.key) : [...LANGS];

  async function ask() {
    if (busy || !intent) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setBusy(true);
    setErr("");
    setRes(null);
    try {
      const r = await suggestReplies({ context, intent, tone, language: lang, instruction }, c.signal);
      if (c.signal.aborted) return;
      setRes(r);
      if (!r.items.length) setErr(t("none"));
    } catch (e) {
      if (isAborted(e) || c.signal.aborted) return;
      if (noteLaiError("replies", e)) return onClose();
      setErr(errText(e));
    } finally {
      if (ctl.current === c) setBusy(false);
    }
  }
  function cancel() {
    ctl.current?.abort();
    setBusy(false);
  }

  return (
    <section className="lai-rp" aria-label={t("title")} data-ai-id="chat.reply-assist">
      <header className="lai-rp__h">
        <b>
          <Sparkles aria-hidden />
          {t("title")}
        </b>
        <div className="segs segs--sm lai-rp__modes" role="tablist" aria-label={t("title")}>
          <button type="button" role="tab" className="seg" aria-selected={mode === "suggest"} onClick={() => setMode("suggest")}>
            <PenLine aria-hidden />
            {t("modeSuggest")}
          </button>
          <button type="button" role="tab" className="seg" aria-selected={mode === "template"} onClick={() => setMode("template")}>
            <FileText aria-hidden />
            {t("modeTemplate")}
          </button>
        </div>
        <button type="button" className="mxr__ib lai-rp__x" onClick={onClose} aria-label={t("close")} title={t("close")}>
          <X aria-hidden />
        </button>
      </header>

      {mode === "template" ? (
        <TemplatePick roomId={roomId} lang={lang} onPick={onPick} />
      ) : (
        <>
          <div className="lai-rp__form">
            <label className="lai-fld">
              <span>{t("intent")}</span>
              <Select value={intent} onChange={setIntent} options={(opts?.intents ?? []).map((o) => ({ value: o.key, label: label(o.key, o.label) }))} ariaLabel={t("intent")} placeholder={t("intentPh")} disabled={!opts} />
            </label>
            <div className="lai-fld">
              <span id={`lai-tone-${roomId}`}>{t("tone")}</span>
              <div className="lai-pills" role="radiogroup" aria-labelledby={`lai-tone-${roomId}`}>
                {(opts?.tones ?? []).map((o) => (
                  <button key={o.key} type="button" role="radio" aria-checked={tone === o.key} className="lai-pill" onClick={() => setTone(o.key)}>
                    {toneLabel(o.key, o.label)}
                  </button>
                ))}
              </div>
            </div>
            <div className="lai-fld">
              <span id={`lai-lang-${roomId}`}>{t("language")}</span>
              <div className="lai-pills" role="radiogroup" aria-labelledby={`lai-lang-${roomId}`}>
                {langs.map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={lang === k} className="lai-pill" onClick={() => setLang(k)}>
                    {langLabel(k, opts?.languages.find((l) => l.key === k)?.label)}
                  </button>
                ))}
              </div>
            </div>
            <label className="lai-fld lai-fld--wide">
              <span>{t("instruction")}</span>
              <input value={instruction} maxLength={500} onChange={(e) => setInstruction(e.target.value)} placeholder={t("instructionPh")} />
            </label>
          </div>
          <div className="lai-rp__go">
            {busy ? (
              <>
                <span className="lai-wait" role="status">
                  <span className="rf__spinner" aria-hidden />
                  {t("loading")}
                </span>
                <button type="button" className="btn btn--line btn--sm" onClick={cancel}>
                  {t("cancel")}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn--pri btn--sm" onClick={() => void ask()} disabled={!intent}>
                <Sparkles aria-hidden />
                {res ? t("again") : t("ask")}
              </button>
            )}
          </div>
          {err ? (
            <p className="lai-err" role="alert">
              {err}
            </p>
          ) : null}
          {busy ? (
            <div className="lai-sug" aria-hidden>
              {[0, 1, 2].map((i) => (
                <div key={i} className="lai-sug__card lai-sug__card--sk" />
              ))}
            </div>
          ) : res && res.items.length ? (
            <>
              <p className="lai-rp__hint">{t("pickHint")}</p>
              <div className="lai-sug">
                {res.items.slice(0, 3).map((s) => (
                  <button key={s.rank} type="button" className="lai-sug__card" onClick={() => onPick(s.text)} title={t("useCard", { n: s.rank })}>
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
              {res.mode === "template" ? <p className="lai-rp__hint">{t("fallback")}</p> : null}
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
function TemplatePick({ roomId, lang, onPick }: { roomId: string; lang: string; onPick: (text: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.reply");
  const errText = useLaiErrorText();
  const [items, setItems] = useState<ReplyTemplate[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    listTemplates({ language: lang })
      .then((x) => alive && setItems(x))
      .catch((e) => {
        if (!alive) return;
        if (!noteLaiError("replies", e)) setErr(errText(e));
        setItems([]);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  const shown = (items ?? []).filter((x) => !q.trim() || `${x.title} ${x.body}`.toLowerCase().includes(q.trim().toLowerCase()));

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
      <input className="lai-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("templateSearch")} aria-label={t("templateSearch")} />
      {err ? (
        <p className="lai-err" role="alert">
          {err}
        </p>
      ) : null}
      {items === null ? (
        <div className="lai-sug" aria-hidden>
          <div className="lai-sug__card lai-sug__card--sk" />
        </div>
      ) : !shown.length ? (
        <p className="lai-rp__hint">{t("noTemplates")}</p>
      ) : (
        <ul className="lai-tp__list">
          {shown.slice(0, 30).map((x) => (
            <li key={x.key}>
              <button type="button" className="lai-tp__row" onClick={() => void use(x)} disabled={!!busy}>
                <b>{x.title || x.key}</b>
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
