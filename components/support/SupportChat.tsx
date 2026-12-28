"use client";

import "./help.css";
import "./helpCentre.css";
import "@/components/ui/fresh.css";
import AiTakeover from "@/components/workspace/AiTakeover";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import AiLabel from "@/components/ui/AiLabel";
import { Link, useRouter } from "@/i18n/navigation";
import {
  assistInfoOf,
  byMessageTime,
  isClosedStatus,
  isVisibleMessage,
  isWaitingTicket,
  loadLatestMessages,
  loadNewMessages,
  loadOlderMessages,
  reopenSupportTicket,
  needsPerson,
  sendOperatorReply,
  sendSupportMessage,
  supportCallHref,
  ticketTitle,
  timeOf,
  type MessageCursor,
  type SupportAssistInfo,
  type SupportAssistKind,
  type SupportAssistPay,
  type SupportCall,
  type SupportEvent,
  type SupportMessage,
  type SupportTicket,
} from "@/lib/services/support";
import { ApiError, asDict, asStr, contactBlockedOf, isAborted, isForbidden, parseServerTime } from "@/lib/http";
import { errorText } from "@/lib/errorText";
import { toast } from "@/lib/toast";
import { fmtUzs } from "@/lib/money";
import { subscribeUserEvents } from "@/lib/userSocket";
import { CALLROOM_EVENT, openCallRoom } from "@/lib/callEvents";
import { docRealtimeOf, getCall } from "@/lib/services/backend";
import { primeCallAudio, stopAllCallTones } from "@/lib/callSounds";
import { usePoll, useSupportEvents } from "@/lib/useSupportEvents";
import { dateOnly, dateTimeFull, timeOnly } from "@/lib/date";
import { initials } from "@/lib/lawyers";
import { profileTabHref } from "@/lib/profileTabs";
import { aiId } from "@/lib/ai/ids";
import { useAiField } from "@/lib/ai/registry";
import ContactBlockedNote from "@/components/ContactBlockedNote";
import {
  IconAlert,
  IconArrowRight,
  IconBolt,
  IconBriefcase,
  IconCard,
  IconChatDots,
  IconCheckDouble,
  IconChevronLeft,
  IconClose,
  IconFileText,
  IconHeadset,
  IconHourglass,
  IconLock,
  IconMonitor,
  IconPaperclip,
  IconPhone,
  IconPlus,
  IconRefresh,
  IconSend,
  IconSparkle,
  IconUser,
  IconVideo,
} from "@/components/icons";
import { forgetSupportCall, openRaConsole, rememberSupportCall, useRaSupportCall } from "@/lib/remoteAssist/store";
import SupportFile from "./SupportFile";
import { AttachButton, FileChips, useSupportFiles } from "./SupportFiles";
import { serviceFileId } from "@/lib/services/serviceFiles";
import { SupportStatus, useMinuteNow, useSupportCall, useSupportHours, useSupportLabels, type SupportCallControl } from "./bits";

const PAGE = 50;
const GROUP_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SYNC_MS = 1500;
const CALL_OVER = new Set(["ended", "cancelled", "expired", "missed", "rejected", "failed"]);
const AI_ROLES = new Set(["ai", "assistant", "ai_instructor", "bot"]);

type AssistCard = { key: string; info: SupportAssistInfo; at: string };
type Row = { kind: "msg"; m: SupportMessage; at: number } | { kind: "card"; c: AssistCard; at: number };

const ASSIST_HREF: Partial<Record<SupportAssistKind, string>> = {
  subscription_checkout: profileTabHref("payments"),
  document_request: "/portal/client/documents",
  marketplace_purchase: "/portal/client/marketplace-orders",
  urgent_advokat: "/portal/client/urgent",
};

const ASSIST_TONE: Record<SupportAssistKind, string> = {
  subscription_preview: "info",
  subscription_checkout: "wait",
  document_request: "ok",
  marketplace_purchase: "wait",
  urgent_advokat: "ok",
};

const DOC_PAY_TONE: Partial<Record<SupportAssistPay, string>> = { pending: "wait", approved: "ok", rejected: "err" };

const assistKey = (info: SupportAssistInfo) => (info.kind === "document_request" && DOC_PAY_TONE[info.pay] ? `assistNote.document_request.${info.pay}` : `assistNote.${info.kind}`);

const assistTone = (info: SupportAssistInfo) => (info.kind === "document_request" ? DOC_PAY_TONE[info.pay] : undefined) ?? ASSIST_TONE[info.kind];

function merge(cur: SupportMessage[], next: SupportMessage[]): SupportMessage[] {
  const seen = new Map(cur.map((m) => [m.id, m]));
  for (const m of next) if (m.id && isVisibleMessage(m)) seen.set(m.id, m);
  return [...seen.values()].sort(byMessageTime);
}

function near(a: string, b: string): boolean {
  const x = parseServerTime(a);
  const y = parseServerTime(b);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(y - x) <= GROUP_MS;
}

const isMissing = (e: unknown) => isForbidden(e) || (e instanceof ApiError && e.status === 404);

function AssistIcon({ kind }: { kind: SupportAssistKind }) {
  if (kind === "subscription_checkout") return <IconCard />;
  if (kind === "document_request") return <IconFileText />;
  if (kind === "marketplace_purchase") return <IconBriefcase />;
  if (kind === "urgent_advokat") return <IconBolt />;
  return <IconSparkle />;
}

function AssistNote({ card }: { card: AssistCard }) {
  const t = useTranslations("support");
  const locale = useLocale();
  const { info } = card;
  const href = ASSIST_HREF[info.kind];
  const key = assistKey(info);
  const money = info.amount > 0 ? (info.currency && !/^uzs$/i.test(info.currency) ? `${fmtUzs(info.amount)} ${info.currency}` : t("assistNote.amount", { amount: fmtUzs(info.amount) })) : "";
  return (
    <div className={`supassist supassist--${assistTone(info)}${info.pay === "pending" ? " supassist--live" : ""}`} role="note">
      <span className="supassist__ic" aria-hidden="true">
        <AssistIcon kind={info.kind} />
      </span>
      <div className="supassist__tx">
        <span className="supassist__kick">{t("assistNote.kicker")}</span>
        <b>{t(`${key}.title`)}</b>
        {info.title ? <span className="supassist__what">{info.title}</span> : null}
        <p>{t(`${key}.text`)}</p>
        {info.workId || money ? (
          <span className="supassist__meta">
            {info.workId ? <span className="supassist__id">{t("assistNote.workId", { id: info.workId })}</span> : null}
            {money ? <span className="supassist__sum">{money}</span> : null}
          </span>
        ) : null}
        {href ? (
          <Link href={href} className="supassist__go">
            {t("assistNote.open")}
            <IconArrowRight aria-hidden="true" />
          </Link>
        ) : null}
      </div>
      {card.at ? (
        <time className="supassist__at" dateTime={card.at}>
          {timeOnly(card.at, locale)}
        </time>
      ) : null}
    </div>
  );
}

export default function SupportChat({
  ticket,
  meId,
  mode,
  canWrite,
  canCall,
  call,
  readOnlyNote,
  onTicket,
  onMessage,
  onReopen,
  onMissing,
  onNewChat,
  onBack,
  operatorButton = false,
  inbox = false,
  headExtra,
}: {
  // The client may call a person into the conversation while TH AI answers.
  operatorButton?: boolean;
  /** The operator's answers go through the CRM inbox. */
  inbox?: boolean;
  /** The client's own page adds its call chip to the head. */
  headExtra?: ReactNode;
  ticket: SupportTicket;
  meId: string;
  mode: "client" | "operator";
  canWrite: boolean;
  canCall?: boolean;
  call?: SupportCallControl;
  readOnlyNote?: string;
  onTicket?: (t: SupportTicket) => void;
  onMessage?: (m: SupportMessage) => void;
  onReopen?: (t: SupportTicket) => void;
  onMissing?: (ticketId: string) => void;
  onNewChat?: () => void;
  onBack?: () => void;
}) {
  const t = useTranslations("support");
  const tl = useTranslations("lxSupport");
  const th = useTranslations("svc.help");
  const ta = useTranslations("aiLabel");
  const tc = useTranslations("common");
  const locale = useLocale();
  const files = useSupportFiles();
  const router = useRouter();
  const labels = useSupportLabels();
  const [msgs, setMsgs] = useState<SupportMessage[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error" | "missing">("loading");
  const [hasMore, setHasMore] = useState(false);
  const [older, setOlder] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [announce, setAnnounce] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [syncReq, setSyncReq] = useState(0);
  const [ring, setRing] = useState<SupportCall | null>(null);
  const [cards, setCards] = useState<AssistCard[]>([]);
  const [reopen, setReopen] = useState<{ reason: string; busy: boolean; err: unknown } | null>(null);
  const ownCall = useSupportCall(ticket.id, ticket.workId);
  const { calling, start: startCall } = call ?? ownCall;
  const cursor = useRef<MessageCursor | null>(null);
  const onTicketRef = useRef(onTicket);
  const onMissingRef = useRef(onMissing);
  const msgsRef = useRef<SupportMessage[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const keep = useRef<number | null>(null);
  const stick = useRef(true);
  const syncLater = useRef(false);
  const known = Boolean(ticket.status);
  const closed = isClosedStatus(ticket.status);
  const ticketId = ticket.id;
  const clientUserId = ticket.clientUserId;
  const [prevClosed, setPrevClosed] = useState(closed);
  if (prevClosed !== closed) {
    setPrevClosed(closed);
    setReopen(null);
  }
  const holder = `${ticket.status}|${ticket.operatorUserId}`;
  const [prevHolder, setPrevHolder] = useState(holder);
  if (prevHolder !== holder) {
    setPrevHolder(holder);
    if (!prevHolder.startsWith("|")) setSyncReq((n) => n + 1);
  }

  useEffect(() => {
    onTicketRef.current = onTicket;
    onMissingRef.current = onMissing;
    msgsRef.current = msgs;
  });

  const roleLabel = useCallback((r: string) => (r && t.has(`roles.${r}`) ? t(`roles.${r}`) : r), [t]);

  useEffect(() => {
    const c = new AbortController();
    cursor.current = null;
    loadLatestMessages(ticketId, PAGE, c.signal)
      .then((r) => {
        if (c.signal.aborted) return;
        cursor.current = r.cursor;
        stick.current = true;
        setMsgs((cur) => merge(cur, r.items));
        setHasMore(r.cursor.hasOlder);
        setState("ready");
        if (r.ticket) onTicketRef.current?.(r.ticket);
      })
      .catch((e: unknown) => {
        if (isAborted(e) || c.signal.aborted) return;
        const gone = isMissing(e);
        setState(gone ? "missing" : "error");
        if (gone) onMissingRef.current?.(ticketId);
      });
    return () => c.abort();
  }, [ticketId, reloadKey]);

  // Handed to someone else, or no longer ours to read: nothing of it stays.
  const lose = useCallback(() => {
    cursor.current = null;
    setMsgs([]);
    setCards([]);
    setHasMore(false);
    setAnnounce("");
    setState("missing");
    onMissingRef.current?.(ticketId);
  }, [ticketId]);

  const announceFresh = useCallback(
    (items: SupportMessage[]) => {
      const have = new Set(msgsRef.current.map((m) => m.id));
      const fresh = items.filter((m) => m.id && !have.has(m.id) && m.senderUserId !== meId && m.messageType !== "system" && m.content.trim());
      const last = fresh[fresh.length - 1];
      if (last) setAnnounce(`${AI_ROLES.has(last.senderRole) ? roleLabel("ai") : last.senderName || roleLabel(last.senderRole)}: ${last.content}`);
    },
    [meId, roleLabel],
  );

  const refresh = useCallback(() => {
    const cur = cursor.current;
    if (!cur) return;
    const have = new Set(msgsRef.current.map((m) => m.id));
    loadNewMessages(ticketId, cur, clientUserId, have)
      .then((r) => {
        const now = cursor.current;
        if (!now) return;
        if (r.cursor.order === "asc") cursor.current = { ...now, loaded: Math.max(now.loaded, r.cursor.loaded) };
        if (r.items.length) {
          announceFresh(r.items);
          setMsgs((list) => merge(list, r.items));
        }
        if (r.ticket) onTicketRef.current?.(r.ticket);
      })
      .catch((e: unknown) => {
        if (isMissing(e)) lose();
      });
  }, [ticketId, clientUserId, announceFresh, lose]);

  useEffect(() => {
    if (!syncReq) return;
    const id = window.setTimeout(() => {
      if (document.visibilityState === "visible") refresh();
      else syncLater.current = true;
    }, SYNC_MS);
    return () => window.clearTimeout(id);
  }, [syncReq, refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !syncLater.current) return;
      syncLater.current = false;
      refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  const retry = () => {
    setState("loading");
    setReloadKey((n) => n + 1);
  };

  const addCard = (e: SupportEvent) => {
    const info = assistInfoOf(e.name, e.action, locale);
    if (!info) return;
    const at = e.createdAt || new Date().toISOString();
    const key = info.kind === "subscription_preview" ? info.kind : `${info.kind}:${info.workId || info.targetId || at}`;
    setCards((cur) => [...cur.filter((c) => c.key !== key), { key, info, at }]);
    const title = t(`${assistKey(info)}.title`);
    setAnnounce(title);
    if (info.kind !== "subscription_preview") toast(title, { tone: info.pay === "rejected" ? "err" : "ok" });
  };

  const payWatch = mode === "client" ? cards.filter((c) => c.info.kind === "document_request" && c.info.pay === "pending" && c.info.targetId).map((c) => c.info.targetId).join("|") : "";
  useEffect(() => {
    if (!payWatch) return;
    const ids = payWatch.split("|");
    return subscribeUserEvents((ev) => {
      const rt = docRealtimeOf(ev);
      const id = rt?.ids.find((x) => ids.includes(x));
      if (!rt || !id) return;
      const same = (c: AssistCard) => c.info.kind === "document_request" && c.info.targetId === id;
      if (rt.kind === "required") {
        const amount = rt.gate?.amount ?? 0;
        if (amount > 0) setCards((cur) => cur.map((c) => (same(c) && !c.info.amount ? { ...c, info: { ...c.info, amount, currency: rt.gate?.currency || c.info.currency } } : c)));
        return;
      }
      if (rt.kind !== "pooled" && rt.kind !== "rejected") return;
      const pay: SupportAssistPay = rt.kind === "pooled" ? "approved" : "rejected";
      setCards((cur) => cur.map((c) => (same(c) ? { ...c, info: { ...c.info, pay } } : c)));
      const title = t(`assistNote.document_request.${pay}.title`);
      setAnnounce(title);
      toast(title, { tone: pay === "approved" ? "ok" : "err" });
    });
  }, [payWatch, t]);

  const { online } = useSupportEvents((e) => {
    if (e.ticketId !== ticketId) return;
    // Only its id came: what changed is asked for.
    if (!e.ticket && !e.messages.length && e.kind !== "call" && e.kind !== "assist") refresh();
    if (e.kind === "message" || e.kind === "created") {
      const fresh = e.messages.filter(isVisibleMessage);
      if (fresh.length) {
        announceFresh(fresh);
        setMsgs((cur) => merge(cur, fresh));
        if (fresh.some((m) => m.senderUserId !== meId)) setSyncReq((n) => n + 1);
      }
    }
    if (e.ticket) onTicketRef.current?.(e.ticket);
    else if (e.kind === "closed") onTicketRef.current?.({ ...ticket, status: "closed" });
    else if (e.kind === "reopened") onTicketRef.current?.({ ...ticket, status: "reopened" });
    // Remote assistance needs the ticket's live support call.
    if (e.kind === "call" && e.call) {
      if (CALL_OVER.has(e.call.status.toLowerCase())) forgetSupportCall(ticketId, e.call.callId);
      else rememberSupportCall(ticketId, e.call.callId);
    }
    if (mode !== "client") return;
    if (e.kind === "call" && e.call && !CALL_OVER.has(e.call.status.toLowerCase())) setRing(e.call);
    if (e.kind === "assist") addCard(e);
  }, refresh);

  const live = mode === "client" || (Boolean(meId) && ticket.operatorUserId === meId);
  usePoll(refresh, online && live ? 30000 : 12000, !closed && state === "ready" && (mode === "operator" || !online));

  const ringId = ring?.callId ?? "";
  useEffect(() => {
    if (!ringId) return;
    return subscribeUserEvents((ev) => {
      if (!ev.event.startsWith("call.")) return;
      const c = asDict(ev.call);
      if (asStr(ev.call_id ?? c.id) !== ringId) return;
      const status = asStr(c.status ?? ev.status).toLowerCase();
      if (ev.event === "call.ended" || ev.event === "call.participant_joined" || CALL_OVER.has(status)) setRing(null);
    });
  }, [ringId]);

  const ringRoom = ring?.roomId ?? "";
  useEffect(() => {
    if (!ringId || !ringRoom) return;
    const timers: number[] = [];
    const recheck = () => {
      getCall(ringRoom, ringId)
        .then((c) => {
          const mine = c.participants.find((p) => p.userId === meId)?.status ?? "";
          if (CALL_OVER.has(c.status.toLowerCase()) || (mine !== "" && mine !== "invited")) setRing(null);
        })
        .catch(() => {});
    };
    const onRoom = () => {
      timers.push(window.setTimeout(recheck, 2500), window.setTimeout(recheck, 7000));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") recheck();
    };
    window.addEventListener(CALLROOM_EVENT, onRoom);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener(CALLROOM_EVENT, onRoom);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ringId, ringRoom, meId]);

  const loadOlder = async () => {
    const cur = cursor.current;
    if (older || !hasMore || !cur) return;
    setOlder(true);
    const el = box.current;
    keep.current = el ? el.scrollHeight - el.scrollTop : null;
    stick.current = false;
    try {
      const r = await loadOlderMessages(ticketId, cur, PAGE, clientUserId);
      const now = cursor.current;
      const loaded = r.cursor.order === "asc" && now ? Math.max(r.cursor.loaded, now.loaded) : r.cursor.loaded;
      cursor.current = { ...r.cursor, loaded };
      setMsgs((list) => merge(list, r.items));
      setHasMore(r.cursor.hasOlder);
    } catch {
      keep.current = null;
    } finally {
      setOlder(false);
    }
  };

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = msgs.map((m) => ({ kind: "msg", m, at: timeOf(m.createdAt) }));
    if (!cards.length) return list;
    for (const c of cards) list.push({ kind: "card", c, at: timeOf(c.at) });
    return list.sort((a, b) => a.at - b.at);
  }, [msgs, cards]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (keep.current !== null) {
      el.scrollTop = el.scrollHeight - keep.current;
      keep.current = null;
      return;
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [rows]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 40 && hasMore && !older) void loadOlder();
  };

  const send = async (operator = false) => {
    const body = operator ? text.trim() || th("operatorAsk") : text.trim() || (files.files.length ? th("fileOnly") : "");
    if (!body || sending || files.uploading || !canWrite || closed) return;
    setSending(true);
    setError(null);
    try {
      const fileIds = files.files.map((f) => f.fileId);
      const { answer, ...m } = mode === "operator" ? await sendOperatorReply(ticket, body, inbox, fileIds) : await sendSupportMessage(ticketId, body, clientUserId, { fileIds, operator, language: locale === "ru" ? "ru" : "uz" });
      const sent = { ...m, senderUserId: m.senderUserId || meId, content: m.content || body, createdAt: m.createdAt || new Date().toISOString() };
      stick.current = true;
      if (sent.id) setMsgs((cur) => merge(cur, answer ? [sent, answer] : [sent]));
      else refresh();
      if (answer?.content) setAnnounce(`${roleLabel("ai")}: ${answer.content}`);
      // Whether a person was called in is in the ticket, not in this answer.
      if (mode === "client" && (ticket.status === "ai_handling" || ticket.status === "claimed")) setSyncReq((n) => n + 1);
      setText("");
      files.clear();
      if (field.current) field.current.style.height = "";
      onMessage?.(sent);
    } catch (e) {
      setError(e);
    } finally {
      setSending(false);
    }
  };

  const joinRing = () => {
    if (!ring) return;
    stopAllCallTones();
    primeCallAudio();
    const href = supportCallHref(ring.roomId, ring.callId);
    setRing(null);
    // Stay on this page: the call opens in the app-wide host and survives
    // navigation (remote assistance opens pages for the client mid-call).
    if (!openCallRoom({ roomId: ring.roomId, callId: ring.callId, callType: ring.callType === "video" ? "video" : "audio" })) router.push(href);
  };

  const doReopen = async () => {
    if (!reopen || reopen.busy) return;
    const reason = reopen.reason;
    setReopen({ reason, busy: true, err: null });
    try {
      const next = await reopenSupportTicket(ticketId, reason);
      const status = next.status && !isClosedStatus(next.status) ? next.status : "reopened";
      const tk = next.id ? { ...next, status } : { ...ticket, status };
      setReopen(null);
      onReopen?.(tk);
      toast(t("chat.reopenedOk"), { tone: "ok" });
      window.requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    } catch (e) {
      setReopen((r) => (r ? { ...r, busy: false, err: e } : r));
    }
  };

  const clientFromMsgs = useMemo(() => msgs.find((m) => m.senderUserId && m.senderUserId === clientUserId && m.senderName)?.senderName ?? "", [msgs, clientUserId]);
  const operatorFromMsgs = useMemo(() => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.senderUserId && clientUserId && m.senderUserId !== clientUserId && m.messageType !== "system" && !AI_ROLES.has(m.senderRole) && m.senderName) return m.senderName;
    }
    return "";
  }, [msgs, clientUserId]);

  // An operator who answered before is not the one a new request waits for.
  const opName = ticket.operatorName || (ticket.operatorUserId || !(isWaitingTicket(ticket) || ticket.status === "ai_handling") ? operatorFromMsgs : "");
  const clientName = ticket.clientName || clientFromMsgs;
  const hasAi = msgs.some((m) => AI_ROLES.has(m.senderRole));
  const connecting = mode === "client" && !opName && isWaitingTicket(ticket);
  // TH AI also answers in a conversation an operator gave back to it.
  const lastAnswer = msgs.findLast((m) => m.messageType !== "system" && m.senderUserId !== clientUserId && m.senderRole !== "client");
  const aiNow = mode === "client" && ((!opName && ticket.status === "ai_handling") || (ticket.status === "claimed" && AI_ROLES.has(lastAnswer?.senderRole ?? "")));
  const who = mode === "client" ? (aiNow ? t("roles.ai") : opName || t("chat.teamName")) : clientName || t("client");
  const person = mode === "client" ? (aiNow ? "" : opName) : clientName;
  const category = labels.category(ticket.category);
  const sub = [mode === "operator" && ticket.clientLexgoId ? t("chat.lexgoId", { id: ticket.clientLexgoId }) : "", ticketTitle(ticket, t("untitled")), category, ticket.workId]
    .filter(Boolean)
    .join(" · ");
  const meta = [category, ticket.workId].filter(Boolean).join(" · ");
  const hours = useSupportHours(mode === "client" && !closed);
  // While TH AI answers there is no waiting, so no working hours either.
  const line = mode !== "client" ? sub : closed ? meta : aiNow ? "" : hours ? (hours.open ? t("chat.replyFast") : t("chat.hoursLine", { hours: hours.schedule })) : "";
  const now = useMinuteNow();
  const today = now === null ? "" : dateOnly(new Date(now).toISOString(), locale);
  const yesterday = now === null ? "" : dateOnly(new Date(now - DAY_MS).toISOString(), locale);
  const dayText = (day: string) => (day && day === today ? t("chat.today") : day && day === yesterday ? t("chat.yesterday") : day);
  const writable = canWrite && !closed && state !== "missing";
  const callable = mode === "operator" && Boolean(canCall) && known && !closed && state !== "missing";
  const raCall = useRaSupportCall(mode === "operator" ? ticketId : "");
  const canReopen = mode === "client" && Boolean(onReopen) && state !== "missing" && (!clientUserId || !meId || clientUserId === meId);
  const aiBase = mode === "client" ? "support.ticket" : "call_center.support.ticket";
  const aiOf = (...parts: string[]) => (ticketId ? aiId(aiBase, ticketId, ...parts) : undefined);
  const aiInput = aiOf("message-input");
  const fitAfterFill = useRef(false);

  useAiField(mode === "client" && aiInput ? aiInput : "", {
    get: () => text,
    set: (value) => {
      fitAfterFill.current = true;
      setText(value.slice(0, 4000));
      setError(null);
    },
    sensitive: true,
    fillable: true,
    disabled: !writable,
  });

  useLayoutEffect(() => {
    if (!fitAfterFill.current) return;
    fitAfterFill.current = false;
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  return (
    <div
      className={`supchat${mode === "client" ? " supchat--me" : ""}`}
      data-ai-target="support:chat"
      data-ai-id={mode === "client" ? "support.chat" : "call_center.support.chat"}
      data-ai-type="chat"
      data-ai-label={mode === "client" ? t("aiLabels.chat") : t("aiLabels.clientChat")}
      data-ai-entity-type="support_ticket"
      data-ai-entity-id={ticketId || undefined}
    >
      <div className="supchat__head">
        {mode === "client" && onBack ? (
          <button type="button" className="supchat__back" onClick={onBack} aria-label={t("back")} title={t("back")}>
            <IconChevronLeft />
          </button>
        ) : null}
        <span className={`supchat__av${connecting ? " supchat__av--wait" : ""}${aiNow ? " supchat__av--ai" : ""}`} aria-hidden="true">
          {person ? initials(person) : aiNow ? <IconSparkle /> : mode === "client" ? <IconHeadset /> : <IconUser />}
        </span>
        <div className="supchat__who" data-ai-private>
          {known ? (
            <>
              <b>{who}</b>
              {line ? <small className={mode === "client" && !closed ? `supchat__line${hours?.open ? " is-open" : ""}` : undefined}>{line}</small> : null}
            </>
          ) : (
            <>
              <span className="supchat__ghost" />
              <span className="supchat__ghost supchat__ghost--sm" />
            </>
          )}
        </div>
        {/* The client reads the state from who answers (the name), the waiting
            strip and the closing card; the pill would say it a second time. */}
        {mode === "client" ? (
          <div className="supchat__ways">
            {canWrite && operatorButton && aiNow ? (
              <button type="button" className="supchat__op" disabled={sending} onClick={() => void send(true)} data-ai-target="button:operator-support" data-ai-id="support.operator-handoff.button">
                <IconHeadset aria-hidden="true" />
                {th("operator")}
              </button>
            ) : null}
            {headExtra}
          </div>
        ) : (
          <SupportStatus status={ticket.status} />
        )}
        {callable ? (
          <div className="supchat__calls" role="group" aria-label={t("call.group")} data-ai-id={aiOf("call")} data-ai-type="call_button">
            <button
              type="button"
              className="supchat__call"
              onClick={() => void startCall("audio")}
              disabled={Boolean(calling)}
              title={t("call.audio")}
              aria-busy={calling === "audio" || undefined}
              data-ai-id={aiOf("call", "audio")}
              data-ai-type="call_button"
            >
              <IconPhone aria-hidden="true" />
              <span>{calling === "audio" ? t("call.starting") : t("call.audio")}</span>
            </button>
            <button
              type="button"
              className="supchat__call supchat__call--video"
              onClick={() => void startCall("video")}
              disabled={Boolean(calling)}
              title={t("call.video")}
              aria-busy={calling === "video" || undefined}
              data-ai-id={aiOf("call", "video")}
              data-ai-type="call_button"
            >
              <IconVideo aria-hidden="true" />
              <span>{calling === "video" ? t("call.starting") : t("call.video")}</span>
            </button>
            {ticket.operatorUserId && ticket.operatorUserId === meId ? (
              <button
                type="button"
                className="supchat__call supchat__call--ra"
                onClick={() => openRaConsole({ ticketId, clientName: clientName || "", workId: ticket.workId })}
                disabled={!raCall}
                title={raCall ? t("call.remoteAssistHint") : t("call.remoteAssistNeedCall")}
                data-ai-id={aiOf("remote_assist")}
                data-ai-type="call_button"
              >
                <IconMonitor aria-hidden="true" />
                <span>{t("call.remoteAssist")}</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {ring && mode === "client" ? (
        <div className="supchat__ring" role="status">
          <span className="supchat__ringic" aria-hidden="true">
            {ring.callType === "video" ? <IconVideo /> : <IconPhone />}
          </span>
          <span className="supchat__ringtx">
            <b>{t("call.incoming")}</b>
            <small>{ring.callType === "video" ? t("call.video") : t("call.audio")}</small>
          </span>
          <button type="button" className="btn btn--sm supchat__join" onClick={joinRing} data-ai-id={aiOf("call")} data-ai-type="call_button">
            {ring.callType === "video" ? <IconVideo aria-hidden="true" /> : <IconPhone aria-hidden="true" />}
            {t("call.join")}
          </button>
          <button type="button" className="supchat__ringx" onClick={() => setRing(null)} aria-label={tc("a11y.close")} title={tc("a11y.close")}>
            <IconClose />
          </button>
        </div>
      ) : null}

      {mode === "operator" && (ticket.summary || ticket.turns.length) ? (
        <details className="supturns" data-ai-private>
          <summary>{th("before")}</summary>
          {ticket.handoffReason ? <p>{th("reasonIs", { reason: th.has(`reason.${ticket.handoffReason}`) ? th(`reason.${ticket.handoffReason}`) : th("reason.other") })}</p> : null}
          {ticket.summary ? <p>{ticket.summary}</p> : null}
          {ticket.turns.length ? (
            <dl>
              {ticket.turns.map((x, i) => (
                <div key={i}>
                  <dt>{x.question}</dt>
                  <dd>{x.answer}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </details>
      ) : null}

      {connecting ? (
        <div className="supwait" role="status">
          <span className="supwait__ic" aria-hidden="true">
            <IconHourglass />
          </span>
          <span className="supwait__tx">
            <b>{t("chat.waitTitle")}</b>
            <span>{t("chat.waitText")}</span>
          </span>
        </div>
      ) : null}

      <div
        className="supchat__msgs"
        ref={box}
        onScroll={onScroll}
        role="log"
        aria-live="off"
        aria-label={t("chat.log")}
        aria-busy={state === "loading"}
        tabIndex={0}
        data-ai-id={aiOf("messages")}
        data-ai-type="list"
        data-ai-private
      >
        {hasMore ? (
          <button type="button" className="supchat__older" onClick={() => void loadOlder()} disabled={older}>
            {t("loadOlder")}
          </button>
        ) : null}
        {state === "loading" ? (
          <div className="supchat__sk">
            <span />
            <span />
            <span />
            <em className="sr-only">{t("loadingMsgs")}</em>
          </div>
        ) : null}
        {state === "error" ? (
          <div className="supchat__state">
            <IconAlert />
            <p>{tc("serverError")}</p>
            <button type="button" className="btn btn--line btn--sm" onClick={retry}>
              <IconRefresh />
              {tc("retry")}
            </button>
          </div>
        ) : null}
        {state === "missing" ? (
          <div className="supchat__state">
            <IconLock />
            <p>{t("chat.missing")}</p>
            {onBack ? (
              <button type="button" className="btn btn--line btn--sm" onClick={onBack}>
                {t("back")}
              </button>
            ) : null}
          </div>
        ) : null}
        {state === "ready" && !rows.length ? (
          mode === "client" ? (
            // the dashboard's empty state: a tinted tile, a bold line, a grey one
            <div className="cx-empty supchat__empty">
              <span className="cx-empty__ic" aria-hidden="true">
                <IconChatDots />
              </span>
              <b>{tl("emptyChat")}</b>
              {writable ? <p>{tl("emptyChatText")}</p> : null}
            </div>
          ) : (
            <p className="supchat__hint">{t("noMessages")}</p>
          )
        ) : null}
        {rows.map((row, i) => {
          const prevRow = i > 0 ? rows[i - 1] : undefined;
          const iso = row.kind === "msg" ? row.m.createdAt : row.c.at;
          const prevIso = prevRow ? (prevRow.kind === "msg" ? prevRow.m.createdAt : prevRow.c.at) : "";
          const day = iso ? dateOnly(iso, locale) : "";
          const showDay = Boolean(day) && (!prevRow || dateOnly(prevIso, locale) !== day);
          if (row.kind === "card") {
            return (
              <div key={`card-${row.c.key}`} className="supchat__row">
                {showDay ? <span className="supchat__day">{dayText(day)}</span> : null}
                <AssistNote card={row.c} />
              </div>
            );
          }
          const m = row.m;
          const prev = prevRow && prevRow.kind === "msg" ? prevRow.m : undefined;
          const mine = Boolean(meId) && m.senderUserId === meId;
          const sys = m.senderRole === "system" || m.messageType === "system";
          const ai = !mine && !sys && AI_ROLES.has(m.senderRole);
          const cont = Boolean(prev) && !showDay && !sys && prev?.senderUserId === m.senderUserId && prev?.messageType !== "system" && near(prev?.createdAt ?? "", m.createdAt);
          const role = m.senderRole && !sys ? roleLabel(m.senderRole) : "";
          return (
            <div key={m.id || `${m.createdAt}-${i}`} className="supchat__row">
              {showDay ? <span className="supchat__day">{dayText(day)}</span> : null}
              <div className={`supmsg${mine ? " supmsg--me" : ""}${sys ? " supmsg--sys" : ""}${ai ? " supmsg--ai" : ""}${cont ? " supmsg--cont" : ""}`}>
                {ai && mode === "client" ? (
                  // One AI mark per answer; the caveat is under the box.
                  <span className="supmsg__mark" data-ai-generated="" title={ta("badge")}>
                    <IconSparkle aria-hidden="true" />
                    {t("roles.ai")}
                  </span>
                ) : ai && !cont ? (
                  <span className="supmsg__who">
                    <span className="supmsg__ai">
                      <IconSparkle aria-hidden="true" />
                      {t("roles.ai")}
                    </span>
                  </span>
                ) : !mine && !sys && !cont && (m.senderName || role) ? (
                  <span className="supmsg__who">
                    {m.senderName || role}
                    {m.senderName && role ? <em>{role}</em> : null}
                  </span>
                ) : null}
                {m.content ? <p>{m.content}</p> : null}
                {ai && m.content && mode === "operator" ? <AiLabel compact /> : null}
                {m.attachments.length ? (
                  <ul className="supmsg__files" data-private={m.attachments.some((a) => serviceFileId(a.url)) || undefined}>
                    {m.attachments.map((a, k) => (
                      <li key={`${a.url}-${k}`}>
                        {serviceFileId(a.url) ? null : <IconPaperclip />}
                        {serviceFileId(a.url) ? (
                          <SupportFile fileId={serviceFileId(a.url)} kind={a.kind ?? ""} />
                        ) : a.url ? (
                          <a href={a.url} target="_blank" rel="noreferrer">
                            {a.name || a.url}
                          </a>
                        ) : (
                          a.name
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {m.createdAt ? <time dateTime={m.createdAt}>{timeOnly(m.createdAt, locale)}</time> : null}
              </div>
            </div>
          );
        })}
      </div>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>

      {closed ? (
        <div className="supchat__end">
          <span className="supchat__endic" aria-hidden="true">
            <IconCheckDouble />
          </span>
          <div className="supchat__endtx" data-ai-private>
            <b>{t("closedBanner")}</b>
            {ticket.closedAt ? <small>{t("chat.closedAt", { date: dateTimeFull(ticket.closedAt, locale) })}</small> : null}
            {ticket.resolution ? (
              <p className="supchat__res">
                <em>{t("resolution")}</em>
                {ticket.resolution}
              </p>
            ) : (
              <p>{t("chat.noResolution")}</p>
            )}
          </div>
          {!(canReopen && reopen) && (canReopen || onNewChat) ? (
            <div className="supchat__endacts">
              {canReopen ? (
                <button type="button" className="btn btn--line btn--sm" onClick={() => setReopen({ reason: "", busy: false, err: null })} data-ai-id={aiOf("reopen")}>
                  <IconRefresh />
                  {t("chat.reopen")}
                </button>
              ) : null}
              {onNewChat ? (
                <button type="button" className="btn btn--pri btn--sm" onClick={onNewChat}>
                  <IconPlus />
                  {t("chat.newChat")}
                </button>
              ) : null}
            </div>
          ) : null}
          {canReopen && reopen ? (
            <form
              className="supchat__reopen"
              data-ai-private
              onSubmit={(e) => {
                e.preventDefault();
                void doReopen();
              }}
            >
              <label className="supchat__reopenfield">
                <span>{t("chat.reopenReason")}</span>
                <textarea
                  value={reopen.reason}
                  onChange={(e) => {
                    const reason = e.target.value;
                    setReopen((r) => (r ? { ...r, reason, err: null } : r));
                  }}
                  rows={2}
                  maxLength={1000}
                  placeholder={t("chat.reopenPh")}
                  autoFocus
                />
              </label>
              {reopen.err ? (
                <p className="supchat__reopenerr" role="alert">
                  {errorText(reopen.err, tc)}
                </p>
              ) : null}
              <div className="supchat__reopenacts">
                <button type="button" className="btn btn--line btn--sm" onClick={() => setReopen(null)} disabled={reopen.busy}>
                  {t("cancel")}
                </button>
                <button type="submit" className="btn btn--pri btn--sm" disabled={reopen.busy}>
                  <IconRefresh />
                  {t("chat.reopenDo")}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      ) : state === "missing" ? null : (
        <>
          {!canWrite && known ? (
            <p className="supchat__banner">
              <IconLock />
              {readOnlyNote || t("readOnly")}
            </p>
          ) : null}
          {/* Read-only for anyone but the ticket's writer (assignee-only on
              the backend): no disabled composer left on screen. */}
          {canWrite && mode === "operator" ? <AiTakeover key={ticketId} ticketId={ticketId} stamp={`${ticket.status}${msgs.length}`} person={needsPerson(ticket)} /> : null}
          {canWrite ? (
            <form
              className="supchat__form"
              data-ai-private
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <FileChips m={files} />
              <div className="supchat__field">
                <AttachButton m={files} disabled={!writable || sending} />
                <textarea
                  ref={field}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    if (error) setError(null);
                    const el = e.currentTarget;
                    el.style.height = "auto";
                    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                    if (window.matchMedia("(pointer: coarse)").matches) return;
                    e.preventDefault();
                    void send();
                  }}
                  placeholder={t("ph")}
                  aria-label={t("ph")}
                  rows={1}
                  maxLength={4000}
                  disabled={!writable}
                  data-ai-target="support:message-input"
                  data-ai-id={aiInput}
                />
                <button type="submit" className="supchat__send" disabled={!writable || sending || files.uploading || (!text.trim() && !files.files.length)} aria-label={t("send")} title={t("send")}>
                  <IconSend />
                </button>
              </div>
              {mode === "operator" ? (
                <span className="supchat__keys" aria-hidden="true">
                  {t("chat.enterHint")}
                </span>
              ) : hasAi ? (
                <p className="supchat__ai" role="note">{ta("badge")}. {ta("text")}</p>
              ) : null}
            </form>
          ) : null}
        </>
      )}
      {error ? contactBlockedOf(error) ? <ContactBlockedNote error={error} /> : <p className="supchat__err" role="alert">{errorText(error, tc)}</p> : null}
    </div>
  );
}
