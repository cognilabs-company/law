"use client";

import { useLocale, useTranslations } from "next-intl";
import { shortDateTime, dateOnly } from "@/lib/date";
import { fmtUzs } from "@/lib/money";
import { IconBriefcase, IconCalendar, IconChevronRight, IconClipboardCheck, IconFileText, IconFolder, IconUser } from "@/components/icons";
import type { AgentCard } from "@/lib/agent/types";

// The agent's cards inside its chat (section D, "Cards"): a file, an order,
// a client or a task, each with an Open button that shows it on screen.

function fmtSize(n: number): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const KNOWN_STATUS = new Set(["pending", "active", "completed", "cancelled", "in_progress", "paid", "unpaid", "refunded", "todo", "doing", "review", "done", "blocked"]);

function useStatus() {
  const t = useTranslations("agent.status");
  return (s: string) => (s && KNOWN_STATUS.has(s) ? t(s) : s.replace(/_/g, " "));
}

export function AgentCardView({ card, onOpen }: { card: AgentCard; onOpen?: (card: AgentCard) => void }) {
  const t = useTranslations("agent.card");
  const locale = useLocale();
  const status = useStatus();
  let icon = <IconFileText />;
  let title = "";
  const meta: string[] = [];
  let note = "";
  switch (card.kind) {
    case "file":
      icon = <IconFileText />;
      title = card.name;
      if (card.folderPath || card.clientName) meta.push(card.folderPath || card.clientName);
      if (card.modifiedAt) meta.push(shortDateTime(card.modifiedAt, locale));
      if (card.size) meta.push(fmtSize(card.size));
      note = card.snippet;
      break;
    case "order":
      icon = <IconBriefcase />;
      title = card.title;
      if (card.status) meta.push(status(card.status));
      if (card.paymentStatus) meta.push(status(card.paymentStatus));
      if (card.createdAt) meta.push(shortDateTime(card.createdAt, locale));
      break;
    case "client":
      icon = <IconUser />;
      title = card.name;
      if (card.activeOrders != null) meta.push(t("activeOrders", { n: card.activeOrders }));
      if (card.lastActivity) meta.push(shortDateTime(card.lastActivity, locale));
      break;
    case "task":
      icon = <IconClipboardCheck />;
      title = card.title;
      if (card.status) meta.push(status(card.status));
      if (card.dueAt) meta.push(t("due", { date: dateOnly(card.dueAt, locale) }));
      break;
    default:
      icon = <IconCalendar />;
      title = card.title;
      if (card.subtitle) meta.push(card.subtitle);
      if (card.at) meta.push(shortDateTime(card.at, locale));
  }
  const amount = card.kind === "order" && card.amount != null ? `${fmtUzs(card.amount)} ${t("sum")}` : "";
  const openable = Boolean(onOpen) && card.kind !== "other" && Boolean(card.id);
  return (
    <article className={`agt-card agt-card--${card.kind}`} data-ai-ignore="" data-card-id={card.id || undefined}>
      <span className="agt-card__ic" aria-hidden="true">
        {card.kind === "file" && card.folderId ? <IconFolder /> : icon}
      </span>
      <div className="agt-card__m">
        <small className="agt-card__k">{t(`kind.${card.kind}`)}</small>
        <b className="agt-card__t">{title || "—"}</b>
        {meta.length ? <span className="agt-card__meta">{meta.join(" · ")}</span> : null}
        {amount ? <span className="agt-card__amt sx-num">{amount}</span> : null}
        {note ? <span className="agt-card__note">{note}</span> : null}
      </div>
      {openable ? (
        <button type="button" className="agt-card__open" onClick={() => onOpen?.(card)} aria-label={t("openNamed", { name: title || t(`kind.${card.kind}`) })}>
          <span>{t("open")}</span>
          <IconChevronRight aria-hidden="true" />
        </button>
      ) : null}
    </article>
  );
}

// A long answer (show_results, the daily plan): a scrolling list inside the
// window, each row with its Open button.
export function AgentResultList({ title, items, onOpen }: { title: string; items: AgentCard[]; onOpen?: (card: AgentCard) => void }) {
  const t = useTranslations("agent");
  return (
    <section className="agt-results" aria-label={title || t("results", { n: items.length })}>
      <p className="agt-results__h">
        <span>{title || t("results", { n: items.length })}</span>
        <b className="sx-num">{items.length}</b>
      </p>
      <div className="agt-results__list" tabIndex={0}>
        {items.map((c, i) => (
          <AgentCardView key={`${c.kind}-${c.id || i}`} card={c} onOpen={onOpen} />
        ))}
      </div>
    </section>
  );
}
