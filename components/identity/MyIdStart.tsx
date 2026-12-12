"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { getMyIdConfig, myIdLaunchUrl, saveMyIdBinding, startMyIdSession, type MyIdConfig } from "@/lib/myid";
import "./myid-form.css";

export default function MyIdStart({ onCancel }: { onCancel: () => void }) {
  const t = useTranslations("myid");
  const locale = useLocale();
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
  const [error, setError] = useState("");
  const identityValid = passportMode ? /^[A-Z]{2}[0-9]{7}$/.test(passData) : /^[0-9]{14}$/.test(pinfl);

  useEffect(() => {
    let alive = true;
    getMyIdConfig().then((value) => { if (alive) setConfig(value); }).catch(() => { if (alive) setError(t("unavailable")); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [t]);

  async function start() {
    if (busy || !config?.enabled || !config.web_enabled || !consent || !session?.id || !identityValid || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return;
    setBusy(true);
    setError("");
    try {
      const redirect = new URL(config.redirect_uri);
      if (redirect.origin !== window.location.origin || !/^\/(uz|ru|en)\/identity\/myid\/?$/.test(redirect.pathname) || redirect.search || redirect.hash) throw new Error("redirect_invalid");
      const value = await startMyIdSession({ consentVersion: config.consent_version, locale, pinfl: passportMode ? undefined : pinfl, passData: passportMode ? passData : undefined, isResident, birthDate, redirectUri: redirect.href });
      const url = myIdLaunchUrl(value);
      saveMyIdBinding(value, session.id, window.location.pathname);
      setPinfl("");
      setPassData("");
      setBirthDate("");
      window.location.assign(url);
    } catch {
      setError(t("startFailed"));
      setBusy(false);
    }
  }

  if (loading) return <p role="status">{t("loading")}</p>;
  if (!config?.enabled || !config.web_enabled) return <div className="myid-form" role="status"><p>{error || t("unavailable")}</p><button type="button" onClick={onCancel}>{t("cancel")}</button></div>;

  return (
    <form className="myid-form" data-ai-private data-myid-sensitive="true" data-ra-sensitivity="secret" onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <p>{t("intro")}</p>
      {config.environment !== "production" ? <p role="status">{t("sandbox")}</p> : null}
      <label><span>{t(passportMode ? "passport" : "pinfl")}</span>
        {passportMode ? <input className="dx-in" type="text" autoComplete="off" maxLength={9} pattern="[A-Z]{2}[0-9]{7}" required value={passData} onChange={(e) => setPassData(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 9))} disabled={busy} data-ra-sensitivity="secret" /> :
        <input className="dx-in" type="text" inputMode="numeric" autoComplete="off" maxLength={14} pattern="[0-9]{14}" required value={pinfl} onChange={(e) => setPinfl(e.target.value.replace(/[^0-9]/g, "").slice(0, 14))} disabled={busy} data-ra-sensitivity="secret" />
        }
      </label>
      <button type="button" disabled={busy} onClick={() => { setPassportMode((value) => !value); setPinfl(""); setPassData(""); }}>{t(passportMode ? "usePinfl" : "usePassport")}</button>
      <label><span>{t("birthDate")}</span>
        <input className="dx-in" type="date" autoComplete="off" required value={birthDate} onChange={(e) => setBirthDate(e.target.value)} max={new Date().toISOString().slice(0, 10)} disabled={busy} data-ra-sensitivity="secret" />
      </label>
      <label className="myid-form__check"><input type="checkbox" checked={isResident} onChange={(e) => setIsResident(e.target.checked)} disabled={busy} /><span>{t("resident")}</span></label>
      <label className="myid-form__check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={busy} required /><span>{t("consent")}</span></label>
      {error ? <p role="alert">{error}</p> : null}
      <span className="myid-form__actions">
        <button type="submit" className="myid-form__primary" aria-busy={busy} disabled={busy || !consent || !identityValid || !birthDate}>{t(busy ? "completing" : "start")}</button>
        <button type="button" onClick={onCancel} disabled={busy}>{t("cancel")}</button>
      </span>
    </form>
  );
}
