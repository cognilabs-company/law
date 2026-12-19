import type { ReactElement, ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "@/i18n/navigation";
import "./deskFrame.css";

type Props = {
  title: string;
  lead?: string;
  back?: { href: string; label: string };
  actions?: ReactNode;
  meta?: ReactNode;
  className?: string;
  busy?: boolean;
  wide?: boolean;
  children: ReactNode;
};

export default function DeskFrame({ title, lead, back, actions, meta, className, busy, wide, children }: Props): ReactElement {
  return (
    <main className={`df${wide ? " df--wide" : ""}${className ? ` ${className}` : ""}`} aria-busy={busy || undefined}>
      <header className="df-head">
        {back ? (
          <Link href={back.href} className="df-back">
            <ArrowLeft size={16} aria-hidden="true" />
            {back.label}
          </Link>
        ) : null}
        <div className="df-head__row">
          <div className="df-head__txt">
            <h1>{title}</h1>
            {lead ? <p>{lead}</p> : null}
          </div>
          {actions ? <div className="df-head__act">{actions}</div> : null}
        </div>
        {meta ? <div className="df-head__meta">{meta}</div> : null}
      </header>
      {children}
    </main>
  );
}

export function DeskNote({ tone = "info", children, action }: { tone?: "info" | "warn" | "bad" | "ok"; children: ReactNode; action?: ReactNode }): ReactElement {
  return (
    <div className="df-note" data-tone={tone} role={tone === "bad" ? "alert" : "status"}>
      <span>{children}</span>
      {action}
    </div>
  );
}

export function DeskSkeleton({ rows = 3 }: { rows?: number }): ReactElement {
  return (
    <div className="df-skels" role="status">
      <span className="df-sr">Yuklanmoqda…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="df-skel" aria-hidden="true" />
      ))}
    </div>
  );
}

export function DeskTag({ tone = "mute", children }: { tone?: "mute" | "ok" | "warn" | "bad" | "info"; children: ReactNode }): ReactElement {
  return (
    <span className="df-tag" data-tone={tone}>
      {children}
    </span>
  );
}
