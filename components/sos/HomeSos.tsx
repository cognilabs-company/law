"use client";

import "./wsos.css";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, ChevronRight, FileText, Gavel, Headset, Phone, RotateCcw, Siren } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useHotline } from "@/lib/contact";
import { isAborted, logApiError } from "@/lib/http";
import { isLiveCase, isSosEvent, listMySos, type SosRecord } from "@/lib/services/clientSos";
import { getRoleNavState, isPathHidden, subscribeRoleNav } from "@/lib/roleNav";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { usePoll } from "@/lib/useSupportEvents";
import { caseHref } from "./ClientCaseCards";
import { caseHead } from "./format";

const ICON = { call: Headset, document: FileText, attendance: Gavel } as const;
const SOS = "/portal/client/sos";
const SHOWN = 2;

// The dashboard's SOS block (2026-12-21 web guide §2): the client's open
// cases with their state in words, each opening its own page. With none open
// it is one line: how to ask for help and the hotline.
export default function HomeSos() {
  const { hotline, hotlineTel } = useHotline();
  const t = useTranslations("wsos");
  useSyncExternalStore(subscribeRoleNav, getRoleNavState, getRoleNavState);
  const [items, setItems] = useState<SosRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await listMySos(signal);
      setItems(list);
      setFailed(false);
    } catch (e) {
      if (isAborted(e)) return;
      logApiError("home.sos", e);
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    let soon = 0;
    const again = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void load(ctl.signal), 300);
    };
    const off = subscribeUserEvents((ev) => isSosEvent(ev) && again());
    const offSync = onUserSocketResync(again);
    return () => {
      ctl.abort();
      window.clearTimeout(soon);
      off();
      offSync();
    };
  }, [load]);
  const live = (items ?? []).filter(isLiveCase).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  usePoll(() => void load(), 30_000, live.length > 0);

  if (isPathHidden(SOS)) return null;
  if (!live.length) {
    // A failed read never passes for "no open case".
    const unknown = failed && !items;
    return (
      <section className="lx-card wsx-home" aria-labelledby="wsx-home-h" data-ai-id="home.sos">
        <span className="wsx-home__ic" aria-hidden><Siren /></span>
        <div className="wsx-home__m">
          <h2 id="wsx-home-h" className="cx-h3">{t("home.title")}</h2>
          {unknown ? <p role="alert">{t("home.failed")}</p> : <p>{t("home.lead")}</p>}
        </div>
        <div className="wsx-home__acts">
          {unknown ? (
            <button type="button" className="btn btn--line btn--sm" onClick={() => void load()}><RotateCcw aria-hidden />{t("common.retry")}</button>
          ) : null}
          <a className="btn btn--line btn--sm" href={hotlineTel} aria-label={`${t("common.callOperator")} · ${hotline}`} data-ai-id="home.sos.call"><Phone aria-hidden />{hotline}</a>
          <Link className="btn btn--pri btn--sm" href={SOS} data-ai-id="home.sos.open">{t("home.open")}</Link>
        </div>
      </section>
    );
  }
  return (
    <section className="lx-card cx-works" aria-labelledby="wsx-home-h" data-ai-id="home.sos">
      <div className="cx-works__h">
        <h2 id="wsx-home-h" className="cx-h3">
          {t("home.active")} <span className="cx-count">{live.length}</span>
        </h2>
        <Link href={SOS} className="cx-link">{t("home.all")}<ArrowRight aria-hidden /></Link>
      </div>
      <ul className="wsx-hist">
        {live.slice(0, SHOWN).map((r) => {
          const Ic = ICON[r.kind];
          const head = caseHead(t, r);
          return (
            <li key={r.id}>
              <Link className="wsx-histrow" href={caseHref(r.id)} data-case={r.id} data-status={r.status}>
                <span className="wsx-case__ic" aria-hidden><Ic /></span>
                <span className="wsx-case__m">
                  <span className="wsx-case__top">
                    <b className="wsx-case__t">{head.title}</b>
                    <span className={`wsx-pill wsx-pill--${head.tone}`}>{head.status}</span>
                  </span>
                  {head.note ? <span className="wsx-case__s">{head.note}</span> : null}
                </span>
                <ChevronRight className="wsx-histrow__go" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
