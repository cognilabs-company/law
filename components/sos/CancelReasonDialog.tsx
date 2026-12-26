"use client";

import "./wsos.css";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import FieldError from "@/components/ui/FieldError";
import { Ban } from "lucide-react";
import { fmtUzs } from "@/lib/money";
import { CANCEL_REASONS, CANCEL_TEXT_MAX, cancelIssue, type CancelReason } from "@/lib/services/workspaceSos";
import { faultText } from "./format";

// The cancellation reason picker (§5): six reasons, none chosen at the
// start; "Other" needs a written reason (up to 1,500 characters). A failed
// send keeps the dialog open with what was typed. Reusable by any order
// cancellation that takes {reason_code, reason}.
export default function CancelReasonDialog({
  open,
  onClose,
  onSubmit,
  title,
  lead,
  note,
  aiId = "sos.cancel",
  errorText,
  maxText = CANCEL_TEXT_MAX,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (pick: { reason_code: CancelReason; reason?: string }) => Promise<void>;
  title?: string;
  /** Shown above the reasons (what is being cancelled); the SOS lead otherwise. */
  lead?: ReactNode;
  /** The line under the reasons; the SOS refund note when absent, nothing when null. */
  note?: ReactNode | null;
  aiId?: string;
  /** How a refusal reads; the SOS wording when absent. */
  errorText?: (e: unknown) => string;
  /** The longest reason the route takes, when it is not the SOS 1,500. */
  maxText?: number;
}) {
  const t = useTranslations("wsos");
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const issue = cancelIssue(code, text, maxText);
  const lock = useRef(false);

  async function send() {
    setTried(true);
    if (issue || lock.current) return;
    lock.current = true;
    setBusy(true);
    setErr("");
    try {
      await onSubmit({ reason_code: code as CancelReason, reason: text.trim() || undefined });
      setCode("");
      setText("");
      setTried(false);
    } catch (e) {
      setErr(errorText ? errorText(e) : faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => (busy ? undefined : onClose())}
      title={title ?? t("cancel.title")}
      description={lead ?? t("cancel.lead")}
      icon={<Ban />}
      busy={busy}
      dirty={!!code || !!text}
      aiId={aiId}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>
            {t("cancel.keep")}
          </button>
          <button type="button" className="btn btn--danger" onClick={send} disabled={busy} data-ai-id={`${aiId}.submit`}>
            {busy ? t("cancel.sending") : t("cancel.submit")}
          </button>
        </>
      }
    >
      <div className="wsx-cancel">
        <div className="wsx-chips wsx-chips--col" role="radiogroup" aria-label={t("cancel.title")}>
          {CANCEL_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={code === r}
              className={`wsx-chip wsx-chip--row${code === r ? " on" : ""}`}
              onClick={() => setCode(r)}
              disabled={busy}
              data-ai-id={`${aiId}.${r}`}
            >
              <span className="wsx-chip__dot" aria-hidden />
              <span>{t(`cancel.reason.${r}`)}</span>
            </button>
          ))}
        </div>
        {tried && issue === "pick" ? <FieldError id="wsx-cancel-pick" msg={t("cancel.needPick")} /> : null}
        {code === "other" ? (
          <label className="wsx-field">
            <span className="wsx-field__l">{t("cancel.otherLabel")}</span>
            <textarea
              className="wsx-input wsx-input--area"
              rows={3}
              value={text}
              maxLength={maxText + 50}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("cancel.otherPh")}
              aria-invalid={tried && (issue === "text" || issue === "long")}
              disabled={busy}
            />
            <span className="wsx-field__foot">
              {tried && issue === "text" ? <FieldError id="wsx-cancel-text" msg={t("cancel.needText")} /> : null}
              {issue === "long" ? <FieldError id="wsx-cancel-long" msg={t("doc.tooLong", { max: fmtUzs(maxText) })} /> : null}
              <span className="wsx-count">{t("doc.counter", { n: fmtUzs(text.length), max: fmtUzs(maxText) })}</span>
            </span>
          </label>
        ) : null}
        {note === null ? null : <p className="wsx-note">{note ?? t("cancel.refundNote")}</p>}
        {err ? (
          <p className="wsx-err" role="alert">
            {err}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
