"use client";

import "./wsos.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarClock, RotateCcw, Siren } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { isAborted, isRouteMissing, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { usePoll } from "@/lib/useSupportEvents";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { faultOf, getPractice, getProSos, isDirection, type Practice, type ProRole, type ProSosQueue } from "@/lib/services/workspaceSos";
import { SOS_CHANGED } from "./OfferActions";
import { OfferRow } from "./SosWorkPanel";
import { DUTY_CHANGED, dutyBlock, nextShiftText, setDuty } from "./dutyText";
import { faultText } from "./format";

const FINISHED = ["completed", "expired", "cancelled", "canceled"];

// The top of the professional's home (§2.5, §3): whether new work can come
// and why not, the duty switch, and for an advocate the SOS offers waiting
// for an answer and the SOS work in hand, before any routine work. The full
// settings and the SOS work itself are one step away. In the desktop shell
// (`openApp`) they open as windows, and the offers stay in the shell's own
// corner card, which is over every window.
export default function DutyHome({ role, openApp }: { role: ProRole; openApp?: (key: string, route: string) => void }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [p, setP] = useState<Practice | null>(null);
  const [queue, setQueue] = useState<ProSosQueue>({ offers: [], cases: [] });
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const [pr, q] = await Promise.allSettled([getPractice(signal), role === "advocate" ? getProSos(signal) : Promise.resolve({ offers: [], cases: [] } as ProSosQueue)]);
      if (q.status === "fulfilled") setQueue(q.value);
      else if (!isAborted(q.reason)) logApiError("home.sos", q.reason);
      setNow(new Date());
      if (pr.status === "fulfilled") {
        setP(pr.value);
        setState("ready");
        return;
      }
      if (isAborted(pr.reason)) return;
      logApiError("home.duty", pr.reason);
      setState(isRouteMissing(pr.reason) || faultOf(pr.reason) === "gone" ? "missing" : "failed");
    },
    [role],
  );
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    const re = () => void load();
    const off = subscribeUserEvents((ev) => {
      if (/^(sos|workspace|attendance)[._]/.test(ev.event)) re();
    });
    const offSync = onUserSocketResync(re);
    window.addEventListener(SOS_CHANGED, re);
    window.addEventListener(DUTY_CHANGED, re);
    window.addEventListener("focus", re);
    return () => {
      ctl.abort();
      off();
      offSync();
      window.removeEventListener(SOS_CHANGED, re);
      window.removeEventListener(DUTY_CHANGED, re);
      window.removeEventListener("focus", re);
    };
  }, [load]);
  // An offer waits about a minute, and a shift begins without an event.
  usePoll(() => void load(), role === "advocate" ? 20_000 : 120_000, state === "ready");

  // The corner card (SosOfferWatcher) stands aside while the same offers are
  // in sight here, and comes back when the person scrolls away from them.
  const offersRef = useRef<HTMLDivElement>(null);
  const hasOffers = !openApp && queue.offers.length > 0;
  useEffect(() => {
    const el = offersRef.current;
    if (!hasOffers || !el) return;
    const root = document.documentElement;
    const io = new IntersectionObserver(([e]) => root.toggleAttribute("data-sos-offers-seen", e.isIntersecting), { threshold: 0.6 });
    io.observe(el);
    return () => {
      io.disconnect();
      root.removeAttribute("data-sos-offers-seen");
    };
  }, [hasOffers, state]);

  if (state === "loading" || state === "missing") return null;
  const settings = `/portal/${role}/profile?tab=work#duty`;
  if (state === "failed" && !p) {
    return (
      <div className="wsx-warn wsx-warn--row" role="alert" data-ai-id="home.duty.failed">
        <span>{t("pro.loadFail")}</span>
        <button type="button" className="btn btn--line btn--sm" onClick={() => void load()}>
          <RotateCcw />
          {t("common.retry")}
        </button>
      </div>
    );
  }
  if (!p) return null;

  async function toggle() {
    if (!p || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      // The switch turns the settings as they are now, not as first read.
      const fresh = await getPractice();
      const next = await setDuty(fresh, !p.onDuty);
      setP(next);
      notify.success(next.onDuty ? t("home.turnedOn") : t("home.turnedOff"));
    } catch (e) {
      notify.error(faultText(t, e));
      void load();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const go = (cls: string, app: string, href: string, label: string, id?: string) =>
    openApp ? (
      <button type="button" className={cls} onClick={() => openApp(app, href)} data-ai-id={id}>{label}</button>
    ) : (
      <Link className={cls} href={href} data-ai-id={id}>{label}</Link>
    );
  const block = dutyBlock(p);
  const next = nextShiftText(t, p, locale, now);
  const working = queue.cases.filter((c) => !FINISHED.includes(c.status));
  const setup = block === "areas" || block === "pending" || block === "rejected";
  return (
    <section className={`lx-card wsx-dhome${setup ? " is-setup" : ""}`} aria-labelledby="wsx-dhome-h" data-ai-id="home.duty" data-duty={block || "active"}>
      <div className="wsx-dhome__top">
        <span className="wsx-dhome__ic" aria-hidden><CalendarClock /></span>
        <div className="wsx-dhome__m">
          <h2 id="wsx-dhome-h" className="wsx-dhome__h">{t(`dutyHome.title.${block || "active"}`)}</h2>
          <p className="wsx-note">{next || t(`dutyHome.text.${block || "active"}`)}</p>
        </div>
        {setup ? (
          go(`btn btn--sm ${block === "pending" ? "btn--line" : "btn--pri"}`, "profile", settings, t(block === "areas" ? "home.chooseAreas" : "home.openAreas"), "home.duty.areas")
        ) : (
          <div className="wsx-dhome__acts">
            <button type="button" role="switch" aria-checked={p.onDuty} className="wsx-switch wsx-switch--mini" onClick={toggle} disabled={busy} data-ai-id="home.duty.on">
              <span className="wsx-switch__sw" aria-hidden />
              <span className="wsx-switch__t">{t("pro.onDuty")}</span>
            </button>
            {go("cx-link", "profile", settings, t("pro.settings"))}
          </div>
        )}
      </div>
      {role === "advocate" && !setup && p.onDuty && !p.sos ? <p className="wsx-note">{t("work.sosOff")}</p> : null}
      {hasOffers ? (
        <div className="wsx-dhome__sos" ref={offersRef}>
          <h3 className="wsx-field__l">{t("work.offers")}</h3>
          {queue.offers.map((o) => (
            <OfferRow
              key={o.sosId}
              kind={/doc/.test(o.kind) ? "doc" : "att"}
              sosId={o.sosId}
              title={/doc/.test(o.kind) && o.summary ? o.summary : t(`offer.kind.${/doc/.test(o.kind) ? "document" : /attend|consult|visit/.test(o.kind) ? "attendance" : "other"}`)}
              text={isDirection(o.direction) ? t(`dir.${o.direction}`) : ""}
              deadline={o.deadlineAt}
              onDone={() => void load()}
            />
          ))}
        </div>
      ) : null}
      {working.length ? (
        <div className="wsx-dhome__work" data-ai-id="home.sos">
          <span className="wsx-pill wsx-pill--blue">
            <Siren aria-hidden />
            {t("home.working", { n: working.length })}
          </span>
          {go("btn btn--pri btn--sm", "urgent", openApp ? "/portal/advocate/urgent?part=sos" : "/portal/advocate/urgent", t("offer.open"))}
        </div>
      ) : null}
    </section>
  );
}
