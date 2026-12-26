"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { usePoll } from "@/lib/useSupportEvents";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { getSosDesk, isDeskEvent, type DeskQueue } from "@/lib/services/workspaceSosDesk";

const READ_MS = 15_000;

// The SOS queue, read again on every event about it, after a lost connection
// and every 15 seconds: a call for help must not depend on one message.
export function useSosDesk(on: boolean) {
  const [queue, setQueue] = useState<DeskQueue | null>(null);
  const [failed, setFailed] = useState<"" | "load" | "denied">("");
  const seq = useRef(0);
  const read = useCallback(async (signal?: AbortSignal) => {
    const my = ++seq.current;
    try {
      const q = await getSosDesk(signal);
      if (my !== seq.current) return;
      setQueue(q);
      setFailed("");
    } catch (e) {
      if (isAborted(e) || my !== seq.current) return;
      logApiError("sos.desk", e);
      const denied = e instanceof ApiError && (e.status === 401 || e.status === 403);
      if (denied) setQueue(null);
      setFailed(denied ? "denied" : "load");
    }
  }, []);
  usePoll(() => void read(), READ_MS, on && failed !== "denied");
  useEffect(() => {
    if (!on) return;
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    const offResync = onUserSocketResync(() => void read());
    const offEvents = subscribeUserEvents((ev) => {
      if (isDeskEvent(ev)) void read();
    });
    return () => {
      ctl.abort();
      offResync();
      offEvents();
    };
  }, [on, read]);
  return { queue, failed, read };
}
