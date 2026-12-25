"use client";

import "./statusUi.css";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Ban, CalendarClock, CircleCheck, CircleDot, Clock3, Hourglass, Inbox, PhoneCall, UserCheck, Video, X } from "lucide-react";
import { dateTimeFull } from "@/lib/date";

export type TimelineTone = "info" | "ok" | "warn" | "err" | "neutral";
export type TimelineStep = { key: string; label: string; at?: string; tone?: TimelineTone; icon?: ReactNode };

// A status is matched by its words ("payment_pending" → payment, pending),
// never by a substring, so "unpaid" is not "paid" and "renewed" not "new".
const words = (status: string) => new Set(status.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
const any = (w: Set<string>, ...names: string[]) => names.some((n) => w.has(n));

// The icon a lifecycle status carries on its dot. Unknown statuses get a
// plain dot — never a guess.
export function stepIcon(status: string): ReactNode {
  const w = words(status);
  if (any(w, "cancelled", "canceled", "cancel", "declined", "rejected", "refused", "failed")) return <X aria-hidden />;
  if (any(w, "expired", "timeout", "breached")) return <Hourglass aria-hidden />;
  if (any(w, "completed", "done", "delivered", "resolved", "closed", "paid", "success", "won")) return <CircleCheck aria-hidden />;
  if (any(w, "meeting", "video")) return <Video aria-hidden />;
  if (any(w, "call", "calling", "ringing")) return <PhoneCall aria-hidden />;
  if (any(w, "scheduled")) return <CalendarClock aria-hidden />;
  if (any(w, "claimed", "assigned", "accepted")) return <UserCheck aria-hidden />;
  if (any(w, "pool", "new", "open", "created", "queued")) return <Inbox aria-hidden />;
  if (any(w, "blocked", "banned")) return <Ban aria-hidden />;
  if (any(w, "progress", "active", "pending", "waiting", "started")) return <Clock3 aria-hidden />;
  return <CircleDot aria-hidden />;
}

// The tone a status reads in: a finished one green, a stopped one red, a
// lapsed one amber, the rest blue.
export function stepTone(status: string): TimelineTone {
  const w = words(status);
  if (any(w, "cancelled", "canceled", "cancel", "declined", "rejected", "refused", "failed", "unpaid", "lost")) return "err";
  if (any(w, "expired", "timeout", "breached")) return "warn";
  if (any(w, "completed", "done", "delivered", "resolved", "paid", "success", "won")) return "ok";
  return "info";
}

const at = (s: TimelineStep) => {
  const ms = s.at ? Date.parse(s.at) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/**
 * A status history as a vertical timeline: a dot and a line per step, oldest
 * first, the current (last) step lit in its own tone and marked "now". Steps
 * with a time are kept in time order; steps without one keep their place.
 */
export default function StatusTimeline({ steps, title, icon, className, aiId }: { steps: TimelineStep[]; title?: string; icon?: ReactNode; className?: string; aiId?: string }) {
  const t = useTranslations("common.modal");
  const locale = useLocale();
  const list = steps
    .map((s, i) => ({ s, i }))
    .sort((a, b) => {
      const x = at(a.s);
      const y = at(b.s);
      return x !== null && y !== null && x !== y ? x - y : a.i - b.i;
    })
    .map((x) => x.s)
    .filter((s) => s.label);
  if (!list.length) return null;
  const last = list.length - 1;
  return (
    <section className={`stl${className ? ` ${className}` : ""}`} data-ai-id={aiId} aria-label={title}>
      {title ? (
        <header className="stl__h">
          <span className="stl__hic" aria-hidden>{icon ?? <Clock3 />}</span>
          <b className="stl__ht">{title}</b>
          <span className="stl__n">{t("statusSteps", { n: list.length })}</span>
        </header>
      ) : null}
      <ol className="stl__list">
        {list.map((s, i) => {
          const now = i === last;
          const tone = s.tone ?? (now ? "info" : "neutral");
          return (
            <li key={s.key} className={`stl__i${now ? " stl__i--now" : ""}`} data-tone={now ? tone : "done"} aria-current={now ? "step" : undefined}>
              <span className="stl__dot" aria-hidden>{s.icon ?? <CircleDot />}</span>
              <span className="stl__m">
                <span className="stl__l">{s.label}</span>
                {now ? <span className="stl__now">{t("statusNow")}</span> : null}
              </span>
              {s.at && at(s) !== null ? (
                <time className="stl__at" dateTime={s.at}>{dateTimeFull(s.at, locale)}</time>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
