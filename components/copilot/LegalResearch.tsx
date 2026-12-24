"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  BadgeCheckIcon,
  BookOpenCheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  Clock3Icon,
  ExternalLinkIcon,
  GlobeIcon,
  HelpCircleIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { dateOnly } from "@/lib/date";
import { clock, isOutOfForce, researchRows, type LegalExtras, type LegalLive, type LegalSource, type ResearchRow, type RowState } from "@/lib/services/legalResearch";

const ICON = { size: 14, strokeWidth: 1.75, "aria-hidden": true } as const;

const COUNTS = ["candidates", "selected", "found", "reviewed", "cited", "acts", "added", "checked", "unsupported", "corrected", "queries", "position"] as const;

function useRowText() {
  const t = useTranslations("copilot.research");
  const label = (r: ResearchRow) => {
    const k = `ev.${r.type.replace(/\./g, "_")}`;
    if (t.has(k)) return t(k);
    const g = `ev.${r.group.replace(/\./g, "_")}_started`;
    if (t.has(g)) return t(g);
    if (r.stage && t.has(`stage.${r.stage}`)) return t(`stage.${r.stage}`);
    return t("ev.other");
  };
  const facts = (r: ResearchRow) =>
    COUNTS.flatMap((k) => {
      const v = r.params[k];
      return typeof v === "number" && Number.isFinite(v) && v >= 0 ? [t(`count.${k}`, { n: Math.round(v) })] : [];
    }).join(" · ");
  return { t, label, facts };
}

function RowIcon({ state, live }: { state: RowState; live: boolean }) {
  if (state === "run" && live) return <LoaderCircleIcon {...ICON} className="cpl-spin" />;
  if (state === "ok") return <CircleCheckIcon {...ICON} />;
  if (state === "warn") return <TriangleAlertIcon {...ICON} />;
  if (state === "fail") return <CircleAlertIcon {...ICON} />;
  if (state === "wait") return <Clock3Icon {...ICON} />;
  return <CircleDotIcon {...ICON} />;
}

function Timeline({ rows, live, base }: { rows: ResearchRow[]; live: boolean; base: string }) {
  const { label, facts } = useRowText();
  return (
    <ol className="cpl-rs__list" data-ai-id={`${base}.timeline`}>
      {rows.map((r, i) => {
        const f = facts(r);
        const ref = r.ref ? [r.ref.act, r.ref.article].filter(Boolean).join(", ") || r.ref.title : "";
        const running = live && r.state === "run" && i === rows.length - 1;
        return (
          <li key={r.group} data-state={running ? "run" : r.state === "run" ? "past" : r.state}>
            <RowIcon state={r.state} live={running} />
            <span className="cpl-rs__tx">
              <span>{label(r)}</span>
              {f ? <small>{f}</small> : null}
              {ref ? <small className="cpl-rs__ref">{ref}</small> : null}
            </span>
            {r.elapsedMs !== null ? <time className="cpl-rs__at">{clock(r.elapsedMs)}</time> : null}
          </li>
        );
      })}
    </ol>
  );
}

function Lines({ items }: { items: string[] }) {
  return items.length === 1 ? (
    <span className="cpl-legal__line">{items[0]}</span>
  ) : (
    <ul className="cpl-legal__lines">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

function useElapsed(since: number | undefined, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  return since ? Math.max(0, now - since) : 0;
}

// While the answer is being researched: the step now running, the time so
// far, how many sources were found, and the steps so far behind a toggle.
// Shown before the first word arrives, so a deep request never looks frozen.
export function ResearchProgress({ live, startedAt, base }: { live: LegalLive | null; startedAt?: number; base: string }) {
  const { t, label, facts } = useRowText();
  const [open, setOpen] = useState(false);
  const elapsed = useElapsed(startedAt, true);
  const rows = live ? researchRows(live.events) : [];
  const cur = rows[rows.length - 1];
  const queued = cur?.state === "wait";
  const found = live?.sources.length ?? 0;
  return (
    <div className="cpl-rs cpl-rs--live" data-ai-id={`${base}.research`}>
      <div className="cpl-rs__head">
        <span className="cpl-rs__now" role="status">
          {queued ? <Clock3Icon {...ICON} /> : <LoaderCircleIcon {...ICON} className="cpl-spin" />}
          <span>{cur ? label(cur) : live?.text ? t("writing") : t("starting")}</span>
        </span>
        <time className="cpl-rs__clock" aria-label={t("elapsed", { time: clock(elapsed) })}>
          {clock(elapsed)}
        </time>
      </div>
      {found || rows.length ? (
        <div className="cpl-rs__bar">
          {queued && facts(cur) ? <span className="cpl-rs__stat">{facts(cur)}</span> : null}
          {found ? (
            <span className="cpl-rs__stat">
              <BookOpenCheckIcon {...ICON} size={13} />
              {t("found", { n: found })}
            </span>
          ) : null}
          {rows.length ? (
            <button type="button" className="cpl-link" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-ai-id="copilot.research.toggle">
              <ChevronDownIcon {...ICON} className={open ? "cpl-rot" : undefined} />
              {open ? t("hideSteps") : t("showSteps", { n: rows.length })}
            </button>
          ) : null}
        </div>
      ) : null}
      {open && rows.length ? <Timeline rows={rows} live base={base} /> : null}
    </div>
  );
}

// ── After the answer ──────────────────────────────────────────────────

function SourceItem({ s, n, base }: { s: LegalSource | null; n: number | null; base: string }) {
  const t = useTranslations("copilot.research");
  const head = s ? [s.act, s.article].filter(Boolean).join(", ") : "";
  const title = s ? (s.title && s.title !== head ? s.title : "") : "";
  const tl = useTranslations("copilot.legal");
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const out = !!s && isOutOfForce(s);
  const long = !!s && s.snippet.length > 160;
  return (
    <li className={`cpl-ls__it${out ? " is-out" : ""}`} data-ai-id={base}>
      {n !== null ? <span className="cpl-ls__n">{n}</span> : <span className="cpl-ls__n cpl-ls__n--none" aria-hidden="true" />}
      <span className="cpl-ls__tx">
        {s ? (
          <>
            <b>{head || s.title}</b>
            {title ? <span>{title}</span> : null}
            {out || s.version ? (
              <span className="cpl-ls__meta">
                {out ? (
                  <span className="cpl-ls__out" title={tl("outOfForceNote")}>
                    <TriangleAlertIcon {...ICON} size={12} />
                    {tl("outOfForce")}
                  </span>
                ) : null}
                {s.version ? <span>{tl("edition", { date: dateOnly(s.version, locale) || s.version })}</span> : null}
              </span>
            ) : null}
            {s.snippet ? <span className={`cpl-ls__ex${long && !all ? " is-short" : ""}`}>{s.snippet}</span> : null}
            {long ? (
              <button type="button" className="cpl-ls__all" aria-expanded={all} onClick={() => setAll((v) => !v)} data-ai-id={`${base}.more`}>
                {tl(all ? "less" : "more")}
              </button>
            ) : null}
          </>
        ) : (
          <span className="cpl-ls__miss">{t("sourceMissing")}</span>
        )}
      </span>
      {s?.url ? (
        <a className="cpl-ls__go" href={s.url} target="_blank" rel="noopener noreferrer nofollow" aria-label={t("openSource", { title: head || s.title })} title={t("openSource", { title: head || s.title })}>
          <ExternalLinkIcon {...ICON} />
        </a>
      ) : null}
    </li>
  );
}

// The verification label of a legal answer (handoff 2026-12-06 §12.4). An
// answer without sources has its own notice (DirectNotice).
function LegalBadge({ state }: { state: "verified" | "warning" }) {
  const t = useTranslations("copilot.legal");
  const Icon = state === "verified" ? BadgeCheckIcon : TriangleAlertIcon;
  return (
    <span className={`cpl-verdict cpl-verdict--${state}`} data-ai-id={`copilot.legal.${state}`}>
      <Icon {...ICON} />
      {t(state)}
    </span>
  );
}

const durOf = (legal: LegalExtras) => legal.research?.durationMs ?? null;

// The answer's legal footing: which sources it cites (by their own numbers,
// as written in the text), what else was found, what could not be checked,
// and how the research went.
export function LegalBlock({ legal, live, base }: { legal: LegalExtras; live: LegalLive | null | undefined; base: string }) {
  const t = useTranslations("copilot.research");
  const td = useTranslations("copilot.depth");
  const r = legal.research;
  const byN = new Map<number, LegalSource>();
  for (const s of legal.sources) if (s.n !== null && !byN.has(s.n)) byN.set(s.n, s);
  const cited = legal.citedSources ? [...legal.citedSources].sort((a, b) => a - b) : null;
  const citedSet = new Set(cited ?? []);
  const others = cited ? legal.sources.filter((s) => s.n === null || !citedSet.has(s.n)) : legal.sources;
  // The answer is here, so its writing is over even if no event said so.
  const rows = researchRows(r?.timeline.length ? r.timeline : (live?.events ?? [])).map((x) => (x.type === "draft.started" ? { ...x, type: "draft.completed", state: "ok" as const } : x));
  const mode = r?.mode && td.has(`name.${r.mode}`) ? td(`name.${r.mode}`) : "";
  const dur = durOf(legal);
  const stats = [
    r?.discovered !== null && r?.discovered !== undefined ? t("count.found", { n: r.discovered }) : "",
    r?.reviewed !== null && r?.reviewed !== undefined ? t("count.reviewed", { n: r.reviewed }) : "",
    r?.cited !== null && r?.cited !== undefined ? t("count.cited", { n: r.cited }) : cited ? t("count.cited", { n: cited.length }) : "",
    r?.acts !== null && r?.acts !== undefined ? t("count.acts", { n: r.acts }) : "",
    r?.additionalSearches ? t("count.extra", { n: r.additionalSearches }) : "",
  ].filter(Boolean);
  const tl = useTranslations("copilot.legal");
  // What the check could not confirm, in one place: the server's own
  // warnings, the articles it did not find, the claims without a source.
  const warnings = [
    ...(legal.unchecked.length ? [tl("warningLead", { list: legal.unchecked.join(", ") })] : []),
    ...(legal.unsupportedClaims ? [t("unsupported", { n: legal.unsupportedClaims })] : []),
    ...(legal.verification?.warnings ?? []),
  ];
  if (legal.state === "warning" && !warnings.length) warnings.push(tl("warningPlain"));
  const limits = r?.limitations ?? [];
  return (
    <div className="cpl-legal" data-route={legal.route || undefined} data-ai-id={`${base}.legal`}>
      {legal.state === "verified" || legal.state === "warning" ? <LegalBadge state={legal.state} /> : null}
      {cited && cited.length ? (
        <section className="cpl-ls" aria-label={t("cited")}>
          <p className="cpl-ls__t">{t("cited")}</p>
          <ol className="cpl-ls__list">
            {cited.map((n) => (
              <SourceItem key={n} n={n} s={byN.get(n) ?? null} base={`${base}.cited.${n}`} />
            ))}
          </ol>
        </section>
      ) : null}
      {legal.citedWeb.length ? (
        <p className="cpl-ls__web">
          <GlobeIcon {...ICON} />
          <span>{t("citedWeb", { ids: legal.citedWeb.join(", ") })}</span>
        </p>
      ) : null}
      {warnings.length ? (
        <div className="cpl-note cpl-note--warn cpl-legal__box" role="note">
          <TriangleAlertIcon {...ICON} />
          <div>
            <b>{t("verifyTitle")}</b>
            <Lines items={warnings} />
          </div>
        </div>
      ) : null}
      {legal.missingFacts.length ? (
        <div className="cpl-note cpl-legal__box cpl-legal__box--info" role="note">
          <HelpCircleIcon {...ICON} />
          <div>
            <b>{t("missingTitle")}</b>
            <Lines items={legal.missingFacts} />
          </div>
        </div>
      ) : null}
      {limits.length ? (
        <div className="cpl-note cpl-legal__box cpl-legal__box--info" role="note">
          <CircleAlertIcon {...ICON} />
          <div>
            <b>{t("limitsTitle")}</b>
            <Lines items={limits} />
          </div>
        </div>
      ) : null}
      {others.length ? (
        <details className="cpl-det cpl-ls__more" open={!cited}>
          <summary data-ai-id={`${base}.sources`}>
            <ChevronDownIcon {...ICON} className="cpl-det__chev" />
            {cited ? t("otherSources") : t("allSources")}
            <span className="cpl-det__n">{others.length}</span>
          </summary>
          <ol className="cpl-ls__list">
            {others.slice(0, 30).map((s) => (
              <SourceItem key={s.key} n={s.n} s={s} base={`${base}.source.${s.n ?? "x"}`} />
            ))}
          </ol>
        </details>
      ) : null}
      {r || rows.length ? (
        <details className="cpl-det cpl-rs__done">
          <summary data-ai-id={`${base}.research`}>
            <ChevronDownIcon {...ICON} className="cpl-det__chev" />
            <span className="cpl-rs__sum">
              <span>{mode ? t("reportMode", { mode }) : t("report")}</span>
              {dur !== null ? <time>{clock(dur)}</time> : null}
            </span>
          </summary>
          <div className="cpl-rs__body">
            {stats.length ? <p className="cpl-rs__stats">{stats.join(" · ")}</p> : null}
            {rows.length ? <Timeline rows={rows} live={false} base={base} /> : null}
            <p className="cpl-rs__note">{t("reportNote")}</p>
          </div>
        </details>
      ) : null}
    </div>
  );
}

// The route the answer took: `direct` is the fallback without the legal
// sources, and is never presented as checked law.
export function DirectNotice() {
  const t = useTranslations("copilot.research");
  return (
    <div className="cpl-note cpl-note--warn cpl-legal__box" role="note" data-ai-id="copilot.direct">
      <TriangleAlertIcon {...ICON} />
      <span>
        <b>{t("directTitle")}</b>
        <span className="cpl-legal__line">{t("directText")}</span>
      </span>
    </div>
  );
}
