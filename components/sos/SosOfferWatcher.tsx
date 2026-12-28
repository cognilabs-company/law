"use client";

import "./wsos.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CircleCheck, Siren, X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { isAborted, logApiError } from "@/lib/http";
import { usePoll } from "@/lib/useSupportEvents";
import { onUserSocketResync, subscribeUserEvents, userEventCount, userEventsSince } from "@/lib/userSocket";
import { fmtCountdown, getProSos, isDirection, secondsLeft, sosOfferOf, type SosOffer } from "@/lib/services/workspaceSos";
import OfferActions, { OFFER_CHANNEL } from "./OfferActions";
import { useDecisions } from "./SosDecision";
import { offerSummary } from "./format";
import TrialPill from "./TrialPill";
import { useNow } from "./useNow";
import { useFloatHeight } from "./useFloatHeight";

// How far this card has read the socket's events. The socket opens from the
// root layout, before this code is loaded and before the session is known to
// be an advocate's: an offer that lands in between is read on mount.
let readTo = 0;

// The advocate's incoming SOS offer (§3, §13): sos.assignment_offer opens a
// card in the corner — kind, practice area, the permitted summary and a
// countdown to the offer's own deadline_at. It never covers the page: a tab
// with an expired offer goes on working. An offer answered in another tab
// disappears here too; a repeated event for the same SOS is ignored.
// The open offers are also read from the server: on entry, on return to the
// tab, after a resync and every 20 seconds, so a reload or a lost socket
// never costs the advocate an offer (the answer window is about a minute).
const READ_MS = 20_000;
// An offer that has just come by socket outlives a read asked in the same
// moments: the read may go out before the server lists it.
const FRESH_MS = 5_000;
// `onOpen`: the desktop opens its own window for the accepted work instead of
// leaving for the page.
export default function SosOfferWatcher({ onOpen }: { onOpen?: () => void } = {}) {
  const t = useTranslations("wsos");
  const [offers, setOffers] = useState<(SosOffer & { done?: "accepted" })[]>([]);
  const now = useNow(offers.length > 0);
  const box = useRef<HTMLDivElement>(null);
  // A finished consultation that waits for this advocate's decision stands
  // in the same corner; its dialog opens by itself when the call ends.
  const due = useDecisions(onOpen);
  const shown = offers.length > 0 || due.cards.length > 0;
  useFloatHeight(box, "--wsx-offer-h", shown);

  const seenAt = useRef<Map<string, number>>(new Map());
  // Dismissed here: the read must not bring the card back.
  const closed = useRef<Set<string>>(new Set());
  const read = useCallback(async (signal?: AbortSignal) => {
    const asked = Date.now();
    try {
      const { offers: open } = await getProSos(signal);
      const known = new Map(open.map((o) => [o.sosId, o]));
      setOffers((cur) => {
        // An offer the server no longer lists was answered elsewhere or has
        // passed on; one that came by socket during the read stays.
        const kept = cur.flatMap((o) => {
          const now = known.get(o.sosId);
          if (now && !o.done) return [{ ...o, kind: now.kind || o.kind, direction: now.direction || o.direction, summary: o.summary || now.summary, deadlineAt: now.deadlineAt || o.deadlineAt }];
          return o.done || (seenAt.current.get(o.sosId) ?? 0) + FRESH_MS > asked || (o.deadlineAt && secondsLeft(o.deadlineAt) === 0) ? [o] : [];
        });
        const fresh = open.filter((o) => !closed.current.has(o.sosId) && !cur.some((x) => x.sosId === o.sosId) && !(o.deadlineAt && secondsLeft(o.deadlineAt) === 0));
        return fresh.length || kept.length !== cur.length || kept.some((k, i) => k !== cur[i]) ? [...kept, ...fresh].slice(-2) : cur;
      });
    } catch (e) {
      if (!isAborted(e)) logApiError("sos.offers", e);
    }
  }, []);
  usePoll(() => void read(), READ_MS, true);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => read(ctl.signal));
    const off = onUserSocketResync(() => void read());
    return () => {
      ctl.abort();
      off();
    };
  }, [read]);

  useEffect(() => {
    const missed = new Map(userEventsSince(readTo).map(sosOfferOf).filter((o): o is SosOffer => !!o).map((o) => [o.sosId, o]));
    readTo = userEventCount();
    const waiting = [...missed.values()].filter((o) => !o.deadlineAt || secondsLeft(o.deadlineAt) > 0);
    for (const o of waiting) seenAt.current.set(o.sosId, Date.now());
    if (waiting.length) void Promise.resolve().then(() => setOffers((cur) => [...cur, ...waiting.filter((w) => !cur.some((x) => x.sosId === w.sosId))].slice(-2)));
    const drop = (sosId: string) => setOffers((cur) => cur.filter((o) => o.sosId !== sosId || o.done));
    const off = subscribeUserEvents((ev) => {
      readTo = userEventCount();
      const o = sosOfferOf(ev);
      if (!o) return;
      // A late event for an offer that has already run out opens nothing.
      if (o.deadlineAt && secondsLeft(o.deadlineAt) === 0) return;
      closed.current.delete(o.sosId);
      seenAt.current.set(o.sosId, Date.now());
      setOffers((cur) => (cur.some((x) => x.sosId === o.sosId) ? cur : [...cur.slice(-1), o]));
      // Kind, practice area and the summary come from the queue.
      if (!o.kind) void read();
    });
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(OFFER_CHANNEL);
      ch.onmessage = (m: MessageEvent<{ sosId?: string }>) => m.data?.sosId && drop(m.data.sosId);
    } catch {
      ch = null;
    }
    return () => {
      off();
      ch?.close();
    };
  }, [read]);

  // An expired card stays a few seconds to say so, then goes.
  useEffect(() => {
    const gone = offers.filter((o) => !o.done && o.deadlineAt && secondsLeft(o.deadlineAt, now) === 0);
    if (!gone.length) return;
    const id = window.setTimeout(() => setOffers((cur) => cur.filter((o) => !gone.includes(o))), 4000);
    return () => window.clearTimeout(id);
  }, [offers, now]);

  if (!shown) return due.dialog;
  return (
    <>
    <div ref={box} className="wsx-offers" role="region" aria-live="assertive" aria-label={t(offers.length ? "offer.title" : "work.dueTitle")}>
      {offers.map((o) => {
        const left = o.deadlineAt ? secondsLeft(o.deadlineAt, now) : Number.NaN;
        const expired = left === 0;
        const about = offerSummary(t, o);
        const kind = /doc/.test(o.kind) ? "document" : /attend|consult|visit/.test(o.kind) ? "attendance" : "other";
        return (
          <section key={o.sosId} className="wsx-offer lx-card" data-sos={o.sosId} data-ai-id="sos.offer">
            <div className="wsx-offer__head">
              <span className="wsx-offer__ic" aria-hidden><Siren /></span>
              <div className="wsx-offer__hm">
                <b className="wsx-offer__t">{t("offer.title")}</b>
                <span className="wsx-offer__k">
                  {t(`offer.kind.${kind}`)}
                  {isDirection(o.direction) ? ` · ${t(`dir.${o.direction}`)}` : ""}
                </span>
              </div>
              <button type="button" className="wsx-offer__x" aria-label={t("offer.dismiss")} onClick={() => (closed.current.add(o.sosId), setOffers((cur) => cur.filter((x) => x.sosId !== o.sosId)))}>
                <X />
              </button>
            </div>
            {about ? <p className="wsx-offer__s">{about}</p> : null}
            {o.trial ? <TrialPill /> : null}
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
              <Link
                className="btn btn--pri btn--sm"
                href="/portal/advocate/urgent"
                onClick={(e) => {
                  if (onOpen) {
                    e.preventDefault();
                    onOpen();
                  }
                  setOffers((cur) => cur.filter((x) => x.sosId !== o.sosId));
                }}
              >
                {t("offer.open")}
              </Link>
            ) : (
              <OfferActions
                sosId={o.sosId}
                expired={expired}
                onDone={(outcome) => {
                  closed.current.add(o.sosId);
                  setOffers((cur) => (outcome === "accepted" ? cur.map((x) => (x.sosId === o.sosId ? { ...x, done: "accepted" as const } : x)) : cur.filter((x) => x.sosId !== o.sosId)));
                }}
              />
            )}
          </section>
        );
      })}
      {due.cards}
    </div>
    {due.dialog}
    </>
  );
}
