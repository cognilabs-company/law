"use client";

import "./wsos.css";
import "./clientSos.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, Car, Check, CircleCheckBig, Clock, Copy, CreditCard, Download, FileText, Gavel, Headset, LifeBuoy, MapPin, MessageSquareText, Phone, PhoneCall, PhoneOff, RefreshCw, UserRoundSearch } from "lucide-react";
import { Link } from "@/i18n/navigation";
import PayProviderPicker, { type PickOption } from "@/components/payments/PayProviderPicker";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { useHotline } from "@/lib/contact";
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
  getAttendance,
  secondsLeft,
  startAttendance,
  type Direction,
  type AttendanceItem,
  type Provider,
  type UrgentDocItem,
} from "@/lib/services/workspaceSos";
import { canCancelSos, cancelMySos, needsOperator, operatorCallOf, sosStage, type OperatorCall, type SosRecord } from "@/lib/services/clientSos";
import { endMeeting, getCall } from "@/lib/services/backend";
import { docFileName, getDocFile, type FileKind } from "@/lib/services/sosDocWork";
import { fetchAndDeliver } from "@/lib/download";
import { followCase, readyMicrophone } from "@/lib/sosCall";
import OperatorReach from "./OperatorReach";
import SosContact from "./SosContact";
import TrialPill from "./TrialPill";
import { useDocWork } from "./useDocWork";
import { getPayment, type PaymentInfo } from "@/lib/services/clickCheckout";
import { renewCheckout } from "@/lib/services/planCheckout";
import { isAborted, logApiError } from "@/lib/http";
import CancelReasonDialog from "./CancelReasonDialog";
import { caseHead, docTitle, faultText, sum } from "./format";
import { rememberCase } from "./pending";
import { useNow } from "./useNow";
import { Face, Tile, type Tone as Shade } from "@/components/ui/fresh";

import { freeText, humanText } from "@/lib/humanText";
type Tone = "red" | "blue" | "warn" | "ok" | "gray";
const SHADE: Record<Tone, Shade> = { red: "rose", blue: "blue", warn: "amber", ok: "green", gray: "slate" };
const shade = (tone: Tone) => `t-${SHADE[tone]}`;

// The stops of a case; the lit one is where it stands now (-1: it is over
// without having arrived). The words are beside it, so the road is a picture.
const ROADS = {
  att: [CreditCard, UserRoundSearch, MessageSquareText, Car, CircleCheckBig],
  doc: [CreditCard, UserRoundSearch, FileText, CircleCheckBig],
  sos: [Headset, CreditCard, UserRoundSearch, Car, CircleCheckBig],
} as const;
// A trial is never paid for, so its road has no such stop.
function Road({ kind, at: from, trial }: { kind: keyof typeof ROADS; at: number; trial?: boolean }) {
  if (from < 0) return null;
  const stops = trial ? ROADS[kind].slice(1) : ROADS[kind];
  const at = trial ? Math.max(0, from - 1) : from;
  return (
    <span className="sc-road" aria-hidden>
      {stops.map((Ic, i) => (
        <i key={i} className={i < at || at === stops.length - 1 ? "done" : i === at ? "now" : undefined}><Ic /></i>
      ))}
    </span>
  );
}
const ATT_AT: Record<string, number> = { calling: 2, pay: 0, search: 1, waiting: 1, consult: 2, choose: 3, visitPay: 3, confirmed: 3, travel: 3, arrived: 3, done: 4 };
const DOC_AT: Record<string, number> = { payment_pending: 0, ready_for_assignment: 1, lawyer_offered: 1, assigned: 2, completed: 3 };
const SOS_AT: Record<string, number> = { ringing: 0, waiting: 0, operator: 0, open: 0, pay: 1, search: 2, offered: 2, assigned: 2, travel: 3, arrived: 3, done: 4 };
/** How far a case has come, 0..1, for a line too small for its road. */
export function progressOf(kind: "doc" | "att" | "sos", status: string): number {
  const at = kind === "doc" ? DOC_AT[status] : kind === "att" ? ATT_AT[attendanceStage(status)] : SOS_AT[sosStage(status)];
  return ((at ?? 0) + 1) / ROADS[kind].length;
}
export const caseHref = (id: string) => `/portal/client/sos/${encodeURIComponent(id)}`;

// The way to the case's own page; the page itself draws the card without it.
function Details({ id, own }: { id: string; own?: boolean }) {
  const t = useTranslations("wsos");
  if (own) return null;
  return (
    <Link className="cx-link wsx-case__go" href={caseHref(id)} data-ai-id="sos.case.details">
      {t("case.details")}
      <ArrowRight aria-hidden />
    </Link>
  );
}

// The client's SOS cases (§4: an existing case first — status, the
// relevant time, who is assigned, one primary action). Payment and delivery
// are separate lines; "Checking payment" stays until the server says.
export default function ClientCaseCards({
  docs,
  att,
  sos,
  providers,
  checking,
  onChanged,
  own,
}: {
  docs: UrgentDocItem[];
  att: AttendanceItem[];
  sos: SosRecord[];
  providers: PickOption[] | null;
  checking: string;
  onChanged: () => Promise<void>;
  /** On the case's own page: no link to it. */
  own?: boolean;
}) {
  const ticking = att.some((a) => !!a.holdUntil || !!a.ringUntil) || docs.some((d) => !!d.deadlineAt);
  const now = useNow(ticking);
  return (
    <div className="wsx-cases">
      {att.map((a) => (
        <AttendanceCard key={a.uid} it={a} now={now} providers={providers} checking={checking === a.uid} onChanged={onChanged} own={own} />
      ))}
      {docs.map((d) => (
        <DocCard key={d.key} it={d} now={now} checking={checking === d.key} onChanged={onChanged} own={own} />
      ))}
      {sos.map((r) => (
        <SosCard key={r.id} it={r} checking={checking === r.id} onChanged={onChanged} own={own} />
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

// Whether the operator's in-app call is on, over, or never connected. Read
// from the call itself, and again whenever the case is.
function useOperatorCall(it: SosRecord): OperatorCall {
  const [call, setCall] = useState<{ id: string; state: OperatorCall }>({ id: "", state: "unknown" });
  const on = sosStage(it.status) === "operator" && !!it.roomId && !!it.callId;
  useEffect(() => {
    if (!on) return;
    let alive = true;
    getCall(it.roomId, it.callId).then(
      (c) => alive && setCall({ id: it.callId, state: operatorCallOf(c.status, c.participants.find((p) => p.role === "client")?.status) }),
      (e) => alive && logApiError("sos.call", e),
    );
    return () => {
      alive = false;
    };
  }, [on, it]);
  return on && call.id === it.callId ? call.state : "unknown";
}

// The operator's payment for this case: its amount and where it stands.
function useCasePayment(it: SosRecord): PaymentInfo | null {
  const [pay, setPay] = useState<PaymentInfo | null>(null);
  const on = sosStage(it.status) === "pay" && !!it.paymentId;
  useEffect(() => {
    if (!on) return;
    const ctl = new AbortController();
    getPayment(it.paymentId, ctl.signal).then(setPay, (e) => !isAborted(e) && logApiError("sos.payment", e));
    return () => ctl.abort();
  }, [on, it]);
  return on && pay?.id === it.paymentId ? pay : null;
}

// A call for help (§4 A). The words follow the case's exact state: an
// operator taking it is not an advocate being assigned, and "no call is
// connected yet" is said only while no operator has taken it.
function SosCard({ it, checking, onChanged, own }: { it: SosRecord; checking: boolean; onChanged: () => Promise<void>; own?: boolean }) {
  const { hotlineTel } = useHotline();
  const t = useTranslations("wsos");
  const locale = useLocale();
  const refresh = useRefresh(onChanged);
  const stage = sosStage(it.status);
  const head = caseHead(t, it);
  const call = useOperatorCall(it);
  const pay = useCasePayment(it);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const reaching = stage === "ringing" || stage === "waiting";
  const paying = stage === "pay";
  const verifying = paying && (checking || pay?.status === "paid" || it.paymentStatus === "paid");

  // The first link was sent with the notification and lives 20 minutes: a
  // fresh one for the same payment is asked for on every press.
  async function openPayment() {
    if (busy || !it.paymentId) return;
    setBusy(true);
    setErr("");
    try {
      const url = await renewCheckout(pay?.method ?? "", it.paymentId);
      if (url) {
        rememberCase("sos", it.id);
        goToPaymentPage(url, it.paymentId, pay?.amount ?? 0);
        return;
      }
      // No link for a payment that is already in: the case is read again.
      await onChanged();
      if (pay?.status !== "paid") setErr(t("op.payFail"));
    } catch (e) {
      logApiError("sos.pay", e);
      setErr(faultOf(e) === "conflict" || faultOf(e) === "retry" ? t("op.payFail") : faultText(t, e));
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`wsx-case sc ${shade(verifying ? "warn" : head.tone)}`} data-case={it.id} data-kind="sos" data-status={it.status}>
      {it.operator ? <Face name={it.operator} px={52} badge={<Headset />} badgeTone="rose" /> : <Tile tone="rose" px={52}><Headset /></Tile>}
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{head.title}</b>
          <span className="sc-state">{verifying ? t("doc.checking") : head.status}</span>
        </div>
        <Road kind="sos" at={SOS_AT[stage] ?? -1} />
        <span className="wsx-case__meta">
          {it.ref ? <span>{t("op.ref", { ref: it.ref })}</span> : null}
          {it.createdAt ? <span>{t("op.opened", { time: shortDateTime(it.createdAt, locale) })}</span> : null}
          {it.operator ? <span><Headset aria-hidden />{t("op.operatorName", { name: it.operator })}</span> : null}
        </span>
        {reaching ? <OperatorReach /> : <span className="wsx-case__s">{call === "unknown" ? head.note : t(`op.call.${call}`)}</span>}
        {paying && pay && pay.amount > 0 ? (
          <span className="wsx-case__sum">
            {t("doc.price")}: <b>{sum(t, pay.amount)}</b>
          </span>
        ) : null}
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
      <div className="wsx-case__acts">
        {paying && it.paymentId && !verifying ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={openPayment} disabled={busy} aria-busy={busy || undefined} data-ai-id="sos.op.pay">
            {busy ? t("doc.paying") : pay && pay.amount > 0 ? t("att.payTotal", { price: sum(t, pay.amount) }) : t("op.payNow")}
          </button>
        ) : null}
        {call === "live" ? (
          <Link className="btn btn--pri btn--sm" href={`/portal/chat/${it.roomId}?join=${encodeURIComponent(it.callId)}`} data-ai-id="sos.op.join">
            <PhoneCall />
            {t("op.joinCall")}
          </Link>
        ) : it.roomId && stage !== "done" && stage !== "cancelled" && stage !== "falseAlarm" && stage !== "expired" ? (
          <Link className={`btn btn--sm ${paying ? "btn--line" : "btn--pri"}`} href={`/portal/chat/${it.roomId}`} data-ai-id="sos.op.room">
            <MessageSquareText />
            {t("att.openRoom")}
          </Link>
        ) : null}
        {needsOperator(stage) && !reaching && call !== "live" ? (
          <a className={`btn btn--sm ${it.roomId ? "btn--line" : "btn--pri"}`} href={hotlineTel}>
            <Phone />
            {t("common.callOperator")}
          </a>
        ) : null}
        {paying ? (
          <button type="button" className="btn btn--line btn--sm" onClick={refresh.run} disabled={refresh.busy} data-ai-id="sos.op.check">
            <RefreshCw className={refresh.busy ? "wsx-spin" : undefined} />
            {t("doc.check")}
          </button>
        ) : null}
        <span className="wsx-case__more">
          {canCancelSos(it) && !verifying ? (
            <button type="button" className="btn btn--line btn--sm wsx-btn-quiet" onClick={() => setCancelOpen(true)} data-ai-id="sos.op.cancel">
              {paying ? t("op.declinePay") : t("op.cancel")}
            </button>
          ) : null}
          <Details id={it.id} own={own} />
        </span>
      </div>
      <CancelReasonDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        note={null}
        onSubmit={async (pick) => {
          // The route keeps a text note, so the picked reason goes in words.
          await cancelMySos(it.id, pick.reason || t(`cancel.reason.${pick.reason_code}`));
          setCancelOpen(false);
          notify.success(t("op.cancelledToast"));
          await onChanged();
        }}
      />
    </article>
  );
}

function DocCard({ it, now, checking, onChanged, own }: { it: UrgentDocItem; now: number; checking: boolean; onChanged: () => Promise<void>; own?: boolean }) {
  const { hotlineTel } = useHotline();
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
  const searching = st === "ready_for_assignment" || st === "lawyer_offered";
  // The advocate's window opens a room for both sides once the case is taken.
  const { ws } = useDocWork(it.key, st === "assigned");
  const room = ws?.item.roomId || it.roomId;
  const done = ws?.item.status === "completed" && st === "assigned";
  useEffect(() => {
    if (done) void onChanged();
  }, [done, onChanged]);
  const [getting, setGetting] = useState<FileKind | "">("");
  async function getFile(kind: FileKind) {
    if (getting) return;
    setGetting(kind);
    if (!(await fetchAndDeliver(() => getDocFile(it, kind), docFileName(docTitle(t, it.code, it.title), kind), true))) notify.error(t("doc.fileFail"));
    setGetting("");
  }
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
    <article className={`wsx-case sc ${shade(paying && checking ? "warn" : tone)}`} data-case={it.key} data-kind="doc" data-status={it.status}>
      {it.advocate ? <Face name={it.advocate} px={52} badge={<FileText />} badgeTone="blue" /> : <Tile tone="blue" px={52}><FileText /></Tile>}
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{docTitle(t, it.code, it.title)}</b>
          <span className="sc-state">{paying && checking ? t("doc.checking") : t(`doc.status.${st}`)}</span>
        </div>
        <Road kind="doc" at={DOC_AT[st] ?? -1} trial={it.trial} />
        <span className="wsx-case__meta">
          {it.trial ? <TrialPill /> : it.price !== null ? <span>{sum(t, it.price)}</span> : null}
          {it.deadlineAt && st !== "completed" && !paying ? (
            <span className={left < 900 ? "is-late" : ""}>
              <Clock aria-hidden />
              {t("doc.dueBy", { time: shortDateTime(it.deadlineAt, locale) })}
              {Number.isFinite(left) && left > 0 ? ` · ${t("common.left", { t: fmtCountdown(left) })}` : ""}
            </span>
          ) : null}
          {it.advocate ? <span>{it.advocate}</span> : null}
        </span>
        {paying ? <span className="wsx-case__s">{t("doc.draftNote")}</span> : null}
        {searching ? <span className="wsx-case__s">{t(it.trial ? "doc.searchTrial" : "doc.searchNote")}</span> : null}
        {st === "assigned" ? <span className="wsx-case__s">{t("doc.workNote")}</span> : null}
        {st === "assigned" && room ? <SosContact roomId={room} peer="advocate" name={it.advocate} subject={docTitle(t, it.code, it.title)} /> : null}
        {st === "review_required" ? <span className="wsx-case__s">{t("doc.reviewNote")}</span> : null}
        {st === "expired" || st === "cancelled" ? <span className="wsx-case__s">{it.reason ? freeText(it.reason, "reason") : t(st === "expired" ? "doc.expiredNote" : "doc.cancelledNote")}</span> : null}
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
        {st === "completed" && it.files.docx ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => void getFile("docx")} disabled={!!getting} aria-busy={getting === "docx" || undefined} data-ai-id="sos.doc.docx">
            <Download />
            {t("doc.getDocx")}
          </button>
        ) : null}
        {st === "completed" && it.files.pdf ? (
          <button type="button" className="btn btn--line btn--sm" onClick={() => void getFile("pdf")} disabled={!!getting} aria-busy={getting === "pdf" || undefined} title={t("doc.pdfHint")} data-ai-id="sos.doc.pdf">
            <Download />
            {t("doc.getPdf")}
          </button>
        ) : null}
        {st === "completed" && it.result ? (
          <>
            <button type="button" className={`btn ${it.files.docx ? "btn--line" : "btn--pri"} btn--sm`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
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
        {searching || st === "review_required" ? (
          <a className="btn btn--line btn--sm" href={hotlineTel} data-ai-id="sos.doc.call">
            <Phone />
            {t("common.callOperator")}
          </a>
        ) : null}
        {own ? null : (
          <span className="wsx-case__more">
            <Details id={it.key} />
          </span>
        )}
      </div>
    </article>
  );
}

function AttendanceCard({ it, now, providers, checking, onChanged, own }: { it: AttendanceItem; now: number; providers: PickOption[] | null; checking: boolean; onChanged: () => Promise<void>; own?: boolean }) {
  const { hotlineTel } = useHotline();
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
  const ringLeft = stage === "calling" && it.ringUntil ? secondsLeft(it.ringUntil, now) : Number.NaN;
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
  const closedByClient = it.status === "cancelled" || it.status === "canceled";
  const closedWord = it.status === "expired" ? t("att.expired") : closedByClient ? t("att.cancelled") : t("att.stage.closed.t");

  async function payVisit() {
    setTried(true);
    if (option === null || lock.current || holdOver) return;
    if (!it.trial && providers && !opts.length) return setErr(t("doc.noProvider"));
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      const r = await attendanceCheckout(it.uid, { option, provider: it.trial ? "click" : chosenProvider, destination: dest !== it.destination ? dest : undefined });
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
  // A consultation whose call was never opened: the same request made again
  // brings the call back (never by itself, only on this press).
  const silent = stage === "consult" && it.trial && !it.activeCallId && !it.answeredAt;
  async function redial() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      if (!(await readyMicrophone())) return setErr(t("att.micDenied"));
      const offer = (await getAttendance()).catalog.find((c) => c.direction === it.direction);
      if (!offer) return setErr(t("common.error"));
      const r = await startAttendance({ direction: it.direction as Direction, revision: offer.revision, description: it.description, destination: it.destination, provider: "subscription" });
      followCase(r.item);
    } catch (e) {
      setErr(faultText(t, e));
    } finally {
      await onChanged();
      lock.current = false;
      setBusy(false);
    }
  }
  // Hanging up while nobody has answered ends the case on the server too.
  async function hangUp() {
    if (lock.current || !it.activeCallId) return;
    lock.current = true;
    setBusy(true);
    try {
      await endMeeting(it.roomId, it.activeCallId);
    } catch (e) {
      if (faultOf(e) !== "conflict" && faultOf(e) !== "gone") notify.error(faultText(t, e));
    } finally {
      await onChanged();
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
  const canHelp = canSupportAttendance(it, "client") && stage !== "review" && stage !== "closed" && stage !== "done" && stage !== "calling";
  const canCancel = canCancelAttendance(it);
  const subRaw =
    stage === "choose"
      ? t("att.stage.choose.s", { name })
      : stage === "visitPay"
        ? t("att.stage.visitPay.s", { label: it.selected !== null ? it.options[it.selected]?.label ?? "" : "" })
        : stage === "confirmed"
          ? t("att.stage.confirmed.s", { name })
          : stage === "closed"
            ? (it.operatorHelp ? t("att.nobody") : it.reason) || (it.status === "expired" ? t("att.expiredNote") : closedByClient ? t("att.cancelledNote") : "")
            : stage === "consult" && (it.trial || it.answeredAt)
              ? it.activeCallId ? t("att.talking") : silent ? "" : t("att.talked")
              : t(`att.stage.${stage}.s`);

  return (
    <article className={`wsx-case wsx-case--att sc ${shade(tone)}${stage === "choose" ? " is-choose" : ""}`} data-case={it.uid} data-kind="att" data-status={it.status}>
      {it.advocate ? <Face name={it.advocate} px={52} badge={<Gavel />} badgeTone="violet" /> : <Tile tone="violet" px={52}><Gavel /></Tile>}
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{t("att.title")}</b>
          <span className="sc-state">{checking && (stage === "pay" || stage === "visitPay") ? t("doc.checking") : title}</span>
        </div>
        {(stage === "choose" || stage === "visitPay") && Number.isFinite(hold) ? (
          <span className={`wsx-hold sc-hold${hold < 120 ? " is-late" : ""}`} role="timer" aria-live="off">
            <Clock aria-hidden />
            {holdOver ? t("att.holdOver") : t("att.holdLeft", { t: fmtCountdown(hold) })}
          </span>
        ) : null}
        {stage === "calling" ? (
          <span className="sc-ring" role="timer" aria-live="off">
            <i aria-hidden><PhoneCall /></i>
            {ringLeft > 0 ? t("att.ringLeft", { t: fmtCountdown(ringLeft) }) : t("att.calling")}
          </span>
        ) : null}
        <Road kind="att" at={ATT_AT[stage] ?? -1} trial={it.trial} />
        <span className="wsx-case__meta">
          {it.trial ? <TrialPill /> : null}
          {it.direction ? <span>{t.has(`dir.${it.direction}`) ? t(`dir.${it.direction}`) : humanText(it.direction)}</span> : null}
          {it.advocate && stage !== "choose" && stage !== "confirmed" ? <span>{it.advocate}</span> : null}
          {it.createdAt ? <span>{shortDateTime(it.createdAt, locale)}</span> : null}
        </span>
        {subRaw ? <span className="wsx-case__s">{subRaw}</span> : null}
        {stage === "confirmed" || stage === "travel" || stage === "arrived" || stage === "visitPay" ? (
          <span className="wsx-case__dest">
            <MapPin aria-hidden />
            {it.destination ? <span><b>{t("att.destination")}:</b> {it.destination}</span> : <span>{t("att.noDestination")}</span>}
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
                  <span className="sc-dot" aria-hidden><Check /></span>
                  <span className="wsx-opt__l">{o.label}</span>
                  <b className="wsx-opt__p">{sum(t, o.price)}</b>
                </button>
              ))}
            </div>
            {tried && option === null ? <span className="wsx-err" role="alert">{t("att.needOption")}</span> : null}
            <label className="wsx-field">
              <span className="wsx-field__l">{t("att.destLabel")}</span>
              <span className="sc-in"><MapPin aria-hidden /><input className="wsx-input" value={dest} maxLength={DEST_MAX} onChange={(e) => setDest(e.target.value)} placeholder={t("att.destPh")} disabled={busy || holdOver} /></span>
            </label>
            {!it.trial && providers && opts.length > 1 ? <PayProviderPicker options={opts} value={chosenProvider} onChange={setProvider} disabled={busy || holdOver} aiId="sos.att.provider" /> : null}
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
            {it.trial ? t("att.confirmVisit") : busy ? t("doc.paying") : option !== null && it.options[option] ? t("att.payTotal", { price: sum(t, it.options[option].price) }) : t("att.payVisit")}
          </button>
        ) : null}
        {(stage === "calling" || (stage === "consult" && (it.trial || it.answeredAt))) && it.activeCallId ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => followCase(it)} data-ai-id="sos.att.join">
            <PhoneCall />
            {t("att.backToCall")}
          </button>
        ) : null}
        {silent ? (
          <button type="button" className="btn btn--pri btn--sm" onClick={() => void redial()} disabled={busy} data-ai-id="sos.att.redial">
            <PhoneCall />
            {t(busy ? "att.calling" : "att.call")}
          </button>
        ) : null}
        {stage === "calling" ? (
          <button type="button" className="btn btn--line btn--sm" onClick={() => void hangUp()} disabled={busy || !it.activeCallId} data-ai-id="sos.att.hangup">
            <PhoneOff />
            {t("att.hangUp")}
          </button>
        ) : null}
        {stage === "consult" && it.roomId && !(it.trial || it.answeredAt) ? (
          <Link className="btn btn--pri btn--sm" href={`/portal/chat/${it.roomId}`} data-ai-id="sos.att.room">
            <MessageSquareText />
            {it.activeCallId ? t("att.backToCall") : t("att.openRoom")}
          </Link>
        ) : null}
        {stage === "search" || stage === "waiting" ? (
          <a className="btn btn--line btn--sm" href={hotlineTel}>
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
        {canHelp || canCancel || !own ? (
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
            <Details id={it.uid} own={own} />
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
