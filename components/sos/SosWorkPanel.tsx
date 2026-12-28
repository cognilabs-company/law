"use client";

import "./wsos.css";
import "./work1228.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Banknote, Check, ChevronDown, ChevronRight, CircleCheck, CloudOff, Download, FileText, Gavel, Headset, Info, MapPin, MessageSquareText, Navigation, PhoneIncoming, Quote, RefreshCw, RotateCcw, Siren, UserCheck, type LucideIcon } from "lucide-react";
import { Ring, Tile, type Tone } from "@/components/ui/fresh";
import { Link } from "@/i18n/navigation";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { shortDateTime } from "@/lib/date";
import { isAborted, isRouteMissing, logApiError } from "@/lib/http";
import { fetchAndDeliver } from "@/lib/download";
import { docFileName, getDocFile } from "@/lib/services/sosDocWork";
import { joinSosCall } from "@/lib/sosCall";
import { notify } from "@/lib/toast";
import { usePoll } from "@/lib/useSupportEvents";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import {
  attendanceDecision,
  attendanceSupport,
  canSupportAttendance,
  DEST_MAX,
  faultOf,
  fmtCountdown,
  getAttendance,
  getPractice,
  getProSos,
  getUrgentDocs,
  isDirection,
  isPlainSos,
  nextProStep,
  secondsLeft,
  setProStep,
  type AttendanceItem,
  type Practice,
  type ProSosCase,
  type ProSosQueue,
  type UrgentDocItem,
} from "@/lib/services/workspaceSos";
import DocDesk from "./DocDesk";
import OfferActions, { SOS_CHANGED } from "./OfferActions";
import { DUTY_CHANGED, nextShiftText } from "./dutyText";
import { docTitle, faultText, offerSummary, situation } from "./format";
import TrialPill from "./TrialPill";
import { useNow } from "./useNow";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

const KNOWN = ["payment_pending", "ready_for_assignment", "lawyer_offered", "calling", "consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived", "completed", "review_required", "expired", "cancelled"];
const statusKey = (s: string) => (KNOWN.includes(s) ? s : s === "canceled" ? "cancelled" : "other");
const FINISHED = ["completed", "expired", "cancelled", "canceled"];

// The advocate's SOS work (§3–4, pro side): offers waiting for an answer,
// urgent documents to draft and deliver, consultations to decide and visits
// to attend. Duty status sits in the head with a way to its settings.
// Re-read on every SOS event, after a socket resync and after an answer.
export default function SosWorkPanel() {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [docs, setDocs] = useState<UrgentDocItem[] | null>(null);
  const [att, setAtt] = useState<AttendanceItem[] | null>(null);
  const [templates, setTemplates] = useState<Record<string, string>>({});
  const [practice, setPractice] = useState<Practice | null>(null);
  // Open offers and the operator's calls for help, from the same queue.
  const [queue, setQueue] = useState<ProSosQueue>({ offers: [], cases: [] });
  const [missing, setMissing] = useState(false);
  // A list read that failed for a reason worth retrying (server error, no
  // network); `offline` picks the sentence.
  const [failed, setFailed] = useState<{ offline: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // Set once the first read has come back (well or not): until then the
  // panel shows its skeleton, after it never again.
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const [d, a, p, q] = await Promise.allSettled([getUrgentDocs(signal), getAttendance(signal), getPractice(signal), getProSos(signal)]);
    if ((d.status === "rejected" && isAborted(d.reason)) || (a.status === "rejected" && isAborted(a.reason))) return;
    if (d.status === "fulfilled") {
      setDocs(d.value.items);
      setTemplates(Object.fromEntries(d.value.catalog.map((c) => [c.code, c.templateUrl])));
    }
    else logApiError("sos.work.docs", d.reason);
    if (a.status === "fulfilled") setAtt(a.value.items);
    else logApiError("sos.work.att", a.reason);
    if (p.status === "fulfilled") setPractice(p.value);
    if (q.status === "fulfilled") setQueue(q.value);
    else logApiError("sos.work.queue", q.reason);
    // Neither SOS route on this server: the section stays out of the way.
    setMissing(d.status === "rejected" && a.status === "rejected" && isRouteMissing(d.reason) && isRouteMissing(a.reason));
    const faults = [d, a, q].filter((r): r is PromiseRejectedResult => r.status === "rejected" && !isRouteMissing(r.reason)).map((r) => r.reason);
    setFailed(faults.length ? { offline: faults.some((e) => faultOf(e) === "offline") } : null);
    setReady(true);
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    const re = () => void load();
    const off = subscribeUserEvents((ev) => {
      if (/^(sos|workspace|urgent|attendance)[._]|^call\.(ended|answered)$/.test(String(ev.event)) || /sos|attendance|urgent/.test(String((ev.notification as { kind?: string } | undefined)?.kind ?? ""))) re();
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

  // Offers and cases move without an event for this page: look again.
  const hot = !!att?.some((a) => a.status === "calling" || a.status === "consulting");
  usePoll(() => void load(), hot ? 5_000 : 20_000, ready && !missing);

  if (missing) return null;
  const allDocs = docs ?? [];
  const allAtt = att ?? [];
  const offers = queue.offers.map((o) => {
    const doc = o.kind === "urgent_document";
    const visit = o.kind === "urgent_attendance";
    const title = visit ? t("att.title") : offerSummary(t, o) || t(doc ? "doc.title" : "offer.kind.other");
    return { kind: doc ? ("doc" as const) : ("att" as const), id: o.sosId, sosId: o.sosId, title, text: isDirection(o.direction) ? t(`dir.${o.direction}`) : "", trial: o.trial, deadline: o.deadlineAt };
  });
  const calls = queue.cases.filter((c) => isPlainSos(c) && !FINISHED.includes(c.status));
  const workDocs = allDocs.filter((d) => d.status !== "lawyer_offered" && !FINISHED.includes(d.status));
  const workAtt = allAtt.filter((a) => a.status !== "lawyer_offered" && !FINISHED.includes(a.status));
  const history = [...allDocs.filter((d) => FINISHED.includes(d.status)).map((d) => ({ id: d.key, title: docTitle(t, d.code, d.title), status: d.status, at: d.createdAt, doc: d.files.docx ? d : null })), ...allAtt.filter((a) => FINISHED.includes(a.status)).map((a) => ({ id: a.uid, title: t("att.title"), status: a.status, at: a.createdAt, doc: null })), ...queue.cases.filter((c) => isPlainSos(c) && FINISHED.includes(c.status)).map((c) => ({ id: c.sosId, title: c.title || situation(t, c.kind), status: c.status, at: c.createdAt, doc: null }))];
  const loading = !ready;
  // Nothing could be read at all: an error block with a retry instead of
  // the list; one list missing (or a refresh that failed over old data): a
  // warning row above what is shown. "No SOS work" is said only when every
  // read succeeded.
  const nothingRead = docs === null && att === null;
  const failAll = ready && !!failed && nothingRead;
  const failSome = ready && !!failed && !nothingRead;
  const nothing = ready && !failed && !offers.length && !calls.length && !workDocs.length && !workAtt.length;
  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      await load();
    } finally {
      setBusy(false);
    }
  }
  const dutyTone: Tone = !practice?.onDuty ? "slate" : practice.active === false ? "amber" : "green";
  const dutyText = !practice ? "" : !practice.onDuty ? t("pro.offNow") : practice.active === false ? t("pro.inactiveNow") : t("pro.activeNow");
  const nextDuty = practice ? nextShiftText(t, practice, locale, new Date()) : "";

  // One job at a time: what runs out first is on top and open.
  const jobs: Job[] = [
    ...calls.map((c): Job => ({ key: c.sosId, kind: "call", title: c.title || situation(t, c.kind), sub: isDirection(c.direction) ? t(`dir.${c.direction}`) : "", status: c.status, from: c.createdAt, until: "", el: <CallWork it={c} onChanged={load} /> })),
    ...workDocs.map((d): Job => ({ key: d.key, kind: "doc", title: docTitle(t, d.code, d.title), sub: d.client, status: d.status, from: d.createdAt, until: d.deadlineAt, el: <DocWork it={d} templateUrl={templates[d.code] ?? ""} onChanged={load} /> })),
    ...workAtt.map((a): Job => ({ key: a.uid, kind: "visit", title: t("att.title"), sub: a.client || (isDirection(a.direction) ? t(`dir.${a.direction}`) : ""), status: a.status, from: a.createdAt, until: a.status === "calling" ? a.ringUntil : a.holdUntil, el: <VisitWork it={a} onChanged={load} /> })),
  ].sort((x, y) => (x.until || "9").localeCompare(y.until || "9"));
  const current = jobs.find((j) => j.key === picked) ?? jobs[0];
  const many = jobs.length > 1;

  return (
    <section className="wsx-work swk" aria-labelledby="wsx-work-h" data-ai-id="sos.work">
      <div className="swk-head">
        <h2 id="wsx-work-h">{t("work.title")}</h2>
        <Link className={`swk-duty t-${practice ? dutyTone : "slate"}`} href="/portal/advocate/profile?tab=work#duty" title={t("pro.settings")}>
          {practice ? (
            <>
              <i className={practice.onDuty && practice.active !== false ? "fx-live" : undefined} aria-hidden />
              <span><span data-ai-id="sos.work.duty">{dutyText}</span>{nextDuty ? <small>{nextDuty}</small> : null}</span>
              <span className="sr-only">{t("pro.settings")}</span>
            </>
          ) : (
            <span>{t("pro.settings")}</span>
          )}
          <ChevronRight aria-hidden />
        </Link>
        <button type="button" className="swk-ib" aria-label={t("common.refresh")} title={t("common.refresh")} disabled={busy} onClick={refresh} data-ai-id="sos.work.refresh">
          <RefreshCw className={busy ? "wsx-spin" : undefined} />
        </button>
      </div>
      {practice && practice.role === "advocate" && !practice.sos ? (
        <p className="swk-info t-blue" data-ai-id="sos.work.sos-off">
          <Info aria-hidden />
          <span>{t("work.sosOff")}</span>
        </p>
      ) : null}

      {loading ? <WsxSkeleton label={t("common.loading")} /> : null}
      {failAll ? (
        <WsxEmpty icon={<CloudOff />} tone="err" title={t("work.loadFail")} text={failed?.offline ? t("common.offline") : t("common.retryHint")} className="swk-empty" aiId="sos.work.failed">
          <button type="button" className="btn btn--line btn--sm" onClick={refresh} disabled={busy} data-ai-id="sos.work.retry">
            <RotateCcw className={busy ? "wsx-spin" : undefined} />
            {t("common.retry")}
          </button>
        </WsxEmpty>
      ) : null}
      {failSome ? (
        <div className="wsx-warn wsx-warn--row" role="alert" data-ai-id="sos.work.partial">
          <span>{failed?.offline ? t("common.offline") : t("work.partFail")}</span>
          <button type="button" className="btn btn--line btn--sm" onClick={refresh} disabled={busy} data-ai-id="sos.work.retry">
            <RotateCcw className={busy ? "wsx-spin" : undefined} />
            {t("common.retry")}
          </button>
        </div>
      ) : null}
      {nothing ? <WsxEmpty icon={<Siren />} title={t("work.empty")} text={t("work.emptyHint")} className="swk-empty" /> : null}

      {offers.length ? (
        <div className="swk-offers fx-in" role="group" aria-label={t("work.offers")}>
          {offers.map((o) => (
            <OfferRow key={o.id} {...o} onDone={() => void load()} />
          ))}
        </div>
      ) : null}

      {current ? (
        <div className={`swk-split${many ? " is-many" : ""}${picked && many ? " is-picked" : ""}`}>
          {many ? (
            <ul className="swk-rail fx-in">
              {jobs.map((j) => (
                <li key={j.key}><JobRow j={j} on={j.key === current.key} onPick={() => setPicked(j.key)} /></li>
              ))}
            </ul>
          ) : null}
          <div className="swk-stage">
            {many ? <button type="button" className="swk-back" onClick={() => setPicked("")}><ArrowLeft aria-hidden />{t("common.back")}</button> : null}
            {/* Every job stays mounted: a text being written is not lost by looking at another one. */}
            {jobs.map((j) => <div key={j.key} hidden={j.key !== current.key}>{j.el}</div>)}
          </div>
        </div>
      ) : null}

      {history.length ? (
        <details className="swk-hist">
          <summary>
            {t("work.history")} <span className="fx-pill t-slate">{history.length}</span>
            <ChevronDown aria-hidden />
          </summary>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                <Tile tone={h.status === "completed" ? "green" : "slate"} px={34}>{h.status === "completed" ? <Check /> : <ChevronRight />}</Tile>
                <span><b>{h.title}</b><small>{t(`work.status.${statusKey(h.status)}`)}{h.at ? ` · ${shortDateTime(h.at, locale)}` : ""}</small></span>
                {h.doc ? <GetDocx it={h.doc} title={h.title} /> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

// The delivered file, from the row it is listed in.
function GetDocx({ it, title }: { it: UrgentDocItem; title: string }) {
  const t = useTranslations("wsos");
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="swk-ib"
      aria-label={`${t("doc.getDocx")}: ${title}`}
      title={t("doc.getDocx")}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        if (!(await fetchAndDeliver(() => getDocFile(it, "docx"), docFileName(title, "docx"), true))) notify.error(t("doc.fileFail"));
        setBusy(false);
      }}
      data-ai-id="sos.work.docx"
    >
      <Download />
    </button>
  );
}

type JobKind = "call" | "doc" | "visit";
type Job = { key: string; kind: JobKind; title: string; sub: string; status: string; from: string; until: string; el: ReactNode };
const JOB: Record<JobKind, [LucideIcon, Tone]> = { call: [Siren, "rose"], doc: [FileText, "blue"], visit: [Gavel, "violet"] };
const statusTone = (s: string): Tone => (s === "assigned" || s === "consulting" ? "blue" : s === "on_the_way" || s === "arrived" ? "green" : "amber");

/** What is left until a server time, as a share of the whole span. */
function useLeft(from: string, until: string) {
  const now = useNow(!!until);
  const left = until ? secondsLeft(until, now) : Number.NaN;
  const span = (new Date(until).getTime() - new Date(from).getTime()) / 1000;
  return { left, share: Number.isFinite(left) ? left / (span > 0 ? Math.max(span, left) : Math.max(left, 3600)) : 0 };
}
/** 1:20:05 is too long for a ring: hours alone, then minutes and seconds. */
const ringText = (s: number) => (s >= 36_000 ? `${Math.floor(s / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}` : fmtCountdown(s));

function JobRow({ j, on, onPick }: { j: Job; on: boolean; onPick: () => void }) {
  const t = useTranslations("wsos");
  const { left, share } = useLeft(j.from, j.until);
  const [Icon, tone] = JOB[j.kind];
  return (
    <button type="button" className="swk-row" aria-current={on || undefined} onClick={onPick}>
      <Tile tone={tone} solid={on} px={42}><Icon /></Tile>
      <span className="swk-row__t"><b>{j.title}</b><small>{[j.sub, t(`work.status.${statusKey(j.status)}`)].filter(Boolean).join(" · ")}</small></span>
      {left > 0 ? <Ring value={share} tone={left < 900 ? "rose" : tone} px={42} width={10}><span className="swk-clock">{ringText(left)}</span></Ring> : <ChevronRight className="swk-row__go" aria-hidden />}
    </button>
  );
}

// The top of a job: what it is, whose it is, where it stands, how long is left.
function JobHead({ kind, trial, title, meta, status, from, until, timer }: { kind: JobKind; trial?: boolean; title: string; meta: string[]; status: string; from: string; until: string; timer: (left: number) => string }) {
  const t = useTranslations("wsos");
  const { left, share } = useLeft(from, until);
  const [Icon, tone] = JOB[kind];
  const late = left < (kind === "doc" ? 900 : 120);
  return (
    <header className="swk-jh">
      <Tile tone={tone} solid px={54}><Icon /></Tile>
      <div className="swk-jh__m">
        <h3>{title}</h3>
        <p>{meta.filter(Boolean).map((m) => <span key={m}>{m}</span>)}</p>
        <span className="swk-jh__p">
          <span className={`fx-pill t-${statusTone(status)}`}>{t(`work.status.${statusKey(status)}`)}</span>
          {trial ? <TrialPill /> : null}
        </span>
      </div>
      {left > 0 ? (
        <div className="swk-jh__time" role="timer">
          <Ring value={share} tone={late ? "rose" : tone} px={74} width={8}><span className="swk-clock">{ringText(left)}</span></Ring>
          <small>{timer(left)}</small>
        </div>
      ) : null}
    </header>
  );
}

// The client's own words: three lines, the rest on a press.
function Situation({ text }: { text: string }) {
  const t = useTranslations("wsos");
  const [full, setFull] = useState(false);
  if (!text) return null;
  return (
    <button type="button" className={`swk-say${full ? " is-full" : ""}`} aria-expanded={full} onClick={() => setFull((v) => !v)}>
      <Quote aria-hidden />
      <span><small>{t("work.situation")}</small><span>{text}</span></span>
    </button>
  );
}

function Place({ text }: { text: string }) {
  const t = useTranslations("wsos");
  return text ? <p className="swk-place"><Tile tone="teal" px={38}><MapPin /></Tile><span><small>{t("att.destination")}</small><b>{text}</b></span></p> : null;
}

const WAY: [string, LucideIcon][] = [["assigned", UserCheck], ["on_the_way", Navigation], ["arrived", MapPin], ["completed", CircleCheck]];
function Way({ status }: { status: string }) {
  const t = useTranslations("wsos");
  const at = WAY.findIndex(([s]) => s === status);
  if (at < 0) return null;
  return (
    <ol className="swk-way">
      {WAY.map(([s, Icon], i) => <li key={s} className={i < at ? "is-done" : i === at ? "is-now" : undefined} aria-current={i === at ? "step" : undefined}><i aria-hidden>{i < at ? <Check /> : <Icon />}</i><span>{t(`work.status.${s}`)}</span></li>)}
    </ol>
  );
}

export function OfferRow({ kind, sosId, title, text, trial, deadline, onDone }: { kind: "doc" | "att"; sosId: string; title: string; text: string; trial?: boolean; deadline: string; onDone: () => void }) {
  const t = useTranslations("wsos");
  const now = useNow(!!deadline);
  const left = deadline ? secondsLeft(deadline, now) : Number.NaN;
  const expired = left === 0;
  // A window that has closed says so for a moment; then the list is read
  // again and the server has moved the offer on (§3, reload on expiry).
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    if (!expired) return;
    const id = window.setTimeout(() => done.current(), 2500);
    return () => window.clearTimeout(id);
  }, [expired]);
  return (
    <article className="swk-offer" data-sos={sosId}>
      {Number.isFinite(left) ? (
        <span className="swk-offer__time wsx-hold" role="timer">
          <Ring value={left / 60} tone="rose" px={64} width={8}><span className="swk-clock" aria-hidden>{fmtCountdown(left)}</span></Ring>
          <span className="sr-only">{expired ? t("offer.expired") : t("offer.timeLeft", { t: fmtCountdown(left) })}</span>
        </span>
      ) : (
        <Tile tone="rose" solid px={52}>{kind === "doc" ? <FileText /> : <Gavel />}</Tile>
      )}
      <div className="swk-offer__m">
        <small>{kind === "doc" ? <FileText aria-hidden /> : <Gavel aria-hidden />}{expired ? t("offer.expired") : t("offer.title")}</small>
        <b>{title}</b>
        {text ? <span>{text}</span> : null}
        {trial ? <TrialPill /> : null}
      </div>
      <div className="swk-offer__a">
        <OfferActions sosId={sosId} expired={expired} onDone={onDone} />
      </div>
    </article>
  );
}

// The way to the client, one step at a time: on the way, arrived, done. The
// server takes only the next step; a 409 means it has moved on already.
function StepButton({ sosId, status, onChanged }: { sosId: string; status: string; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const next = nextProStep(status);
  if (!next) return null;
  async function go() {
    if (lock.current || !next) return;
    lock.current = true;
    if (next === "completed" && !(await confirmDialog({ title: t("work.step.doneTitle"), text: t("work.step.doneText"), confirmLabel: t("work.step.completed"), cancelLabel: t("common.back"), tone: "primary" }))) {
      lock.current = false;
      return;
    }
    setBusy(true);
    try {
      await setProStep(sosId, next);
      notify.success(t(`work.step.said.${next}`));
    } catch (e) {
      notify.error(faultText(t, e));
    } finally {
      await onChanged();
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <button type="button" className="btn btn--pri swk-go" onClick={() => void go()} disabled={busy} aria-busy={busy} data-ai-id="sos.work.step">
      {next === "on_the_way" ? <Navigation /> : next === "arrived" ? <MapPin /> : <CircleCheck />}
      {t(`work.step.${next}`)}
    </button>
  );
}

// A call for help the operator passed on and this advocate accepted.
function CallWork({ it, onChanged }: { it: ProSosCase; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  return (
    <article className="swk-job" data-case={it.sosId}>
      <JobHead kind="call" title={it.title || situation(t, it.kind)} meta={[isDirection(it.direction) ? t(`dir.${it.direction}`) : "", it.createdAt ? shortDateTime(it.createdAt, locale) : ""]} status={it.status} from="" until="" timer={() => ""} />
      <Way status={it.status} />
      <Situation text={it.description} />
      <Place text={it.destination} />
      <div className="swk-bar"><StepButton sosId={it.sosId} status={it.status} onChanged={onChanged} /></div>
    </article>
  );
}

// An urgent document: whose it is and what they wrote, then the desk.
function DocWork({ it, templateUrl, onChanged }: { it: UrgentDocItem; templateUrl: string; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  return (
    <article className="swk-job" data-case={it.key}>
      <JobHead kind="doc" trial={it.trial} title={docTitle(t, it.code, it.title)} meta={[it.client]} status={it.status} from={it.createdAt} until={it.deadlineAt} timer={() => t("work.deadline", { time: shortDateTime(it.deadlineAt, locale) })} />
      <Situation text={it.description} />
      {it.status === "assigned" ? <DocDesk it={it} templateUrl={templateUrl} onChanged={onChanged} /> : null}
    </article>
  );
}

// A consultation and visit (§4 C, pro side): the room, the decision after a
// real finished call (finish, or offer the three visit options with the
// destination), then the visit itself.
function VisitWork({ it, onChanged }: { it: AttendanceItem; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [dest, setDest] = useState(it.destination);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const lock = useRef(false);
  const consulting = it.status === "consulting";
  const ringing = it.status === "calling";
  // A decision follows a finished call, never one that is on.
  const inCall = consulting && !!it.activeCallId;
  const held = it.status === "attendance_hold" || it.status === "attendance_payment";
  // The item may say outright whether a decision is allowed; when it does
  // not, the server's answer decides.
  const blocked = consulting && (it.canDecide === false || inCall);

  async function decide(action: "finish" | "offer") {
    if (lock.current || blocked) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      await attendanceDecision(it.uid, { action, destination: action === "offer" ? dest : undefined });
      notify.success(action === "finish" ? t("work.finished") : t("work.offered"));
      await onChanged();
    } catch (e) {
      const f = faultOf(e);
      if (f === "conflict" || f === "invalid") setNote(t("work.decisionRefused"));
      else setNote(faultText(t, e));
      if (f === "gone") await onChanged();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const answer = () => joinSosCall({ roomId: it.roomId, callId: it.activeCallId, until: it.ringUntil, caller: false });

  async function askHelp() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await attendanceSupport(it.uid);
      notify.success(t("att.supportSent"));
    } catch (e) {
      notify.error(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <article className="swk-job" data-case={it.uid}>
      <JobHead kind="visit" trial={it.trial} title={t("att.title")} meta={[it.client, it.direction ? (isDirection(it.direction) ? t(`dir.${it.direction}`) : it.direction) : "", it.createdAt ? shortDateTime(it.createdAt, locale) : ""]} status={it.status} from={it.createdAt} until={held ? it.holdUntil : ringing ? it.ringUntil : ""} timer={(left) => (ringing ? t("offer.timeLeft", { t: fmtCountdown(left) }) : t("work.holdLeft", { t: fmtCountdown(left) }))} />
      <Way status={it.status} />
      <Situation text={it.description} />
      {!consulting ? <Place text={it.destination} /> : null}
      {(ringing || inCall) && it.activeCallId ? (
        <div className="swk-ring" data-ai-id="sos.work.ringing">
          <Tile tone="green" solid px={52} className="fx-live"><PhoneIncoming /></Tile>
          <b>{t(ringing ? "work.ringing" : "work.inCall")}</b>
          <button type="button" className="btn btn--pri" onClick={answer} data-ai-id="sos.work.answer">
            <PhoneIncoming aria-hidden />
            {t(ringing ? "work.answer" : "att.backToCall")}
          </button>
        </div>
      ) : null}
      {consulting && !inCall ? (
        <div className="swk-decide">
          <h4>{t("work.decisionTitle")}</h4>
          <p>{t("work.decisionWait")}</p>
          <label>
            <span>{t("work.destLabel")}</span>
            <span className="swk-in"><MapPin aria-hidden /><input value={dest} maxLength={DEST_MAX} onChange={(e) => setDest(e.target.value)} disabled={busy || blocked} placeholder={t("att.destPh")} data-ai-id="sos.work.destination" /></span>
          </label>
          {note ? <p className="wsx-err" role="alert">{note}</p> : null}
          <div className="swk-decide__a">
            <button type="button" className="btn btn--pri" onClick={() => decide("offer")} disabled={busy || blocked} data-ai-id="sos.work.offer">
              <Banknote aria-hidden />
              {t("work.offerVisit")}
            </button>
            <button type="button" className="btn btn--line" onClick={() => decide("finish")} disabled={busy || blocked} data-ai-id="sos.work.finish">
              <CircleCheck aria-hidden />
              {t("work.finish")}
            </button>
          </div>
        </div>
      ) : null}
      <div className="swk-bar">
        {canSupportAttendance(it, "advocate") ? (
          <button type="button" className="btn btn--line" onClick={() => void askHelp()} disabled={busy} data-ai-id="sos.work.support">
            <Headset aria-hidden />
            {t("att.support")}
          </button>
        ) : null}
        {it.roomId && ["consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived"].includes(it.status) ? (
          <Link className="btn btn--line" href={`/portal/chat/${it.roomId}`}>
            <MessageSquareText aria-hidden />
            {t("att.openRoom")}
          </Link>
        ) : null}
        <StepButton sosId={it.sosId || it.uid} status={it.status} onChanged={onChanged} />
      </div>
    </article>
  );
}
