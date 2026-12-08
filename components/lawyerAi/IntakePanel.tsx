"use client";

import "./lawyerAi.css";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CircleHelp, ClipboardList, Copy, FileSearch, FolderCheck, Lightbulb, ListChecks, RotateCcw, Siren, Sparkles } from "lucide-react";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import CheckBox from "@/components/CheckBox";
import { notify } from "@/lib/toast";
import { isAborted } from "@/lib/http";
import { getIntakeSession, intakeSummary, nextQuestions, PRACTICE_AREAS, type IntakeAnswer, type IntakeQuestion, type IntakeStep, type IntakeSummary, type LaiContext } from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { intakeOptions, useLaiOwner } from "@/lib/lawyerAi/useLai";
import { answerInputOf, answerValid, answerWire, type AnswerInput } from "@/lib/lawyerAi/text";
import { LaiNote, useLaiErrorText } from "./bits";
import { useOptionLabel } from "./ChatReplyAssist";

const LANGS = ["uz", "ru", "en"];
type Answered = IntakeAnswer & { question: string; shown: string };

// "Savollar": what to ask the client next. Starts from free text or from a
// client/case/order the server reads itself; every answer goes back with all
// earlier ones and the next questions come (10–25 s). Beside them: the facts
// already known (with confidence), what is missing, red flags and the
// documents to request. When the server says it is ready, a summary can be
// made and saved into the client's folder.
export default function IntakePanel({ context, sessionId, onSession, compact = false }: { context?: LaiContext | null; sessionId?: string; onSession?: (id: string) => void; compact?: boolean }): ReactElement {
  const t = useTranslations("lawyerAi.intake");
  const locale = useLocale();
  const owner = useLaiOwner();
  const areaLabel = useOptionLabel("areas");
  const errText = useLaiErrorText();
  const [areas, setAreas] = useState<string[]>([...PRACTICE_AREAS]);
  const [caseText, setCaseText] = useState("");
  const [area, setArea] = useState("");
  const [lang, setLang] = useState(LANGS.includes(locale) ? locale : "uz");
  const [step, setStep] = useState<IntakeStep | null>(null);
  const [answers, setAnswers] = useState<Answered[]>([]);
  // A saved session loads as the panel mounts (its key changes with it).
  const [busy, setBusy] = useState(!!sessionId);
  const [err, setErr] = useState("");
  const [save, setSave] = useState(true);
  const [summary, setSummary] = useState<IntakeSummary | null>(null);
  const [summing, setSumming] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const hasContext = !!context && Object.values(context).some(Boolean);

  useEffect(() => {
    let alive = true;
    intakeOptions(owner)
      .then((o) => alive && o.practiceAreas.length && setAreas(o.practiceAreas.map((a) => a.key)))
      .catch(() => undefined);
    return () => {
      alive = false;
      ctl.current?.abort();
    };
  }, [owner]);

  // Resume a saved session.
  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    getIntakeSession(sessionId)
      .then((s) => {
        if (!alive) return;
        setStep(s);
        setArea(s.practiceArea);
        setAnswers(s.answers.map((a) => ({ ...a, shown: a.answer })));
      })
      .catch((e) => alive && !noteLaiError("intake", e) && setErr(errText(e)))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  async function ask(next: Answered[], practiceArea = area) {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setBusy(true);
    setErr("");
    try {
      const s = await nextQuestions(
        {
          session_id: step?.sessionId || sessionId || undefined,
          context: hasContext ? context : undefined,
          case_text: step ? undefined : caseText,
          practice_area: practiceArea || undefined,
          language: lang,
          answers_so_far: next.map(({ question_id, answer }) => ({ question_id, answer })),
        },
        c.signal,
      );
      if (c.signal.aborted) return;
      setStep(s);
      setAnswers(next);
      if (s.practiceArea && !practiceArea) setArea(s.practiceArea);
      if (s.sessionId && s.sessionId !== step?.sessionId) onSession?.(s.sessionId);
    } catch (e) {
      if (isAborted(e) || c.signal.aborted) return;
      if (noteLaiError("intake", e)) return;
      setErr(errText(e));
    } finally {
      if (ctl.current === c) setBusy(false);
    }
  }
  function cancel() {
    ctl.current?.abort();
    setBusy(false);
  }
  function restart() {
    cancel();
    setStep(null);
    setAnswers([]);
    setSummary(null);
    setErr("");
  }
  async function makeSummary() {
    if (!step?.sessionId || summing) return;
    setSumming(true);
    setErr("");
    try {
      const r = await intakeSummary(step.sessionId, { save: save && hasContext });
      setSummary(r);
      if (r.saved) notify.success(t("savedToFolder"));
    } catch (e) {
      if (!noteLaiError("intake", e)) setErr(errText(e));
    } finally {
      setSumming(false);
    }
  }

  const q = step?.questions[0] ?? null;
  const ready = !!step?.progress.ready;
  const pct = step ? (step.progress.percent ?? (step.progress.total ? Math.round((answers.length / step.progress.total) * 100) : ready ? 100 : 0)) : 0;

  if (!step) {
    return (
      <div className={`lai-in lai-in--start${compact ? " lai-in--compact" : ""}`}>
        <p className="lai-lead">{hasContext ? t("leadContext") : t("lead")}</p>
        <label className="lai-fld">
          <span>{hasContext ? t("caseTextOptional") : t("caseText")}</span>
          <textarea rows={compact ? 3 : 4} value={caseText} maxLength={4000} onChange={(e) => setCaseText(e.target.value)} placeholder={t("caseTextPh")} />
        </label>
        <div className="lai-row2">
          <label className="lai-fld">
            <span>{t("area")}</span>
            <Select value={area} onChange={setArea} ariaLabel={t("area")} options={[{ value: "", label: t("areaAuto") }, ...areas.map((a) => ({ value: a, label: areaLabel(a) }))]} />
          </label>
          <div className="lai-fld">
            <span id="lai-in-lang">{t("language")}</span>
            <div className="lai-pills" role="radiogroup" aria-labelledby="lai-in-lang">
              {LANGS.map((k) => (
                <button key={k} type="button" role="radio" aria-checked={lang === k} className="lai-pill" onClick={() => setLang(k)}>
                  {k.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="lai-rp__go">
          {busy ? (
            <>
              <span className="lai-wait" role="status">
                <span className="rf__spinner" aria-hidden />
                {t("thinking")}
              </span>
              <button type="button" className="btn btn--line btn--sm" onClick={cancel}>
                {t("cancel")}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn--pri btn--sm" onClick={() => void ask([])} disabled={!hasContext && !caseText.trim()}>
              <Sparkles aria-hidden />
              {t("start")}
            </button>
          )}
        </div>
        {err ? (
          <p className="lai-err" role="alert">
            {err}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`lai-in${compact ? " lai-in--compact" : ""}`}>
      <div className="lai-in__main">
        <div className="lai-in__top">
          <label className="lai-in__area">
            <span>{t("area")}</span>
            <Select value={area || step.practiceArea} onChange={(v) => { setArea(v); void ask(answers, v); }} ariaLabel={t("area")} options={areas.map((a) => ({ value: a, label: areaLabel(a) }))} disabled={busy} />
          </label>
          <button type="button" className="btn btn--line btn--sm" onClick={restart}>
            <RotateCcw aria-hidden />
            {t("restart")}
          </button>
        </div>
        <div className="lai-prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={t("progress")}>
          <span style={{ width: `${Math.max(4, Math.min(100, pct))}%` }} />
        </div>
        <small className="lai-prog__t">{ready ? t("readyText") : t("answeredN", { n: answers.length })}</small>

        {busy ? (
          <div className="lai-q lai-q--busy">
            <span className="lai-wait" role="status">
              <span className="rf__spinner" aria-hidden />
              {t("thinking")}
            </span>
            <button type="button" className="btn btn--line btn--sm" onClick={cancel}>
              {t("cancel")}
            </button>
          </div>
        ) : q ? (
          <QuestionCard key={`${q.id}-${answers.length}`} q={q} n={answers.length + 1} onAnswer={(value, shown) => void ask([...answers, { question_id: q.id, answer: value, question: q.question, shown }])} />
        ) : !ready ? (
          <p className="lai-rp__hint">{t("noMore")}</p>
        ) : null}

        {err ? (
          <p className="lai-err" role="alert">
            {err}
          </p>
        ) : null}

        {ready && !busy ? (
          <div className="lai-sum">
            {summary ? (
              <>
                <b className="lai-sec__t">
                  <ClipboardList aria-hidden />
                  {t("summary")}
                </b>
                <p className="lai-sum__text">{summary.text}</p>
                {summary.saved ? (
                  <span className="lai-ok">
                    <FolderCheck aria-hidden />
                    {t("savedToFolder")}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="btn btn--soft btn--sm lai-self-start"
                  onClick={() => {
                    navigator.clipboard.writeText(summary.text).then(() => notify.success(t("copied")), () => notify.error(t("copyFailed")));
                  }}
                >
                  <Copy aria-hidden />
                  {t("copy")}
                </button>
                <LaiNote />
              </>
            ) : (
              <>
                {hasContext ? (
                  <CheckBox checked={save} onChange={setSave}>
                    {t("saveToFolder")}
                  </CheckBox>
                ) : null}
                <button type="button" className="btn btn--pri btn--sm lai-self-start" onClick={() => void makeSummary()} disabled={summing}>
                  <ClipboardList aria-hidden />
                  {summing ? t("summing") : t("makeSummary")}
                </button>
              </>
            )}
          </div>
        ) : null}

        {answers.length ? (
          <details className="lai-hist">
            <summary>{t("history", { n: answers.length })}</summary>
            <ol>
              {answers.map((a, i) => (
                <li key={`${a.question_id}-${i}`}>
                  <b>{a.question || a.question_id}</b>
                  <span>{a.shown || a.answer}</span>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
        <LaiNote />
      </div>

      <aside className="lai-in__side" aria-label={t("sideLabel")}>
        {step.redFlags.length ? (
          <section className="lai-sec lai-sec--red">
            <b className="lai-sec__t">
              <Siren aria-hidden />
              {t("redFlags")}
            </b>
            <ul>
              {step.redFlags.map((f, i) => (
                <li key={i}>{f.text}</li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="lai-sec">
          <b className="lai-sec__t">
            <ListChecks aria-hidden />
            {t("known")}
          </b>
          {step.knownFacts.length ? (
            <ul>
              {step.knownFacts.map((f, i) => (
                <li key={i} className="lai-fact">
                  <span>{f.text}</span>
                  {f.confidence !== null ? (
                    <em className="lai-conf" data-level={f.confidence >= 0.75 ? "high" : f.confidence >= 0.45 ? "mid" : "low"}>
                      {t("confidence", { n: Math.round(f.confidence * 100) })}
                    </em>
                  ) : null}
                  {f.source ? <small>{t.has(`source.${f.source}`) ? t(`source.${f.source}`) : f.source}</small> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="lai-rp__hint">{t("knownEmpty")}</p>
          )}
        </section>
        {step.missingFacts.length ? (
          <section className="lai-sec">
            <b className="lai-sec__t">
              <CircleHelp aria-hidden />
              {t("missing")}
            </b>
            <ul>
              {step.missingFacts.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {step.documents.length ? (
          <section className="lai-sec">
            <b className="lai-sec__t">
              <FileSearch aria-hidden />
              {t("documents")}
            </b>
            <ul>
              {step.documents.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </aside>
    </div>
  );
}

function QuestionCard({ q, n, onAnswer }: { q: IntakeQuestion; n: number; onAnswer: (value: string, shown: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.intake");
  const kind: AnswerInput = answerInputOf(q.answerType, q.choices);
  const [value, setValue] = useState("");
  const ok = answerValid(kind, value);
  const yes = kind === "document" ? [["yes", t("docHave")], ["no", t("docNone")], ["unknown", t("dontKnow")]] : [["yes", t("yes")], ["no", t("no")], ["unknown", t("dontKnow")]];
  const shown = kind === "yesno" || kind === "document" ? yes.find(([k]) => k === value)?.[1] ?? value : value;
  // Documents are answered yes/no/unknown, plus an optional note.
  const [note, setNote] = useState("");
  const send = () => {
    if (!ok && !(kind === "document" && note.trim())) return;
    const wire = kind === "document" ? [value, note.trim()].filter(Boolean).join(": ") : answerWire(kind, value);
    onAnswer(wire, kind === "document" ? [shown, note.trim()].filter(Boolean).join(": ") : shown);
  };

  return (
    <form
      className="lai-q"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <small className="lai-q__n">{t("questionN", { n })}</small>
      <b className="lai-q__t">{q.question}</b>
      {q.why ? (
        <p className="lai-q__why">
          <Lightbulb aria-hidden />
          {q.why}
        </p>
      ) : null}
      {kind === "text" ? (
        <textarea rows={3} value={value} onChange={(e) => setValue(e.target.value)} aria-label={q.question} placeholder={t("answerPh")} />
      ) : kind === "number" ? (
        <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-label={q.question} placeholder="0" />
      ) : kind === "date" ? (
        <DatePicker value={value} onChange={setValue} placeholder={t("datePh")} ariaLabel={q.question} />
      ) : kind === "choice" ? (
        <div className="lai-pills" role="radiogroup" aria-label={q.question}>
          {q.choices.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={value === c} className="lai-pill" onClick={() => setValue(c)}>
              {c}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="lai-pills" role="radiogroup" aria-label={q.question}>
            {yes.map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={value === k} className="lai-pill" onClick={() => setValue(k)}>
                {label}
              </button>
            ))}
          </div>
          {kind === "document" ? <input value={note} onChange={(e) => setNote(e.target.value)} aria-label={t("docNote")} placeholder={t("docNote")} /> : null}
        </>
      )}
      <button type="submit" className="btn btn--pri btn--sm lai-self-start" disabled={!ok && !(kind === "document" && note.trim())}>
        {t("answer")}
      </button>
    </form>
  );
}
