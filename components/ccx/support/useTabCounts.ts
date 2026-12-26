"use client";

import { useEffect, useRef, useState } from "react";
import { listSupportQueue, type SupportTicket } from "@/lib/services/support";
import { listCrmLeads } from "@/lib/services/crm";
import type { Page } from "@/lib/usePaged";
import { loadAwaiting } from "./awaiting";
import type { Tab } from "./model";

export type TabCounts = Record<Tab, number | null>;

const NONE: TabCounts = { new: null, mine: null, reply: null, callback: null, transferred: null, closed: null };
const SETTLE_MS = 1200;
// Counting the unanswered reads the conversations themselves, so it is asked
// for at most once a minute however often the queue moves.
const REPLY_MS = 60_000;

const totalOf = (p: Promise<Page<SupportTicket>>) =>
  p.then(
    (r) => r.total,
    () => -1,
  );

export function useTabCounts(enabled: boolean, key: number, callbacks: boolean, team = false): TabCounts {
  const [counts, setCounts] = useState<TabCounts>(NONE);
  const replyAt = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const c = new AbortController();
    const id = window.setTimeout(
      () => {
        void Promise.all([
          totalOf(listSupportQueue({ status: "waiting_operator", offset: 0, limit: 1 }, c.signal)),
          totalOf(listSupportQueue({ status: "reopened", offset: 0, limit: 1 }, c.signal)),
          totalOf(listSupportQueue({ status: "active", assignedToMe: true, offset: 0, limit: 1 }, c.signal)),
          totalOf(listSupportQueue({ status: "transferred", offset: 0, limit: 1 }, c.signal)),
          // The callbacks whose time has come.
          callbacks ? listCrmLeads({ mineOnly: true, nextTo: new Date().toISOString(), limit: 1 }, c.signal).then((r) => r.total, () => -1) : -1,
        ]).then(([waiting, reopened, mine, transferred, due]) => {
          if (c.signal.aborted) return;
          setCounts((cur) => ({
            new: waiting < 0 ? null : waiting + Math.max(0, reopened),
            mine: mine < 0 ? null : mine,
            reply: cur.reply,
            callback: due < 0 ? null : due,
            transferred: transferred < 0 ? null : transferred,
            closed: null,
          }));
        });
        if (Date.now() - replyAt.current < REPLY_MS) return;
        loadAwaiting(c.signal, team).then(
          (list) => {
            if (c.signal.aborted) return;
            replyAt.current = Date.now();
            setCounts((cur) => ({ ...cur, reply: list.length }));
          },
          () => undefined,
        );
      },
      key ? SETTLE_MS : 0,
    );
    return () => {
      window.clearTimeout(id);
      c.abort();
    };
  }, [enabled, key, callbacks, team]);

  return counts;
}
