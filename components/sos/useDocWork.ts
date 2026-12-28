"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { logApiError } from "@/lib/http";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { isSosEvent } from "@/lib/services/clientSos";
import { getDocWorkspace, workDelay, type DocWorkspace } from "@/lib/services/sosDocWork";
import { faultOf, type Fault } from "@/lib/services/workspaceSos";

// One document's window, kept fresh while it is on screen: every 4 s while
// the assistant writes or Word is being saved, every 20 s otherwise, slower
// after each failure in a row, and not at all behind another tab. Coming back
// to the tab or an SOS event reads it at once.
export function useDocWork(key: string, on: boolean): { ws: DocWorkspace | null; fault: Fault | ""; read: () => Promise<DocWorkspace | null> } {
  const [ws, setWs] = useState<DocWorkspace | null>(null);
  const [fault, setFault] = useState<Fault | "">("");
  const fails = useRef(0);
  const fresh = useRef(false);
  const read = useCallback(async () => {
    try {
      const w = await getDocWorkspace(key);
      fails.current = 0;
      // An answer that was asked for before the last save is out of date.
      setWs((cur) => (cur && w.item.revision < cur.item.revision ? cur : w));
      setFault("");
      return w;
    } catch (e) {
      fails.current += 1;
      logApiError("sos.workspace", e);
      setFault(faultOf(e));
      return null;
    }
  }, [key]);
  // Something began to be awaited (Word was closed): the pace changes now,
  // not at the end of the long wait already under way.
  const waiting = !!ws && (ws.agent === "writing" || !!ws.editorSession);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    let dead = false;
    const run = async () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      const w = await read();
      if (dead) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), !w ? workDelay(fails.current) : w.agent === "writing" || w.editorSession ? workDelay(0) : 20_000);
    };
    timer = window.setTimeout(() => void run(), fresh.current ? workDelay(0) : 0);
    fresh.current = true;
    const now = () => void run();
    document.addEventListener("visibilitychange", now);
    const off = subscribeUserEvents((ev) => isSosEvent(ev) && now());
    const offSync = onUserSocketResync(now);
    return () => {
      dead = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", now);
      off();
      offSync();
    };
  }, [on, read, waiting]);
  return { ws, fault, read };
}
