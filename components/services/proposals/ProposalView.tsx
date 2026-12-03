"use client";

import "./proposals.css";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { IconAlert, IconClock } from "@/components/icons";
import { dateTimeFull } from "@/lib/date";
import { fmtUzs } from "@/lib/money";
import { ACCEPTANCE_PERCENT, type ChecklistItem, type DiffRow, type PayoutPlan, type Proposal } from "@/lib/services/serviceProposals";

type T = ReturnType<typeof useTranslations>;

export function statusLabel(t: T, status: string): string {
  return t.has(`status.${status}`) ? t(`status.${status}`) : status;
}
export function StatusBadge({ status }: { status: string }) {
  const t = useTranslations("serviceProposals");
  return <span className={`spx-st spx-st--${status}`}>{statusLabel(t, status)}</span>;
}

/** A diff value as plain text: lists joined, checklist steps by their title. */
export function diffText(v: unknown, t: T): string {
  if (v === null || v === undefined || v === "") return t("view.empty");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? t("view.yes") : t("view.no");
  if (Array.isArray(v)) return v.length ? v.map((x) => (x && typeof x === "object" ? String((x as Record<string, unknown>).executor_title ?? (x as Record<string, unknown>).title ?? JSON.stringify(x)) : diffText(x, t))).join(", ") : t("view.empty");
  return JSON.stringify(v);
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  if (children === "" || children === null || children === undefined) return null;
  return (
    <div className="spx-kv__row">
      <span>{k}</span>
      <div>{children}</div>
    </div>
  );
}

export function ChecklistTable({ items, plan }: { items: ChecklistItem[]; plan?: PayoutPlan }) {
  const t = useTranslations("serviceProposals");
  if (!items.length) return null;
  const sec = (k: string) => plan?.sections.find((s) => s.key === k)?.title || k;
  return (
    <ol className="spx-cklist">
      {items.map((c, i) => (
        <li key={`${c.key}-${i}`}>
          <b>{c.executorTitle || "—"}</b>
          {c.clientTitle ? <span>{t("view.clientSees", { text: c.clientTitle })}</span> : null}
          <small>
            {[c.sectionKey ? t("view.inSection", { name: sec(c.sectionKey) }) : "", c.verificationMethods.map((m) => (t.has(`method.${m}`) ? t(`method.${m}`) : m)).join(", "), c.required ? t("view.required") : t("view.optional")].filter(Boolean).join(" · ")}
          </small>
        </li>
      ))}
    </ol>
  );
}

export function PlanTable({ plan }: { plan: PayoutPlan }) {
  const t = useTranslations("serviceProposals");
  return (
    <ul className="spx-plan">
      <li>
        <span>{t("plan.acceptance")}</span>
        <b>{plan.acceptancePercent || ACCEPTANCE_PERCENT}%</b>
      </li>
      {plan.sections.map((s) => (
        <li key={s.key}>
          <span>
            {s.title || s.key}
            <small>{s.release === "after_completion_window" ? t("plan.afterWindow") : t("plan.onSection")}</small>
          </span>
          <b>{s.percent}%</b>
        </li>
      ))}
    </ul>
  );
}

function DiffTable({ rows }: { rows: DiffRow[] }) {
  const t = useTranslations("serviceProposals");
  const field = (r: DiffRow) => r.label || (t.has(`field.${r.field}`) ? t(`field.${r.field}`) : r.field);
  return (
    <div className="spx-diff" role="table" aria-label={t("view.diff")}>
      <div className="spx-diff__row spx-diff__row--h" role="row">
        <span role="columnheader">{t("view.field")}</span>
        <span role="columnheader">{t("view.base")}</span>
        <span role="columnheader">{t("view.live")}</span>
        <span role="columnheader">{t("view.proposed")}</span>
      </div>
      {rows.map((r) => (
        <div className={`spx-diff__row${r.outdated ? " is-outdated" : ""}`} role="row" key={r.field}>
          <b role="cell">
            {field(r)}
            {r.outdated ? <em className="spx-st spx-st--changes_requested">{t("view.outdatedField")}</em> : null}
          </b>
          <span role="cell" data-k={t("view.base")} className="spx-diff__old">{diffText(r.base, t)}</span>
          <span role="cell" data-k={t("view.live")}>{diffText(r.live, t)}</span>
          <span role="cell" data-k={t("view.proposed")} className="spx-diff__new">{diffText(r.proposed, t)}</span>
        </div>
      ))}
    </div>
  );
}

export function History({ p }: { p: Proposal }) {
  const t = useTranslations("serviceProposals");
  const locale = useLocale();
  if (!p.events.length) return null;
  return (
    <ol className="spx-hist">
      {p.events.map((e, i) => {
        const to = e.toStatus || e.type;
        return (
          <li key={e.id || i}>
            <span className="spx-hist__dot" aria-hidden="true">
              <IconClock />
            </span>
            <div>
              <b>{t.has(`event.${e.type}`) ? t(`event.${e.type}`) : statusLabel(t, to)}</b>
              <small>{[e.actorName, e.createdAt ? dateTimeFull(e.createdAt, locale) : ""].filter(Boolean).join(" · ")}</small>
              {e.note ? <p>{e.note}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const years = (n: number) => Math.round(n * 10) / 10;

// Everything a proposal says, read-only: the reviewer's note first, then the
// service (or the change and its diff), the payout plan and the history.
export default function ProposalView({ p, staff = false }: { p: Proposal; staff?: boolean }) {
  const t = useTranslations("serviceProposals");
  const tp = useTranslations("proposalPrivilege");
  const locale = useLocale();
  const d = p.definition;
  const ch = p.changes;
  const execs = (list: string[]) => list.map((x) => (t.has(`executor.${x}`) ? t(`executor.${x}`) : x)).join(", ");
  return (
    <div className="spx-view">
      {p.reviewNote && (p.status === "changes_requested" || p.status === "rejected" || p.status === "approved") ? (
        <div className={`spx-note spx-note--${p.status}`}>
          <b>{t("view.reviewNote")}</b>
          <p>{p.reviewNote}</p>
        </div>
      ) : null}
      {p.baseOutdated ? (
        <div className="spx-note spx-note--changes_requested" role="note">
          <IconAlert aria-hidden="true" />
          <p>{staff ? t("view.outdatedStaff") : t("view.outdated")}</p>
        </div>
      ) : null}
      <section className="spx-kv">
        <b className="spx-kv__h">{p.kind === "improvement" ? t("kind.improvement") : t("kind.new_service")}</b>
        <Row k={t("view.status")}>
          <StatusBadge status={p.status} />
        </Row>
        {staff && p.proposer ? (
          <Row k={t("view.proposer")}>
            {[p.proposer.name, t.has(`executor.${p.proposer.role}`) ? t(`executor.${p.proposer.role}`) : p.proposer.role].filter(Boolean).join(" · ")}
          </Row>
        ) : null}
        {staff && p.proposerIsServiceAuthor ? <Row k={tp("authorRow")}>{p.proposerIsServiceAuthorLabel || tp("authorSelf")}</Row> : null}
        {staff && p.experience ? <Row k={t("view.experience")}>{t("view.experienceText", { legal: years(p.experience.legalYears), adv: years(p.experience.advokatYears) })}</Row> : null}
        {p.kind === "improvement" ? <Row k={t("view.service")}>{p.serviceTitle || p.serviceId}</Row> : null}
        {p.kind === "improvement" ? <Row k={t("view.rationale")}>{p.rationale}</Row> : null}
        <Row k={t("view.aiNote")}>{p.aiNote}</Row>
        {p.submittedAt ? <Row k={t("view.submittedAt")}>{dateTimeFull(p.submittedAt, locale)}</Row> : null}
      </section>

      {p.kind === "new_service" && d ? (
        <>
          <section className="spx-kv">
            <b className="spx-kv__h">{t("view.service")}</b>
            <Row k={t("form.category")}>{d.categoryTitle || d.categoryId}</Row>
            <Row k={t("form.title")}>{d.title}</Row>
            <Row k={t("form.description")}>{d.description}</Row>
            <Row k={t("form.price")}>{d.basePrice ? fmtUzs(d.basePrice) : ""}</Row>
            <Row k={t("form.duration")}>{d.durationValue ? t(`form.durationN.${d.durationUnit}`, { n: d.durationValue }) : ""}</Row>
            <Row k={t("form.executors")}>{execs(d.executorTypes)}</Row>
            <Row k={t("form.documents")}>{d.requiredDocuments.join(", ")}</Row>
            <Row k={t("form.terms")}>{d.discoveryTerms.join(", ")}</Row>
          </section>
          {d.checklist.length ? (
            <section className="spx-kv">
              <b className="spx-kv__h">{t("form.checklist")}</b>
              <ChecklistTable items={d.checklist} plan={d.payoutPlan} />
            </section>
          ) : null}
          {d.payoutPlan.sections.length ? (
            <section className="spx-kv">
              <b className="spx-kv__h">{t("plan.title")}</b>
              <PlanTable plan={d.payoutPlan} />
            </section>
          ) : null}
        </>
      ) : null}

      {p.kind === "improvement" ? (
        staff && p.diff.length ? (
          <section className="spx-kv">
            <b className="spx-kv__h">{t("view.diff")}</b>
            <DiffTable rows={p.diff} />
          </section>
        ) : ch.description !== undefined || ch.requiredDocuments || ch.checklist ? (
          <section className="spx-kv">
            <b className="spx-kv__h">{t("view.changes")}</b>
            {ch.description !== undefined ? <Row k={t("form.description")}>{ch.description || t("view.empty")}</Row> : null}
            {ch.requiredDocuments ? <Row k={t("form.documents")}>{ch.requiredDocuments.join(", ") || t("view.empty")}</Row> : null}
            {ch.checklist ? <ChecklistTable items={ch.checklist} /> : null}
          </section>
        ) : null
      ) : null}

      {p.events.length ? (
        <section className="spx-kv">
          <b className="spx-kv__h">{t("view.history")}</b>
          <History p={p} />
        </section>
      ) : null}
    </div>
  );
}
