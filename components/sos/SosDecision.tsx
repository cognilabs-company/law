"use client";

import "./work1228.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Gavel, Quote, X } from "lucide-react";
import Modal from "@/components/admin/Modal";
import { Tile } from "@/components/ui/fresh";
import { usePathname, useRouter } from "@/i18n/navigation";
import { SOS_CALL_OVER, type SosCallOver } from "@/lib/callEvents";
import { isAborted, isRouteMissing, logApiError } from "@/lib/http";
import { awaitsDecision, getAttendance, isDirection, type AttendanceItem } from "@/lib/services/workspaceSos";
import { notify } from "@/lib/toast";
import { usePoll } from "@/lib/useSupportEvents";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import DecideForm from "./DecideForm";
import { SOS_CHANGED } from "./OfferActions";
import TrialPill from "./TrialPill";

// The consultation is over and the client looks at "the advocate decides":
// the decision opens by itself when the call ends, over whatever page the
// advocate answered on, and a case left undecided stays in the corner (also
// after a reload) until it is decided. The server closes the call a moment
// after the red button, so the case is asked again until it says so.
const TRIES_MS = [0, 800, 1500, 2500, 4000];

export function useDecisions(onOpen?: () => void) {
  const t = useTranslations("wsos");
  const tc = useTranslations("call");
  const router = useRouter();
  const onDesk = usePathname().includes("/advocate/urgent");
  const [items, setItems] = useState<AttendanceItem[]>([]);
  const [current, setCurrent] = useState<AttendanceItem | null>(null);
  const [later, setLater] = useState<string[]>([]);
  const gone = useRef(false);

  const read = useCallback(async (signal?: AbortSignal): Promise<AttendanceItem[] | null> => {
    if (gone.current) return null;
    try {
      const all = (await getAttendance(signal)).items;
      setItems(all.filter(awaitsDecision));
      // Decided in another tab, or the client is on the line again.
      setCurrent((cur) => {
        const now = cur && all.find((x) => x.uid === cur.uid);
        return !cur || !now || (now.status === "consulting" && !now.activeCallId) ? cur : null;
      });
      return all;
    } catch (e) {
      if (isRouteMissing(e)) gone.current = true;
      else if (!isAborted(e)) logApiError("sos.decisions", e);
      return null;
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    const re = () => void read();
    const off = subscribeUserEvents((ev) => {
      if (/^(sos|attendance)[._]|^call\.ended$/.test(String(ev.event))) re();
    });
    const offSync = onUserSocketResync(re);
    window.addEventListener(SOS_CHANGED, re);
    window.addEventListener("focus", re);
    return () => {
      ctl.abort();
      off();
      offSync();
      window.removeEventListener(SOS_CHANGED, re);
      window.removeEventListener("focus", re);
    };
  }, [read]);
  usePoll(() => void read(), 60_000, items.length > 0);

  const show = useRef(() => {});
  useEffect(() => {
    show.current = () => (onOpen ? onOpen() : router.push("/portal/advocate/urgent?part=sos"));
  });
  useEffect(() => {
    let alive = true;
    const onOver = (e: Event) => {
      const d = (e as CustomEvent<SosCallOver>).detail;
      d.taken = true;
      void (async () => {
        for (const ms of TRIES_MS) {
          if (ms) await new Promise((r) => window.setTimeout(r, ms));
          if (!alive) return;
          const it = (await read())?.find((x) => x.roomId === d.roomId);
          if (!alive) return;
          if (it && it.status !== "consulting") return;
          if (it && !it.activeCallId) return setCurrent(it);
        }
        // The case could not be read, or its call is still open there.
        notify.info(tc("sosAfter"), { id: "call-sos-after", action: { label: tc("sosOpen"), onClick: () => show.current() } });
      })();
    };
    window.addEventListener(SOS_CALL_OVER, onOver);
    return () => {
      alive = false;
      window.removeEventListener(SOS_CALL_OVER, onOver);
    };
  }, [read, tc]);

  const about = (it: AttendanceItem) => [t("att.title"), isDirection(it.direction) ? t(`dir.${it.direction}`) : ""].filter(Boolean).join(" · ");
  // The page of the SOS work shows the same case itself.
  const waiting = onDesk || current ? [] : items.filter((x) => !later.includes(x.uid)).slice(0, 2);
  const cards = waiting.map((it) => (
    <section key={it.uid} className="wsx-offer wsx-offer--due lx-card" data-case={it.uid} data-ai-id="sos.due">
      <div className="wsx-offer__head">
        <span className="wsx-offer__ic" aria-hidden><Gavel /></span>
        <div className="wsx-offer__hm">
          <b className="wsx-offer__t">{t("work.dueTitle")}</b>
          <span className="wsx-offer__k">{about(it)}</span>
        </div>
        <button type="button" className="wsx-offer__x" aria-label={t("offer.dismiss")} onClick={() => setLater((l) => [...l, it.uid])}>
          <X />
        </button>
      </div>
      {it.trial ? <TrialPill /> : null}
      <button type="button" className="btn btn--pri" onClick={() => setCurrent(it)} data-ai-id="sos.due.open">
        {t("work.dueOpen")}
        <ArrowRight aria-hidden />
      </button>
    </section>
  ));
  const dialog = (
    <Modal open={!!current} onClose={() => setCurrent(null)} title={t("work.decisionTitle")} icon={<Gavel />} description={current ? about(current) : undefined} aiId="sos.decision" initialFocus="title">
      {current ? (
        <div className="swk-dlg">
          {current.trial ? <TrialPill /> : null}
          {current.description ? (
            <div className="swk-dlg__say">
              <Tile tone="violet" px={38}><Quote /></Tile>
              <span><small>{t("work.situation")}</small><span>{current.description}</span></span>
            </div>
          ) : null}
          <div className="swk-decide">
            <DecideForm
              key={current.uid}
              it={current}
              onChanged={async () => {
                setCurrent(null);
                await read();
                window.dispatchEvent(new CustomEvent(SOS_CHANGED));
              }}
            />
          </div>
        </div>
      ) : null}
    </Modal>
  );
  return { cards, dialog };
}
