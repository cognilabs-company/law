"use client";

import "./lawyerAi.css";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, CircleHelp, ClipboardList, Copy, FileSearch, FolderCheck, Lightbulb, ListChecks, RotateCcw, Siren, Sparkles } from "lucide-react";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import CheckBox from "@/components/CheckBox";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { notify } from "@/lib/toast";
import { isAborted } from "@/lib/http";
import { getIntakeSession, intakeSummary, nextQuestions, PRACTICE_AREAS, type IntakeAnswer, type IntakeQuestion, type IntakeStep, type IntakeSummary, type LaiContext } from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { intakeOptions, useLaiOwner } from "@/lib/lawyerAi/useLai";
import { answerInputOf, answerValid, answerWire, type AnswerInput } from "@/lib/lawyerAi/text";
import { LaiNote, Pills, useLaiErrorText, useOptionLabel } from "./bits";

const LANGS = ["uz", "ru", "en"];
type Answered = IntakeAnswer & { question: string; shown: string };

// "Savollar": what to ask the client next. Starts from free text or from a
// client/case/order the server reads itself; every answer goes back with all
// earlier ones and the next questions come (10–25 s). Beside them: the facts
// already known (with confidence), what is missing, red flags and the
// documents to request. When the server says it is ready, a summary can be
// made and saved into the client's folder.
export default function IntakePanel({ context, sessionId, onSession, onRestart, compact = false }: { context?: LaiContext | null; sessionId?: string; onSession?: (id: string) => void; onRestart?: () => void; compact?: boolean }): ReactElement {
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
  const [loading, setLoading] = useState(!!sessionId);
  const [loadFail, setLoadFail] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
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
      .catch((e) => {
        if (alive && !noteLaiError("intake", e)) setLoadFail(true);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [sessionId, attempt]);

  // Asks for the next questions. A refused or cancelled request leaves the
  // question, the typed answer and the area as they were.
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
      setSummary(null);
      setArea(practiceArea || s.practiceArea);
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
    setArea("");
    onRestart?.();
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

  const langPills = LANGS.map((k) => ({ value: k, label: t(`lang.${k}`) }));

  if (sessionId && !step) {
    if (loadFail)
      return (
        <ErrorState
          title={t("sessionFailed")}
          compact
          onRetry={() => {
            setLoadFail(false);
            setLoading(true);
            setAttempt((n) => n + 1);
          }}
        />
      );
    if (loading) return <Skeleton rows={4} label={t("sessionLoading")} />;
  }

  if (!step) {
    return (
      <form
        className="lai-in--start"
        onSubmit={(e) => {
          e.preventDefault();
          // Opened from inside another form (the case window): must not submit it.
          e.stopPropagation();
          if (!busy && (hasContext || caseText.trim())) void ask([]);
        }}
      >
        <p className="lai-lead">{hasContext ? t("leadContext") : t("lead")}</p>
        <label className="lai-fld">
          <span>{hasContext ? t("caseTextOptional") : t("caseText")}</span>
          <textarea rows={compact ? 3 : 4} value={caseText} maxLength={4000} onChange={(e) => setCaseText(e.target.value)} placeholder={t("caseTextPh")} readOnly={busy} />
        </label>
        <div className="lai-row2">
          <div className="lai-fld">
            <span>{t("area")}</span>
            <Select value={area} onChange={setArea} ariaLabel={t("area")} options={[{ value: "", label: t("areaAuto") }, ...areas.map((a) => ({ value: a, label: areaLabel(a) }))]} disabled={busy} />
          </div>
          <div className="lai-fld">
            <span id="lai-in-lang">{t("language")}</span>
            <Pills value={lang} onChange={setLang} labelledBy="lai-in-lang" options={langPills} disabled={busy} />
          </div>
        </div>
        {err ? (
          <p className="lai-err" role="alert">
            {err}
          </p>
        ) : null}
        <div className="lai-go">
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
            <button type="submit" className="btn btn--pri btn--sm" disabled={!hasContext && !caseText.trim()}>
              <Sparkles aria-hidden />
              {t("start")}
            </button>
          )}
        </div>
      </form>
    );
  }

  return (
    <div className="lai-in__wrap">
    <div className="lai-in">
      <div className="lai-in__main">
        <div className="lai-in__top">
          <div className="lai-in__area">
            <span>{t("area")}</span>
            <Select value={area || step.practiceArea} onChange={(v) => { if (v !== (area || step.practiceArea)) void ask(answers, v); }} ariaLabel={t("area")} options={areas.map((a) => ({ value: a, label: areaLabel(a) }))} disabled={busy || summing} />
          </div>
          <button type="button" className="btn btn--line btn--sm" onClick={restart} disabled={summing}>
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
        ) : null}
        {/* Kept (hidden) while the next question is on its way: an answer
            that did not go through is still there to send again. */}
        {q ? (
          <div hidden={busy}>
            <QuestionCard key={`${q.id}-${answers.length}`} q={q} n={answers.length + 1} onAnswer={(value, shown) => void ask([...answers, { question_id: q.id, answer: value, question: q.question, shown }])} />
          </div>
        ) : !ready && !busy ? (
          <div className="lai-q">
            <p className="lai-hint">{t("noMore")}</p>
            <button type="button" className="btn btn--line btn--sm lai-self-start" onClick={() => void ask(answers)}>
              <RotateCcw aria-hidden />
              {t("askAgain")}
            </button>
          </div>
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
                <h3 className="lai-sec__t">
                  <ClipboardList aria-hidden />
                  {t("summary")}
                </h3>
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
            <summary>
              <ListChecks aria-hidden />
              {t("history", { n: answers.length })}
            </summary>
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
            <h3 className="lai-sec__t">
              <Siren aria-hidden />
              {t("redFlags")}
            </h3>
            <ul>
              {step.redFlags.map((f, i) => (
                <li key={i}>{f.text}</li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="lai-sec">
          <h3 className="lai-sec__t">
            <ListChecks aria-hidden />
            {t("known")}
          </h3>
          {step.knownFacts.length ? (
            <ul>
              {step.knownFacts.map((f, i) => (
                <li key={i} className="lai-fact">
                  <span>{f.text}</span>
                  <span className="lai-fact__m">
                  {f.confidence !== null ? (
                    <em className="lai-conf" data-level={f.confidence >= 0.75 ? "high" : f.confidence >= 0.45 ? "mid" : "low"}>
                      {t("confidence", { n: Math.round(f.confidence * 100) })}
                    </em>
                  ) : null}
                  {f.source && t.has(`source.${f.source}`) ? <small>{t(`source.${f.source}`)}</small> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="lai-hint">{t("knownEmpty")}</p>
          )}
        </section>
        {step.missingFacts.length ? (
          <section className="lai-sec">
            <h3 className="lai-sec__t">
              <CircleHelp aria-hidden />
              {t("missing")}
            </h3>
            <ul>
              {step.missingFacts.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {step.documents.length ? (
          <section className="lai-sec">
            <h3 className="lai-sec__t">
              <FileSearch aria-hidden />
              {t("documents")}
            </h3>
            <ul>
              {step.documents.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </aside>
    </div>
    </div>
  );
}

function QuestionCard({ q, n, onAnswer }: { q: IntakeQuestion; n: number; onAnswer: (value: string, shown: string) => void }): ReactElement {
  const t = useTranslations("lawyerAi.intake");
  const kind: AnswerInput = answerInputOf(q.answerType, q.choices);
  const [value, setValue] = useState("");
  const ok = answerValid(kind, value);
  const numBad = kind === "number" && !!value.trim() && !ok;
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
        // Opened from inside another form (the case window): must not submit it.
        e.stopPropagation();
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
        <>
          <input type="text" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-label={q.question} aria-invalid={numBad || undefined} aria-describedby={numBad ? "lai-num" : undefined} placeholder="0" />
          {numBad ? (
            <p id="lai-num" className="lai-hint lai-hint--err">
              {t("numberOnly")}
            </p>
          ) : null}
        </>
      ) : kind === "date" ? (
        <DatePicker value={value} onChange={setValue} placeholder={t("datePh")} ariaLabel={q.question} />
      ) : kind === "choice" ? (
        <Pills value={value} onChange={setValue} label={q.question} options={q.choices.map((c) => ({ value: c, label: c }))} />
      ) : (
        <>
          <Pills value={value} onChange={setValue} label={q.question} options={yes.map(([k, label]) => ({ value: k, label }))} />
          {kind === "document" ? <input type="text" value={note} onChange={(e) => setNote(e.target.value)} aria-label={t("docNote")} placeholder={t("docNote")} /> : null}
        </>
      )}
      <button type="submit" className="btn btn--pri btn--sm lai-self-start" disabled={!ok && !(kind === "document" && note.trim())}>
        {t("answer")}
        <ArrowRight aria-hidden />
      </button>
    </form>
  );
}
