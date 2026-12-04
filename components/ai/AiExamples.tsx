"use client";

import { useRef, useState, type KeyboardEvent } from "react";

type Props = {
  items: { q: string; a: string }[];
  qLabel: string;
  aLabel: string;
  listLabel: string;
};

/** Sample questions with their answers, one at a time (all stay in the page). */
export default function AiExamples({ items, qLabel, aLabel, listLabel }: Props) {
  const [on, setOn] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (on + step + items.length) % items.length;
    setOn(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="aix-ex">
      <div className="aix-ex__tabs" role="tablist" aria-label={listLabel} onKeyDown={keys}>
        {items.map((_, i) => (
          <button
            key={i}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`aix-ex-t${i}`}
            aria-selected={on === i}
            aria-controls={`aix-ex-p${i}`}
            tabIndex={on === i ? 0 : -1}
            onClick={() => setOn(i)}
          >
            {String(i + 1).padStart(2, "0")}
          </button>
        ))}
      </div>
      {items.map((item, i) => (
        <div key={i} className="aix-ex__panel" role="tabpanel" id={`aix-ex-p${i}`} aria-labelledby={`aix-ex-t${i}`} hidden={on !== i}>
          <p className="aix-ex__q">
            <span>{qLabel}</span>
            {item.q}
          </p>
          <p className="aix-ex__a">
            <span>{aLabel}</span>
            {item.a}
          </p>
        </div>
      ))}
    </div>
  );
}
