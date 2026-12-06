"use client";

import "./security.css";
import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import CodeSlots from "@/components/CodeSlots";
import PasswordInput from "@/components/PasswordInput";
import FieldError from "@/components/ui/FieldError";
import { OtpCountdown, OtpResendButton } from "@/components/auth/OtpStatus";
import { IconChevronLeft, IconLock, IconShieldCheck } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import { ApiError, errDetail, errorCode, isOffline, isRateLimited, retryAfterSec } from "@/lib/http";
import { OTP_RESEND_SEC, useOtpTimer } from "@/lib/useOtpTimer";
import { notify } from "@/lib/toast";
import { changePassword, isStepUpRequired, startStepUp, verifyStepUp, type StepUpChallenge } from "@/lib/services/security";

export const PASSWORD_MIN = 8;

type Form = { current: string; next: string; repeat: string };
/** Client-side checks before anything is sent ("" = fine). */
export function passwordFormError(f: Form): "" | "weak" | "mismatch" | "same" {
  if (f.next.length < PASSWORD_MIN) return "weak";
  if (f.next !== f.repeat) return "mismatch";
  if (f.current && f.next === f.current) return "same";
  return "";
}

// Password change for a signed-in user (contract 2026-12-03 §1.6): the
// form first; a 428 step_up_required asks for a fresh code (OTP or the
// authenticator app), after which the same change is sent again. On success
// the returned access token replaces the stored one — the old ones stop
// working. `afterNotMe` opens it right after "Bu men emasman" (§1.5).
export default function PasswordChangeModal({ onClose, afterNotMe = false }: { onClose: () => void; afterNotMe?: boolean }) {
  const t = useTranslations("accountSecurity.password");
  const tc = useTranslations("common");
  const { update } = useAuth();
  const uid = useId();
  const [form, setForm] = useState<Form>({ current: "", next: "", repeat: "" });
  const [others, setOthers] = useState(true);
  const [step, setStep] = useState<"form" | "code">("form");
  const [challenge, setChallenge] = useState<StepUpChallenge | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field: "" | "current" | "next" | "repeat" | "code"; msg: string }>({ field: "", msg: "" });
  const timer = useOtpTimer();
  const totp = challenge?.method === "totp";

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    if (err.msg) setErr({ field: "", msg: "" });
  };
  const fail = (e: unknown, fallback: string) => {
    if (isRateLimited(e)) return errDetail(e) || tc("rateLimited");
    if (isOffline(e)) return tc("offline");
    return errDetail(e) || fallback;
  };

  async function sendCode(): Promise<boolean> {
    try {
      const c = await startStepUp();
      if (!c.verificationId && c.method !== "totp") {
        setErr({ field: "", msg: c.message || t("stepFailed") });
        return false;
      }
      setChallenge(c);
      setCode("");
      if (c.method !== "totp") timer.issue(c.expiresAt);
      setStep("code");
      return true;
    } catch (e) {
      if (isRateLimited(e)) timer.cooldown(retryAfterSec(e, OTP_RESEND_SEC));
      setErr({ field: "", msg: fail(e, t("stepFailed")) });
      return false;
    }
  }

  async function change(): Promise<void> {
    try {
      const r = await changePassword({ currentPassword: form.current, newPassword: form.next, signOutOtherDevices: others });
      // The old tokens stop working: keep the one the server just issued.
      if (r.accessToken) update({ token: r.accessToken, ...(r.refreshToken ? { refreshToken: r.refreshToken } : {}) });
      notify.success(t("done"), { id: "password-change", body: r.signedOutDevices ? t("doneOthers", { n: r.signedOutDevices }) : undefined });
      onClose();
    } catch (e) {
      if (isStepUpRequired(e)) {
        await sendCode();
        return;
      }
      const c = errorCode(e);
      if (c === "current_password_invalid") {
        setStep("form");
        setErr({ field: "current", msg: t("wrongCurrent") });
        return;
      }
      if (e instanceof ApiError && e.status === 422) {
        setStep("form");
        setErr({ field: "next", msg: errDetail(e) || t("weak") });
        return;
      }
      setErr({ field: "", msg: fail(e, t("failed")) });
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const bad = passwordFormError(form);
    if (!form.current) return setErr({ field: "current", msg: t("currentMissing") });
    if (bad) return setErr({ field: bad === "mismatch" ? "repeat" : "next", msg: t(bad) });
    setBusy(true);
    setErr({ field: "", msg: "" });
    try {
      await change();
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (busy || code.length !== 6 || !challenge) return;
    setBusy(true);
    setErr({ field: "", msg: "" });
    try {
      await verifyStepUp(challenge.verificationId, code);
    } catch (x) {
      const c = errorCode(x);
      if (c === "step_up_expired") {
        timer.expire();
        setErr({ field: "code", msg: t("codeExpired") });
      } else if (isRateLimited(x)) {
        timer.block(retryAfterSec(x, OTP_RESEND_SEC));
        setErr({ field: "code", msg: errDetail(x) || tc("rateLimited") });
      } else if (x instanceof ApiError && x.status >= 400 && x.status < 500) {
        setErr({ field: "code", msg: t("codeWrong") });
      } else {
        setErr({ field: "", msg: fail(x, t("failed")) });
      }
      setBusy(false);
      return;
    }
    try {
      await change();
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (busy) return;
    setBusy(true);
    try {
      await sendCode();
    } finally {
      setBusy(false);
    }
  }

  const channel = challenge?.deliveryMethod && t.has(`channel.${challenge.deliveryMethod}`) ? t(`channel.${challenge.deliveryMethod}`) : "";
  const fid = `${uid}-f`;
  const foot =
    step === "form" ? (
      <div className="secx-foot">
        <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>
          {afterNotMe ? t("later") : t("cancel")}
        </button>
        <button type="submit" form={fid} className="btn btn--pri" disabled={busy} data-ai-id="profile.password.submit">
          {busy ? t("saving") : t("continue")}
        </button>
      </div>
    ) : (
      <div className="secx-foot">
        <button type="button" className="btn btn--line" onClick={() => (setStep("form"), setErr({ field: "", msg: "" }))} disabled={busy}>
          <IconChevronLeft />
          {t("back")}
        </button>
        <button type="submit" form={fid} className="btn btn--pri" disabled={busy || code.length !== 6 || (!totp && (timer.expired || timer.blockedIn > 0))}>
          {busy ? t("verifying") : t("verify")}
        </button>
      </div>
    );

  return (
    <Modal open onClose={onClose} title={step === "code" ? t("stepTitle") : t("title")} icon={step === "code" ? <IconShieldCheck /> : <IconLock />} size="sm" busy={busy} dirty={!!(form.current || form.next)} footer={foot} aiId="profile.password">
      {step === "form" ? (
        <form id={fid} className="cform secx-pw" onSubmit={submit} noValidate data-ai-private>
          <p className={`secx-pw__lead${afterNotMe ? " is-warn" : ""}`}>{afterNotMe ? t("leadNotMe") : t("lead")}</p>
          <div>
            <label htmlFor={`${uid}-cur`}>{t("current")}</label>
            <PasswordInput id={`${uid}-cur`} value={form.current} onChange={set("current")} autoComplete="current-password" />
            <FieldError id={`${uid}-cur-e`} msg={err.field === "current" ? err.msg : ""} />
          </div>
          <div>
            <label htmlFor={`${uid}-new`}>{t("next")}</label>
            <PasswordInput id={`${uid}-new`} value={form.next} onChange={set("next")} autoComplete="new-password" />
            <FieldError id={`${uid}-new-e`} msg={err.field === "next" ? err.msg : ""} />
          </div>
          <div>
            <label htmlFor={`${uid}-rep`}>{t("repeat")}</label>
            <PasswordInput id={`${uid}-rep`} value={form.repeat} onChange={set("repeat")} autoComplete="new-password" />
            <FieldError id={`${uid}-rep-e`} msg={err.field === "repeat" ? err.msg : ""} />
          </div>
          <CheckBox checked={others} onChange={setOthers} hint={t("signOutOthersHint")}>
            {t("signOutOthers")}
          </CheckBox>
          {err.msg && !err.field ? <p className="secx-err" role="alert">{err.msg}</p> : null}
        </form>
      ) : (
        <form id={fid} className="cform secx-pw" onSubmit={verify} noValidate data-ai-private>
          <p className="secx-pw__lead">{totp ? t("stepTotp") : channel ? t("stepSent", { channel }) : t("stepSentPlain")}</p>
          <div>
            <label htmlFor={`${uid}-code`}>{t("code")}</label>
            <CodeSlots
              id={`${uid}-code`}
              value={code}
              onChange={(v) => {
                setCode(v);
                if (err.msg) setErr({ field: "", msg: "" });
              }}
              autoFocus
              describedBy={err.field === "code" ? `${uid}-code-e` : undefined}
            />
            <FieldError id={`${uid}-code-e`} msg={err.field === "code" ? err.msg : ""} />
          </div>
          {totp ? null : (
            <div className="secx-otp">
              <OtpCountdown timer={timer} />
              <OtpResendButton timer={timer} busy={busy} onResend={() => void resend()} />
            </div>
          )}
          {err.msg && !err.field ? <p className="secx-err" role="alert">{err.msg}</p> : null}
        </form>
      )}
    </Modal>
  );
}
