"use client";

import "./aiRating.css";
import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ThumbsDown, ThumbsUp } from "lucide-react";
import { ApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { getFeedbackMeta, getMyRating, sendRating, type FeedbackHint, type FeedbackMeta, type Rating, type Verdict } from "@/lib/services/aiFeedback";

type Phase = "idle" | "pick" | "sending" | "done" | "gone";

// 👍 / 👎 for one finished AI result (part 2 contract 2026-12-03 §2): pick a
// verdict, then a reason and an optional comment, then "Rahmat!". The rating
// can be changed later (the backend updates it, never duplicates it).
// Shown only when the result's feedback hint says ask; a result the
// backend will not take a rating for (403/404) quietly drops the widget.
export default function AiRating({ hint, className = "", compact = false, askKey = "ask" }: { hint: FeedbackHint | null | undefined; className?: string; compact?: boolean; askKey?: "ask" | "askTranscript" }) {
  const t = useTranslations("aiRating");
  const uid = useId();
  const key = hint ? `${hint.featureKey}|${hint.resultId}` : "";
  const [phase, setPhase] = useState<Phase>("idle");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [saved, setSaved] = useState<Rating | null>(null);
  const [meta, setMeta] = useState<FeedbackMeta | null>(null);
  const [err, setErr] = useState("");
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setPhase("idle");
    setVerdict(null);
    setReason("");
    setComment("");
    setSaved(null);
    setErr("");
  }

  // An earlier rating of this result (after a reload) shows as given.
  useEffect(() => {
    if (!hint?.ask) return;
    const ctl = new AbortController();
    getMyRating(hint, ctl.signal)
      .then((r) => {
        if (ctl.signal.aborted || !r.verdict) return;
        setSaved(r);
        setPhase((p) => (p === "idle" ? "done" : p));
      })
      .catch(() => undefined);
    return () => ctl.abort();
    // keyed by the result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!hint || !hint.ask || phase === "gone") return null;

  function choose(v: Verdict) {
    setVerdict(v);
    setReason(saved?.verdict === v ? saved.reasonCode : v === "up" ? "helpful" : "");
    setComment(saved?.verdict === v ? saved.comment : "");
    setErr("");
    setPhase("pick");
    if (!meta) void getFeedbackMeta().then(setMeta);
  }

  async function submit() {
    if (!hint || !verdict || !reason || phase === "sending") return;
    setPhase("sending");
    setErr("");
    try {
      const r = await sendRating(hint, { verdict, reasonCode: reason, comment });
      setSaved(r);
      setPhase("done");
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 403 || status === 404) {
        setPhase("gone");
        return;
      }
      setPhase("pick");
      const msg = status === 429 ? t("tooMany") : t("failed");
      setErr(msg);
      notify.error(msg, { id: `ai-rating-${key}` });
    }
  }

  const reasons = verdict ? (meta?.reasons[verdict] ?? []) : [];
  const label = (code: string, server: string) => (t.has(`reason.${code}`) ? t(`reason.${code}`) : server || code);
  const max = meta?.commentMax ?? 1000;

  if (phase === "done" && saved?.verdict) {
    return (
      <div className={`airate airate--done${compact ? " airate--c" : ""} ${className}`} data-ai-id={`ai.rating.${hint.featureKey}`} data-verdict={saved.verdict} role="status">
        <span className="airate__thanks">
          <Check aria-hidden />
          {t("thanks")}
        </span>
        <span className="airate__given" aria-label={t(`given.${saved.verdict}`)}>
          {saved.verdict === "up" ? <ThumbsUp aria-hidden /> : <ThumbsDown aria-hidden />}
        </span>
        <button type="button" className="airate__change" onClick={() => choose(saved.verdict as Verdict)}>
          {t("change")}
        </button>
      </div>
    );
  }

  return (
    <div className={`airate${phase !== "idle" ? " airate--open" : ""}${compact ? " airate--c" : ""} ${className}`} data-ai-id={`ai.rating.${hint.featureKey}`} data-phase={phase}>
      <div className="airate__row" role="group" aria-label={t(askKey)}>
        <span className="airate__q">{t(askKey)}</span>
        <button type="button" className={`airate__v${verdict === "up" ? " is-on" : ""}`} aria-pressed={verdict === "up"} aria-label={t("up")} title={t("up")} onClick={() => choose("up")} disabled={phase === "sending"}>
          <ThumbsUp aria-hidden />
        </button>
        <button type="button" className={`airate__v${verdict === "down" ? " is-on" : ""}`} aria-pressed={verdict === "down"} aria-label={t("down")} title={t("down")} onClick={() => choose("down")} disabled={phase === "sending"}>
          <ThumbsDown aria-hidden />
        </button>
      </div>
      {phase === "pick" || phase === "sending" ? (
        <div className="airate__panel">
          <span className="airate__l" id={`${uid}-r`}>
            {verdict === "up" ? t("whyUp") : t("whyDown")}
          </span>
          <div className="airate__chips" role="radiogroup" aria-labelledby={`${uid}-r`}>
            {reasons.map((r) => (
              <button key={r.code} type="button" role="radio" aria-checked={reason === r.code} className={`airate__chip${reason === r.code ? " is-on" : ""}`} onClick={() => setReason(r.code)} disabled={phase === "sending"}>
                {label(r.code, r.label)}
              </button>
            ))}
          </div>
          <label className="airate__l" htmlFor={`${uid}-c`}>
            {t("comment")}
          </label>
          <textarea id={`${uid}-c`} className="airate__ta" rows={2} maxLength={max} value={comment} onChange={(e) => setComment(e.target.value.slice(0, max))} placeholder={t("commentPh")} disabled={phase === "sending"} />
          {err ? (
            <p className="airate__err" role="alert">
              {err}
            </p>
          ) : null}
          <div className="airate__acts">
            <button type="button" className="btn btn--pri btn--sm" onClick={() => void submit()} disabled={!reason || phase === "sending"}>
              {phase === "sending" ? t("sending") : t("send")}
            </button>
            <button type="button" className="btn btn--line btn--sm" onClick={() => (setPhase(saved?.verdict ? "done" : "idle"), setVerdict(null), setErr(""))} disabled={phase === "sending"}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
