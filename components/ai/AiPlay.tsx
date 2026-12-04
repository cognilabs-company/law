"use client";

import { useRef, useState, type FormEvent } from "react";
import { useSand, type FixedShape } from "@/components/sand/SandRoot";
import type { StyleName } from "@/components/sand/engine/styles";

type Props = {
  shapes: { id: FixedShape; label: string }[];
  shapesLabel: string;
  label: string;
  placeholder: string;
  submit: string;
  word: string;
  hint: string;
  error: string;
};

// Each pick changes in a different way, so the same shapes keep surprising.
const STYLES: StyleName[] = ["explode", "vortex", "drift", "rise", "ripple"];

/** The playground: pick any shape, or type a word, and the sand builds it. */
export default function AiPlay({ shapes, shapesLabel, label, placeholder, submit, word, hint, error }: Props) {
  const sand = useSand();
  const [active, setActive] = useState<string>("text");
  const [value, setValue] = useState(word);
  const [failed, setFailed] = useState(false);
  const turn = useRef(0);

  const nextStyle = () => STYLES[turn.current++ % STYLES.length];

  const pick = (id: FixedShape) => {
    setActive(id);
    setFailed(false);
    sand?.play(id, nextStyle());
  };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!value.trim()) return;
    const ok = (await sand?.word(value, nextStyle())) ?? false;
    setFailed(!ok);
    if (ok) setActive("text");
  };

  return (
    <div className="aix-play">
      <div className="aix-chips" role="group" aria-label={shapesLabel}>
        {shapes.map((s) => (
          <button key={s.id} type="button" className="aix-chip" aria-pressed={active === s.id} onClick={() => pick(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      <form className="aix-play__form" onSubmit={send}>
        <label className="sr-only" htmlFor="aix-word">
          {label}
        </label>
        <input
          id="aix-word"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          maxLength={28}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={failed || undefined}
          aria-describedby="aix-word-note"
        />
        <button type="submit" className="aix-play__go">
          {submit}
        </button>
      </form>
      <p id="aix-word-note" className={failed ? "aix-note aix-note--bad" : "aix-note"} role={failed ? "alert" : undefined}>
        {failed ? error : hint}
      </p>
    </div>
  );
}
