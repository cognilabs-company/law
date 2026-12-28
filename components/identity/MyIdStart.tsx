"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { fmtClock, useDeadline, useOtpTimer } from "@/lib/useOtpTimer";
import {
  cancelMyIdSession,
  forgetMyIdBinding,
  getMyIdConfig,
  isMyIdTest,
  myIdCooldown,
  myIdErrorKey,
  myIdLaunchUrl,
  myIdProfilePath,
  myIdRedirect,
  myIdWebEnvironment,
  readMyIdBinding,
  saveMyIdBinding,
  startMyIdSession,
  type MyIdBinding,
  type MyIdConfig,
  type MyIdErrorKey,
  type MyIdSession,
} from "@/lib/myid";
import DatePicker from "@/components/DatePicker";
import CheckBox from "@/components/CheckBox";
import FieldError from "@/components/ui/FieldError";
import { Skeleton } from "@/components/portal/DataState";
import { IconArrowRight, IconInfo } from "@/components/icons";
import "./myid-form.css";

const localIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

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
  const owner = session?.id ?? "";
  const root = useRef<HTMLDivElement>(null);
  const [config, setConfig] = useState<MyIdConfig | null>(null);
  const [loadErr, setLoadErr] = useState<MyIdErrorKey | "">("");
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const [pinfl, setPinfl] = useState("");
  const [passData, setPassData] = useState("");
  const [passportMode, setPassportMode] = useState(false);
  const [isResident, setIsResident] = useState(true);
  const [birthDate, setBirthDate] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  // Set by a submit with something missing: the fields then say what.
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<MyIdErrorKey | "start" | "">("");
  // The check this tab started and has not finished: one at a time is
  // allowed, so it is resumed or cancelled before the form is offered. One
  // started elsewhere (409 with no binding here) just runs out.
  const [active, setActive] = useState<MyIdBinding | null>(() => (owner ? readMyIdBinding(owner) : null));
  const activeLeft = useDeadline(active ? Date.parse(active.expiresAt) : 0);
  const wait = useOtpTimer();
  const waiting = wait.resendIn > 0;
  const idOk = passportMode ? /^[A-Z]{2}[0-9]{7}$/.test(passData) : /^[0-9]{14}$/.test(pinfl);
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(birthDate);

  useEffect(() => {
    let alive = true;
    getMyIdConfig()
      .then((value) => {
        if (!alive) return;
        setConfig(value);
        setLoadErr("");
      })
      .catch((e) => {
        if (alive) setLoadErr(myIdErrorKey(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  // The button that opened the form is gone: the keyboard continues here.
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  // Back from MyID's page with the browser's Back button: the page returns
  // as it was left ("Opening MyID…"), so it is brought up to date.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      setBusy(false);
      setActive(owner ? readMyIdBinding(owner) : null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [owner]);

  const edited = useCallback(() => setError((e) => (e === "invalid" ? "" : e)), []);

  function pickKind(passport: boolean) {
    setPassportMode(passport);
    setPassData("");
    setPinfl("");
    setTried(false);
    edited();
  }
  function onKindKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? false : e.key === "End" ? true : !passportMode;
    pickKind(next);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next ? 1 : 0]?.focus();
  }

  async function start() {
    if (busy || waiting || !config?.web_enabled || !owner) return;
    if (!idOk || !dateOk || !consent) {
      setTried(true);
      setError("");
      const at = !idOk ? ".myid-input" : !dateOk ? ".mpick__val" : ".myid-consent input";
      root.current?.querySelector<HTMLElement>(at)?.focus();
      return;
    }
    setBusy(true);
    setError("");
    // The callback must come back to this very origin (apex vs www too).
    const to = myIdRedirect(config.redirect_uri, window.location.origin);
    if (!to || to.elsewhere) {
      setError("notConfigured");
      setBusy(false);
      return;
    }
    let created: MyIdSession | null = null;
    try {
      created = await startMyIdSession({ consentVersion: config.consent_version, locale, pinfl: passportMode ? undefined : pinfl, passData: passportMode ? passData : undefined, isResident, birthDate, redirectUri: config.redirect_uri });
      const url = myIdLaunchUrl(created);
      const tab = new URLSearchParams(window.location.search).get("tab");
      saveMyIdBinding(created, owner, window.location.pathname + (tab ? `?tab=${tab}` : ""));
      setPinfl("");
      setPassData("");
      setBirthDate("");
      setConsent(false);
      setTried(false);
      window.location.assign(url);
    } catch (e) {
      const key = e instanceof Error && /^myid_/.test(e.message) ? "start" : created ? "start" : myIdErrorKey(e);
      // Created, but not safe to open: closed on the server too, or the next
      // try would meet it as a running check nobody here can cancel.
      if (created?.id && created.state) void cancelMyIdSession(created.id, created.state).catch(() => undefined);
      if (created) forgetMyIdBinding();
      if (key === "rateLimited") wait.cooldown(myIdCooldown(e));
      // Another consent text is in force: read again, and agreed to again.
      if (key === "consent") {
        setConsent(false);
        setTick((n) => n + 1);
      }
      if (key === "active") setActive(readMyIdBinding(owner));
      setError(key);
      setBusy(false);
    }
  }

  // Only the check this tab started can be cancelled: the server wants its state.
  async function cancelActive() {
    if (!active || busy) return;
    setBusy(true);
    setError("");
    try {
      await cancelMyIdSession(active.id, active.state);
      forgetMyIdBinding();
      setActive(null);
    } catch (e) {
      const key = myIdErrorKey(e);
      // Already gone on the server: nothing is left to cancel.
      if (key === "notFound" || key === "expired") {
        forgetMyIdBinding();
        setActive(null);
      } else setError(key);
    } finally {
      setBusy(false);
      root.current?.focus({ preventScroll: true });
    }
  }

  const errText = !error ? "" : error === "start" ? t("startFailed") : error === "rateLimited" && waiting ? t("errors.rateLimitedIn", { time: fmtClock(wait.resendIn) }) : t(`errors.${error}`);
  const errBox = errText ? (
    <p className="myid-err" role="alert">
      {errText}
    </p>
  ) : null;
  const close = (
    <button type="button" className="btn btn--line" onClick={onCancel} disabled={busy}>
      {t("cancel")}
    </button>
  );
  const idErr = tried && !idOk ? t(passportMode ? "need.passport" : "need.pinfl") : "";
  const dateErr = tried && !dateOk ? t("need.birthDate") : "";
  const consentErr = tried && !consent ? t("need.consent") : "";
  const secret = { "data-ai-private": true, "data-myid-sensitive": "true", "data-ra-sensitivity": "secret" } as const;

  // Opened on another address of the site: MyID returns only to its own.
  const target = config?.web_enabled && typeof window !== "undefined" ? myIdRedirect(config.redirect_uri, window.location.origin) : null;
  const site = target?.elsewhere ? target.url : null;

  let body;
  if (active && activeLeft > 0) {
    body = (
      <>
        <div className="myid-note">
          <IconInfo />
          <span>
            <b>{t("activeTitle")}</b>
            {t("activeText", { time: fmtClock(activeLeft) })}
          </span>
        </div>
        {errBox}
        <div className="myid-form__acts">
          <a className="btn btn--pri" href={`/${locale}/identity/myid`}>
            {t("resume")}
          </a>
          <button type="button" className="btn btn--line" disabled={busy} aria-busy={busy} onClick={() => void cancelActive()}>
            {t(busy ? "cancelling" : "cancelActive")}
          </button>
          <button type="button" className="btn btn--line" onClick={onCancel} disabled={busy}>
            {t("close")}
          </button>
        </div>
      </>
    );
  } else if (loading) {
    body = (
      <>
        <Skeleton rows={3} label={t("loadingForm")} />
        <div className="myid-form__acts">{close}</div>
      </>
    );
  } else if (loadErr || !config) {
    body = (
      <>
        <p className="myid-err" role="alert">
          {t(loadErr === "network" || loadErr === "auth" ? `errors.${loadErr}` : "unavailable")}
        </p>
        <div className="myid-form__acts">
          <button
            type="button"
            className="btn btn--pri"
            onClick={() => {
              setLoading(true);
              setLoadErr("");
              setTick((n) => n + 1);
            }}
          >
            {t("retry")}
          </button>
          {close}
        </div>
      </>
    );
  } else if (!config.web_enabled) {
    body = (
      <>
        <p className="myid-note" role="status">
          <IconInfo />
          <span>{t("unavailable")}</span>
        </p>
        <div className="myid-form__acts">
          <button type="button" className="btn btn--line" onClick={onCancel}>
            {t("close")}
          </button>
        </div>
      </>
    );
  } else if (site) {
    body = (
      <>
        <p className="myid-note" role="status">
          <IconInfo />
          <span>{t("otherSite", { host: site.host })}</span>
        </p>
        <div className="myid-form__acts">
          <a className="btn btn--pri" href={`${site.origin}${myIdProfilePath(locale, session?.role)}#myid`} data-ai-id="myid.other-site">
            {t("goSite", { host: site.host })}
            <IconArrowRight />
          </a>
          {close}
        </div>
      </>
    );
  } else {
    body = (
      <form
        className="myid-form__body"
        aria-busy={busy}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <p className="myid-form__lead">{t("intro")}</p>
        {isMyIdTest(myIdWebEnvironment(config)) ? (
          <p className="myid-note myid-note--test" role="note">
            <span className="myid-tag">{t("testTag")}</span>
            <span>{t("sandbox")}</span>
          </p>
        ) : null}
        <div className="segs segs--sm myid-form__kind" role="tablist" aria-label={t("idKind")} onKeyDown={onKindKey}>
          <button type="button" role="tab" id={`${uid}-t0`} className="seg" aria-selected={!passportMode} aria-controls={`${uid}-p`} tabIndex={passportMode ? -1 : 0} disabled={busy} onClick={() => pickKind(false)}>
            {t("pinflTab")}
          </button>
          <button type="button" role="tab" id={`${uid}-t1`} className="seg" aria-selected={passportMode} aria-controls={`${uid}-p`} tabIndex={passportMode ? 0 : -1} disabled={busy} onClick={() => pickKind(true)}>
            {t("passportTab")}
          </button>
        </div>
        <div className="myid-form__grid">
          <div className="myid-field" role="tabpanel" id={`${uid}-p`} aria-labelledby={`${uid}-t${passportMode ? 1 : 0}`}>
            <label htmlFor={`${uid}-id`}>{t(passportMode ? "passport" : "pinfl")}</label>
            <input
              key={passportMode ? "passport" : "pinfl"}
              id={`${uid}-id`}
              className="myid-input"
              type="text"
              inputMode={passportMode ? "text" : "numeric"}
              autoCapitalize={passportMode ? "characters" : undefined}
              autoComplete="off"
              spellCheck={false}
              placeholder={passportMode ? "AA1234567" : undefined}
              value={passportMode ? passData : pinfl}
              onChange={(e) => {
                const raw = e.target.value;
                if (passportMode) setPassData(raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 9));
                else setPinfl(raw.replace(/[^0-9]/g, "").slice(0, 14));
                edited();
              }}
              disabled={busy}
              aria-invalid={idErr ? true : undefined}
              aria-describedby={`${uid}-idh${idErr ? ` ${uid}-ide` : ""}`}
              data-ra-sensitivity="secret"
            />
            <small id={`${uid}-idh`} className="myid-field__h">
              {t(passportMode ? "passportHint" : "pinflHint")}
            </small>
            <FieldError id={`${uid}-ide`} msg={idErr} />
          </div>
          <div className={`myid-field${dateErr ? " is-bad" : ""}`}>
            <span className="myid-field__l">{t("birthDate")}</span>
            <DatePicker
              years
              placeholder={t("birthDatePh")}
              ariaLabel={t("birthDate")}
              value={birthDate}
              onChange={(v) => {
                setBirthDate(v);
                edited();
              }}
              disabled={busy}
              invalid={!!dateErr}
              describedBy={dateErr ? `${uid}-bde` : `${uid}-bdh`}
              max={localIso(new Date())}
            />
            <small id={`${uid}-bdh`} className="myid-field__h">
              {t("birthDateHint")}
            </small>
            <FieldError id={`${uid}-bde`} msg={dateErr} />
          </div>
        </div>
        <div className="myid-form__checks">
          <CheckBox checked={isResident} onChange={setIsResident} disabled={busy}>
            {t("resident")}
          </CheckBox>
          <CheckBox className="myid-consent" checked={consent} onChange={setConsent} disabled={busy} invalid={!!consentErr} hint={consentErr || undefined}>
            {t("consent")}
          </CheckBox>
        </div>
        {errBox}
        <div className="myid-form__acts">
          <button type="submit" className="btn btn--pri" aria-busy={busy} disabled={busy || waiting}>
            {t(busy ? "starting" : "start")}
            {busy ? null : <IconArrowRight />}
          </button>
          {close}
        </div>
      </form>
    );
  }

  return (
    <div ref={root} tabIndex={-1} className="myid-form" role="group" aria-label={t("title")} {...secret}>
      {body}
    </div>
  );
}
