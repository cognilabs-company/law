"use client";

import "@/components/sos/wsos.css";
import "./workspace.css";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { RotateCcw } from "lucide-react";
import Modal from "@/components/admin/Modal";
import PersonName from "@/components/ui/PersonName";
import Segmented from "@/components/ui/Segmented";
import ListPager from "@/components/ui/ListPager";
import { shortDateTime } from "@/lib/date";
import { ApiError, isAborted, isForbidden, logApiError } from "@/lib/http";
import { fmtUzs } from "@/lib/money";
import { notify } from "@/lib/toast";
import { decideRefund, listRefundRequests, REFUND_ACTIONS, REFUND_NOTE_MIN, refundErrorOf, refundNeedsNote, type RefundAction, type RefundPage, type RefundRequest } from "@/lib/services/refunds";

const STEP = 50;

// Refunds Click or ATMOS could not make on their own (2026-11-21 §2). The
// call centre has them in its queues; this is the same list for whoever
// holds payments.manage and never opens the call centre.
export default function RefundDesk() {
  const t = useTranslations("ws.refunds");
  const tr = useTranslations("callCenter.refunds");
  const locale = useLocale();
  const [page, setPage] = useState<RefundPage | null>(null);
  const [failed, setFailed] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [tries, setTries] = useState(0);
  const [open, setOpen] = useState<RefundRequest | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    listRefundRequests({ limit }, ctl.signal)
      .then((p) => {
        setPage(p);
        setFailed("");
      })
      .catch((e) => {
        if (isAborted(e)) return;
        logApiError("refunds.list", e);
        setFailed(isForbidden(e) ? "denied" : "failed");
      });
    return () => ctl.abort();
  }, [limit, tries]);
  const reload = () => setTries((n) => n + 1);
  if (failed === "denied") return null;
  return (
    <section className={`wsx-admin ws ws-refunds${page?.items.length ? " is-first" : ""}`} id="refunds" aria-label={t("title")} data-ai-id="admin.payments.refunds">
      <div className="wsx-asec">
        <div className="ws-req__h">
          <h2 className="cx-h3">{t("title")}</h2>
          <button type="button" className="btn btn--line btn--sm" onClick={reload}><RotateCcw />{t("refresh")}</button>
        </div>
        {page?.items.length ? <p className="wsx-note">{t("lead")}</p> : null}
        {failed ? <p className="wsx-err" role="alert">{t("failed")}</p> : null}
        {!page && !failed ? <p className="wsx-note" role="status">{t("loading")}</p> : null}
        {page && !page.items.length ? <p className="wsx-note">{t("none")}</p> : null}
        {page?.items.length ? (
          <ul className="ws-req">
            {page.items.map((r) => (
              <li key={r.id} data-refund={r.id}>
                <div className="ws-req__m">
                  <b>{`${fmtUzs(r.amount)} ${tr("som")}`}</b>
                  <p>{[r.serviceTitle, r.orderWorkId, r.createdAt ? shortDateTime(r.createdAt, locale) : ""].filter(Boolean).join(" · ")}</p>
                </div>
                <span className={`wsx-pill wsx-pill--${r.status === "operator_required" ? "red" : "warn"}`}>{tr.has(`status.${r.status}`) ? tr(`status.${r.status}`) : tr("statusOther")}</span>
                <button type="button" className="btn btn--pri btn--sm" onClick={() => setOpen(r)}>{t("decide")}</button>
              </li>
            ))}
          </ul>
        ) : null}
        {page ? <ListPager count={page.items.length} total={page.total} step={STEP} onMore={() => setLimit(limit + STEP)} /> : null}
      </div>
      {open ? <Decide key={open.id} r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload(); }} onStale={reload} /> : null}
    </section>
  );
}

function Decide({ r, onClose, onDone, onStale }: { r: RefundRequest; onClose: () => void; onDone: () => void; onStale: () => void }) {
  const t = useTranslations("ws.refunds");
  const tr = useTranslations("callCenter.refunds");
  const [action, setAction] = useState<RefundAction>("retry_provider");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState("");
  const short = refundNeedsNote(action) && note.trim().length < REFUND_NOTE_MIN;
  const why = r.providerError || (r.providerErrorCode ? (tr.has(`providerErrors.${r.providerErrorCode}`) ? tr(`providerErrors.${r.providerErrorCode}`) : tr("providerErrorGeneric")) : "");

  async function send() {
    setTried(true);
    if (busy || over || short) return;
    setBusy(true);
    setErr("");
    try {
      await decideRefund(r.id, action, refundNeedsNote(action) ? note.trim() : "");
      notify.success(tr(`done.${action}`));
      onDone();
    } catch (e) {
      logApiError("refunds.decide", e);
      const { key } = refundErrorOf(e);
      if (key === "alreadyDecided" || (e instanceof ApiError && e.status === 403)) setOver(true);
      setErr(isForbidden(e) ? t("denied") : key === "noteRequired" ? tr("err.note", { n: REFUND_NOTE_MIN }) : tr(`err.${key}`));
      onStale();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("one", { sum: `${fmtUzs(r.amount)} ${tr("som")}` })}
      busy={busy}
      dirty={!over && !!note.trim()}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>{t("back")}</button>
          {over ? null : <button type="button" className="btn btn--pri" onClick={() => void send()} disabled={busy} aria-busy={busy}>{tr(`submit.${action}`)}</button>}
        </>
      }
    >
      <div className="ws-form">
        <dl className="ws-facts">
          <div><dt>{tr("client")}</dt><dd><PersonName id={r.clientUserId} name={r.clientName} fallback={tr("noClient")} /></dd></div>
          {r.serviceTitle ? <div><dt>{t("service")}</dt><dd>{r.serviceTitle}</dd></div> : null}
          <div><dt>{tr("type")}</dt><dd>{tr.has(`types.${r.refundType}`) ? tr(`types.${r.refundType}`) : tr("types.full")}</dd></div>
          {why ? <div><dt>{tr("providerError")}</dt><dd>{why}</dd></div> : null}
          {r.reason ? <div><dt>{tr("reason")}</dt><dd>{r.reason}</dd></div> : null}
        </dl>
        {over ? null : (
          <>
            <Segmented value={action} onChange={setAction} label={tr("action")} full options={REFUND_ACTIONS.map((a) => ({ value: a, label: t(`short.${a}`) }))} />
            <p className="wsx-note">{tr(`hints.${action}`)}</p>
            {refundNeedsNote(action) ? (
              <label className="wsx-field">
                <span className="wsx-field__l">{tr("note")}</span>
                <textarea className="wsx-input wsx-input--area" rows={3} maxLength={1000} value={note} aria-invalid={(tried && short) || undefined} placeholder={tr(action === "reject" ? "notePhReject" : "notePhManual")} onChange={(e) => setNote(e.target.value)} />
                <span className={tried && short ? "wsx-err" : "wsx-field__hint"}>{tr("noteHelp", { n: REFUND_NOTE_MIN })}</span>
              </label>
            ) : null}
          </>
        )}
        {err ? <p className="wsx-err" role="alert">{err}</p> : null}
      </div>
    </Modal>
  );
}
