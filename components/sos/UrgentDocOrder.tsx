"use client";

import "./wsos.css";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock, CloudOff, Download, FileText, FileX, Phone, RotateCcw } from "lucide-react";
import PayProviderPicker, { type PickOption } from "@/components/payments/PayProviderPicker";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { useHotline } from "@/lib/contact";
import { fmtUzs } from "@/lib/money";
import { fetchAndDeliver } from "@/lib/download";
import { docFileName, getDocTemplate } from "@/lib/services/sosDocWork";
import { notify } from "@/lib/toast";
import { DOC_DESC_MAX, faultOf, orderUrgentDoc, type DocOffer, type Provider } from "@/lib/services/workspaceSos";
import { docTitle, faultText, minutesText, sum } from "./format";
import { rememberCase } from "./pending";
import TrialPill from "./TrialPill";
import { WsxEmpty } from "./WsxState";

// §4 B: choose a document, describe the situation (nonblank, up to 10,000),
// see the current price and preparation time, pick Click or ATMOS, pay.
// A price change on the server (409) re-reads the catalog and asks again.
export default function UrgentDocOrder({
  catalog,
  providers,
  onReload,
  onOrdered,
  unavailable,
}: {
  catalog: DocOffer[];
  providers: PickOption[] | null;
  onReload: () => Promise<DocOffer[]>;
  /** Sent without a payment page: the case is on its way to an advocate. */
  onOrdered: (key: string) => Promise<void>;
  unavailable: boolean;
}) {
  const { hotlineTel } = useHotline();
  const t = useTranslations("wsos");
  const [code, setCode] = useState("");
  const [desc, setDesc] = useState("");
  const [provider, setProvider] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // The terms the client saw when they pressed pay; a change asks again.
  const [changed, setChanged] = useState(false);
  const lock = useRef(false);
  const offer = catalog.find((c) => c.code === code) ?? null;
  // Nothing picked yet: the list itself says whether this is a trial.
  const trial = offer ? offer.trial : catalog.length > 0 && catalog.every((c) => c.trial);
  const opts = providers ?? [];
  const chosen = (provider || opts[0]?.provider || "click") as Provider;
  const descIssue = !desc.trim() ? "empty" : desc.length > DOC_DESC_MAX ? "long" : "";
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

  async function pay() {
    setTried(true);
    if (!offer || !offer.enabled || descIssue || lock.current) return;
    if (!offer.trial && providers && !opts.length) return setErr(t("doc.noProvider"));
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      const r = await orderUrgentDoc({ code: offer.code, revision: offer.revision, description: desc.trim(), provider: offer.trial ? "click" : chosen });
      if (r.paymentUrl && !offer.trial && !r.item.trial) {
        rememberCase("doc", r.item.key);
        goToPaymentPage(r.paymentUrl);
        return;
      }
      // A case that still waits for its payment has nowhere to go without the page.
      if (r.item.status === "payment_pending") return setErr(t("common.error"));
      setDesc("");
      setCode("");
      setTried(false);
      notify.success(t("doc.sent"));
      await onOrdered(r.item.key);
    } catch (e) {
      if (faultOf(e) === "conflict" || faultOf(e) === "invalid") {
        const fresh = await onReload().catch(() => catalog);
        const now = fresh.find((c) => c.code === offer.code);
        if (!now || now.price !== offer.price || now.minutes !== offer.minutes || now.revision !== offer.revision || !now.enabled) {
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

  // No catalog route, or nothing on sale: say so, with a retry and the
  // operator as the way out, and no form to fill for nothing.
  if (unavailable || !catalog.length) {
    return (
      <section className="wsx-flow lx-card" data-ai-id="sos.doc">
        <h2 className="cx-h3">{t("doc.title")}</h2>
        <WsxEmpty
          icon={unavailable ? <CloudOff /> : <FileX />}
          tone={unavailable ? "err" : "info"}
          title={unavailable ? t("common.unavailableTitle") : t("doc.empty")}
          text={t("common.unavailable")}
          aiId={unavailable ? "sos.doc.unavailable" : "sos.doc.empty"}
        >
          <button type="button" className="btn btn--line btn--sm" onClick={retry} disabled={retrying} data-ai-id="sos.doc.retry">
            <RotateCcw className={retrying ? "wsx-spin" : undefined} />
            {unavailable ? t("common.retry") : t("common.refresh")}
          </button>
          {call}
        </WsxEmpty>
      </section>
    );
  }

  return (
    <section className="wsx-flow lx-card" data-ai-id="sos.doc">
      <h2 className="cx-h3">{t("doc.title")}</h2>
      <p className="wsx-field__l" id="wsx-doc-pick">{t("doc.pick")}</p>
      <div className="wsx-docs" role="radiogroup" aria-labelledby="wsx-doc-pick">
        {catalog.map((c) => (
          <button
            key={c.code}
            type="button"
            role="radio"
            aria-checked={code === c.code}
            aria-disabled={!c.enabled}
            className={`wsx-doc${code === c.code ? " on" : ""}${c.enabled ? "" : " is-off"}`}
            onClick={() => {
              if (!c.enabled) return;
              setCode(c.code);
              setChanged(false);
            }}
            data-code={c.code}
          >
            <span className="wsx-doc__ic" aria-hidden><FileText /></span>
            <span className="wsx-doc__m">
              <span className="wsx-doc__t">{docTitle(t, c.code, c.title)}</span>
              {c.enabled ? (
                <span className="wsx-doc__s">
                  {c.trial ? null : <b>{sum(t, c.price)}</b>}
                  <span><Clock aria-hidden />{t("doc.prep", { time: minutesText(t, c.minutes) })}</span>
                </span>
              ) : (
                <span className="wsx-doc__s">{t("doc.off")}</span>
              )}
            </span>
          </button>
        ))}
      </div>
      {tried && !offer ? <span className="wsx-err" role="alert">{t("doc.needPick")}</span> : null}

      <label className="wsx-field">
        <span className="wsx-field__l">{t("doc.descLabel")}</span>
        <textarea
          className="wsx-input wsx-input--area"
          rows={4}
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder={t("doc.descPh")}
          aria-invalid={tried && !!descIssue}
          disabled={busy}
          data-ai-id="sos.doc.description"
        />
        <span className="wsx-field__foot">
          {tried && descIssue === "empty" ? <span className="wsx-err" role="alert">{t("doc.needDesc")}</span> : null}
          {descIssue === "long" ? <span className="wsx-err" role="alert">{t("doc.tooLong", { max: fmtUzs(DOC_DESC_MAX) })}</span> : null}
          <span className="wsx-count">{t("doc.counter", { n: fmtUzs(desc.length), max: fmtUzs(DOC_DESC_MAX) })}</span>
        </span>
      </label>

      {offer ? (
        <div className="wsx-summary" data-ai-id="sos.doc.summary">
          <b className="wsx-summary__h">{t("doc.summary")}</b>
          <dl className="wsx-summary__dl">
            <div><dt>{t("doc.title")}</dt><dd>{docTitle(t, offer.code, offer.title)}</dd></div>
            <div><dt>{t("doc.price")}</dt><dd>{offer.trial ? <TrialPill /> : sum(t, offer.price)}</dd></div>
            <div><dt>{t("doc.time")}</dt><dd>{minutesText(t, offer.minutes)}</dd></div>
          </dl>
          {offer.templateUrl ? (
            <button
              type="button"
              className="btn btn--line btn--sm wsx-self"
              onClick={async () => {
                if (!(await fetchAndDeliver(() => getDocTemplate(offer.templateUrl), docFileName(docTitle(t, offer.code, offer.title), "docx"), true))) notify.error(t("doc.fileFail"));
              }}
              data-ai-id="sos.doc.sample"
            >
              <Download />
              {t("doc.sample")}
            </button>
          ) : null}
          {changed ? <p className="wsx-warn" role="alert">{t("doc.priceChanged")}</p> : null}
        </div>
      ) : null}

      {!trial && providers && opts.length > 1 ? <PayProviderPicker options={opts} value={chosen} onChange={setProvider} disabled={busy} aiId="sos.doc.provider" /> : null}
      {!trial && providers && !opts.length ? (
        <div className="wsx-warn wsx-warn--row" role="status">
          <span>{t("doc.noProvider")}</span>
          {call}
        </div>
      ) : null}
      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      <button type="button" className="btn btn--pri wsx-go" onClick={pay} disabled={busy || !!(offer && !offer.enabled) || (!trial && !!providers && !opts.length)} data-ai-id="sos.doc.pay">
        <span>
          {trial ? t(busy ? "doc.sending" : "doc.send") : busy ? t("doc.paying") : t("doc.pay")}
          {!busy && offer && offer.enabled && !offer.trial && offer.price !== null ? <span className="wsx-go__sum"> · {sum(t, offer.price)}</span> : null}
        </span>
      </button>
    </section>
  );
}
