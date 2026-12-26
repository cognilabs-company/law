"use client";

import "./wsos.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, Clock, Copy, Download, FileText, Gavel, Headset, LifeBuoy, MapPin, MessageSquareText, Phone, RefreshCw, UserRound } from "lucide-react";
import { Link } from "@/i18n/navigation";
import PayProviderPicker, { type PickOption } from "@/components/payments/PayProviderPicker";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { HOTLINE_TEL } from "@/lib/contact";
import { shortDateTime } from "@/lib/date";
import { notify } from "@/lib/toast";
import {
  attendanceCheckout,
  attendanceStage,
  attendanceSupport,
  canCancelAttendance,
  canSupportAttendance,
  cancelAttendance,
  DEST_MAX,
  faultOf,
  fmtCountdown,
  secondsLeft,
  sosStage,
  type AttendanceItem,
  type Provider,
  type SosRecord,
  type UrgentDocItem,
} from "@/lib/services/workspaceSos";
import CancelReasonDialog from "./CancelReasonDialog";
import { faultText, sum } from "./format";
import { rememberCase } from "./pending";
import { useNow } from "./useNow";

import { freeText, humanText } from "@/lib/humanText";
type Tone = "red" | "blue" | "warn" | "ok" | "gray";
const pill = (tone: Tone) => `wsx-pill wsx-pill--${tone}`;

// The client's live SOS cases (§4: an existing case first — status, the
// relevant time, who is assigned, one primary action). Payment and delivery
// are separate lines; "Checking payment" stays until the server says.
export default function ClientCaseCards({
  docs,
  att,
  sos,
  providers,
  checking,
  onChanged,
}: {
  docs: UrgentDocItem[];
  att: AttendanceItem[];
  sos: SosRecord[];
  providers: PickOption[] | null;
  checking: string;
  onChanged: () => Promise<void>;
}) {
  const ticking = att.some((a) => !!a.holdUntil) || docs.some((d) => !!d.deadlineAt);
  const now = useNow(ticking);
  return (
    <div className="wsx-cases">
      {att.map((a) => (
        <AttendanceCard key={a.uid} it={a} now={now} providers={providers} checking={checking === a.uid} onChanged={onChanged} />
      ))}
      {docs.map((d) => (
        <DocCard key={d.key} it={d} now={now} checking={checking === d.key} onChanged={onChanged} />
      ))}
      {sos.map((r) => (
        <SosCard key={r.id} it={r} />
      ))}
    </div>
  );
}

function useRefresh(onChanged: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async () => {
      if (busy) return;
      setBusy(true);
      try {
        await onChanged();
      } finally {
        setBusy(false);
      }
    },
  };
}

function SosCard({ it }: { it: SosRecord }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const stage = sosStage(it.status);
  return (
    <article className="wsx-case" data-case={it.id} data-kind="sos">
      <span className="wsx-case__ic wsx-case__ic--op" aria-hidden><Headset /></span>
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{t("op.caseTitle")}</b>
          <span className={pill(stage === "assigned" ? "ok" : "blue")}>{t(`op.status.${stage}`)}</span>
        </div>
        <span className="wsx-case__meta">
          {it.ref ? <span>{t("op.ref", { ref: it.ref })}</span> : null}
          {it.createdAt ? <span>{t("op.opened", { time: shortDateTime(it.createdAt, locale) })}</span> : null}
          {it.assignee ? <span><UserRound aria-hidden />{it.assignee}</span> : null}
        </span>
        <span className="wsx-case__s">{t("op.notCall")}</span>
      </div>
      <div className="wsx-case__acts">
        {it.roomId ? (
          <Link className="btn btn--pri btn--sm" href={`/portal/chat/${it.roomId}`}>
            <MessageSquareText />
            {t("att.openRoom")}
          </Link>
        ) : (
          <a className="btn btn--pri btn--sm" href={HOTLINE_TEL}>
            <Phone />
            {t("common.callOperator")}
          </a>
        )}
      </div>
    </article>
  );
}

function DocCard({ it, now, checking, onChanged }: { it: UrgentDocItem; now: number; checking: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const refresh = useRefresh(onChanged);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const known = ["payment_pending", "ready_for_assignment", "lawyer_offered", "assigned", "completed", "review_required", "expired", "cancelled"];
  const st = known.includes(it.status) ? it.status : it.status === "canceled" ? "cancelled" : "other";
  const tone: Tone = st === "completed" ? "ok" : st === "payment_pending" ? "warn" : st === "review_required" ? "warn" : st === "expired" || st === "cancelled" ? "gray" : "blue";
  const left = it.deadlineAt ? secondsLeft(it.deadlineAt, now) : Number.NaN;
  const paying = st === "payment_pending";
  async function copy() {
    try {
      await navigator.clipboard.writeText(it.result);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify.error(t("common.error"));
    }
  }
  return (
    <article className="wsx-case" data-case={it.key} data-kind="doc" data-status={it.status}>
      <span className="wsx-case__ic" aria-hidden><FileText /></span>
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{it.title || t("doc.title")}</b>
          <span className={pill(paying && checking ? "warn" : tone)}>{paying && checking ? t("doc.checking") : t(`doc.status.${st}`)}</span>
        </div>
        <span className="wsx-case__meta">
          {it.price !== null ? <span>{sum(t, it.price)}</span> : null}
          {it.deadlineAt && st !== "completed" && !paying ? (
            <span className={left < 900 ? "is-late" : ""}>
              <Clock aria-hidden />
              {t("doc.dueBy", { time: shortDateTime(it.deadlineAt, locale) })}
              {Number.isFinite(left) && left > 0 ? ` · ${t("common.left", { t: fmtCountdown(left) })}` : ""}
            </span>
          ) : null}
          {it.advocate ? <span><UserRound aria-hidden />{it.advocate}</span> : null}
        </span>
        {paying ? <span className="wsx-case__s">{t("doc.draftNote")}</span> : null}
        {st === "review_required" ? <span className="wsx-case__s">{t("doc.reviewNote")}</span> : null}
        {(st === "expired" || st === "cancelled") && it.reason ? <span className="wsx-case__s">{freeText(it.reason, "reason")}</span> : null}
        {st === "completed" && it.result && open ? (
          <div className="wsx-result">
            <pre className="wsx-result__text">{it.result}</pre>
          </div>
        ) : null}
      </div>
      <div className="wsx-case__acts">
        {paying && it.paymentUrl ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => (rememberCase("doc", it.key), goToPaymentPage(it.paymentUrl))}>
            {t("doc.payNow")}
          </button>
        ) : null}
        {paying ? (
          <button type="button" className="btn btn--line btn--sm" onClick={refresh.run} disabled={refresh.busy} data-ai-id="sos.doc.check">
            <RefreshCw className={refresh.busy ? "wsx-spin" : undefined} />
            {t("doc.check")}
          </button>
        ) : null}
        {st === "completed" && it.result ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              {open ? t("doc.hideResult") : t("doc.showResult")}
            </button>
            {open ? (
              <button type="button" className="btn btn--line btn--sm" onClick={copy}>
                {copied ? <Check /> : <Copy />}
                {copied ? t("doc.copied") : t("doc.copy")}
              </button>
            ) : null}
          </>
        ) : null}
        {st === "completed" && it.fileUrl ? (
          <a className="btn btn--line btn--sm" href={it.fileUrl} target="_blank" rel="noopener noreferrer">
            <Download />
            {t("doc.download")}
          </a>
        ) : null}
      </div>
    </article>
  );
}

function AttendanceCard({ it, now, providers, checking, onChanged }: { it: AttendanceItem; now: number; providers: PickOption[] | null; checking: boolean; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const refresh = useRefresh(onChanged);
  const stage = attendanceStage(it.status);
  const [picked, setOption] = useState<number | null>(it.selected);
  // An invoice already made keeps its choice (§4 C).
  const option = it.selected ?? picked;
  const [provider, setProvider] = useState<string>("");
  const [dest, setDest] = useState(it.destination);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [tried, setTried] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [supportSent, setSupportSent] = useState(false);
  const lock = useRef(false);
  const hold = it.holdUntil ? secondsLeft(it.holdUntil, now) : Number.NaN;
  const holdOver = (stage === "choose" || stage === "visitPay") && hold === 0;
  // When the reservation ends, payment closes and the case is re-read once.
  const reloaded = useRef(false);
  useEffect(() => {
    if (holdOver && !reloaded.current) {
      reloaded.current = true;
      void onChanged();
    }
  }, [holdOver, onChanged]);
  const opts = providers ?? [];
  const chosenProvider = (provider || opts[0]?.provider || "click") as Provider;
  const name = it.advocate || t("att.advocate");
  const tone: Tone = stage === "choose" || stage === "visitPay" || stage === "pay" ? "warn" : stage === "review" ? "warn" : stage === "done" || stage === "confirmed" || stage === "arrived" ? "ok" : stage === "closed" ? "gray" : "blue";
  const closedWord = it.status === "expired" ? t("att.expired") : it.status === "cancelled" || it.status === "canceled" ? t("att.cancelled") : t("att.stage.closed.t");

  async function payVisit() {
    setTried(true);
    if (option === null || lock.current || holdOver) return;
    if (providers && !opts.length) return setErr(t("doc.noProvider"));
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      const r = await attendanceCheckout(it.uid, { option, provider: chosenProvider, destination: dest !== it.destination ? dest : undefined });
      if (r.checkoutUrl) {
        rememberCase("att", it.uid);
        goToPaymentPage(r.checkoutUrl);
        return;
      }
      await onChanged();
    } catch (e) {
      // A stale hold, price or pending invoice: re-read, keep what was typed.
      if (faultOf(e) === "conflict" || faultOf(e) === "gone") await onChanged();
      setErr(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function askSupport() {
    if (lock.current) return;
    lock.current = true;
    try {
      await attendanceSupport(it.uid);
      setSupportSent(true);
      notify.success(t("att.supportSent"));
    } catch (e) {
      notify.error(faultText(t, e));
    } finally {
      lock.current = false;
    }
  }

  const title = stage === "closed" ? closedWord : t(`att.stage.${stage}.t`);
  // The quiet ones (ask for help, cancel) sit apart from the main action.
  const canHelp = canSupportAttendance(it, "client") && stage !== "review" && stage !== "closed" && stage !== "done";
  const canCancel = canCancelAttendance(it);
  const subRaw =
    stage === "choose"
      ? t("att.stage.choose.s", { name })
      : stage === "visitPay"
        ? t("att.stage.visitPay.s", { label: it.selected !== null ? it.options[it.selected]?.label ?? "" : "" })
        : stage === "confirmed"
          ? t("att.stage.confirmed.s", { name })
          : stage === "closed"
            ? it.reason
            : t(`att.stage.${stage}.s`);

  return (
    <article className={`wsx-case wsx-case--att${stage === "choose" ? " is-choose" : ""}`} data-case={it.uid} data-kind="att" data-status={it.status}>
      <span className="wsx-case__ic" aria-hidden><Gavel /></span>
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{t("att.title")}</b>
          <span className={pill(checking && (stage === "pay" || stage === "visitPay") ? "warn" : tone)}>{checking && (stage === "pay" || stage === "visitPay") ? t("doc.checking") : title}</span>
        </div>
        <span className="wsx-case__meta">
          {it.direction ? <span>{t.has(`dir.${it.direction}`) ? t(`dir.${it.direction}`) : humanText(it.direction)}</span> : null}
          {it.advocate ? <span><UserRound aria-hidden />{it.advocate}</span> : null}
          {it.createdAt ? <span>{shortDateTime(it.createdAt, locale)}</span> : null}
        </span>
        {subRaw ? <span className="wsx-case__s">{subRaw}</span> : null}
        {stage === "confirmed" || stage === "travel" || stage === "arrived" || stage === "choose" || stage === "visitPay" ? (
          <span className="wsx-case__dest">
            <MapPin aria-hidden />
            {it.destination ? <span><b>{t("att.destination")}:</b> {it.destination}</span> : <span>{t("att.noDestination")}</span>}
          </span>
        ) : null}
        {(stage === "choose" || stage === "visitPay") && Number.isFinite(hold) ? (
          <span className={`wsx-hold${hold < 120 ? " is-late" : ""}`} role="timer" aria-live="off">
            <Clock aria-hidden />
            {holdOver ? t("att.holdOver") : t("att.holdLeft", { t: fmtCountdown(hold) })}
          </span>
        ) : null}

        {stage === "choose" ? (
          <div className="wsx-visit">
            <p className="wsx-field__l" id={`wsx-opt-${it.uid}`}>{t("att.options")}</p>
            <div className="wsx-opts" role="radiogroup" aria-labelledby={`wsx-opt-${it.uid}`}>
              {it.options.map((o, i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={option === i}
                  className={`wsx-opt${option === i ? " on" : ""}`}
                  onClick={() => setOption(i)}
                  disabled={busy || holdOver || it.selected !== null}
                  data-ai-id={`sos.att.option.${i}`}
                >
                  <span className="wsx-opt__l">{o.label}</span>
                  <b className="wsx-opt__p">{sum(t, o.price)}</b>
                </button>
              ))}
            </div>
            {tried && option === null ? <span className="wsx-err" role="alert">{t("att.needOption")}</span> : null}
            <label className="wsx-field">
              <span className="wsx-field__l">{t("att.destLabel")}</span>
              <input className="wsx-input" value={dest} maxLength={DEST_MAX} onChange={(e) => setDest(e.target.value)} placeholder={t("att.destPh")} disabled={busy || holdOver} />
            </label>
            {providers && opts.length > 1 ? <PayProviderPicker options={opts} value={chosenProvider} onChange={setProvider} disabled={busy || holdOver} aiId="sos.att.provider" /> : null}
            <p className="wsx-note">{t("att.lateNote")}</p>
          </div>
        ) : null}
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
      <div className="wsx-case__acts">
        {stage === "pay" && it.paymentUrl ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => (rememberCase("att", it.uid), goToPaymentPage(it.paymentUrl))}>
            {t("doc.payNow")}
          </button>
        ) : null}
        {stage === "visitPay" && it.checkoutUrl && !holdOver ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => (rememberCase("att", it.uid), goToPaymentPage(it.checkoutUrl))}>
            {t("doc.payNow")}
          </button>
        ) : null}
        {stage === "choose" ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={payVisit} disabled={busy || holdOver} data-ai-id="sos.att.pay">
            {busy ? t("doc.paying") : option !== null && it.options[option] ? t("att.payTotal", { price: sum(t, it.options[option].price) }) : t("att.payVisit")}
          </button>
        ) : null}
        {stage === "consult" && it.roomId ? (
          <Link className="btn btn--pri btn--sm" href={`/portal/chat/${it.roomId}`} data-ai-id="sos.att.room">
            <MessageSquareText />
            {it.activeCallId ? t("att.backToCall") : t("att.openRoom")}
          </Link>
        ) : null}
        {stage === "search" || stage === "waiting" ? (
          <a className="btn btn--line btn--sm" href={HOTLINE_TEL}>
            <Phone />
            {t("common.callOperator")}
          </a>
        ) : null}
        {stage === "pay" || stage === "visitPay" || stage === "search" || stage === "waiting" ? (
          <button type="button" className="btn btn--line btn--sm" onClick={refresh.run} disabled={refresh.busy} data-ai-id="sos.att.check">
            <RefreshCw className={refresh.busy ? "wsx-spin" : undefined} />
            {stage === "pay" || stage === "visitPay" ? t("doc.check") : t("common.refresh")}
          </button>
        ) : null}
        {stage === "review" ? (
          <Link className="btn btn--line btn--sm" href="/portal/client/support" data-ai-id="sos.att.help">
            <LifeBuoy />
            {t("att.helpCentre")}
          </Link>
        ) : null}
        {canHelp || canCancel ? (
          <span className="wsx-case__more">
            {canHelp ? (
              <button type="button" className="btn btn--line btn--sm wsx-btn-quiet" onClick={askSupport} disabled={supportSent} data-ai-id="sos.att.support">
                {supportSent ? <Check /> : <Headset />}
                {supportSent ? t("att.supportSent") : t("att.support")}
              </button>
            ) : null}
            {canCancel ? (
              <button type="button" className="btn btn--line btn--sm wsx-btn-quiet" onClick={() => setCancelOpen(true)} data-ai-id="sos.att.cancel">
                {t("att.cancel")}
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
      <CancelReasonDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onSubmit={async (pick) => {
          await cancelAttendance(it.uid, pick);
          setCancelOpen(false);
          notify.success(t("att.cancelledToast"));
          await onChanged();
        }}
      />
    </article>
  );
}
