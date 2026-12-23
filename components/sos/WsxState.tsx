"use client";

import "./wsos.css";
import "@/components/portal/dash/dash1920.css";
import type { ReactNode } from "react";

// The SOS screens' loading and empty / unavailable / failed blocks, in the
// dashboard's vocabulary (dash1920.css): grey skeleton cards while a read is
// out, and a centred block with an icon tile, a title, one sentence and the
// way out (retry, the operator) when there is nothing to show.
export function WsxSkeleton({ label, rows = 2, className }: { label: string; rows?: number; className?: string }) {
  return (
    <div className={`wsx-skel${className ? ` ${className}` : ""}`} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {Array.from({ length: Math.max(1, rows) }).map((_, i) => (
        <div key={i} className="cx-skel" aria-hidden />
      ))}
    </div>
  );
}

export function WsxEmpty({
  icon,
  title,
  text,
  tone = "info",
  children,
  className,
  aiId,
}: {
  icon: ReactNode;
  title: string;
  text?: string;
  tone?: "info" | "warn" | "err";
  children?: ReactNode;
  className?: string;
  aiId?: string;
}) {
  return (
    <div className={`cx-empty wsx-empty wsx-empty--${tone}${className ? ` ${className}` : ""}`} role={tone === "info" ? undefined : "alert"} data-ai-id={aiId}>
      <span className="cx-empty__ic" aria-hidden>
        {icon}
      </span>
      <b>{title}</b>
      {text ? <p>{text}</p> : null}
      {children ? <div className="wsx-empty__acts">{children}</div> : null}
    </div>
  );
}
