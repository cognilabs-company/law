"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { minutesUntil, useCrmEvents } from "@/lib/crm/useCrm";
import { shortDateTime } from "@/lib/date";
import { errorText } from "@/lib/errorText";
import { isAborted, logApiError } from "@/lib/http";
import { listCrmLeads, type CrmLead } from "@/lib/services/crm";
import { leadHref } from "../crm/nav";
import { IcClock, IcPhone, IcRefresh } from "../icons";
import { IcAlert } from "./icons";
import { aiNorm, byCallback, callbackTone } from "./model";

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const PAGE_MAX = 200;

/** "3 soat kechikdi" / "2 kundan keyin" / "Hozir": how far the agreed time is. */
export function useCallbackWhen(): (iso: string, now: number | null) => string {
  const t = useTranslations("crm.glance");
  return (iso, now) => {
    const m = minutesUntil(iso, now ?? 0);
    if (m === null) return "";
    const a = Math.abs(m);
    if (a < 1) return t("nowDue");
    const span = a < 60 ? t("min", { n: a }) : a < 60 * 48 ? t("h", { n: Math.round(a / 60) }) : t("d", { n: Math.round(a / 1440) });
    return m < 0 ? t("late", { span }) : t("inSpan", { span });
  };
}

// Calls promised to clients (guide 7.1): my inquiries with an agreed next
// contact, the most overdue first. The time lives on the CRM inquiry, so a
// row opens its card, where the call is made and the next time is set.
export default function CallbackList({ query, now, syncKey }: { query: string; now: number | null; syncKey: number }) {
  const t = useTranslations("support");
  const tc = useTranslations("common");
  const tp = useTranslations("admin.ccx.panel");
  const tx = useTranslations("admin.ccx.support");
  const tg = useTranslations("crm.glance");
  const locale = useLocale();
  const when = useCallbackWhen();
  const [items, setItems] = useState<CrmLead[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const page = await listCrmLeads({ mineOnly: true, nextTo: new Date(Date.now() + YEAR_MS).toISOString(), limit: PAGE_MAX }, signal);
      setItems(page.items.filter((x) => x.nextActionAt).sort(byCallback));
      setError(null);
    } catch (e) {
      if (isAborted(e)) return;
      logApiError("support.callbacks", e);
      setError(e);
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    return () => ctl.abort();
  }, [load, syncKey]);
  useCrmEvents(() => void load());

  const needle = aiNorm(query);
  const shown = (items ?? []).filter((x) => !needle || aiNorm([x.customer?.name, x.title, x.problem, x.workId].join(" ")).includes(needle));

  return (
    <aside className="opx-sx-col opx-sx-list" aria-label={t("tabs.callback")}>
      <div className="opx-sx-list__bar">
        <span className="opx-sx-list__n opx-num">{shown.length ? tx("callback.count", { n: shown.length }) : ""}</span>
      </div>
      <div className="opx-sx-items">
        {!items && !error ? (
          <div className="opx-sx-ghosts" aria-busy="true" aria-label={tp("loading")}>
            <i className="opx-shim" />
            <i className="opx-shim" />
            <i className="opx-shim" />
          </div>
        ) : !items ? (
          <div className="opx-sx-empty" role="alert">
            <IcAlert size={26} />
            <p>{errorText(error, tc) || tc("serverError")}</p>
            <button type="button" className="opx-pbtn" onClick={() => void load()}>
              <IcRefresh size={16} />
              {tc("retry")}
            </button>
          </div>
        ) : !shown.length ? (
          <div className="opx-sx-empty">
            <IcPhone size={28} />
            <p>{needle ? t("chats.noMatch") : tx("callback.empty")}</p>
            {needle ? null : <small>{tx("callback.emptyHint")}</small>}
          </div>
        ) : (
          <ul className="opx-sx-ul">
            {shown.map((x, i) => (
              <li key={x.id} className="opx-sx-item" data-tone={callbackTone(minutesUntil(x.nextActionAt, now ?? 0))} style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }} data-ai-private>
                <Link href={leadHref(x.id)} className="opx-sx-item__main">
                  <span className="opx-sx-item__top">
                    <b className="opx-sx-item__title">{x.customer?.name || tg("noName")}</b>
                  </span>
                  <span className="opx-sx-item__line">
                    <span>{x.title || x.problem || t("untitled")}</span>
                  </span>
                  <span className="opx-sx-item__meta">
                    <span className="opx-sx-item__wait">
                      <IcClock size={14} />
                      <span className="opx-num">{when(x.nextActionAt, now)}</span>
                    </span>
                    <time className="opx-num" dateTime={x.nextActionAt}>
                      {shortDateTime(x.nextActionAt, locale)}
                    </time>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
