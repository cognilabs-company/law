"use client";

import { useTranslations, useLocale } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/portal/DataState";
import { IconAlert, IconRefresh } from "@/components/icons";
import { fmtNum } from "@/lib/date";
import { linesOf, switchedOff, type ErrKey, type Line } from "./model";
import { tkWhen } from "./plan";
import { Tile, type Tone } from "@/components/ui/fresh";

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

// "Title · MP-10427": the number never breaks at its hyphen.
export function CaseName({ text }: { text: string }) {
  const cut = text.lastIndexOf(" · ");
  if (cut < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, cut)} · <span className="tha-nb">{text.slice(cut + 3)}</span>
    </>
  );
}

// Loading, or the contract's error sentence with a retry (none for what is
// switched off on the server: it would answer the same).
export function Wait({ error, reload, rows = 3 }: { error?: ErrKey; reload: () => void; rows?: number }) {
  const t = useTranslations("thAgent");
  if (!error) return <Skeleton rows={rows} label={t("loading")} />;
  return (
    <div className="tha-err" role="alert">
      <IconAlert aria-hidden="true" />
      <p>{t(`err.${error === "generic" ? "load" : error}`)}</p>
      {switchedOff(error) ? null : (
        <button type="button" className="btn btn--line btn--sm" onClick={reload}>
          <IconRefresh aria-hidden="true" />
          {t("retry")}
        </button>
      )}
    </div>
  );
}

export function Head({ icon, title, lead, id, tone = "blue", children }: { icon: ReactNode; title: string; lead?: string; id?: string; tone?: Tone; children?: ReactNode }) {
  return (
    <div className="tha-head">
      <Tile tone={tone} px={42}>{icon}</Tile>
      <div className="tha-head__t">
        <h2 id={id}>{title}</h2>
        {lead ? <small>{lead}</small> : null}
      </div>
      {children}
    </div>
  );
}

// One choice as a pill that lights up: a channel, a sharing switch.
export function Pick({ on, onChange, icon, disabled, invalid, title, children }: { on: boolean; onChange: (v: boolean) => void; icon?: ReactNode; disabled?: boolean; invalid?: boolean; title?: string; children: ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-invalid={invalid || undefined} className="tha-pick" disabled={disabled} title={title} onClick={() => onChange(!on)}>
      {icon}
      <span>{children}</span>
    </button>
  );
}

// A permission: what it is, and its switch.
export function Rule({ on, onChange, icon, hint, big, children }: { on: boolean; onChange: (v: boolean) => void; icon: ReactNode; hint?: string; big?: boolean; children: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} className={`tha-rule${big ? " tha-rule--big" : ""}`} onClick={() => onChange(!on)}>
      <Tile tone={on ? "blue" : "slate"} solid={big && on} px={big ? 52 : 40}>{icon}</Tile>
      <span><b>{children}</b>{hint ? <small>{hint}</small> : null}</span>
      <i aria-hidden="true" />
    </button>
  );
}

// Server codes and field names in words: a code nobody has worded yet is left
// out, an unknown field is still shown to whoever has to approve it.
function useWords() {
  const t = useTranslations("thAgent.words");
  const locale = useLocale();
  const slug = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const word = (v?: string) => (!v ? "" : t.has(`w.${slug(v)}`) ? t(`w.${slug(v)}`) : /^[a-z0-9_.-]+$/i.test(v) ? "" : v);
  return {
    text: (r: Line) => (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}|$)/.test(r.text) ? tkWhen(r.text, locale) : /(amount|price|fee|cost|sum)$/i.test(r.field ?? "") && /^\d+(\.\d+)?$/.test(r.text) ? fmtNum(Number(r.text), locale) : (r.field && word(r.text)) || r.text),
    note: (r: Line) => [r.field ? (t.has(`f.${slug(r.field)}`) ? t(`f.${slug(r.field)}`) : t("f.other")) : "", r.note, word(r.word), r.at ? tkWhen(r.at, locale) || r.at : ""].filter(Boolean).join(" · "),
  };
}

// A case-card section or an approval payload, as readable lines.
export function Lines({ data, empty, aim }: { data: unknown; empty?: string; aim?: string }) {
  const words = useWords();
  const rows = linesOf(data);
  if (!rows.length) return empty ? <p className="tha-mute">{empty}</p> : null;
  return (
    <ul className="tha-lines">
      {rows.map((r, i) => (
        <li key={i} {...(aim && r.id ? { "data-aim": `${aim}:${r.id}`, tabIndex: -1 } : {})}>
          <span>{words.text(r)}</span>
          {words.note(r) ? <small>{words.note(r)}</small> : null}
        </li>
      ))}
    </ul>
  );
}
