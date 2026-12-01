"use client";

import "@/components/auth/accountClosure.css";
import { useId, useState, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import InlineAlert from "@/components/ui/InlineAlert";
import CheckBox from "@/components/CheckBox";
import CodeSlots from "@/components/CodeSlots";
import { OtpCountdown, OtpResendButton } from "@/components/auth/OtpStatus";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { notify } from "@/lib/toast";
import { useAuth } from "@/lib/auth";
import { errDetail, retryAfterSec } from "@/lib/http";
import { maskUzPhone } from "@/lib/phone";
import { OTP_RESEND_SEC, useOtpTimer } from "@/lib/useOtpTimer";
import {
  CLOSURE_REASON_MAX,
  closureErrorOf,
  disableClosureAutoRenew,
  requestAccountClosure,
  requestClosureOtp,
  type ClosureBlocker,
  type ClosureErrorKind,
  type ClosureOtp,
} from "@/lib/services/accountClosure";
import { showClosureNotice } from "@/components/auth/AccountClosureGate";
import ClosureBlockers from "./ClosureBlockers";

type Step = "notice" | "code" | "blocked";

// Asking to delete the account (2026-11-27 §1 + 2026-11-28 §5), two steps:
//  1. the deletion notice — 3 days to cancel, nothing after the deadline —
//     an optional reason, and "send the code": POST …/deletion-request/otp
//     sends a deletion-only code through the account's own OTP route and
//     schedules nothing. A 409 shows every blocker and never looks sent.
//  2. the code and an explicit consent box (never pre-ticked); only both
//     together send POST …/deletion-request. The server then revokes every
//     session: this one is wiped here and the confirmation screen shows the
//     server's own scheduled_for.
// An auto-renewing subscription among the blockers can have its renewal
// turned off here, separately and only after its own confirmation. Errors
// are shown in words, never as their codes.
export default function AccountClosureDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement {
  const t = useTranslations("accountClosure");
  const tm = useTranslations("otpDelivery");
  const { session, endRevokedSession } = useAuth();
  const [step, setStep] = useState<Step>("notice");
  const [reason, setReason] = useState("");
  const [otp, setOtp] = useState<ClosureOtp | null>(null);
  const [code, setCode] = useState("");
  const [codeBad, setCodeBad] = useState(0);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<"" | "otp" | "submit">("");
  const [err, setErr] = useState<{ kind: ClosureErrorKind; text?: string } | null>(null);
  const [blocked, setBlocked] = useState<ClosureBlocker[]>([]);
  const [renewBusy, setRenewBusy] = useState(false);
  const [renewOff, setRenewOff] = useState(false);
  const timer = useOtpTimer();
  const reasonId = useId();
  const codeId = useId();

  const close = () => {
    if (busy) return;
    setStep("notice");
    setOtp(null);
    setCode("");
    setConsent(false);
    setErr(null);
    setBlocked([]);
    setRenewOff(false);
    timer.clear();
    onClose();
  };

  const fail = (e: unknown) => {
    const kind = closureErrorOf(e);
    if (kind === "rate_limited") timer.cooldown(retryAfterSec(e, OTP_RESEND_SEC));
    if (kind === "otp_expired" || kind === "verification_invalid") timer.expire();
    if (kind === "otp_invalid") setCodeBad((n) => n + 1);
    setErr({ kind, text: kind === "rate_limited" ? errDetail(e) : undefined });
  };

  // Step 1 (and "send again" / "check again"): a new deletion code.
  async function sendCode() {
    if (busy) return;
    setBusy("otp");
    setErr(null);
    try {
      const r = await requestClosureOtp();
      if (!r.ok) {
        setBlocked(r.blockers);
        setStep("blocked");
        return;
      }
      setOtp(r.otp);
      setCode("");
      timer.issue(r.otp.expiresAt);
      setStep("code");
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  // Step 2: code + consent → the request.
  async function submit() {
    if (busy || !otp || !consent || code.length !== 6 || timer.expired || timer.blockedIn > 0) return;
    setBusy("submit");
    setErr(null);
    try {
      const r = await requestAccountClosure({ verificationId: otp.verificationId, code, consent, reason });
      if (!r.ok) {
        setBlocked(r.blockers);
        setStep("blocked");
        return;
      }
      showClosureNotice({ kind: "requested", scheduledFor: r.request.scheduledFor });
      endRevokedSession();
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }

  async function stopRenewal() {
    if (renewBusy) return;
    const ok = await confirmDialog({ title: t("blocked.renewConfirmTitle"), text: t("blocked.renewConfirmText"), confirmLabel: t("blocked.renewConfirm"), cancelLabel: t("blocked.renewKeep"), tone: "danger" });
    if (!ok) return;
    setRenewBusy(true);
    try {
      await disableClosureAutoRenew();
      setRenewOff(true);
      notify.success(t("blocked.renewDone"), { id: "closure-renew" });
    } catch (e) {
      notify.error(t("blocked.renewError"), { id: "closure-renew", error: e });
    } finally {
      setRenewBusy(false);
    }
  }

  const renewable = !renewOff && blocked.some((b) => b.kind === "active_subscription" && b.autoRenew === true);
  const hasSub = blocked.some((b) => b.kind === "active_subscription");
  const via = otp?.deliveryMethod || "";
  const sentTo = via ? tm(`sentTo.${via}`, { phone: maskUzPhone(session?.phone || "") }) : t("code.sent");
  const errText = err ? err.text || t(`errors.${err.kind}`) : "";
  const canSubmit = !!otp && consent && code.length === 6 && !timer.expired && timer.blockedIn <= 0;

  const footer =
    step === "blocked" ? (
      <div className="aclose__mfoot">
        <button type="button" className="btn btn--line btn--sm" onClick={close}>
          {t("blocked.close")}
        </button>
        <button type="button" className="btn btn--soft btn--sm" onClick={() => void sendCode()} disabled={!!busy}>
          {busy ? t("dialog.sending") : t("blocked.recheck")}
        </button>
      </div>
    ) : step === "code" ? (
      <div className="aclose__mfoot">
        <button
          type="button"
          className="btn btn--line btn--sm"
          onClick={() => {
            setStep("notice");
            setErr(null);
          }}
          disabled={!!busy}
        >
          {t("code.back")}
        </button>
        <button type="button" className="btn btn--danger btn--sm" onClick={() => void submit()} disabled={!canSubmit || !!busy} data-ai-id="profile.account-closure.submit">
          {busy === "submit" ? t("dialog.sending") : t("dialog.submit")}
        </button>
      </div>
    ) : (
      <div className="aclose__mfoot">
        <button type="button" className="btn btn--line btn--sm" onClick={close} disabled={!!busy}>
          {t("dialog.cancel")}
        </button>
        <button type="button" className="btn btn--danger btn--sm" onClick={() => void sendCode()} disabled={!!busy || timer.resendIn > 0} data-ai-id="profile.account-closure.send-code">
          {busy === "otp" ? t("code.sending") : t("code.send")}
        </button>
      </div>
    );

  return (
    <Modal
      open={open}
      onClose={close}
      title={step === "blocked" ? t("blocked.title") : t("dialog.title")}
      busy={!!busy}
      dirty={step !== "blocked" && (!!reason.trim() || !!otp)}
      aiId="profile.account-closure"
      footer={footer}
    >
      {step === "blocked" ? (
        <div className="aclose__dlg" data-ai-id="profile.account-closure.blocked">
          <p className="aclose__p">{t("blocked.lead")}</p>
          <ClosureBlockers blockers={blocked} renewOff={renewOff} />
          {hasSub ? <p className="aclose__p aclose__p--muted">{t("blocked.subNote")}</p> : null}
          {renewable ? (
            <button type="button" className="btn btn--line btn--sm aclose__renew" onClick={() => void stopRenewal()} disabled={renewBusy} data-ai-id="profile.account-closure.renew-off">
              {renewBusy ? t("dialog.sending") : t("blocked.renewOff")}
            </button>
          ) : null}
          <p className="aclose__p aclose__p--muted">{t("blocked.noRefund")}</p>
          {errText ? (
            <InlineAlert tone="error" role="alert">
              {errText}
            </InlineAlert>
          ) : null}
        </div>
      ) : step === "code" ? (
        <div className="aclose__dlg" data-ai-id="profile.account-closure.code">
          <p className="aclose__window" data-ai-id="profile.account-closure.window">
            {t("notice.wait")}
          </p>
          <p className="aclose__p">{sentTo}</p>
          <div className="aclose__field aclose__code">
            <label htmlFor={codeId}>{t("code.label")}</label>
            <CodeSlots
              id={codeId}
              value={code}
              onChange={(v) => {
                setCode(v);
                if (err?.kind === "otp_invalid") setErr(null);
              }}
              status={err?.kind === "otp_invalid" ? "error" : "idle"}
              statusKey={codeBad}
              disabled={busy === "submit" || timer.blockedIn > 0}
              autoFocus
              label={t("code.label")}
            />
            {/* A refused code already says it is spent; one message is enough. */}
            {err?.kind === "otp_expired" || err?.kind === "verification_invalid" ? null : <OtpCountdown timer={timer} />}
            <OtpResendButton timer={timer} busy={busy === "otp"} onResend={() => void sendCode()} />
          </div>
          <CheckBox checked={consent} onChange={setConsent} id="aclose-consent" className="aclose__agree">
            {t("dialog.agree")}
          </CheckBox>
          {errText ? (
            <InlineAlert tone="error" role="alert">
              {errText}
            </InlineAlert>
          ) : null}
        </div>
      ) : (
        <div className="aclose__dlg">
          <p className="aclose__p">{t("dialog.lead")}</p>
          <p className="aclose__window" data-ai-id="profile.account-closure.window">
            {t("notice.wait")}
          </p>
          <div className="aclose__notice" data-ai-id="profile.account-closure.notice">
            <b>{t("notice.title")}</b>
            <ul>
              <li>{t("notice.otp")}</li>
              <li>{t("notice.restricted")}</li>
              <li>{t("notice.blockers")}</li>
              <li>{t("notice.noRefund")}</li>
              <li>{t("notice.final")}</li>
            </ul>
            <p>
              {t.rich("notice.docs", {
                privacy: (c) => (
                  <Link href="/legal/privacy" target="_blank" rel="noopener noreferrer">
                    {c}
                  </Link>
                ),
                deletion: (c) => (
                  <Link href="/legal/account-deletion" target="_blank" rel="noopener noreferrer">
                    {c}
                  </Link>
                ),
              })}
            </p>
          </div>
          <div className="aclose__field">
            <label htmlFor={reasonId}>{t("dialog.reason")}</label>
            <textarea id={reasonId} rows={3} maxLength={CLOSURE_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, CLOSURE_REASON_MAX))} placeholder={t("dialog.reasonPh")} />
            <small className="aclose__count">{t("dialog.count", { n: reason.length, max: CLOSURE_REASON_MAX })}</small>
          </div>
          {errText ? (
            <InlineAlert tone="error" role="alert">
              {errText}
            </InlineAlert>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
