"use client";

import "@/components/ui/aiLabel.css";
import "./lawyerAi.css";
import { useRef, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Sparkles } from "lucide-react";
import { splitPlaceholders } from "@/lib/lawyerAi/text";
import { laiErrorKind, laiRetrySeconds } from "@/lib/lawyerAi/gate";
import { useErrorText } from "@/lib/errorText";
import { ApiError } from "@/lib/http";

// Label of a server option in the page's language: our own words when we
// have them, else the server's label, else the key made readable.
export function useOptionLabel(group: "intents" | "tones" | "categories" | "variables" | "languages" | "areas") {
  const t = useTranslations("lawyerAi.opt");
  return (key: string, serverLabel = "") => (t.has(`${group}.${key}`) ? t(`${group}.${key}`) : serverLabel || key.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase()));
}

// "AI qoralamasi, yuridik xulosa emas" under every AI result (the guide's
// own words; the server's `disclaimer` says the same in Uzbek only).
export function LaiNote({ className = "" }: { className?: string }): ReactElement {
  const t = useTranslations("lawyerAi");
  return (
    <p className={`ailbl ailbl--compact lai-note${className ? ` ${className}` : ""}`} role="note" data-ai-generated="">
      <span className="ailbl__b">
        <Sparkles aria-hidden />
        {t("note")}
      </span>
    </p>
  );
}

// Text with its unresolved {{placeholders}} marked for the lawyer to fill,
// by their names in the page's language rather than the raw variable.
export function PhText({ text, className = "", label }: { text: string; className?: string; label?: (key: string) => string }): ReactElement {
  const own = useOptionLabel("variables");
  return (
    <span className={className}>
      {splitPlaceholders(text).map((p, i) =>
        p.placeholder ? (
          <mark key={i} className="lai-ph">
            {label ? label(p.placeholder) : own(p.placeholder)}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

// One sentence for a failed lawyer-AI request (pilot/disabled are hidden by
// the caller before this is ever shown). Server wording that is not a plain
// sentence for the lawyer (engine names, field errors) is never shown.
export function useLaiErrorText(): (e: unknown) => string {
  const t = useTranslations("lawyerAi.errors");
  const common = useErrorText();
  return (e: unknown) => {
    const k = laiErrorKind(e);
    if (k === "rate") return t("rate", { n: laiRetrySeconds(e) });
    if (k === "consent") return t("consent");
    if (k === "conflict") return t("conflict");
    if (k === "limit") return t("limit");
    if (k === "notFound") return t("notFound");
    if (k === "validation") return t("validation");
    if (e instanceof ApiError) {
      if (e.status === 0) return common(e);
      if (e.status === 413) return t("tooBig");
      if (e.status === 415) return t("badFile");
      if (e.status === 401 || e.status === 403) return common(e);
      if (e.status === 502 || e.status === 503 || e.status === 504) return t("busy");
    }
    return t("generic");
  };
}

// A recording's status as a coloured pill; queued/processing pulse.
export function RecStatus({ status }: { status: string }): ReactElement {
  const t = useTranslations("lawyerAi.rec.status");
  const busy = status === "queued" || status === "processing";
  return (
    <em className="lai-st" data-s={status}>
      {busy ? <span className="lai-st__dot" aria-hidden /> : null}
      {t.has(status) ? t(status) : t("other")}
    </em>
  );
}

// One choice out of a few, as pills: one tab stop, arrow keys move it.
export function Pills<V extends string>({ value, options, onChange, label, labelledBy, disabled }: { value: V | ""; options: readonly { value: V; label: ReactNode }[]; onChange: (v: V) => void; label?: string; labelledBy?: string; disabled?: boolean }): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const at = options.findIndex((o) => o.value === value);
  const onKey = (e: KeyboardEvent, i: number) => {
    const n = options.length;
    const to = e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i - 1 + n) % n : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(options[to].value);
    root.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[to]?.focus();
  };
  return (
    <div ref={root} className="lai-pills" role="radiogroup" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy}>
      {options.map((o, i) => (
        <button key={o.value} type="button" role="radio" aria-checked={i === at} tabIndex={i === Math.max(0, at) ? 0 : -1} className="lai-pill" disabled={disabled} onClick={() => onChange(o.value)} onKeyDown={(e) => onKey(e, i)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
