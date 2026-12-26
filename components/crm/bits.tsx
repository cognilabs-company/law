"use client";

// Area styles first, the shared base last: its phone rules win.
import { useInRop } from "./rop/ropCtx";
import { sessionRoles, useAuth } from "@/lib/auth";
import "./crm-overview.css";
import "./crm-leads.css";
import "./crm-lead.css";
import "./crm-customers.css";
import "./crm-tools.css";
import "./crm.css";
import { useCallback, useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useScrollEdges } from "@/lib/useScrollEdges";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { IconAward, IconChevronLeft, IconCircleX, IconClipboardCheck, IconFileText, IconFlame, IconHourglass, IconInbox, IconLayers, IconSearch, IconSparkle } from "@/components/icons";
import { ApiError, errDetail } from "@/lib/http";
import { crmCode, journeyOf, type CrmMeta } from "@/lib/services/crm";
import { visibleSections } from "./sections";
import { loadCrmMeta, minutesUntil, useCrmMeta, useLiveState } from "@/lib/crm/useCrm";

import { humanText } from "@/lib/humanText";
// A column's colour: the backend's (set on .crm by CrmFrame as --s-<key>),
// else the built-in one for that key.
export const statusVar = (s: string) => ({ ["--sc" as string]: `var(--s-${s}, var(--crm-muted))` });
// The CSS variables for every backend column colour.
export const statusColorVars = (meta: CrmMeta | null): Record<string, string> =>
  Object.fromEntries((meta?.statusInfo ?? []).filter((x) => x.color).map((x) => [`--s-${x.key}`, x.color]));

// A column's name. The backend's own title when someone named it; a
// built-in key still at its default English title ("New") reads in the
// page's language.
const seedTitle = (key: string, title: string) => !title || title.trim().toLowerCase() === key.replace(/[_-]+/g, " ").toLowerCase();
export function useStatusLabel(): (key: string) => string {
  const t = useTranslations("crm.status");
  const { meta } = useCrmMeta();
  return (key) => {
    const info = meta?.statusInfo.find((x) => x.key === key);
    if (info && !seedTitle(key, info.title)) return info.title;
    if (t.has(key)) return t(key);
    return info?.title || t("other");
  };
}

// Every one of the six fixed statuses has its own icon, so a step circle
// is never empty (UI law #7; contract 13cb257 §6).
export const STATUS_ICON: Record<string, (p: { "aria-hidden"?: boolean | "true" }) => ReactElement> = {
  new: IconSparkle,
  qualified: IconClipboardCheck,
  proposal: IconFileText,
  decision_pending: IconHourglass,
  won: IconAward,
  rejected: IconCircleX,
};
export function StatusIcon({ status }: { status: string }): ReactElement {
  const Icon = STATUS_ICON[status] ?? IconLayers;
  return <Icon aria-hidden="true" />;
}

export function StatusPill({ status }: { status: string }): ReactElement {
  const label = useStatusLabel();
  return (
    <span className="crm-pill" style={statusVar(status)}>
      <i aria-hidden="true" />
      {label(status)}
    </span>
  );
}

// The journey as dots: the open columns, then where the lead ended.
export function StageDots({ status }: { status: string }): ReactElement {
  const label = useStatusLabel();
  const { meta } = useCrmMeta();
  const journey = journeyOf(meta, status);
  const at = journey.indexOf(status);
  return (
    <span className="crm-dots" style={statusVar(status)} aria-label={label(status)} role="img">
      {journey.map((s, i) => (
        <i key={s} data-on={at >= 0 && i <= at ? "" : undefined} />
      ))}
    </span>
  );
}

export function ScoreChip({ score }: { score: string }): ReactElement | null {
  const t = useTranslations("crm.score");
  if (!score) return null;
  return (
    <span className="crm-score" data-s={score}>
      {score === "hot" ? <IconFlame aria-hidden="true" /> : null}
      {t.has(score) ? t(score) : humanText(score)}
    </span>
  );
}

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "·";

export function Avatar({ name, large = false, title }: { name: string; large?: boolean; title?: string }): ReactElement {
  return (
    <span className={`crm-avatar${large ? " crm-avatar--lg" : ""}${name ? "" : " crm-avatar--none"}`} title={title ?? name} aria-hidden={title ? undefined : true}>
      {name ? initials(name) : "?"}
    </span>
  );
}

// "in 25 min", "overdue 3 h": the next action at a glance.
export function WhenChip({ at, now }: { at: string; now: number }): ReactElement | null {
  const t = useTranslations("crm.when");
  const m = minutesUntil(at, now);
  if (m === null) return null;
  const abs = Math.abs(m);
  const span = abs < 60 ? t("min", { n: abs }) : abs < 60 * 48 ? t("h", { n: Math.round(abs / 60) }) : t("d", { n: Math.round(abs / 1440) });
  const tone = m < 0 ? "bad" : m <= 60 ? "soon" : "";
  return (
    <span className="crm-when" data-tone={tone || undefined} title={at}>
      {m < 0 ? t("overdue", { span }) : abs < 1 ? t("now") : t("in", { span })}
    </span>
  );
}

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }): ReactElement {
  return (
    <div className="crm-empty">
      <span className="crm-empty__art" aria-hidden="true">
        {icon ?? <IconInbox />}
      </span>
      <b>{title}</b>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

export function SkeletonRows({ n = 5 }: { n?: number }): ReactElement {
  return (
    <div className="crm-card" aria-busy="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="crm-sk" style={{ width: `${92 - ((i * 13) % 40)}%` }} />
      ))}
    </div>
  );
}

// A short, helpful line for an error: the code's own text when we have one,
// the server's message otherwise. Logic elsewhere branches on the code.
// Stable across renders: loaders list it as a dependency, and a new
// function every render would make them refetch forever.
// §23: a 403 means the account lost a permission — /crm/meta is read again
// (at most every few seconds) so menus and buttons follow, and the action
// is not retried.
let metaRefreshAt = 0;
function refreshMetaOn403(e: unknown): void {
  if (!(e instanceof ApiError) || e.status !== 403) return;
  const now = Date.now();
  if (now - metaRefreshAt < 5000) return;
  metaRefreshAt = now;
  void loadCrmMeta(true);
}
export function useCrmError(): (e: unknown) => string {
  const t = useTranslations("crm.err");
  // Codes added by the ROP contract (2026-11-04 §23) live under rop.err.
  const tr = useTranslations("rop.err");
  return useCallback(
    (e: unknown) => {
      refreshMetaOn403(e);
      const code = crmCode(e);
      if (code && t.has(code)) return t(code);
      if (code && tr.has(code)) return tr(code);
      return errDetail(e) || t("generic");
    },
    [t, tr],
  );
}

export function LiveDot(): ReactElement {
  const t = useTranslations("crm.live");
  const s = useLiveState();
  return (
    <span className="crm-live" data-s={s} role="status" aria-live="polite" title={t(s)}>
      <i aria-hidden="true" />
      <span className="crm-live__t">{t(s)}</span>
    </span>
  );
}


// The CRM's own header on every page: sections, the live dot and search.
export type CrmBack = { href: string; label: string };

// Back to where the operator came from inside the CRM; the list otherwise.
export function BackButton({ back }: { back: CrmBack }): ReactElement {
  const router = useRouter();
  return (
    <button
      type="button"
      className="crm-back"
      onClick={() => {
        const fromCrm = typeof document !== "undefined" && document.referrer.startsWith(window.location.origin) && /\/admin\/crm/.test(document.referrer);
        if (fromCrm && window.history.length > 1) router.back();
        else router.push(back.href);
      }}
    >
      <IconChevronLeft aria-hidden="true" />
      {back.label}
    </button>
  );
}

// The section tabs under the page header: the admin's underline tabs, so
// the CRM reads as one admin section, not a second app inside the shell.
export function CrmNav({ meta }: { meta: CrmMeta | null }): ReactElement {
  const t = useTranslations("crm");
  const path = usePathname();
  const tr = useTranslations("rop");
  const { session } = useAuth();
  const sections = visibleSections(meta, sessionRoles(session).includes("superadmin"));
  const current = sections
    .slice()
    .sort((a, b) => b.href.length - a.href.length)
    // The overview owns only its own path, so a section this account can't
    // see (its "no access" state) leaves every tab unmarked.
    .find((s) => path === s.href || (s.key !== "overview" && path.startsWith(`${s.href}/`)));
  const ref = useRef<HTMLElement>(null);
  // Fades the edge a hidden tab sits behind, as the admin's tab strips do.
  useScrollEdges(ref, { silent: true });
  // Keep the current tab in view on a phone, where the strip scrolls.
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const box = ref.current;
    if (!el || !box || box.scrollWidth <= box.clientWidth) return;
    box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
  }, [current?.key]);
  return (
    <nav className="crm-nav scue-x" aria-label={t("navLabel")} ref={ref}>
      {sections.map((s) => (
        <Link key={s.key} href={s.href} aria-current={current?.key === s.key ? "page" : undefined}>
          <s.Icon aria-hidden="true" />
          {t.has(`nav.${s.key}`) ? t(`nav.${s.key}`) : tr(`nav.${s.key}`)}
        </Link>
      ))}
    </nav>
  );
}

// The page header: back, the page's name and one line about it, the live
// dot, ⌘K and the page's own actions; then the section tabs.
export function CrmTop({ meta, title, sub, onPalette, tools, back }: { meta: CrmMeta | null; title: string; sub?: string; onPalette: () => void; tools?: ReactNode; back?: CrmBack }): ReactElement {
  const t = useTranslations("crm");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onPalette();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onPalette]);
  // In the ROP workspace the shell's header carries the title and its
  // sidebar the sections; only the back link, the sub line and the page's
  // tools stay here.
  const inRop = useInRop();
  return (
    <header className={`crm-top${inRop ? " crm-top--rop" : ""}`}>
      <div className="crm-top__row">
        <div className="crm-top__head">
          {back ? <BackButton back={back} /> : null}
          <div className="crm-top__titles">
            {inRop ? (back ? <b className="crm-top__title crm-top__title--sm">{title}</b> : null) : <h2 className="crm-top__title">{title}</h2>}
            {sub ? <p className="crm-top__sub">{sub}</p> : null}
          </div>
        </div>
        <div className="crm-top__tools">
          <LiveDot />
          <button type="button" className="crm-kbd" onClick={onPalette} aria-label={t("palette.open")}>
            <IconSearch aria-hidden="true" />
            {t("palette.placeholder")}
            <kbd>⌘K</kbd>
          </button>
          {tools}
        </div>
      </div>
      {inRop ? null : <CrmNav meta={meta} />}
    </header>
  );
}
