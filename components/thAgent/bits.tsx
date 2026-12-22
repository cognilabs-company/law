"use client";

import { useTranslations, useLocale } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/portal/DataState";
import { IconAlert, IconRefresh } from "@/components/icons";
import { fmtDateTime } from "@/lib/date";
import { linesOf, type ErrKey } from "./model";

// Brings the row an alert points at into view and gives it the keyboard.
// Rows carry data-aim="event:…" (and tabIndex -1). Returns whether the last
// aim found nothing once the rows were there.
export type Aim = { key: string; n: number; orElse?: string };
export function useAim(aim: Aim | undefined, ready: boolean): boolean {
  const [missed, setMissed] = useState(0);
  const n = aim?.n ?? 0;
  useEffect(() => {
    if (!aim || !ready) return;
    const timer = setTimeout(() => {
      const at = (key?: string) => (key ? document.querySelector<HTMLElement>(`[data-aim="${CSS.escape(key)}"]`) : null);
      const el = at(aim.key) ?? at(aim.orElse);
      if (!el) return setMissed(aim.n);
      setMissed(0);
      el.scrollIntoView({ block: "center" });
      el.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [aim, ready]);
  return n > 0 && missed === n;
}

// Loading, or the contract's error sentence with a retry.
export function Wait({ error, reload, rows = 3 }: { error?: ErrKey; reload: () => void; rows?: number }) {
  const t = useTranslations("thAgent");
  if (!error) return <Skeleton rows={rows} label={t("loading")} />;
  return (
    <div className="tha-err" role="alert">
      <IconAlert aria-hidden="true" />
      <p>{t(`err.${error}`)}</p>
      <button type="button" className="btn btn--line btn--sm" onClick={reload}>
        <IconRefresh aria-hidden="true" />
        {t("retry")}
      </button>
    </div>
  );
}

export function Head({ icon, title, lead, id, children }: { icon: ReactNode; title: string; lead?: string; id?: string; children?: ReactNode }) {
  return (
    <div className="lxs-h">
      <span className="lxs-h__ic">{icon}</span>
      <div className="lxs-h__t">
        <h2 id={id}>{title}</h2>
        {lead ? <small>{lead}</small> : null}
      </div>
      {children}
    </div>
  );
}

// A case-card section or an approval payload, as readable lines.
export function Lines({ data, empty, aim }: { data: unknown; empty?: string; aim?: string }) {
  const locale = useLocale();
  const rows = linesOf(data);
  if (!rows.length) return empty ? <p className="tha-mute">{empty}</p> : null;
  return (
    <ul className="tha-lines">
      {rows.map((r, i) => (
        <li key={i} {...(aim && r.id ? { "data-aim": `${aim}:${r.id}`, tabIndex: -1 } : {})}>
          <span>{r.text}</span>
          {r.note || r.at ? (
            <small>
              {[r.note, r.at ? fmtDateTime(r.at, locale) || r.at : ""].filter(Boolean).join(" · ")}
            </small>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
