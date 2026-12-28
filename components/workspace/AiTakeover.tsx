"use client";

import "./takeover.css";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Bot, BotOff } from "lucide-react";
import { fmtDateTime, timeOnly, localDay } from "@/lib/date";
import { ApiError, isAborted, logApiError, parseServerTime } from "@/lib/http";
import { notify } from "@/lib/toast";
import { usePoll } from "@/lib/useSupportEvents";
import { getInbox, pauseAi, resumeAi } from "@/lib/services/workspaceInbox";

// The answer carries every open conversation, so it is asked for sparingly.
const READ_MS = 60_000;
type State = { paused: boolean; until: string };
const HOUR = 60 * 60_000;
const TIMER_MAX = 2 ** 31 - 1;

// Who answers the client now, the AI or a person (web guide §7), and the way
// to change it. Writing to the client pauses the AI by itself; this shows it.
// `stamp` changes with every message, so the state is read again after one.
// `person`: an urgent case, never given back to the AI.
export default function AiTakeover({ ticketId, stamp, person = false }: { ticketId: string; stamp: string | number; person?: boolean }) {
  const t = useTranslations("ws.takeover");
  const locale = useLocale();
  const [at, setAt] = useState<State | null>(null);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(0);

  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const hit = (await getInbox("crm", signal)).threads.find((x) => x.id === ticketId);
        setAt(hit ? { paused: hit.paused, until: hit.until } : null);
        setNow(Date.now());
        return !!hit;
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
  // The AI is back the moment its pause runs out, without anyone pressing.
  const end = at?.paused && at.until ? parseServerTime(at.until) : NaN;
  useEffect(() => {
    if (!Number.isFinite(end)) return;
    const id = window.setTimeout(() => void read(), Math.min(TIMER_MAX, Math.max(1000, end - Date.now() + 1000)));
    return () => window.clearTimeout(id);
  }, [end, read]);

  async function act(fn: () => Promise<void>, done: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      notify.success(done);
      await read();
    } catch (e) {
      logApiError("workspace.takeover", e);
      // Refused: either it is closed by now, or only a person may answer it.
      const open = await read();
      notify.error(t(e instanceof ApiError && e.status === 409 ? (open ? "person" : "closed") : "failed"));
    }
    setBusy(false);
  }

  if (off || !at) return null;
  const until = at.until ? (localDay(at.until) === localDay(new Date()) ? timeOnly(at.until, locale) : fmtDateTime(at.until, locale, false)) : "";
  const pause = (
    <>
      {at.paused && !(Number.isFinite(end) && end - now < HOUR - 60_000) ? null : <button type="button" disabled={busy} onClick={() => void act(() => pauseAi(ticketId, 60), t("pausedDone"))}>{t("hour")}</button>}
      {/* Paused with no end: already the person's own. */}
      {at.paused && !at.until ? null : <button type="button" disabled={busy} onClick={() => void act(() => pauseAi(ticketId, null), t("pausedDone"))}>{t("takeOver")}</button>}
    </>
  );
  return (
    <div className="ws-take" data-paused={at.paused} role="group" aria-label={t("label")}>
      <span className="ws-take__s">
        {at.paused ? <BotOff aria-hidden /> : <Bot aria-hidden />}
        <span>{at.paused ? (until ? t("pausedUntil", { time: until }) : t("paused")) : t("active")}</span>
      </span>
      <span className="ws-take__b">
        {person ? null : pause}
        {at.paused && !person ? <button type="button" disabled={busy} onClick={() => void act(() => resumeAi(ticketId), t("resumed"))}>{t("resume")}</button> : null}
      </span>
    </div>
  );
}
