"use client";

import "./wsos.css";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CircleCheck, Siren, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { subscribeUserEvents } from "@/lib/userSocket";
import { fmtCountdown, isDirection, secondsLeft, sosOfferOf, type SosOffer } from "@/lib/services/workspaceSos";
import OfferActions, { OFFER_CHANNEL } from "./OfferActions";
import { useNow } from "./useNow";
import { useFloatHeight } from "./useFloatHeight";

// The user socket opens from the root layout, this card only once the
// session is known to be an advocate's: an offer that lands in between waits
// here instead of being lost.
const early = new Map<string, SosOffer>();
let listening = false;
if (typeof window !== "undefined") {
  subscribeUserEvents((ev) => {
    if (listening) return;
    const o = sosOfferOf(ev);
    if (o) early.set(o.sosId, o);
  });
}

// The advocate's incoming SOS offer (§3, §13): sos.assignment_offer opens a
// card in the corner — kind, practice area, the permitted summary and a
// countdown to the offer's own deadline_at. It never covers the page: a tab
// with an expired offer goes on working. An offer answered in another tab
// disappears here too; a repeated event for the same SOS is ignored.
export default function SosOfferWatcher() {
  const t = useTranslations("wsos");
  const [offers, setOffers] = useState<(SosOffer & { done?: "accepted" })[]>([]);
  const now = useNow(offers.length > 0);
  const box = useRef<HTMLDivElement>(null);
  useFloatHeight(box, "--wsx-offer-h", offers.length > 0);

  useEffect(() => {
    listening = true;
    const waiting = [...early.values()].filter((o) => !o.deadlineAt || secondsLeft(o.deadlineAt) > 0);
    early.clear();
    if (waiting.length) void Promise.resolve().then(() => setOffers((cur) => [...cur, ...waiting.filter((w) => !cur.some((x) => x.sosId === w.sosId))].slice(-2)));
    const drop = (sosId: string) => setOffers((cur) => cur.filter((o) => o.sosId !== sosId || o.done));
    const off = subscribeUserEvents((ev) => {
      const o = sosOfferOf(ev);
      if (!o) return;
      // A late event for an offer that has already run out opens nothing.
      if (o.deadlineAt && secondsLeft(o.deadlineAt) === 0) return;
      setOffers((cur) => (cur.some((x) => x.sosId === o.sosId) ? cur : [...cur.slice(-1), o]));
    });
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(OFFER_CHANNEL);
      ch.onmessage = (m: MessageEvent<{ sosId?: string }>) => m.data?.sosId && drop(m.data.sosId);
    } catch {
      ch = null;
    }
    return () => {
      listening = false;
      off();
      ch?.close();
    };
  }, []);

  // An expired card stays a few seconds to say so, then goes.
  useEffect(() => {
    const gone = offers.filter((o) => !o.done && o.deadlineAt && secondsLeft(o.deadlineAt, now) === 0);
    if (!gone.length) return;
    const id = window.setTimeout(() => setOffers((cur) => cur.filter((o) => !gone.includes(o))), 4000);
    return () => window.clearTimeout(id);
  }, [offers, now]);

  if (!offers.length) return null;
  return (
    <div ref={box} className="wsx-offers" role="region" aria-live="assertive" aria-label={t("offer.title")}>
      {offers.map((o) => {
        const left = o.deadlineAt ? secondsLeft(o.deadlineAt, now) : Number.NaN;
        const expired = left === 0;
        const kind = /doc/.test(o.kind) ? "document" : /attend|consult|visit/.test(o.kind) ? "attendance" : "other";
        return (
          <section key={o.sosId} className="wsx-offer lx-card" data-sos={o.sosId} data-ai-id="sos.offer">
            <div className="wsx-offer__head">
              <span className="wsx-offer__ic" aria-hidden><Siren /></span>
              <div className="wsx-offer__hm">
                <b className="wsx-offer__t">{t("offer.title")}</b>
                <span className="wsx-offer__k">
                  {t(`offer.kind.${kind}`)}
                  {o.direction ? ` · ${isDirection(o.direction) ? t(`dir.${o.direction}`) : o.direction}` : ""}
                </span>
              </div>
              <button type="button" className="wsx-offer__x" aria-label={t("offer.dismiss")} onClick={() => setOffers((cur) => cur.filter((x) => x.sosId !== o.sosId))}>
                <X />
              </button>
            </div>
            {o.summary ? <p className="wsx-offer__s">{o.summary}</p> : null}
            {Number.isFinite(left) && !o.done ? (
              <span className={`wsx-hold${left < 15 ? " is-late" : ""}`} role="timer" aria-live="off">
                {expired ? t("offer.expired") : t("offer.timeLeft", { t: fmtCountdown(left) })}
              </span>
            ) : null}
            {o.done ? (
              <span className="wsx-pill wsx-pill--ok wsx-self" role="status">
                <CircleCheck aria-hidden />
                {t("offer.accepted")}
              </span>
            ) : null}
            {o.done ? (
              <Link className="btn btn--pri btn--sm" href="/portal/advocate/urgent" onClick={() => setOffers((cur) => cur.filter((x) => x.sosId !== o.sosId))}>
                {t("offer.open")}
              </Link>
            ) : (
              <OfferActions
                sosId={o.sosId}
                expired={expired}
                onDone={(outcome) =>
                  setOffers((cur) => (outcome === "accepted" ? cur.map((x) => (x.sosId === o.sosId ? { ...x, done: "accepted" as const } : x)) : cur.filter((x) => x.sosId !== o.sosId)))
                }
              />
            )}
          </section>
        );
      })}
    </div>
  );
}
