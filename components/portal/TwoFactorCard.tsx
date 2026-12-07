"use client";

import "./profile1920.css";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth, requiresTwoFactor } from "@/lib/auth";
import { start2fa, verify2fa, disable2fa, setupTotp, enableTotp, type TotpSetup } from "@/lib/services/backend";
import { ApiError, errDetail, isOffline, isOtpExpired, isRateLimited, isStepUpRequired, retryAfterSec } from "@/lib/http";
import { OTP_RESEND_SEC, fmtClock, useOtpTimer } from "@/lib/useOtpTimer";
import { notify } from "@/lib/toast";
import FieldError from "@/components/ui/FieldError";
import CodeSlots from "@/components/CodeSlots";
import { OtpCountdown, OtpResendButton } from "@/components/auth/OtpStatus";
import { IconShield, IconShieldCheck, IconChevronLeft, IconLock, IconSend } from "@/components/icons";

// Two-factor management: a one-time code (method "telegram"/"sms" — it goes
// through the channel picked in OtpDeliveryCard, not necessarily Telegram) or
// an authenticator app (TOTP). Status comes from
// the session's two_factor_enabled/method, with a local flag as an offline
// fallback. For staff/seller roles 2FA is mandatory: no Disable, and they may
// switch from the Telegram code to the authenticator app.
export default function TwoFactorCard() {
  const t = useTranslations("portal.common.twofa");
  const tc = useTranslations("common");
  const tOtp = useTranslations("register.otp");
  const tsu = useTranslations("common.stepUp");
  const { session, update } = useAuth();
  const uid = useId();
  const nid = "twofa";
  const storeKey = `lexgo_2fa_${session?.id || "anon"}`;
  // Prefer the real backend flag; fall back to the local one offline.
  const on =
    session?.twoFactorEnabled !== undefined
      ? !!session.twoFactorEnabled
      : typeof window !== "undefined" && localStorage.getItem(storeKey) === "1";
  const mandatory = requiresTwoFactor(session);
  const [stage, setStage] = useState<"idle" | "sms" | "totp">("idle");
  const [vid, setVid] = useState("");
  const [totp, setTotp] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [codeErr, setCodeErr] = useState("");
  const otp = useOtpTimer();
  const rateMsg = (e: unknown) => errDetail(e) || tc("rateLimited");
  // 503 = the Telegram (or SMS) code channel is not connected.
  const channelDown = (e: unknown) => e instanceof ApiError && e.status === 503;

  function reset() {
    setStage("idle");
    setCode("");
    setVid("");
    setTotp(null);
    setCodeErr("");
    otp.clear();
  }

  async function enableSms() {
    if (busy || otp.resendIn > 0) return;
    setBusy(true);
    setCodeErr("");
    try {
      const r = await start2fa();
      if (!r.verificationId) {
        notify.error(t("errStart"), { id: nid });
        return;
      }
      notify.dismiss(nid);
      setVid(r.verificationId);
      setCode("");
      otp.issue(r.expiresAt);
      setStage("sms");
    } catch (e) {
      // 428: the person closed the step-up dialog (components/auth/StepUpHost).
      if (isStepUpRequired(e)) return void notify.warning(tsu("cancelled"), { id: nid });
      if (isRateLimited(e)) otp.cooldown(retryAfterSec(e, OTP_RESEND_SEC));
      notify.error(isRateLimited(e) ? rateMsg(e) : channelDown(e) ? tc("otpChannelUnavailable") : t("errStart"), { id: nid });
    } finally {
      setBusy(false);
    }
  }
  // A new code supersedes the previous one → switch to the newest id.
  async function resendSms() {
    if (busy || resending || otp.resendIn > 0) return;
    setResending(true);
    setCodeErr("");
    try {
      const r = await start2fa();
      if (!r.verificationId) {
        notify.error(tOtp("resendError"), { id: nid });
        return;
      }
      setVid(r.verificationId);
      setCode("");
      otp.issue(r.expiresAt);
      notify.success(tOtp("resent"), { id: nid });
    } catch (e) {
      if (isRateLimited(e)) otp.cooldown(retryAfterSec(e, OTP_RESEND_SEC));
      notify.error(isRateLimited(e) ? rateMsg(e) : channelDown(e) ? tc("otpChannelUnavailable") : tOtp("resendError"), { id: nid });
    } finally {
      setResending(false);
    }
  }
  async function startTotp() {
    if (busy) return;
    setBusy(true);
    setCodeErr("");
    try {
      const s = await setupTotp();
      // Nothing to scan or type → the setup can't be completed.
      if (!s.setupId || (!s.qrCode && !s.secret && !s.otpauthUrl)) {
        notify.error(t("errStart"), { id: nid });
        return;
      }
      notify.dismiss(nid);
      setTotp(s);
      setCode("");
      setStage("totp");
    } catch (e) {
      if (isStepUpRequired(e)) return void notify.warning(tsu("cancelled"), { id: nid });
      notify.error(isRateLimited(e) ? rateMsg(e) : t("errStart"), { id: nid });
    } finally {
      setBusy(false);
    }
  }
  async function finishEnable(method: "telegram" | "sms" | "totp") {
    localStorage.setItem(storeKey, "1");
    update({ twoFactorEnabled: true, twoFactorMethod: method });
    reset();
    notify.success(t("enabled"), { id: nid });
  }
  async function verifySms() {
    if (busy || resending || code.length !== 6 || otp.expired || otp.blockedIn > 0) return;
    setBusy(true);
    setCodeErr("");
    try {
      await verify2fa(vid, code);
      // The backend records "telegram" when the account has a linked bot chat.
      await finishEnable(session?.telegramLinked === false ? "sms" : "telegram");
    } catch (e) {
      if (isStepUpRequired(e)) {
        notify.warning(tsu("cancelled"), { id: nid });
      } else if (isRateLimited(e)) {
        otp.block(retryAfterSec(e, OTP_RESEND_SEC));
        setCodeErr(rateMsg(e));
      } else if (isOtpExpired(e)) {
        otp.expire();
      } else if (isOffline(e)) {
        // Unreachable (network / proxy 502) or a server failure is not a wrong code.
        notify.error(tc("offline"), { id: nid });
      } else if (e instanceof ApiError && e.status >= 500) {
        notify.error(t("errStart"), { id: nid });
      } else {
        setCodeErr(t("errVerify"));
      }
    } finally {
      setBusy(false);
    }
  }
  async function verifyTotp() {
    if (busy || !totp || code.length !== 6) return;
    setBusy(true);
    setCodeErr("");
    try {
      await enableTotp(totp.setupId, code);
      await finishEnable("totp");
    } catch (e) {
      // As verifySms: unreachable (network / proxy 502) or a server failure is
      // not a wrong code.
      if (isStepUpRequired(e)) notify.warning(tsu("cancelled"), { id: nid });
      else if (isRateLimited(e)) setCodeErr(rateMsg(e));
      else if (isOffline(e)) notify.error(tc("offline"), { id: nid });
      else if (e instanceof ApiError && e.status >= 500) notify.error(t("errStart"), { id: nid });
      else setCodeErr(t("errVerify"));
    } finally {
      setBusy(false);
    }
  }
  async function disable() {
    if (busy) return;
    setBusy(true);
    try {
      await disable2fa();
      localStorage.removeItem(storeKey);
      update({ twoFactorEnabled: false, twoFactorMethod: "" });
      reset();
      notify.success(t("disabledMsg"), { id: nid });
    } catch (e) {
      if (isStepUpRequired(e)) return void notify.warning(tsu("cancelled"), { id: nid });
      const msg =
        e instanceof ApiError && e.status === 403 ? t("mandatory") : isRateLimited(e) ? rateMsg(e) : t("errStart");
      notify.error(msg, { id: nid });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ppanel" data-ai-target="profile:two-factor" data-ai-id="profile.two-factor" data-ai-type="section">
      <div className="ppanel__h">
        <b className="ppanel__t"><span className="pico"><IconLock /></span>{t("title")}</b>
        {on ? <span className="tfa__on"><IconShieldCheck />{t("enabledBadge")}</span> : null}
      </div>
      <p className="advmuted" style={{ marginBottom: 12 }}>{t("desc")}</p>

      {stage === "sms" ? (
        <div className="cform" style={{ maxWidth: "none" }} data-ai-private>
          <div>
            <label htmlFor={`${uid}-code-in`}>{t("codeLabel")}</label>
            <CodeSlots
              id={`${uid}-code-in`}
              value={code}
              onChange={(v) => {
                setCode(v);
                if (codeErr) setCodeErr("");
              }}
              autoFocus
              describedBy={codeErr ? `${uid}-code` : undefined}
            />
            <FieldError id={`${uid}-code`} msg={codeErr} />
          </div>
          <OtpCountdown timer={otp} showExpiry={false} />
          <div className="tfa__acts" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <button className="btn btn--line btn--sm" type="button" onClick={reset}><IconChevronLeft />{t("back")}</button>
            <button
              className="btn btn--pri btn--sm"
              type="button"
              onClick={verifySms}
              disabled={busy || resending || code.length !== 6 || otp.expired || otp.blockedIn > 0}
            >
              {busy ? t("verifying") : t("verify")}
            </button>
            <OtpResendButton timer={otp} busy={resending} onResend={resendSms} />
          </div>
        </div>
      ) : stage === "totp" && totp ? (
        <div className="cform" style={{ maxWidth: "none" }} data-ai-private>
          <b>{t("totpSetupTitle")}</b>
          <p className="advmuted" style={{ margin: 0 }}>{t("scanHint")}</p>
          {totp.qrCode ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={totp.qrCode} alt={t("qrAlt")} className="tfa__qr" />
          ) : (
            <p className="advmuted" style={{ margin: 0 }}>{t("qrUnavailable")}</p>
          )}
          {totp.otpauthUrl ? (
            <a className="btn btn--line btn--sm" href={totp.otpauthUrl} style={{ justifySelf: "start" }}>
              {t("openInApp")}
            </a>
          ) : null}
          {totp.secret ? (
            <div>
              <label htmlFor={`${uid}-secret`}>{t("secretLabel")}</label>
              <input id={`${uid}-secret`} value={totp.secret} readOnly onFocus={(e) => e.currentTarget.select()} className="tfa__secret" />
            </div>
          ) : null}
          <div>
            <label htmlFor={`${uid}-code-in`}>{t("totpCodeLabel")}</label>
            <CodeSlots
              id={`${uid}-code-in`}
              value={code}
              onChange={(v) => {
                setCode(v);
                if (codeErr) setCodeErr("");
              }}
              autoFocus
              describedBy={codeErr ? `${uid}-code` : undefined}
            />
            <FieldError id={`${uid}-code`} msg={codeErr} />
          </div>
          <div className="tfa__acts" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="btn btn--line btn--sm" type="button" onClick={reset}><IconChevronLeft />{t("back")}</button>
            <button className="btn btn--pri btn--sm" type="button" onClick={verifyTotp} disabled={busy || code.length !== 6}>
              {busy ? t("verifying") : t("verify")}
            </button>
          </div>
        </div>
      ) : (
        <>
          {on ? (
            <div className={`tfa__method tfa__method--${session?.twoFactorMethod === "totp" ? "totp" : "tg"}`}>
              <span className="tfa__method-ic">{session?.twoFactorMethod === "totp" ? <IconShield /> : <IconSend />}</span>
              <div>
                <small>{t("currentMethodLabel")}</small>
                <b>{session?.twoFactorMethod === "totp" ? t("methodTotp") : t("methodTelegram")}</b>
                <span>{session?.twoFactorMethod === "totp" ? t("methodTotpText") : t("methodTelegramText")}</span>
              </div>
              <em className="tfa__on"><IconShieldCheck />{t("enabledBadge")}</em>
            </div>
          ) : null}
          {mandatory ? <p className="advmuted" style={{ margin: "0 0 12px" }}>{t(on ? "mandatory" : "mandatoryEnable")}</p> : null}
          {on ? (
            !mandatory ? (
              <button className="btn btn--line btn--sm" type="button" onClick={disable} disabled={busy} data-ai-id="profile.two-factor.disable">
                {busy ? t("disabling") : t("disable")}
              </button>
            ) : session?.twoFactorMethod !== "totp" ? (
              <button className="btn btn--pri btn--sm" type="button" onClick={startTotp} disabled={busy} data-ai-id="profile.two-factor.totp">
                <IconShield />
                {t("switchToTotp")}
              </button>
            ) : null
          ) : (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button className="btn btn--pri btn--sm" type="button" onClick={startTotp} disabled={busy} data-ai-id="profile.two-factor.totp">
                <IconShield />
                {t("chooseTotp")}
              </button>
              <button className="btn btn--line btn--sm" type="button" onClick={enableSms} disabled={busy || otp.resendIn > 0} data-ai-id="profile.two-factor.sms">
                {busy
                  ? t("enableSending")
                  : otp.resendIn > 0
                    ? tOtp("resendIn", { time: fmtClock(otp.resendIn) })
                    : t("chooseSms")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
