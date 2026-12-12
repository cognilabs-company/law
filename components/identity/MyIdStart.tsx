"use client";

import { useEffect, useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { fmtClock, useOtpTimer } from "@/lib/useOtpTimer";
import {
  cancelMyIdSession,
  forgetMyIdBinding,
  getMyIdConfig,
  isMyIdTest,
  myIdCooldown,
  myIdErrorKey,
  myIdLaunchUrl,
  readMyIdBinding,
  saveMyIdBinding,
  startMyIdSession,
  type MyIdBinding,
  type MyIdConfig,
  type MyIdErrorKey,
} from "@/lib/myid";
import DatePicker from "@/components/DatePicker";
import CheckBox from "@/components/CheckBox";
import "./myid-form.css";

// The MyID web start (2026-12-12 DEV guide §6): config first, then the
// fewest fields MyID needs (PINFL or passport, birth date, residency) and an
// explicit consent; the session is created through the same-origin proxy,
// bound to this account in this tab, and the browser goes to MyID in the
// same tab. The identity fields are private to remote assistance and the AI.
export default function MyIdStart({ onCancel }: { onCancel: () => void }) {
  const t = useTranslations("myid");
  const locale = useLocale();
  const uid = useId();
  const { session } = useAuth();
  const [config, setConfig] = useState<MyIdConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [pinfl, setPinfl] = useState("");
  const [passData, setPassData] = useState("");
  const [passportMode, setPassportMode] = useState(false);
  const [isResident, setIsResident] = useState(true);
  const [birthDate, setBirthDate] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MyIdErrorKey | "start" | "">("");
  // A check already running for this account (409): the one this tab
  // started can be resumed or cancelled; one from elsewhere just runs out.
  const [active, setActive] = useState<MyIdBinding | null | undefined>(undefined);
  const wait = useOtpTimer();
  const waiting = wait.resendIn > 0;
  const identityValid = passportMode ? /^[A-Z]{2}[0-9]{7}$/.test(passData) : /^[0-9]{14}$/.test(pinfl);
  const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(birthDate);

  useEffect(() => {
    let alive = true;
    getMyIdConfig()
      .then((value) => {
        if (alive) setConfig(value);
      })
      .catch(() => {
        if (alive) setConfig(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  async function start() {
    if (busy || waiting || !config?.enabled || !config.web_enabled || !consent || !session?.id || !identityValid || !dateValid) return;
    setBusy(true);
    setError("");
    setActive(undefined);
    let redirect: URL;
    try {
      redirect = new URL(config.redirect_uri);
      // The callback must come back to this very origin (apex vs www too).
      if (redirect.origin !== window.location.origin || !/^\/(uz|ru|en)\/identity\/myid\/?$/.test(redirect.pathname) || redirect.search || redirect.hash) throw new Error("redirect_invalid");
    } catch {
      setError("notConfigured");
      setBusy(false);
      return;
    }
    try {
      const value = await startMyIdSession({ consentVersion: config.consent_version, locale, pinfl: passportMode ? undefined : pinfl, passData: passportMode ? passData : undefined, isResident, birthDate, redirectUri: redirect.href });
      const url = myIdLaunchUrl(value);
      saveMyIdBinding(value, session.id, window.location.pathname);
      setPinfl("");
      setPassData("");
      setBirthDate("");
      window.location.assign(url);
    } catch (e) {
      const key = e instanceof Error && /^myid_/.test(e.message) ? "start" : myIdErrorKey(e);
      if (key === "rateLimited") wait.cooldown(myIdCooldown(e));
      if (key === "active") setActive(readMyIdBinding(session.id));
      setError(key);
      setBusy(false);
    }
  }

  // Only the check this tab started can be cancelled: the server wants its state.
  async function cancelActive() {
    if (!active || busy) return;
    setBusy(true);
    try {
      await cancelMyIdSession(active.id, active.state);
      forgetMyIdBinding();
      setActive(undefined);
      setError("");
    } catch (e) {
      setError(myIdErrorKey(e));
    } finally {
      setBusy(false);
    }
  }

  if (loading)
    return (
      <p className="myid-form__lead" role="status">
        {t("loading")}
      </p>
    );
  if (!config?.enabled || !config.web_enabled)
    return (
      <div className="myid-form" role="status">
        <p className="myid-note">{t("unavailable")}</p>
        <div className="myid-form__acts">
          <button type="button" className="btn btn--line" onClick={onCancel}>
            {t("cancel")}
          </button>
        </div>
      </div>
    );

  const errText = !error ? "" : error === "start" ? t("startFailed") : error === "rateLimited" && waiting ? t("errors.rateLimitedIn", { time: fmtClock(wait.resendIn) }) : t(`errors.${error}`);

  return (
    <form
      className="myid-form"
      data-ai-private
      data-myid-sensitive="true"
      data-ra-sensitivity="secret"
      aria-busy={busy}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <p className="myid-form__lead">{t("intro")}</p>
      {isMyIdTest(config.environment) ? (
        <p className="myid-note myid-note--test" role="note">
          <span className="myid-tag">{t("testTag")}</span>
          <span>{t("sandbox")}</span>
        </p>
      ) : null}
      <div className="segs segs--sm myid-form__kind" role="tablist" aria-label={t("idKind")}>
        <button type="button" role="tab" className="seg" aria-selected={!passportMode} disabled={busy} onClick={() => (setPassportMode(false), setPassData(""))}>
          {t("pinflTab")}
        </button>
        <button type="button" role="tab" className="seg" aria-selected={passportMode} disabled={busy} onClick={() => (setPassportMode(true), setPinfl(""))}>
          {t("passportTab")}
        </button>
      </div>
      <div className="myid-form__grid">
        <div className="myid-field">
          <label htmlFor={`${uid}-id`}>{t(passportMode ? "passport" : "pinfl")}</label>
          {passportMode ? (
            <input
              id={`${uid}-id`}
              className="myid-input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={9}
              placeholder="AA1234567"
              value={passData}
              onChange={(e) => setPassData(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 9))}
              disabled={busy}
              aria-describedby={`${uid}-idh`}
              data-ra-sensitivity="secret"
            />
          ) : (
            <input
              id={`${uid}-id`}
              className="myid-input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              maxLength={14}
              value={pinfl}
              onChange={(e) => setPinfl(e.target.value.replace(/[^0-9]/g, "").slice(0, 14))}
              disabled={busy}
              aria-describedby={`${uid}-idh`}
              data-ra-sensitivity="secret"
            />
          )}
          <small id={`${uid}-idh`} className="myid-field__h">
            {t(passportMode ? "passportHint" : "pinflHint")}
          </small>
        </div>
        <div className="myid-field">
          <span className="myid-field__l" id={`${uid}-bd`}>
            {t("birthDate")}
          </span>
          <DatePicker placeholder={t("birthDatePh")} ariaLabel={t("birthDate")} value={birthDate} onChange={setBirthDate} disabled={busy} max={new Date().toISOString().slice(0, 10)} />
        </div>
      </div>
      <CheckBox checked={isResident} onChange={setIsResident} disabled={busy}>
        {t("resident")}
      </CheckBox>
      <CheckBox checked={consent} onChange={setConsent} disabled={busy}>
        {t("consent")}
      </CheckBox>
      {errText ? (
        <p className="myid-err" role="alert">
          {errText}
        </p>
      ) : null}
      {error === "active" && active ? (
        <div className="myid-form__acts">
          <a className="btn btn--line btn--sm" href={`/${locale}/identity/myid`}>
            {t("resume")}
          </a>
          <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void cancelActive()}>
            {t("cancelActive")}
          </button>
        </div>
      ) : null}
      <div className="myid-form__acts">
        <button type="submit" className="btn btn--pri" aria-busy={busy} disabled={busy || waiting || !consent || !identityValid || !dateValid}>
          {t(busy ? "starting" : "start")}
        </button>
        <button type="button" className="btn btn--line" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
