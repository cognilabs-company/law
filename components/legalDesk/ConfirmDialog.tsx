"use client";

import { useEffect, useRef } from "react";

export type Ask = {
  title: string;
  body: string;
  action: string;
  tone?: "default" | "danger";
  cancel?: string;
  run: () => void;
};

export default function ConfirmDialog({ ask, cancelLabel, onClose }: { ask: Ask | null; cancelLabel: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (ask && !d.open) d.showModal();
    if (!ask && d.open) d.close();
  }, [ask]);
  return (
    <dialog
      ref={ref}
      className="ld-dlg"
      aria-labelledby="ld-dlg-title"
      aria-describedby="ld-dlg-body"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {ask && (
        <div className="ld-dlg__box">
          <h2 id="ld-dlg-title">{ask.title}</h2>
          <p id="ld-dlg-body">{ask.body}</p>
          <div className="ld-dlg__row">
            <button type="button" className="ld-btn ld-btn--ghost" onClick={onClose}>
              {ask.cancel ?? cancelLabel}
            </button>
            <button
              type="button"
              className={`ld-btn ${ask.tone === "danger" ? "ld-btn--danger" : "ld-btn--solid"}`}
              onClick={() => {
                const run = ask.run;
                onClose();
                run();
              }}
            >
              {ask.action}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
