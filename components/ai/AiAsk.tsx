"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSand } from "@/components/sand/SandRoot";
import { useRouter } from "@/i18n/navigation";
import { saveAsk } from "@/lib/askHandoff";

type Props = {
  /** Where the form goes without JavaScript (the localised /chat). */
  action: string;
  label: string;
  placeholder: string;
  send: string;
  note: string;
  suggestLabel: string;
  suggest: { label: string; q: string }[];
};

export default function AiAsk({ action, label, placeholder, send, note, suggestLabel, suggest }: Props) {
  const router = useRouter();
  const sand = useSand();
  const field = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  // Leaving before the chat opens (Back, another link) cancels the trip.
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Browsers without field-sizing keep a one-line box: grow it by hand to
  // its text, or to its placeholder while empty.
  const autosize = useCallback(() => {
    const el = field.current;
    if (!el || (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content"))) return;
    el.style.height = "auto";
    let h = el.scrollHeight;
    if (!el.value && el.placeholder) {
      el.value = el.placeholder;
      h = el.scrollHeight;
      el.value = "";
    }
    el.style.height = `${Math.min(h, 168)}px`;
  }, []);
  useLayoutEffect(autosize, [value, autosize]);
  useEffect(() => {
    window.addEventListener("resize", autosize);
    return () => window.removeEventListener("resize", autosize);
  }, [autosize]);

  const go = () => {
    const question = value.trim();
    if (!question) {
      field.current?.focus();
      return;
    }
    if (sending) return;
    setSending(true);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The sand answers first: it is drawn into a vortex, then the chat opens.
    // The question is handed over only when the chat really opens.
    sand?.flash("vortex", "snap");
    timer.current = window.setTimeout(
      () => {
        if (saveAsk(question)) router.push("/chat");
        else router.push({ pathname: "/chat", query: { q: question } });
      },
      still ? 0 : 650,
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    go();
  };

  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      go();
    }
  };

  return (
    <div className="aix-ask-wrap">
      <form className="aix-ask" action={action} method="get" onSubmit={submit}>
        <label className="sr-only" htmlFor="aix-ask">
          {label}
        </label>
        <textarea
          ref={field}
          id="aix-ask"
          name="q"
          rows={1}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={keys}
          placeholder={placeholder}
          maxLength={2000}
          enterKeyHint="send"
          autoComplete="off"
          aria-describedby="aix-ask-note"
        />
        <button type="submit" className="aix-ask__go" disabled={sending}>
          <span>{send}</span>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
      <div className="aix-chips" role="group" aria-label={suggestLabel}>
        {suggest.map((s) => (
          <button
            key={s.label}
            type="button"
            className="aix-chip"
            onClick={() => {
              setValue(s.q);
              field.current?.focus();
            }}
          >
            {s.label}
          </button>
        ))}
      </div>
      <p id="aix-ask-note" className="aix-note">
        {note}
      </p>
    </div>
  );
}
