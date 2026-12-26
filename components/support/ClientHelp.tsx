"use client";

import "./support1920.css";
import "./help.css";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import ContactBlockedNote from "@/components/ContactBlockedNote";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { contactBlockedOf } from "@/lib/http";
import { useAuth } from "@/lib/auth";
import { dateOnly } from "@/lib/date";
import { errorText } from "@/lib/errorText";
import { profileTabHref } from "@/lib/profileTabs";
import { isActiveTicket, sendSupportChat, ticketTitle, type SupportTicket } from "@/lib/services/support";
import { usePoll, useSupportEvents } from "@/lib/useSupportEvents";
import SupportChat from "./SupportChat";
import { AttachButton, FileChips, useSupportFiles } from "./SupportFiles";
import SupportPhone from "./SupportPhone";
import { useMyChats } from "./useMyChats";

// The client's help centre (guide 2026-12-26): one conversation that TH AI
// answers first and an operator joins in the same thread. A closed one stays
// readable below; the next message then starts a new conversation.
export default function ClientHelp({ ticketId = "" }: { ticketId?: string }) {
  const t = useTranslations("svc.help");
  const ts = useTranslations("support");
  const tc = useTranslations("common");
  const locale = useLocale();
  const { session } = useAuth();
  const params = useSearchParams();
  const meId = session?.id ?? "";
  const chats = useMyChats();
  const { upsert, patch, poll, clearUnread } = chats;
  const [open, setOpen] = useState(ticketId || params.get("ticket") || "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [showOld, setShowOld] = useState(false);
  const files = useSupportFiles();

  const { online } = useSupportEvents((e) => {
    const owner = e.ticket?.clientUserId || e.clientUserId;
    if (owner && meId && owner !== meId) return;
    if (e.ticket) upsert(e.ticket);
    else if (!chats.map[e.ticketId]) poll();
    else if (e.kind === "claimed" || e.kind === "transferred" || e.kind === "closed" || e.kind === "reopened") patch(e.ticketId, { status: e.kind });
  }, poll);
  usePoll(poll, 30000, chats.status === "ready" && !online);

  const active = chats.active[0] ?? null;
  const opened = open ? chats.map[open] : null;
  // "new" only once the conversation is over: an open one is continued.
  const current: SupportTicket | null = opened ?? (open === "new" && !active ? null : active);
  const old = chats.closed.filter((x) => x.id !== current?.id);
  const language = locale === "ru" ? "ru" : "uz";

  async function start(e: FormEvent, operator = false) {
    e.preventDefault();
    const message = text.trim() || (operator ? t("operatorAsk") : files.files.length ? t("fileOnly") : "");
    if (!message || busy || files.uploading) return;
    setBusy(true);
    setErr(null);
    try {
      const tk = await sendSupportChat(message, { fileIds: files.files.map((f) => f.fileId), operator, language });
      setText("");
      files.clear();
      if (tk.id) {
        upsert(tk);
        setOpen(tk.id);
      } else poll();
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  }
  const show = (id: string) => {
    clearUnread(id);
    setOpen(id);
    setShowOld(false);
  };

  return (
    <div className="helpc" data-ai-target="support:channels" data-ai-id="support.channels">
      <header className="helpc__top">
        <div>
          <h2 className="helpc__t">{t("title")}</h2>
          <p className="helpc__l">{t("lead")}</p>
        </div>
        <SupportPhone className="helpc__tel" aiId="support.channels.call" />
      </header>

      {chats.status === "loading" ? (
        <div className="helpc__card"><Skeleton rows={4} /></div>
      ) : chats.status === "error" ? (
        <div className="helpc__card"><ErrorState error={chats.error} onRetry={chats.reload} compact /></div>
      ) : current ? (
        <SupportChat
          key={current.id}
          ticket={current}
          meId={meId}
          mode="client"
          canWrite={isActiveTicket(current)}
          onTicket={upsert}
          onReopen={upsert}
          onNewChat={() => setOpen("new")}
          onMissing={() => setOpen("")}
          operatorButton
        />
      ) : (
        <form className="helpc__card helpc__ask" onSubmit={(e) => void start(e)} data-ai-id="support.new-ticket" data-ai-private>
          <label className="helpc__t" htmlFor="helpc-q">{t("ask")}</label>
          <textarea id="helpc-q" className="helpc__ta" value={text} maxLength={4000} placeholder={t("askPh")} onChange={(e) => (setText(e.target.value), setErr(null))} data-ai-id="support.new-ticket.message" />
          <FileChips m={files} />
          <div className="helpc__row">
            <AttachButton m={files} disabled={busy} />
            <button type="button" className="btn btn--line" disabled={busy || files.uploading} onClick={(e) => void start(e, true)} data-ai-id="support.operator-handoff.button">{t("operator")}</button>
            <button type="submit" className="btn btn--pri" disabled={busy || files.uploading || (!text.trim() && !files.files.length)}>{busy ? t("sending") : t("send")}</button>
          </div>
          {err ? contactBlockedOf(err) ? <ContactBlockedNote error={err} /> : <p className="field-err" role="alert">{errorText(err, tc)}</p> : null}
        </form>
      )}

      <section className="helpc__card" aria-label={t("more")}>
        <div className="helpc__links">
          {open && active && active.id !== current?.id ? <button type="button" onClick={() => show(active.id)}>{t("toActive")}</button> : null}
          {old.length || chats.more.closed ? (
            <button type="button" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)}>{t(showOld ? "oldHide" : "oldShow", { n: old.length })}</button>
          ) : null}
          <Link href="/portal/client/ai">{t("legalAi")}</Link>
          <Link href={profileTabHref("complaints")} data-ai-id="support.channels.complaint">{t("complaint")}</Link>
        </div>
        {showOld ? (
          <ul className="helpc__old">
            {old.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => show(x.id)}>
                  <b>{x.lastMessage || ticketTitle(x, ts("untitled"))}</b>
                  <small>{x.updatedAt ? dateOnly(x.updatedAt, locale) : ""}</small>
                </button>
              </li>
            ))}
            {chats.more.closed ? <li><button type="button" onClick={() => void chats.loadMore("closed")} disabled={chats.busy.closed}><b>{tc("loadMore")}</b></button></li> : null}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
