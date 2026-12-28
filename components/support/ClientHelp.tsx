"use client";

import "./support1920.css";
import "./help.css";
import { useState, type SyntheticEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUp, Flag, Headset, History, MessagesSquare, PhoneCall, Scale } from "lucide-react";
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
import { Tile } from "@/components/ui/fresh";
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
    else if (e.kind === "updated") poll();
  }, poll);
  usePoll(poll, 30000, chats.status === "ready" && !online);

  const active = chats.active[0] ?? null;
  const opened = open ? chats.map[open] : null;
  // "new" only once the conversation is over: an open one is continued.
  const current: SupportTicket | null = opened ?? (open === "new" && !active ? null : active);
  const old = chats.closed.filter((x) => x.id !== current?.id);
  const language = locale === "ru" ? "ru" : "uz";

  async function start(e: SyntheticEvent, operator = false) {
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

  const oldCount = old.length || (chats.more.closed ? 1 : 0);
  // The other ways to be helped: a tile each. While nothing is asked yet they
  // sit under the box; beside a conversation they are a quiet row below it.
  const ways = (
    <ul className="helpc__ways" aria-label={t("more")}>
      {current ? null : (
        <>
          <li>
            <button type="button" className="helpc__way fx-lift" disabled={busy || files.uploading} onClick={(e) => void start(e, true)} data-ai-id="support.operator-handoff.button">
              <Tile tone="violet"><Headset /></Tile>
              <span>{t("operator")}</span>
            </button>
          </li>
          <li>
            <span className="helpc__way fx-lift">
              <Tile tone="green"><PhoneCall /></Tile>
              <SupportPhone className="helpc__num" icon={false} aiId="support.channels.call" />
            </span>
          </li>
        </>
      )}
      {open && active && active.id !== current?.id ? (
        <li>
          <button type="button" className="helpc__way fx-lift" onClick={() => show(active.id)}>
            <Tile tone="blue" solid><MessagesSquare /></Tile>
            <span>{t("toActive")}</span>
          </button>
        </li>
      ) : null}
      <li>
        <Link href="/portal/client/ai" className="helpc__way fx-lift">
          <Tile tone="blue"><Scale /></Tile>
          <span>{t("legalAi")}</span>
        </Link>
      </li>
      <li>
        <Link href={profileTabHref("complaints")} className="helpc__way fx-lift" data-ai-id="support.channels.complaint">
          <Tile tone="rose"><Flag /></Tile>
          <span>{t("complaint")}</span>
        </Link>
      </li>
      {oldCount ? (
        <li>
          <button type="button" className="helpc__way fx-lift" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)}>
            <Tile tone="slate"><History /></Tile>
            <span>{t(showOld ? "oldHide" : "oldShow", { n: old.length })}</span>
          </button>
        </li>
      ) : null}
    </ul>
  );

  return (
    <div className="helpc" data-ai-target="support:channels" data-ai-id="support.channels">
      {chats.status === "loading" ? (
        <div className="helpc__wait"><Skeleton rows={4} /></div>
      ) : chats.status === "error" ? (
        <div className="helpc__wait"><ErrorState error={chats.error} onRetry={chats.reload} compact /></div>
      ) : current ? (
        <>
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
            headExtra={<SupportPhone className="supchat__tel" aiId="support.channels.call" />}
          />
          {ways}
        </>
      ) : (
        <form className="helpc__ask fx-in" onSubmit={(e) => void start(e)} data-ai-id="support.new-ticket" data-ai-private>
          <span className="helpc__art" aria-hidden />
          <label className="helpc__q" htmlFor="helpc-q">{t("ask")}</label>
          <div className="helpc__box">
            <textarea
              id="helpc-q"
              className="helpc__ta"
              value={text}
              maxLength={4000}
              placeholder={t("askPh")}
              onChange={(e) => (setText(e.target.value), setErr(null))}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
                void start(e);
              }}
              data-ai-id="support.new-ticket.message"
            />
            <FileChips m={files} />
            <div className="helpc__row">
              <AttachButton m={files} disabled={busy} />
              <button type="submit" className="helpc__go" disabled={busy || files.uploading || (!text.trim() && !files.files.length)} aria-busy={busy || undefined} aria-label={busy ? t("sending") : t("send")} title={t("send")}><ArrowUp aria-hidden /></button>
            </div>
          </div>
          {err ? contactBlockedOf(err) ? <ContactBlockedNote error={err} /> : <p className="field-err" role="alert">{errorText(err, tc)}</p> : null}
          {ways}
        </form>
      )}

      {showOld ? (
        <ul className="helpc__old fx-in">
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
    </div>
  );
}
