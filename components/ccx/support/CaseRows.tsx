"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { minutesUntil } from "@/lib/crm/useCrm";
import { shortDateTime } from "@/lib/date";
import { ApiError, isAborted, logApiError } from "@/lib/http";
import { getCrmLead, type CrmLead } from "@/lib/services/crm";
import { consentPending, consentWithdrawable, getTicketConsent, type Consent } from "@/lib/services/workspaceSos";
import { useCan } from "@/lib/useCan";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { leadHref } from "../crm/nav";
import { useCallbackWhen } from "./CallbackList";
import { callbackTone, consentWord } from "./model";

type RowOf = (label: string, children: ReactNode) => ReactNode;
const CONSENT_EVENTS = /^assist\.(consent|decision)/;
const POLL_MS = 10_000;

/** What the client allowed the operator to do for them in this conversation. */
export function ConsentRow({ ticketId, row }: { ticketId: string; row: RowOf }) {
  const t = useTranslations("support.assist.consent");
  const tx = useTranslations("admin.ccx.support.consent");
  const tc = useTranslations("common");
  const [consent, setConsent] = useState<Consent | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [now, setNow] = useState(() => Date.now());

  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setConsent(await getTicketConsent(ticketId, signal));
        setState("ready");
      } catch (e) {
        if (isAborted(e)) return;
        logApiError("support.consent", e);
        setState("error");
      }
      setNow(Date.now());
    },
    [ticketId],
  );
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    const off = subscribeUserEvents((ev) => {
      const n = (ev.notification && typeof ev.notification === "object" ? ev.notification : {}) as { category?: string; data?: { event?: string } };
      if ([ev.event, n.category, n.data?.event].some((x) => CONSENT_EVENTS.test(String(x ?? "")))) void read();
    });
    const offSync = onUserSocketResync(() => void read());
    return () => {
      ctl.abort();
      off();
      offSync();
    };
  }, [read]);
  // A request or a grant runs out by itself.
  const live = !!consent && (consentPending(consent, now) || consentWithdrawable(consent, now));
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => void read(), POLL_MS);
    return () => window.clearInterval(id);
  }, [live, read]);

  if (state === "loading") return null;
  if (state === "error")
    return row(
      t("title"),
      <button type="button" className="opx-pbtn" onClick={() => void read()}>
        {tc("retry")}
      </button>,
    );
  const word = consentWord(consent, now);
  const tone = word === "once" || word === "session" ? "ok" : word === "waiting" ? "warn" : "mute";
  return row(
    t("title"),
    <>
      <span className="opx-pill opx-sx-pill" data-tone={tone} data-consent={word}>
        {tx(word)}
      </span>
      {consent && word !== "none" && word !== "session" && t.has(`action.${consent.action}`) ? <small>{t(`action.${consent.action}`)}</small> : null}
    </>,
  );
}

/** The next thing agreed with this client: kept on the CRM inquiry the ticket opened. */
export function NextTaskRow({ leadId, now, row }: { leadId: string; now: number | null; row: RowOf }) {
  const t = useTranslations("admin.ccx.support.next");
  const tc = useTranslations("common");
  const locale = useLocale();
  const when = useCallbackWhen();
  const allowed = useCan()("crm.leads.view");
  const [lead, setLead] = useState<CrmLead | null>(null);
  const [failed, setFailed] = useState(false);
  const [closed, setClosed] = useState(false);
  const on = Boolean(leadId) && allowed;

  const read = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setLead(await getCrmLead(leadId, signal));
        setFailed(false);
      } catch (e) {
        if (isAborted(e)) return;
        logApiError("support.nextTask", e);
        // Another operator's inquiry is not shown to this one (404).
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setClosed(true);
        else setFailed(true);
      }
    },
    [leadId],
  );
  useEffect(() => {
    if (!on) return;
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    return () => ctl.abort();
  }, [on, read]);

  if (!allowed || closed) return null;
  if (!leadId) return row(t("title"), <span>{t("none")}</span>);
  if (failed)
    return row(
      t("title"),
      <button type="button" className="opx-pbtn" onClick={() => void read()}>
        {tc("retry")}
      </button>,
    );
  if (!lead) return null;
  const at = lead.nextActionAt;
  return row(
    t("title"),
    <>
      {at ? (
        <>
          <span className="opx-pill opx-sx-pill opx-num" data-tone={callbackTone(minutesUntil(at, now ?? 0))}>
            {when(at, now) || shortDateTime(at, locale)}
          </span>
          <small className="opx-num">{shortDateTime(at, locale)}</small>
        </>
      ) : (
        <span>{t("none")}</span>
      )}
      <Link href={leadHref(lead.id)} className="opx-sx-facts__link">
        {at ? t("open") : t("set")}
      </Link>
    </>,
  );
}
