"use client";

import "@/components/portal/sosIntake1920.css";
import "@/components/portal/dash/dash1920.css";
import "./wsos.css";
import "./clientSos.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CalendarDays, Check, CloudOff, FolderX, Gavel, Headset, Hourglass, MapPin, MessageSquareText, Phone, RotateCcw, Scale, TimerReset } from "lucide-react";
import { Link } from "@/i18n/navigation";
import type { PickOption } from "@/components/payments/PayProviderPicker";
import { Tile } from "@/components/ui/fresh";
import { useLxHeader } from "@/components/portal/shell/lxHeader";
import { useHotline } from "@/lib/contact";
import { shortDateTime } from "@/lib/date";
import { isAborted, logApiError } from "@/lib/http";
import { usePoll } from "@/lib/useSupportEvents";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import { getPayment, type PaymentInfo } from "@/lib/services/clickCheckout";
import { getCheckoutProviders } from "@/lib/services/paymentProviders";
import { faultOf, getAttendance, getUrgentDocs, isDirection, type AttendanceItem, type UrgentDocItem } from "@/lib/services/workspaceSos";
import { attendanceReceipts, caseSteps, documentReceipt, getMySos, isLiveCase, isSosEvent, sosStage, withPlan, type Receipt, type SosRecord } from "@/lib/services/clientSos";
import { syncFollowed } from "@/lib/sosCall";
import ClientCaseCards from "./ClientCaseCards";
import { caseHead, docTitle, sum } from "./format";
import { forgetCase, pendingCase } from "./pending";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

type Case = { rec: SosRecord; doc: UrgentDocItem | null; att: AttendanceItem | null; pay: PaymentInfo | null };
const HAS_ADVOCATE = ["assigned", "on_the_way", "arrived", "consulting", "attendance_hold", "attendance_payment"];
const PAY_TONE = { plan: "blue", paid: "ok", due: "warn", refunded: "gray", none: "gray", trial: "gray" } as const;
const PAYING = ["payment_pending", "attendance_payment"];

// The client's case page (§2): where it stands with the one next action, the
// steps so far, and beside them the receipts — the consultation and the visit
// apart —, the advocate, the destination and the ways to get in touch. The
// record comes from GET /sos/{id}; a document's text and a visit's options
// come from their own lists. An operator's permission request shows over this
// page as over any other (ConsentWatcher in the shell).
export default function ClientCasePage({ id }: { id: string }) {
  const { hotline, hotlineTel } = useHotline();
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [data, setData] = useState<Case | null>(null);
  const [fault, setFault] = useState<"" | "gone" | "failed">("");
  const [retrying, setRetrying] = useState(false);
  const [providers, setProviders] = useState<PickOption[] | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const rec = await getMySos(id, signal);
        const doc = rec.kind === "document" ? ((await getUrgentDocs(signal)).items.find((d) => d.key === rec.id) ?? null) : null;
        const att = rec.kind === "attendance" ? (withPlan((await getAttendance(signal)).items, [rec]).find((a) => a.uid === rec.id) ?? null) : null;
        // The operator's payment: the record names it, its sum is on the payment.
        const pay = rec.kind === "call" && rec.paymentId ? await getPayment(rec.paymentId, signal).catch(() => null) : null;
        setData({ rec, doc, att, pay });
        setFault("");
      } catch (e) {
        if (isAborted(e)) return;
        logApiError("sos.case", e);
        const f = faultOf(e);
        // A failed refresh leaves the case on screen.
        setData((cur) => {
          if (!cur) setFault(f === "gone" || f === "denied" ? "gone" : "failed");
          return cur;
        });
      }
    },
    [id],
  );
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    getCheckoutProviders(ctl.signal).then(
      (p) => setProviders(p.items.filter((x) => x.enabled).map((x) => ({ provider: x.provider, label: x.label }))),
      () => setProviders(null),
    );
    let soon = 0;
    const again = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(() => void load(), 300);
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
  const live = !!data && isLiveCase(data.rec);
  usePoll(() => void load(), data?.att && ["calling", "consulting"].includes(data.att.status) ? 4_000 : 20_000, live && !checking);
  // The call goes on to the next advocate: so does the client who made it.
  useEffect(() => {
    if (data?.att) syncFollowed([data.att]);
  }, [data]);

  // Back from the payment page: "Checking payment" until the server says.
  const polls = useRef(0);
  useEffect(() => {
    if (pendingCase()?.key === id) void Promise.resolve().then(() => setChecking(true));
  }, [id]);
  useEffect(() => {
    if (!checking || !data) return;
    if (!PAYING.includes(data.rec.status) || polls.current >= 24) {
      forgetCase();
      void Promise.resolve().then(() => setChecking(false));
      return;
    }
    const h = window.setTimeout(() => {
      polls.current += 1;
      void load();
    }, 5000);
    return () => window.clearTimeout(h);
  }, [checking, data, load]);

  const head = data ? caseHead(t, data.rec) : null;
  const title = data?.doc ? docTitle(t, data.doc.code, data.doc.title) : (head?.title ?? "");
  useLxHeader(title || undefined);

  const back = (
    <Link className="cx-link wsx-back" href="/portal/client/sos" data-ai-id="sos.case.back">
      <ArrowLeft aria-hidden />
      {t("case.back")}
    </Link>
  );
  if (!data) {
    return (
      <div className="sos2 sosi wsx-hub">
        {back}
        <section className="wsx-active lx-card">
          {fault ? (
            <WsxEmpty
              icon={fault === "gone" ? <FolderX /> : <CloudOff />}
              tone={fault === "gone" ? "info" : "err"}
              title={t(fault === "gone" ? "case.goneTitle" : "case.failTitle")}
              text={t(fault === "gone" ? "case.goneText" : "common.retryHint")}
              aiId={`sos.case.${fault}`}
            >
              {fault === "failed" ? (
                <button
                  type="button"
                  className="btn btn--line btn--sm"
                  disabled={retrying}
                  onClick={async () => {
                    setRetrying(true);
                    await load();
                    setRetrying(false);
                  }}
                  data-ai-id="sos.case.retry"
                >
                  <RotateCcw className={retrying ? "wsx-spin" : undefined} />
                  {t("common.retry")}
                </button>
              ) : null}
              <a className="btn btn--line btn--sm" href={hotlineTel}>
                <Phone />
                {t("common.callOperator")}
              </a>
            </WsxEmpty>
          ) : (
            <WsxSkeleton label={t("common.loading")} rows={3} />
          )}
        </section>
      </div>
    );
  }

  const { rec, doc, att, pay } = data;
  const steps = caseSteps(rec);
  const receipts: Receipt[] = att
    ? attendanceReceipts(att, rec)
    : doc
      ? [documentReceipt(doc, rec)]
      : pay
        ? [{ kind: "service", amount: pay.amount > 0 ? pay.amount : null, state: pay.status === "paid" ? "paid" : pay.status === "refunded" ? "refunded" : rec.status === "payment_pending" ? "due" : "none", label: "" }]
        : [];
  const advocate = att?.advocate || doc?.advocate || "";
  // Whether an advocate took the case; after it closed, only the steps tell.
  const taken = HAS_ADVOCATE.includes(rec.status) || rec.timeline.some((s) => s.status === "assigned" || s.status === "consulting");
  const destination = att?.destination || rec.destination;
  const direction = att?.direction || rec.direction;
  const situation = att?.description || doc?.description || rec.description;
  const room = rec.roomId || att?.roomId || "";
  const whole = !doc && !att && rec.kind !== "call";

  return (
    <div className="sos2 sosi wsx-hub" data-ai-id="sos.case" data-case-page={rec.id}>
      {back}
      <div className="sos2__grid sosi-grid">
        <div className="wsx-main">
          <section className="sc-list" aria-labelledby="wsx-now-h">
            <h2 className="sr-only" id="wsx-now-h">{t("case.now")}</h2>
            {whole && head ? (
              // The item's own list did not bring it: the state, without actions.
              <article className="wsx-case" data-case={rec.id} data-status={rec.status}>
                <span className="wsx-case__ic" aria-hidden><Hourglass /></span>
                <div className="wsx-case__m">
                  <div className="wsx-case__top">
                    <b className="wsx-case__t">{head.title}</b>
                    <span className={`wsx-pill wsx-pill--${head.tone}`}>{head.status}</span>
                  </div>
                  {head.note ? <span className="wsx-case__s">{head.note}</span> : null}
                </div>
              </article>
            ) : (
              <ClientCaseCards own docs={doc ? [doc] : []} att={att ? [att] : []} sos={rec.kind === "call" ? [rec] : []} providers={providers} checking={checking ? rec.id : ""} onChanged={() => load()} />
            )}
          </section>

          <section className="scp-b lx-card" aria-labelledby="wsx-steps-h" data-ai-id="sos.case.steps">
            <h2 className="cx-h3" id="wsx-steps-h">{t("case.steps")}</h2>
            <ol className="wsx-steps scp-steps">
              {steps.map((s, i) => {
                const now = i === steps.length - 1;
                return (
                  <li key={`${s.status}-${i}`} className={now ? "is-now" : undefined} aria-current={now ? "step" : undefined} data-step={s.status}>
                    <span className="wsx-steps__ic" aria-hidden>{now && live ? <Hourglass /> : <Check />}</span>
                    <span className="wsx-steps__m">
                      <b>{t(`case.step.${s.status}`)}</b>
                      {s.at ? <span className="wsx-note">{shortDateTime(s.at, locale)}</span> : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          {situation ? (
            <section className="scp-b lx-card" aria-labelledby="wsx-situ-h">
              <h2 className="cx-h3" id="wsx-situ-h">{t("case.situation")}</h2>
              <p className="wsx-case__situ" data-ai-private>{situation}</p>
            </section>
          ) : null}
        </div>

        <aside className="wsx-side">
          {receipts.length ? (
            <section className="scp-b scp-pay lx-card" aria-labelledby="wsx-rcpt-h" data-ai-id="sos.case.receipts">
              <h2 className="cx-h3" id="wsx-rcpt-h">{t("case.receipts")}</h2>
              <ul className="wsx-rcpts">
                {receipts.map((r) => (
                  <li key={r.kind} className="wsx-rcpt" data-receipt={r.kind} data-state={r.state}>
                    <span className="wsx-rcpt__t">{t(`case.receipt.${r.kind}`)}</span>
                    {r.amount !== null && r.amount > 0 ? <span className="wsx-rcpt__p">{sum(t, r.amount)}</span> : null}
                    {r.label ? <span className="wsx-rcpt__s">{r.label}</span> : null}
                    <span className={`wsx-pill wsx-pill--${PAY_TONE[r.state]}`}>{t(`case.pay.${r.state}`)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="scp-b lx-card" aria-labelledby="wsx-info-h">
            <h2 className="sr-only" id="wsx-info-h">{t("case.info")}</h2>
            <dl className="scp-facts">
              {advocate || taken || live ? (
                <div>
                  <dt><Tile tone="violet" px={42}><Gavel /></Tile>{t("case.advocate")}</dt>
                  <dd>{advocate || t(taken ? "case.hasAdvocate" : "case.noAdvocate")}</dd>
                </div>
              ) : null}
              {rec.operator ? (
                <div>
                  <dt><Tile tone="blue" px={42}><Headset /></Tile>{t("case.operator")}</dt>
                  <dd>{rec.operator}</dd>
                </div>
              ) : null}
              {isDirection(direction) ? (
                <div>
                  <dt><Tile tone="teal" px={42}><Scale /></Tile>{t("case.direction")}</dt>
                  <dd>{t(`dir.${direction}`)}</dd>
                </div>
              ) : null}
              {destination ? (
                <div>
                  <dt><Tile tone="rose" px={42}><MapPin /></Tile>{t("case.destination")}</dt>
                  <dd>{destination}</dd>
                </div>
              ) : null}
              {doc?.deadlineAt ? (
                <div>
                  <dt><Tile tone="amber" px={42}><TimerReset /></Tile>{t("case.deadline")}</dt>
                  <dd>{shortDateTime(doc.deadlineAt, locale)}</dd>
                </div>
              ) : null}
              {rec.createdAt ? (
                <div>
                  <dt><Tile tone="slate" px={42}><CalendarDays /></Tile>{t("case.opened")}</dt>
                  <dd>{shortDateTime(rec.createdAt, locale)}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section className="scp-call" aria-labelledby="wsx-contact-h">
            <h2 className="sr-only" id="wsx-contact-h">{t("case.contact")}</h2>
            {room && live ? (
              <Link className="btn btn--line" href={`/portal/chat/${room}`}>
                <MessageSquareText />
                {t("att.openRoom")}
              </Link>
            ) : null}
            {/* A case nobody has answered carries the number in its own card. */}
            {rec.kind === "call" && ["ringing", "waiting"].includes(sosStage(rec.status)) ? null : (
            <a className="scp-tel" href={hotlineTel} data-ai-id="sos.case.call">
              <span aria-hidden><Phone /></span>
              <b><small>{t("common.callOperator")}</small> {hotline}</b>
            </a>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
