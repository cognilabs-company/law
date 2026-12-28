"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import type { BackendOrder } from "@/lib/services/backend";
import { IconAlert, IconArrowRight, IconClose, IconHourglass, IconInbox, IconPhone, IconRefresh, IconUser } from "@/components/icons";
import { CaseName } from "./bits";
import { errKey, lostAccess, root, type ErrKey } from "./model";
import { ALERT_EVENT, callLive, callRinging, isInterviewState, needsMe, rankInbox, type InboxItem } from "./interview";

// The professional's interview inbox (guide 2026-12-21): a badge next to the
// Agent heading and a compact drawer (a full-screen sheet on narrow screens).
// Waiting decisions first, then ringing calls, then live conversations.
// Closing the drawer is never a decision; opening a row only selects the
// order after it is found among the professional's own orders.
const INBOX_MS = 45_000;
export function useInbox() {
  const [state, setState] = useState<{ items?: InboxItem[]; error?: ErrKey }>({});
  const [count, tick] = useState(0);
  const reload = useCallback(() => tick((n) => n + 1), []);
  useEffect(() => {
    const ctrl = new AbortController();
    http<{ items?: InboxItem[] }>(`${root}/interviews`, { signal: ctrl.signal })
      .then((d) => !ctrl.signal.aborted && setState({ items: rankInbox(Array.isArray(d?.items) ? d.items : []) }))
      .catch((e) => !ctrl.signal.aborted && setState((s) => ({ items: lostAccess(e) ? undefined : s.items, error: errKey(e) })));
    return () => ctrl.abort();
  }, [count]);
  useEffect(() => {
    const kick = () => document.visibilityState === "visible" && reload();
    // The server announces a waiting review to the mobile app only: an open
    // page looks for itself.
    const timer = setInterval(kick, INBOX_MS);
    window.addEventListener(ALERT_EVENT, reload);
    window.addEventListener("focus", kick);
    window.addEventListener("online", kick);
    return () => {
      clearInterval(timer);
      window.removeEventListener(ALERT_EVENT, reload);
      window.removeEventListener("focus", kick);
      window.removeEventListener("online", kick);
    };
  }, [reload]);
  return { ...state, reload };
}

export function orderLabel(o: BackendOrder | undefined, fallback: string) {
  if (!o) return fallback;
  return `${o.serviceName || o.title || fallback} · ${o.workId || o.id.slice(0, 8)}`;
}

export function InboxDrawer({ inbox, orders, onOpen }: { inbox: ReturnType<typeof useInbox>; orders?: BackendOrder[]; onOpen: (order: string, tab: "case" | "approvals") => void }) {
  const t = useTranslations("thAgent.inbox");
  const ti = useTranslations("thAgent.interview");
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const items = inbox.items ?? [];
  const waiting = items.filter((i) => needsMe(i)).length;

  const close = useCallback(() => {
    setOpen(false);
    setMissing("");
    trigger.current?.focus();
  }, []);

  // Focus moves into the sheet, Tab stays inside, Escape closes.
  useEffect(() => {
    if (!open) return;
    sheet.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !sheet.current) return;
      const f = Array.from(sheet.current.querySelectorAll<HTMLElement>("button:not(:disabled),a[href]"));
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = before;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  function pick(i: InboxItem) {
    // Only an order assigned to this professional (present in their list).
    if (!orders?.some((o) => o.id === i.order_id)) {
      setMissing(i.order_id);
      return;
    }
    setOpen(false);
    onOpen(i.order_id, i.state === "review" ? "approvals" : "case");
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="btn btn--line btn--sm tha-inbox-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          inbox.reload();
        }}
      >
        <IconInbox aria-hidden="true" />
        <span className="tha-inbox-btn__t">{t("open")}</span>
        {waiting ? <span className="tha-badge" aria-label={t("badge", { n: waiting })}>{waiting}</span> : null}
      </button>
      {open ? (
        <div className="tha-sheet-wrap">
          <div className="tha-sheet-scrim" aria-hidden="true" onClick={close} />
          <div ref={sheet} className="tha-sheet" role="dialog" aria-modal="true" aria-labelledby="tha-inbox-h">
            <div className="tha-sheet__h">
              <span className="lxs-h__ic"><IconInbox aria-hidden="true" /></span>
              <div className="tha-sheet__t">
                <h2 id="tha-inbox-h">{t("title")}</h2>
                <small>{waiting ? t("waiting", { n: waiting }) : t("lead")}</small>
              </div>
              <button type="button" className="tha-ico" onClick={inbox.reload} aria-label={t("refresh")} title={t("refresh")}><IconRefresh /></button>
              <button type="button" className="tha-ico" onClick={close} aria-label={t("close")} title={t("close")} data-autofocus><IconClose /></button>
            </div>
            {inbox.error ? <p className="tha-warn" role="alert">{t("failed")}</p> : null}
            {!inbox.items && !inbox.error ? <p className="tha-mute" role="status">{t("loading")}</p> : null}
            {inbox.items && !items.length ? <p className="tha-mute tha-sheet__empty">{t("empty")}</p> : null}
            <ul className="tha-inbox">
              {items.map((i) => {
                const o = orders?.find((x) => x.id === i.order_id);
                const ringing = callRinging(i.app_call) || callLive(i.app_call);
                const state = isInterviewState(i.state) ? t(`state.${i.state}`) : t("state.unknown");
                return (
                  <li key={i.order_id}>
                    <button type="button" className={`tha-inbox__i${needsMe(i) ? " is-hot" : ""}`} onClick={() => pick(i)}>
                      <span className="tha-inbox__ic" aria-hidden="true">
                        {i.state === "review" || i.state === "requested" ? <IconAlert /> : ringing ? <IconPhone /> : i.state === "human" ? <IconUser /> : <IconHourglass />}
                      </span>
                      <span className="tha-inbox__t">
                        <b><CaseName text={orderLabel(o, t(orders ? "orderUnknown" : "order"))} /></b>
                        <small>
                          {state}
                          {i.kind && ti.has(`kind.${i.kind}`) ? ` · ${ti(`kind.${i.kind}`)}` : ""}
                          {ringing && i.app_call && ti.has(`call.${i.app_call.state}`) ? ` · ${ti(`call.${i.app_call.state}`)}` : ""}
                        </small>
                      </span>
                      <IconArrowRight aria-hidden="true" />
                    </button>
                    {missing === i.order_id ? <p className="tha-warn tha-inbox__no" role="alert">{t(orders ? "notYours" : "ordersWait")}</p> : null}
                  </li>
                );
              })}
            </ul>
            <p className="tha-mute tha-sheet__foot">{t("note")}</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
