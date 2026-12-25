"use client";

import "./takeover.css";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Bot, BotOff } from "lucide-react";
import { fmtDateTime, timeOnly, localDay } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { usePoll } from "@/lib/useSupportEvents";
import { getInbox, pauseAi, resumeAi } from "@/lib/services/workspaceInbox";

// The answer carries every open conversation, so it is asked for sparingly.
const READ_MS = 60_000;
type State = { paused: boolean; until: string };

// Who answers the client now, the AI or a person (web guide §7), and the way
// to change it. Writing to the client pauses the AI by itself; this shows it.
// `stamp` changes with every message, so the state is read again after one.
export default function AiTakeover({ ticketId, stamp }: { ticketId: string; stamp: string | number }) {
  const t = useTranslations("ws.takeover");
  const locale = useLocale();
  const [at, setAt] = useState<State | null>(null);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);

  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const hit = (await getInbox("crm", signal)).threads.find((x) => x.id === ticketId);
        setAt(hit ? { paused: hit.paused, until: hit.until } : null);
      } catch (e) {
        if (isAborted(e)) return;
        logApiError("workspace.inbox", e);
        // Not given this right: the bar leaves and is not asked for again.
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setOff(true);
      }
    },
    [ticketId],
  );
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    return () => ctl.abort();
  }, [read, stamp]);
  usePoll(() => void read(), READ_MS, !off);

  async function act(fn: () => Promise<void>, done: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      notify.success(done);
    } catch (e) {
      logApiError("workspace.takeover", e);
      notify.error(t(e instanceof ApiError && e.status === 409 ? "closed" : "failed"));
    }
    await read();
    setBusy(false);
  }

  if (off || !at) return null;
  const until = at.until ? (localDay(at.until) === localDay(new Date()) ? timeOnly(at.until, locale) : fmtDateTime(at.until, locale, false)) : "";
  return (
    <div className="ws-take" data-paused={at.paused} role="group" aria-label={t("label")}>
      <span className="ws-take__s">
        {at.paused ? <BotOff aria-hidden /> : <Bot aria-hidden />}
        <span>{at.paused ? (until ? t("pausedUntil", { time: until }) : t("paused")) : t("active")}</span>
      </span>
      <span className="ws-take__b">
        {at.paused ? (
          <button type="button" disabled={busy} onClick={() => void act(() => resumeAi(ticketId), t("resumed"))}>{t("resume")}</button>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={() => void act(() => pauseAi(ticketId, 60), t("pausedDone"))}>{t("hour")}</button>
            <button type="button" disabled={busy} onClick={() => void act(() => pauseAi(ticketId, null), t("pausedDone"))}>{t("takeOver")}</button>
          </>
        )}
      </span>
    </div>
  );
}
