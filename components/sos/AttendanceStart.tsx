"use client";

import "./wsos.css";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Phone } from "lucide-react";
import PayProviderPicker, { type PickOption } from "@/components/payments/PayProviderPicker";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { HOTLINE_TEL } from "@/lib/contact";
import { fmtUzs } from "@/lib/money";
import {
  ATT_DESC_MAX,
  DEST_MAX,
  faultOf,
  startAttendance,
  type AttendanceOffer,
  type AttendanceProvider,
  type Direction,
  type Usage,
} from "@/lib/services/workspaceSos";
import { faultText, minutesText, sum } from "./format";
import { rememberCase } from "./pending";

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
}: {
  catalog: AttendanceOffer[];
  usage: Usage;
  providers: PickOption[] | null;
  onStarted: () => Promise<void>;
  onReload: () => Promise<AttendanceOffer[]>;
  unavailable: boolean;
}) {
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
  const minsLeft = usage.remainingSeconds !== null ? Math.floor(usage.remainingSeconds / 60) : null;
  const canSub = usage.active && minsLeft !== null && minsLeft > 0;
  const payOpts: PickOption[] = [...(canSub ? [{ provider: "subscription", label: t("att.subscription") }] : []), ...(providers ?? [])];
  const chosen = (pay || payOpts[0]?.provider || "click") as AttendanceProvider;
  const descIssue = !desc.trim() ? "empty" : desc.length > ATT_DESC_MAX ? "long" : "";

  async function start() {
    setTried(true);
    if (!offer || !offer.enabled || descIssue || lock.current || dest.length > DEST_MAX) return;
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      const r = await startAttendance({ direction: offer.direction, revision: offer.revision, description: desc.trim(), destination: dest, provider: chosen });
      if (r.paymentUrl && chosen !== "subscription") {
        rememberCase("att", r.item.uid);
        goToPaymentPage(r.paymentUrl);
        return;
      }
      setDesc("");
      setDest("");
      setDir("");
      setTried(false);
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

  if (unavailable) {
    return (
      <section className="wsx-flow lx-card" data-ai-id="sos.att">
        <h2 className="cx-h3">{t("att.title")}</h2>
        <p className="wsx-note">{t("common.unavailable")}</p>
        <a className="btn btn--line btn--sm wsx-self" href={HOTLINE_TEL}><Phone />{t("common.callOperator")}</a>
      </section>
    );
  }

  return (
    <section className="wsx-flow lx-card" data-ai-id="sos.att">
      <h2 className="cx-h3">{t("att.title")}</h2>
      <p className="wsx-lead">{t("att.lead")}</p>
      <p className="wsx-field__l" id="wsx-att-dir">{t("att.dirLabel")}</p>
      {catalog.length ? (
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
                <span className="wsx-doc__s">{c.enabled ? t("att.fee", { price: sum(t, c.fee), min: minutesText(t, c.minutes) }) : t("att.off")}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="wsx-note">{t("att.empty")}</p>
      )}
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

      {offer && payOpts.length ? (
        <div className="wsx-paywith">
          <PayProviderPicker options={payOpts} value={chosen} onChange={setPay} disabled={busy} aiId="sos.att.pay-with" />
          {chosen === "subscription" ? (
            <p className="wsx-note">
              <b>{t("att.subscriptionLeft", { left: minsLeft ?? 0 })}</b> · {t("att.subscriptionHint")}
            </p>
          ) : null}
        </div>
      ) : null}
      {offer && !payOpts.length && providers ? <p className="wsx-warn">{t("doc.noProvider")}</p> : null}
      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      <button type="button" className="btn btn--pri wsx-go" onClick={start} disabled={busy || (!!offer && !payOpts.length && !!providers)} data-ai-id="sos.att.start">
        {busy ? t("att.starting") : offer && chosen !== "subscription" ? `${t("att.start")} · ${sum(t, offer.fee)}` : t("att.start")}
      </button>
    </section>
  );
}
