"use client";

import "./wsos.css";
import "../portal/dash/clientHome.css";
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
import { Tile } from "@/components/ui/fresh";
import { caseHead } from "./format";

const ICON = { call: Headset, document: FileText, attendance: Gavel } as const;
const SOS = "/portal/client/sos";
const SHOWN = 2;
export const CASE_TONE = { blue: "blue", warn: "amber", ok: "green", gray: "slate" } as const;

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
      <section className="hs" aria-labelledby="wsx-home-h" data-ai-id="home.sos">
        <span className="hs__ic fx-live" aria-hidden><Siren /></span>
        <div className="hs__m">
          <h2 id="wsx-home-h">{t("home.title")}</h2>
          {unknown ? <p role="alert">{t("home.failed")}</p> : <p>{t("home.lead")}</p>}
        </div>
        <div className="hs__acts">
          <a className="hs__b hs__b--call" href={hotlineTel} aria-label={`${t("common.callOperator")} · ${hotline}`} data-ai-id="home.sos.call"><Phone aria-hidden />{hotline}</a>
          {unknown ? (
            <button type="button" className="hs__b hs__b--open" onClick={() => void load()}><RotateCcw aria-hidden />{t("common.retry")}</button>
          ) : (
            <Link className="hs__b hs__b--open" href={SOS} data-ai-id="home.sos.open">{t("home.open")}</Link>
          )}
        </div>
      </section>
    );
  }
  return (
    <section className="hs hs--live" aria-labelledby="wsx-home-h" data-ai-id="home.sos">
      <div className="ch-h" style={{ margin: 0 }}>
        <h2 id="wsx-home-h" className="cx-h3">{t("home.active")}</h2>
        <Link href={SOS} className="cx-link">{t("home.all")}<ArrowRight aria-hidden /></Link>
      </div>
      <ul className="hs__list">
        {live.slice(0, SHOWN).map((r) => {
          const Ic = ICON[r.kind];
          const head = caseHead(t, r);
          return (
            <li key={r.id}>
              <Link className={`hs__case fx-lift t-${CASE_TONE[head.tone]}`} href={caseHref(r.id)} data-case={r.id} data-status={r.status}>
                <Tile tone="rose" solid px={48} className="fx-live"><Ic /></Tile>
                <span>
                  <b>{head.title}</b>
                  <i>{head.status}</i>
                </span>
                <ChevronRight className="hs__go" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
