"use client";

import "./wsos.css";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { notify } from "@/lib/toast";
import { CloudOff, Gavel, Phone, PhoneCall, PhoneOff, RotateCcw } from "lucide-react";
import PayProviderPicker, { type PickOption } from "@/components/payments/PayProviderPicker";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { useHotline } from "@/lib/contact";
import { fmtUzs } from "@/lib/money";
import {
  ATT_DESC_MAX,
  DEST_MAX,
  faultOf,
  startAttendance,
  type AttendanceItem,
  type AttendanceOffer,
  type AttendanceProvider,
  type Direction,
  type Usage,
} from "@/lib/services/workspaceSos";
import { faultText, minutesText, sum } from "./format";
import { followCase, readyMicrophone } from "@/lib/sosCall";
import { rememberCase } from "./pending";
import TrialPill from "./TrialPill";
import { WsxEmpty } from "./WsxState";

// §4 C, start: practice area, what happened (1–5,000), where the advocate
// should go (optional, up to 500 — typed, or told during the call; GPS is
// never required), and how the consultation is paid: plan minutes when the
// plan has them, otherwise Click or ATMOS.
export default function AttendanceStart({
  catalog,
  usage,
  providers,
  onStarted,
  onReload,
  unavailable,
  missed,
}: {
  catalog: AttendanceOffer[];
  usage: Usage;
  providers: PickOption[] | null;
  onStarted: () => Promise<void>;
  onReload: () => Promise<AttendanceOffer[]>;
  unavailable: boolean;
  /** The last call nobody could take: the same one may be made again. */
  missed: AttendanceItem | null;
}) {
  const { hotlineTel } = useHotline();
  const t = useTranslations("wsos");
  const [dir, setDir] = useState<Direction | "">("");
  const [desc, setDesc] = useState("");
  const [dest, setDest] = useState("");
  const [pay, setPay] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [changed, setChanged] = useState(false);
  const lock = useRef(false);
  const offer = catalog.find((c) => c.direction === dir) ?? null;
  // Nothing picked yet: the list itself says whether this is a trial.
  const trial = offer ? offer.trial : catalog.length > 0 && catalog.every((c) => c.trial);
  const minsLeft = usage.remainingSeconds !== null ? Math.floor(usage.remainingSeconds / 60) : null;
  const canSub = usage.active && minsLeft !== null && minsLeft > 0;
  const payOpts: PickOption[] = [...(canSub ? [{ provider: "subscription", label: t("att.subscription") }] : []), ...(providers ?? [])];
  const chosen = (pay || payOpts[0]?.provider || "click") as AttendanceProvider;
  const descIssue = !desc.trim() ? "empty" : desc.length > ATT_DESC_MAX ? "long" : "";
  const [retrying, setRetrying] = useState(false);
  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await onReload();
    } catch {
      /* still unavailable: the block stays */
    } finally {
      setRetrying(false);
    }
  }
  const call = (
    <a className="btn btn--line btn--sm" href={hotlineTel}>
      <Phone />
      {t("common.callOperator")}
    </a>
  );

  // The server rings the advocate the moment the case is made, so the
  // microphone is settled first: a refusal then costs nobody a ring.
  async function start() {
    setTried(true);
    if (!offer || !offer.enabled || descIssue || dest.length > DEST_MAX) return;
    await send(offer, desc.trim(), dest);
  }
  async function send(offer: AttendanceOffer, description: string, destination: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      if (offer.trial && !(await readyMicrophone())) return setErr(t("att.micDenied"));
      const r = await startAttendance({ direction: offer.direction, revision: offer.revision, description, destination, provider: offer.trial ? "subscription" : chosen });
      if (r.paymentUrl && !offer.trial && chosen !== "subscription") {
        rememberCase("att", r.item.uid);
        goToPaymentPage(r.paymentUrl);
        return;
      }
      setDesc("");
      setDest("");
      setDir("");
      setTried(false);
      // Paid from the subscription: no payment page opens, so say it went.
      if (r.item.status === "calling") followCase(r.item);
      else notify.success(t("att.started"));
      await onStarted();
    } catch (e) {
      if (faultOf(e) === "conflict") {
        const fresh = await onReload().catch(() => catalog);
        const now = fresh.find((c) => c.direction === offer.direction);
        if (!now || now.fee !== offer.fee || now.revision !== offer.revision || !now.enabled) {
          setChanged(true);
          return;
        }
      }
      setErr(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  // No catalog route, or no case category on sale: say so, with a retry and
  // the operator as the way out, and no form to fill for nothing.
  if (unavailable || !catalog.length) {
    return (
      <section className="wsx-flow lx-card" data-ai-id="sos.att">
        <h2 className="cx-h3">{t("att.title")}</h2>
        <WsxEmpty
          icon={unavailable ? <CloudOff /> : <Gavel />}
          tone={unavailable ? "err" : "info"}
          title={unavailable ? t("common.unavailableTitle") : t("att.empty")}
          text={t("common.unavailable")}
          aiId={unavailable ? "sos.att.unavailable" : "sos.att.empty"}
        >
          <button type="button" className="btn btn--line btn--sm" onClick={retry} disabled={retrying} data-ai-id="sos.att.retry">
            <RotateCcw className={retrying ? "wsx-spin" : undefined} />
            {unavailable ? t("common.retry") : t("common.refresh")}
          </button>
          {call}
        </WsxEmpty>
      </section>
    );
  }

  const again = missed ? (catalog.find((c) => c.direction === missed.direction && c.enabled) ?? null) : null;
  return (
    <section className="wsx-flow lx-card" data-ai-id="sos.att">
      {missed ? (
        <div className="sc-miss" role="status" data-ai-id="sos.att.missed">
          <i aria-hidden><PhoneOff /></i>
          <b>{t("att.nobody")}</b>
          <span>
            {again ? (
              <button type="button" className="btn btn--pri btn--sm" onClick={() => void send(again, missed.description, missed.destination)} disabled={busy} data-ai-id="sos.att.again">
                <PhoneCall />
                {t("common.retry")}
              </button>
            ) : null}
            {call}
          </span>
        </div>
      ) : null}
      <h2 className="cx-h3">{t("att.title")}</h2>
      <p className="wsx-field__l" id="wsx-att-dir">{t("att.dirLabel")}</p>
      <div className="wsx-dirs" role="radiogroup" aria-labelledby="wsx-att-dir">
        {catalog.map((c) => (
          <button
            key={c.direction}
            type="button"
            role="radio"
            aria-checked={dir === c.direction}
            aria-disabled={!c.enabled}
            className={`wsx-doc wsx-doc--dir${dir === c.direction ? " on" : ""}${c.enabled ? "" : " is-off"}`}
            onClick={() => {
              if (!c.enabled) return;
              setDir(c.direction);
              setChanged(false);
            }}
            data-direction={c.direction}
          >
            <span className="wsx-doc__m">
              <span className="wsx-doc__t">{t(`dir.${c.direction}`)}</span>
              <span className="wsx-doc__s">{c.enabled && c.trial ? minutesText(t, c.minutes) : c.enabled ? t("att.fee", { price: sum(t, c.fee), min: minutesText(t, c.minutes) }) : t("att.off")}</span>
            </span>
          </button>
        ))}
      </div>
      {tried && !offer ? <span className="wsx-err" role="alert">{t("att.needDir")}</span> : null}
      {changed ? <p className="wsx-warn" role="alert">{t("doc.priceChanged")}</p> : null}

      <label className="wsx-field">
        <span className="wsx-field__l">{t("att.descLabel")}</span>
        <textarea className="wsx-input wsx-input--area" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t("att.descPh")} aria-invalid={tried && !!descIssue} disabled={busy} data-ai-id="sos.att.description" />
        <span className="wsx-field__foot">
          {tried && descIssue === "empty" ? <span className="wsx-err" role="alert">{t("att.needDesc")}</span> : null}
          {descIssue === "long" ? <span className="wsx-err" role="alert">{t("doc.tooLong", { max: fmtUzs(ATT_DESC_MAX) })}</span> : null}
          <span className="wsx-count">{t("doc.counter", { n: fmtUzs(desc.length), max: fmtUzs(ATT_DESC_MAX) })}</span>
        </span>
      </label>
      <label className="wsx-field">
        <span className="wsx-field__l">{t("att.destLabel")}</span>
        <input className="wsx-input" value={dest} maxLength={DEST_MAX} onChange={(e) => setDest(e.target.value)} placeholder={t("att.destPh")} disabled={busy} data-ai-id="sos.att.destination" />
        <span className="wsx-field__hint">{t("att.destHint")}</span>
      </label>

      {trial ? <span className="wsx-self"><TrialPill /></span> : null}
      {offer && !trial && payOpts.length ? (
        <div className="wsx-paywith">
          <PayProviderPicker options={payOpts} value={chosen} onChange={setPay} disabled={busy} aiId="sos.att.pay-with" />
          {chosen === "subscription" ? (
            <p className="wsx-note">
              <b>{t("att.subscriptionLeft", { left: minsLeft ?? 0 })}</b> · {t("att.subscriptionHint")}
            </p>
          ) : null}
        </div>
      ) : null}
      {offer && !trial && !payOpts.length && providers ? (
        <div className="wsx-warn wsx-warn--row" role="status">
          <span>{t("doc.noProvider")}</span>
          {call}
        </div>
      ) : null}
      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      <button type="button" className="btn btn--pri wsx-go" onClick={start} disabled={busy || (!!offer && !offer.trial && !payOpts.length && !!providers)} data-ai-id="sos.att.start">
        {trial ? <PhoneCall aria-hidden /> : null}
        <span>
          {trial ? t(busy ? "att.calling" : "att.call") : busy ? t("att.starting") : t("att.start")}
          {!busy && offer && !offer.trial && chosen !== "subscription" ? <span className="wsx-go__sum"> · {sum(t, offer.fee)}</span> : null}
        </span>
      </button>
    </section>
  );
}
