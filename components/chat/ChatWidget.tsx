"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { getClientId } from "@/lib/client";
import { dateOnly } from "@/lib/date";
import { aiQuotaOf, guestLimitOf } from "@/lib/http";
import {
  createChat,
  postMessage,
  isLimitError,
  type Source,
  type Contract,
} from "@/lib/api";
import ContractCard from "../ContractCard";
import AgentAnswer from "./AgentAnswer";
import AgentThinking from "./AgentThinking";
import ScrollCue from "@/components/ui/ScrollCue";
import { IconSend, IconStar, IconClose, IconArrowRight } from "../icons";

type Msg = {
  role: "a" | "u";
  content: string;
  meta?: string;
  failed?: boolean; // the server gave no answer: a notice with a retry, never a made-up reply
  sources?: Source[];
  contracts?: Contract[];
  limit?: boolean;
  upgrade?: boolean; // signed-in user's AI quota is spent → subscription CTA
  guestLast?: boolean; // this answer used a guest's last free question
};

export default function ChatWidget({
  variant,
  onClose,
}: {
  variant: "phone" | "dock";
  onClose?: () => void;
}) {
  const t = useTranslations("chat");
  const tc = useTranslations("common");
  const tg = useTranslations("common.planGate");
  const locale = useLocale();
  const tp = useTranslations("chatPage");
  const { session } = useAuth();
  const cid = session?.id || getClientId();

  const quick = t.raw("quick") as string[];
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "a", content: t("greeting"), meta: t("greetingNote") },
  ]);
  const [typing, setTyping] = useState(false);
  const [value, setValue] = useState("");
  const chatId = useRef<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, typing]);

  // The unanswered question and its notice give way to the same question.
  function askAgain(i: number) {
    const q = msgs[i - 1]?.content;
    if (!q) return;
    setMsgs((m) => m.slice(0, i - 1));
    void ask(q);
  }

  async function ask(raw: string) {
    const content = (raw || "").trim();
    if (typing || !content) return;
    setValue("");
    setMsgs((m) => [...m, { role: "u", content }]);
    setTyping(true);
    try {
      let id = chatId.current;
      if (!id) {
        const chat = await createChat(cid, content.slice(0, 48));
        id = chat.id;
        chatId.current = id;
      }
      const { assistant, contracts, limitStatus } = await postMessage(cid, id, content);
      setTyping(false);
      // A guest's answer arrives first, in full, exactly like anyone else's —
      // the registration card only ever appears under a real answer, never
      // instead of one. registerOffer is the backend's own call, not a local
      // guess: it already knows the guest's real daily/total counters.
      const guestLast = !session && !!limitStatus?.registerOffer;
      setMsgs((m) => [
        ...m,
        {
          role: "a",
          content: assistant.content,
          sources: assistant.sources,
          contracts,
          guestLast,
        },
      ]);
    } catch (e) {
      setTyping(false);
      const quota = session ? aiQuotaOf(e) : null;
      const guestLimit = !session ? guestLimitOf(e) : null;
      if (quota) {
        const text = quota.monthlyLimit
          ? t("aiQuotaReached", { used: quota.used, limit: quota.monthlyLimit })
          : t("aiQuotaReachedShort");
        const renews = quota.resetsAt ? ` ${tg("renews", { date: dateOnly(quota.resetsAt, locale) })}.` : "";
        setMsgs((m) => [...m, { role: "a", content: text + renews, upgrade: true }]);
      } else if (guestLimit) {
        // guest_daily_limit_exceeded (usable again in 24h) and
        // guest_total_limit_exceeded (spent until registering) are a closed
        // set, so the copy is chosen here: the backend's own message is
        // Uzbek-only and would reach ru/en guests untranslated.
        setMsgs((m) => [
          ...m,
          {
            role: "a",
            content: t(guestLimit.code === "guest_daily_limit_exceeded" ? "guestDailyLimit" : "guestTotalLimit"),
            limit: true,
          },
        ]);
      } else if (isLimitError(e) && !session) {
        setMsgs((m) => [...m, { role: "a", content: t("limitReached"), limit: true }]);
      } else {
        setMsgs((m) => [...m, { role: "a", content: tp("offline"), failed: true }]);
      }
    }
  }

  return (
    <>
      {variant === "phone" ? (
        <div className="phone__hd">
          <b>{t("title")}</b>
          <p>{t("online")}</p>
        </div>
      ) : (
        <div className="dock__h">
          <span className="dock__av">
            <IconStar />
          </span>
          <span className="dock__t">
            <b>{t("title")}</b>
            <span>
              <i />
              {t("online")}
            </span>
          </span>
          <Link
            href="/chat"
            className="dock__x"
            aria-label={t("openFull")}
            onClick={onClose}
            style={{ marginLeft: "auto" }}
          >
            <IconArrowRight style={{ width: 15, height: 15 }} />
          </Link>
          <button
            className="dock__x"
            type="button"
            aria-label={t("closeLabel")}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>
      )}

      <div className="chat" ref={bodyRef}>
        {msgs.map((m, i) => (
          <div key={i} className={`msg msg--${m.role}${m.role === "a" ? " msg--md" : ""}`}>
            {m.role === "u" ? (
              m.content
            ) : m.failed ? (
              <div role="status">{m.content}</div>
            ) : (
              <AgentAnswer
                compact
                content={m.content}
                sources={m.sources}
                interactive={i === msgs.length - 1 && !typing}
                onAsk={ask}
                onRetry={() => {
                  const q = [...msgs.slice(0, i)].reverse().find((x) => x.role === "u")?.content;
                  if (q) ask(q);
                }}
                documentHref={session?.role === "client" ? "/portal/client/services/documents" : "/services"}
              />
            )}
            {m.meta ? <small>{m.meta}</small> : null}
            {m.contracts && m.contracts.length ? (
              <div className="amsg__files">
                {m.contracts.map((c, j) => (
                  <ContractCard key={j} c={c} />
                ))}
              </div>
            ) : null}
            {m.failed && i === msgs.length - 1 ? (
              <button className="cact" type="button" onClick={() => askAgain(i)}>
                {tc("retry")}
              </button>
            ) : null}
            {m.limit ? (
              // A first-time guest has no account yet — /login sent them
              // somewhere they can't use; register is the actual next step.
              <Link href="/register" className="cact" onClick={onClose}>
                {t("limitLogin")}
              </Link>
            ) : null}
            {m.guestLast ? (
              <div className="aichat__lastfree">
                <b>{t("guestLastTitle")}</b>
                <span>{t("guestLastText")}</span>
                <Link href="/register" className="cact" onClick={onClose}>
                  {t("limitLogin")}
                </Link>
              </div>
            ) : null}
            {m.upgrade && session ? (
              <Link href={`/portal/${session.role}/subscription`} className="cact" onClick={onClose}>
                {t("upgradePlan")}
              </Link>
            ) : null}
          </div>
        ))}
        {typing ? <AgentThinking compact /> : null}
      </div>

      <ScrollCue arrows className="qr">
        {quick.map((q, i) => (
          <button key={i} type="button" onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </ScrollCue>

      <div className="cbar">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              ask(value);
            }
          }}
          placeholder={t("inputPlaceholder")}
          aria-label={t("inputPlaceholder")}
        />
        <button
          type="button"
          onClick={() => ask(value)}
          disabled={typing}
          aria-label={t("title")}
        >
          <IconSend />
        </button>
      </div>
    </>
  );
}
