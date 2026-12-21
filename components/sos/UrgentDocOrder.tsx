"use client";

import "./wsos.css";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock, FileText, Phone } from "lucide-react";
import PayProviderPicker, { type PickOption } from "@/components/payments/PayProviderPicker";
import { goToPaymentPage } from "@/lib/services/paymentProviders";
import { HOTLINE_TEL } from "@/lib/contact";
import { fmtUzs } from "@/lib/money";
import { DOC_DESC_MAX, faultOf, orderUrgentDoc, type DocOffer, type Provider } from "@/lib/services/workspaceSos";
import { faultText, minutesText, sum } from "./format";
import { rememberCase } from "./pending";

// §4 B: choose a document, describe the situation (nonblank, up to 10,000),
// see the current price and preparation time, pick Click or ATMOS, pay.
// A price change on the server (409) re-reads the catalog and asks again.
export default function UrgentDocOrder({
  catalog,
  providers,
  onReload,
  unavailable,
}: {
  catalog: DocOffer[];
  providers: PickOption[] | null;
  onReload: () => Promise<DocOffer[]>;
  unavailable: boolean;
}) {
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
  const opts = providers ?? [];
  const chosen = (provider || opts[0]?.provider || "click") as Provider;
  const descIssue = !desc.trim() ? "empty" : desc.length > DOC_DESC_MAX ? "long" : "";

  async function pay() {
    setTried(true);
    if (!offer || !offer.enabled || descIssue || lock.current) return;
    if (providers && !opts.length) return setErr(t("doc.noProvider"));
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      const r = await orderUrgentDoc({ code: offer.code, revision: offer.revision, description: desc.trim(), provider: chosen });
      if (r.paymentUrl) {
        rememberCase("doc", r.item.key);
        goToPaymentPage(r.paymentUrl);
        return;
      }
      setErr(t("common.error"));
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

  if (unavailable) {
    return (
      <section className="wsx-flow lx-card" data-ai-id="sos.doc">
        <h2 className="cx-h3">{t("doc.title")}</h2>
        <p className="wsx-note">{t("common.unavailable")}</p>
        <a className="btn btn--line btn--sm wsx-self" href={HOTLINE_TEL}><Phone />{t("common.callOperator")}</a>
      </section>
    );
  }

  return (
    <section className="wsx-flow lx-card" data-ai-id="sos.doc">
      <h2 className="cx-h3">{t("doc.title")}</h2>
      <p className="wsx-field__l" id="wsx-doc-pick">{t("doc.pick")}</p>
      {catalog.length ? (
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
                <span className="wsx-doc__t">{c.title || c.code}</span>
                {c.enabled ? (
                  <span className="wsx-doc__s">
                    <b>{sum(t, c.price)}</b>
                    <span><Clock aria-hidden />{t("doc.prep", { time: minutesText(t, c.minutes) })}</span>
                  </span>
                ) : (
                  <span className="wsx-doc__s">{t("doc.off")}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="wsx-note">{t("doc.empty")}</p>
      )}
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
            <div><dt>{t("doc.title")}</dt><dd>{offer.title}</dd></div>
            <div><dt>{t("doc.price")}</dt><dd>{sum(t, offer.price)}</dd></div>
            <div><dt>{t("doc.time")}</dt><dd>{minutesText(t, offer.minutes)}</dd></div>
          </dl>
          {changed ? <p className="wsx-warn" role="alert">{t("doc.priceChanged")}</p> : null}
        </div>
      ) : null}

      {providers && opts.length > 1 ? <PayProviderPicker options={opts} value={chosen} onChange={setProvider} disabled={busy} aiId="sos.doc.provider" /> : null}
      {providers && !opts.length ? <p className="wsx-warn">{t("doc.noProvider")}</p> : null}
      {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      <button type="button" className="btn btn--pri wsx-go" onClick={pay} disabled={busy || !!(offer && !offer.enabled) || (!!providers && !opts.length)} data-ai-id="sos.doc.pay">
        {busy ? t("doc.paying") : t("doc.pay")}
      </button>
    </section>
  );
}
