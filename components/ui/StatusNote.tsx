"use client";

import "./statusUi.css";
import type { ReactNode } from "react";
import { AlertTriangle, CircleCheck, Info, XCircle } from "lucide-react";

export type NoteTone = "info" | "ok" | "warn" | "err" | "neutral";

const ICON: Record<NoteTone, ReactNode> = {
  info: <Info aria-hidden />,
  ok: <CircleCheck aria-hidden />,
  warn: <AlertTriangle aria-hidden />,
  err: <XCircle aria-hidden />,
  neutral: <Info aria-hidden />,
};

/**
 * A state callout inside a card or dialog ("Bekor qilindi", "Natija", "Baholash
 * muddati tugadi"): the tone's icon in a tinted tile, a title, the plain-words
 * text and an optional small line (a date). The text is the caller's — pass it
 * through humanText()/codeLabel() first, never a raw code.
 */
export default function StatusNote({ tone = "info", title, icon, meta, children, className, aiId, privateData }: { tone?: NoteTone; title: ReactNode; icon?: ReactNode; meta?: ReactNode; children?: ReactNode; className?: string; aiId?: string; privateData?: boolean }) {
  return (
    <div className={`stn stn--${tone}${className ? ` ${className}` : ""}`} data-ai-id={aiId} data-ai-private={privateData || undefined}>
      <span className="stn__ic" aria-hidden>{icon ?? ICON[tone]}</span>
      <div className="stn__m">
        <b className="stn__t">{title}</b>
        {children ? <div className="stn__p">{children}</div> : null}
        {meta ? <span className="stn__meta">{meta}</span> : null}
      </div>
    </div>
  );
}
