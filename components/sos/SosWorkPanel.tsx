"use client";

import "./wsos.css";
import "@/components/portal/dash/dash1920.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarClock, ChevronDown, Clock, CloudOff, FileText, Gavel, Info, MapPin, MessageSquareText, RefreshCw, RotateCcw, Siren } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { shortDateTime } from "@/lib/date";
import { isAborted, isRouteMissing, logApiError } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { notify } from "@/lib/toast";
import { onUserSocketResync, subscribeUserEvents } from "@/lib/userSocket";
import {
  attendanceDecision,
  DEST_MAX,
  DOC_TEXT_MAX,
  faultOf,
  fmtCountdown,
  getAttendance,
  getPractice,
  getUrgentDocs,
  isDirection,
  saveUrgentDocResult,
  secondsLeft,
  type AttendanceItem,
  type Practice,
  type UrgentDocItem,
} from "@/lib/services/workspaceSos";
import OfferActions, { SOS_CHANGED } from "./OfferActions";
import { faultText } from "./format";
import { useNow } from "./useNow";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

const KNOWN = ["payment_pending", "ready_for_assignment", "lawyer_offered", "consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived", "completed", "review_required", "expired", "cancelled"];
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
  const [practice, setPractice] = useState<Practice | null>(null);
  const [missing, setMissing] = useState(false);
  // A list read that failed for a reason worth retrying (server error, no
  // network); `offline` picks the sentence.
  const [failed, setFailed] = useState<{ offline: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // Set once the first read has come back (well or not): until then the
  // panel shows its skeleton, after it never again.
  const [ready, setReady] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const [d, a, p] = await Promise.allSettled([getUrgentDocs(signal), getAttendance(signal), getPractice(signal)]);
    if ((d.status === "rejected" && isAborted(d.reason)) || (a.status === "rejected" && isAborted(a.reason))) return;
    if (d.status === "fulfilled") setDocs(d.value.items);
    else logApiError("sos.work.docs", d.reason);
    if (a.status === "fulfilled") setAtt(a.value.items);
    else logApiError("sos.work.att", a.reason);
    if (p.status === "fulfilled") setPractice(p.value);
    // Neither SOS route on this server: the section stays out of the way.
    setMissing(d.status === "rejected" && a.status === "rejected" && isRouteMissing(d.reason) && isRouteMissing(a.reason));
    const faults = [d, a].filter((r): r is PromiseRejectedResult => r.status === "rejected" && !isRouteMissing(r.reason)).map((r) => r.reason);
    setFailed(faults.length ? { offline: faults.some((e) => faultOf(e) === "offline") } : null);
    setReady(true);
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    const re = () => void load();
    const off = subscribeUserEvents((ev) => {
      if (/^(sos|workspace|urgent|attendance)[._]/.test(String(ev.event)) || /sos|attendance|urgent/.test(String((ev.notification as { kind?: string } | undefined)?.kind ?? ""))) re();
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
  }, [load]);

  if (missing) return null;
  const allDocs = docs ?? [];
  const allAtt = att ?? [];
  const offers = [...allDocs.filter((d) => d.status === "lawyer_offered").map((d) => ({ kind: "doc" as const, id: d.key, sosId: d.sosId || d.key, title: d.title || t("doc.title"), text: d.description, deadline: d.deadlineAt })), ...allAtt.filter((a) => a.status === "lawyer_offered").map((a) => ({ kind: "att" as const, id: a.uid, sosId: a.sosId || a.uid, title: t("att.title"), text: a.description, deadline: a.deadlineAt }))];
  const workDocs = allDocs.filter((d) => d.status !== "lawyer_offered" && !FINISHED.includes(d.status));
  const workAtt = allAtt.filter((a) => a.status !== "lawyer_offered" && !FINISHED.includes(a.status));
  const history = [...allDocs.filter((d) => FINISHED.includes(d.status)).map((d) => ({ id: d.key, title: d.title || t("doc.title"), status: d.status, at: d.createdAt })), ...allAtt.filter((a) => FINISHED.includes(a.status)).map((a) => ({ id: a.uid, title: t("att.title"), status: a.status, at: a.createdAt }))];
  const loading = !ready;
  // Nothing could be read at all: an error block with a retry instead of
  // the list; one list missing (or a refresh that failed over old data): a
  // warning row above what is shown. "No SOS work" is said only when every
  // read succeeded.
  const nothingRead = docs === null && att === null;
  const failAll = ready && !!failed && nothingRead;
  const failSome = ready && !!failed && !nothingRead;
  const nothing = ready && !failed && !offers.length && !workDocs.length && !workAtt.length;
  async function refresh() {
    if (busy) return;
    setBusy(true);
    try {
      await load();
    } finally {
      setBusy(false);
    }
  }
  const dutyTone = !practice ? "" : !practice.onDuty ? "gray" : practice.active === false ? "warn" : "ok";
  const dutyText = !practice ? "" : !practice.onDuty ? t("pro.offNow") : practice.active === false ? t("pro.inactiveNow") : t("pro.activeNow");

  return (
    <section className="wsx-work lx-card" aria-labelledby="wsx-work-h" data-ai-id="sos.work">
      <div className="wsx-work__head">
        <div className="wsx-work__hm">
          <h2 className="cx-h3" id="wsx-work-h">{t("work.title")}</h2>
          <p className="wsx-lead">{t("work.lead")}</p>
        </div>
        <div className="wsx-work__duty">
          {practice ? (
            <span className={`wsx-pill wsx-pill--${dutyTone}`} data-ai-id="sos.work.duty">
              <CalendarClock aria-hidden />
              {dutyText}
            </span>
          ) : null}
          <Link className="cx-link" href="/portal/advocate/profile?tab=work#duty">{t("pro.settings")}</Link>
          <button
            type="button"
            className="btn btn--line btn--sm"
            aria-label={t("common.refresh")}
            title={t("common.refresh")}
            disabled={busy}
            onClick={refresh}
            data-ai-id="sos.work.refresh"
          >
            <RefreshCw className={busy ? "wsx-spin" : undefined} />
          </button>
        </div>
      </div>
      {practice && practice.role === "advocate" && !practice.sos ? (
        <p className="wsx-info" data-ai-id="sos.work.sos-off">
          <Info aria-hidden />
          <span>{t("work.sosOff")}</span>
        </p>
      ) : null}

      {loading ? <WsxSkeleton label={t("common.loading")} /> : null}
      {failAll ? (
        <WsxEmpty icon={<CloudOff />} tone="err" title={t("work.loadFail")} text={failed?.offline ? t("common.offline") : t("common.retryHint")} className="wsx-work__empty" aiId="sos.work.failed">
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
      {nothing ? <WsxEmpty icon={<Siren />} title={t("work.empty")} text={t("work.emptyHint")} className="wsx-work__empty" /> : null}

      {offers.length ? (
        <div className="wsx-work__group">
          <h3 className="wsx-field__l">{t("work.offers")}</h3>
          {offers.map((o) => (
            <OfferRow key={o.id} {...o} onDone={() => void load()} />
          ))}
        </div>
      ) : null}

      {workDocs.length ? (
        <div className="wsx-work__group">
          <h3 className="wsx-field__l">{t("work.docs")}</h3>
          {workDocs.map((d) => (
            <DocWork key={d.key} it={d} onChanged={load} />
          ))}
        </div>
      ) : null}

      {workAtt.length ? (
        <div className="wsx-work__group">
          <h3 className="wsx-field__l">{t("work.visits")}</h3>
          {workAtt.map((a) => (
            <VisitWork key={a.uid} it={a} onChanged={load} />
          ))}
        </div>
      ) : null}

      {history.length ? (
        <details className="wsx-work__hist">
          <summary className="wsx-field__l">
            {t("work.history")} <span className="cx-count">{history.length}</span>
            <ChevronDown className="wsx-work__chev" aria-hidden />
          </summary>
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                <span>{h.title}</span>
                <span className="wsx-pill wsx-pill--gray">{t(`work.status.${statusKey(h.status)}`)}</span>
                {h.at ? <span className="wsx-note">{shortDateTime(h.at, locale)}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function OfferRow({ kind, sosId, title, text, deadline, onDone }: { kind: "doc" | "att"; sosId: string; title: string; text: string; deadline: string; onDone: () => void }) {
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
    <article className="wsx-case wsx-case--offer" data-sos={sosId}>
      <span className="wsx-case__ic" aria-hidden>{kind === "doc" ? <FileText /> : <Gavel />}</span>
      <div className="wsx-case__m">
        <div className="wsx-case__top">
          <b className="wsx-case__t">{title}</b>
          <span className="wsx-pill wsx-pill--red">{t("work.status.lawyer_offered")}</span>
        </div>
        {text ? <span className="wsx-case__s">{text}</span> : null}
        {Number.isFinite(left) ? (
          <span className={`wsx-hold${left < 15 ? " is-late" : ""}`} role="timer">
            <Clock aria-hidden />
            {expired ? t("offer.expired") : t("offer.timeLeft", { t: fmtCountdown(left) })}
          </span>
        ) : null}
      </div>
      <div className="wsx-case__acts">
        <OfferActions sosId={sosId} expired={expired} onDone={onDone} />
      </div>
    </article>
  );
}

// The urgent document editor (§4 B, steps 4–5): drafts are saved with
// deliver=false and stay private; delivery needs a confirmation; every save
// sends the item's own revision and takes the new one back. A 409 keeps the
// text in the editor and refreshes the revision; a reassignment (403/404)
// locks the editor for good.
function DocWork({ it, onChanged }: { it: UrgentDocItem; onChanged: () => Promise<void> }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [text, setText] = useState(it.draft);
  const [rev, setRev] = useState(it.revision);
  const [base, setBase] = useState(it.draft);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [note, setNote] = useState("");
  const [locked, setLocked] = useState(false);
  const lock = useRef(false);
  const now = useNow(!!it.deadlineAt);
  const left = it.deadlineAt ? secondsLeft(it.deadlineAt, now) : Number.NaN;
  // A newer revision from the server (another device saved) is taken in
  // when nothing is being typed over it.
  const [seenRev, setSeenRev] = useState(it.revision);
  if (it.revision !== seenRev) {
    setSeenRev(it.revision);
    if (it.revision > rev && text === base) {
      setRev(it.revision);
      setText(it.draft);
      setBase(it.draft);
    }
  }
  const editable = it.status === "assigned" && !locked;
  const dirty = text !== base;
  const issue = !text.trim() ? "empty" : text.length > DOC_TEXT_MAX ? "long" : "";

  async function save(deliver: boolean) {
    if (lock.current || !editable) return;
    if (deliver && issue) return setNote(issue === "empty" ? t("work.textEmpty") : t("work.textLong", { max: fmtUzs(DOC_TEXT_MAX) }));
    if (!deliver && text.length > DOC_TEXT_MAX) return setNote(t("work.textLong", { max: fmtUzs(DOC_TEXT_MAX) }));
    if (deliver && !(await confirmDialog({ title: t("work.deliverTitle"), text: t("work.deliverText"), confirmLabel: t("work.deliver"), cancelLabel: t("common.back"), tone: "primary" }))) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      const saved = await saveUrgentDocResult(it.key, { revision: rev, text, deliver });
      if (saved.revision) setRev(saved.revision);
      setBase(text);
      setSavedAt(new Date().toISOString());
      if (deliver) {
        notify.success(t("work.delivered"));
        await onChanged();
      }
    } catch (e) {
      const f = faultOf(e);
      if (f === "conflict") {
        await onChanged();
        setNote(t("work.conflict"));
      } else if (f === "denied" || f === "gone") {
        setLocked(true);
        setNote(t("work.locked"));
      } else setNote(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <article className="wsx-wdoc" data-case={it.key}>
      <div className="wsx-case__top">
        <span className="wsx-case__ic" aria-hidden><FileText /></span>
        <b className="wsx-case__t">{it.title || t("doc.title")}</b>
        <span className={`wsx-pill wsx-pill--${it.status === "assigned" ? "blue" : "warn"}`}>{t(`work.status.${statusKey(it.status)}`)}</span>
      </div>
      <span className="wsx-case__meta">
        {it.client ? <span>{t("work.client", { name: it.client })}</span> : null}
        {it.deadlineAt ? (
          <span className={left < 900 ? "is-late" : ""}>
            <Clock aria-hidden />
            {t("work.deadline", { time: shortDateTime(it.deadlineAt, locale) })}
            {Number.isFinite(left) && left > 0 ? ` · ${t("common.left", { t: fmtCountdown(left) })}` : ""}
          </span>
        ) : null}
      </span>
      {it.description ? (
        <div className="wsx-wdoc__sit">
          <span className="wsx-field__l">{t("work.situation")}</span>
          <p>{it.description}</p>
        </div>
      ) : null}
      {it.status === "assigned" ? (
        <label className="wsx-field">
          <span className="wsx-field__l">{t("work.editor")}</span>
          <textarea className="wsx-input wsx-input--area wsx-wdoc__ed" rows={12} value={text} onChange={(e) => setText(e.target.value)} disabled={!editable || busy} data-ai-id="sos.work.editor" />
          <span className="wsx-field__foot">
            <span className="wsx-note" aria-live="polite" data-ai-id="sos.work.saved">
              {locked ? t("work.locked") : dirty ? t("common.unsaved") : savedAt ? t("work.savedAt", { time: shortDateTime(savedAt, locale) }) : t("work.draftHidden")}
            </span>
            <span className="wsx-count">{fmtUzs(text.length)} / {fmtUzs(DOC_TEXT_MAX)}</span>
          </span>
        </label>
      ) : null}
      {note ? <p className="wsx-err" role="alert">{note}</p> : null}
      {it.status === "assigned" ? (
        <div className="wsx-wdoc__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => save(false)} disabled={!editable || busy || !dirty} data-ai-id="sos.work.save">
            {busy ? t("common.saving") : t("work.saveDraft")}
          </button>
          <button type="button" className="btn btn--pri btn--sm" onClick={() => save(true)} disabled={!editable || busy} data-ai-id="sos.work.deliver">
            {t("work.deliver")}
          </button>
        </div>
      ) : null}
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
  const now = useNow(!!it.holdUntil);
  const hold = it.holdUntil ? secondsLeft(it.holdUntil, now) : Number.NaN;
  const consulting = it.status === "consulting";
  // The item may say outright whether a decision is allowed; when it does
  // not, the server's answer decides.
  const blocked = consulting && it.canDecide === false;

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

  return (
    <article className="wsx-wdoc" data-case={it.uid}>
      <div className="wsx-case__top">
        <span className="wsx-case__ic" aria-hidden><Gavel /></span>
        <b className="wsx-case__t">{t("att.title")}</b>
        <span className={`wsx-pill wsx-pill--${consulting ? "blue" : it.status === "attendance_hold" || it.status === "attendance_payment" ? "warn" : "ok"}`}>{t(`work.status.${statusKey(it.status)}`)}</span>
      </div>
      <span className="wsx-case__meta">
        {it.direction ? <span>{isDirection(it.direction) ? t(`dir.${it.direction}`) : it.direction}</span> : null}
        {it.client ? <span>{t("work.client", { name: it.client })}</span> : null}
        {it.createdAt ? <span>{shortDateTime(it.createdAt, locale)}</span> : null}
      </span>
      {it.description ? (
        <div className="wsx-wdoc__sit">
          <span className="wsx-field__l">{t("work.situation")}</span>
          <p>{it.description}</p>
        </div>
      ) : null}
      {it.destination && !consulting ? (
        <span className="wsx-case__dest"><MapPin aria-hidden /><span><b>{t("att.destination")}:</b> {it.destination}</span></span>
      ) : null}
      {(it.status === "attendance_hold" || it.status === "attendance_payment") && Number.isFinite(hold) ? (
        <span className={`wsx-hold${hold < 120 ? " is-late" : ""}`} role="timer"><Clock aria-hidden />{t("work.holdLeft", { t: fmtCountdown(hold) })}</span>
      ) : null}
      {it.roomId && ["consulting", "attendance_hold", "attendance_payment", "assigned", "on_the_way", "arrived"].includes(it.status) ? (
        <Link className="btn btn--line btn--sm wsx-self" href={`/portal/chat/${it.roomId}`}>
          <MessageSquareText />
          {it.activeCallId ? t("att.backToCall") : t("att.openRoom")}
        </Link>
      ) : null}
      {consulting ? (
        <div className="wsx-decide">
          <span className="wsx-field__l">{t("work.decisionTitle")}</span>
          <p className="wsx-note">{t("work.decisionWait")}</p>
          <label className="wsx-field">
            <span className="wsx-field__l">{t("work.destLabel")}</span>
            <input className="wsx-input" value={dest} maxLength={DEST_MAX} onChange={(e) => setDest(e.target.value)} disabled={busy || blocked} placeholder={t("att.destPh")} data-ai-id="sos.work.destination" />
            <span className="wsx-field__hint">{t("work.destHint")}</span>
          </label>
          {note ? <p className="wsx-err" role="alert">{note}</p> : null}
          <div className="wsx-wdoc__acts">
            <button type="button" className="btn btn--line btn--sm" onClick={() => decide("finish")} disabled={busy || blocked} data-ai-id="sos.work.finish">
              {t("work.finish")}
            </button>
            <button type="button" className="btn btn--pri btn--sm" onClick={() => decide("offer")} disabled={busy || blocked} data-ai-id="sos.work.offer">
              {t("work.offerVisit")}
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
