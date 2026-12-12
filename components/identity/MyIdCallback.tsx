"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { fmtClock, useOtpTimer } from "@/lib/useOtpTimer";
import { IconAlert, IconClock, IconShieldCheck } from "@/components/icons";
import {
  cancelMyIdSession,
  completeMyIdSession,
  forgetMyIdBinding,
  getMyIdSession,
  isMyIdTerminal,
  isMyIdTest,
  myIdCooldown,
  myIdErrorKey,
  parseMyIdCallback,
  readMyIdBinding,
  type MyIdBinding,
  type MyIdCallback as MyIdCallbackData,
  type MyIdErrorKey,
  type MyIdSession,
} from "@/lib/myid";
import "./myid-form.css";

type Err = MyIdErrorKey | "invalidReturn" | "cancelledByUser" | "loadFailed" | "";

// The MyID return page (/[locale]/identity/myid, 2026-12-12 DEV guide §6).
// The callback query is read once and stripped from the address bar before
// anything else runs; the one-time code stays in memory only. Nothing is
// sent until the signed-in owner of this tab's binding presses "Confirm";
// with no code (lost callback) the same button asks the server to recover
// the result of its own bound session. Every final state clears the binding.
export default function MyIdCallback() {
  const t = useTranslations("myid");
  const locale = useLocale();
  const { session, ready, refreshPermissions } = useAuth();
  const capture = useRef<MyIdCallbackData | null>(null);
  const [binding, setBinding] = useState<MyIdBinding | null>(null);
  const [current, setCurrent] = useState<MyIdSession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Err>("");
  const [retryTick, setRetryTick] = useState(0);
  const [returnPath, setReturnPath] = useState("");
  const owner = session?.id ?? "";
  const activeOwner = useRef(owner);
  useLayoutEffect(() => {
    activeOwner.current = owner;
  }, [owner]);
  const code = useRef("");
  // Whether a one-time code came back; the code itself never enters state.
  const [hasCode, setHasCode] = useState(false);
  const [canComplete, setCanComplete] = useState(false);
  const wait = useOtpTimer();
  const waiting = wait.resendIn > 0;

  useLayoutEffect(() => {
    if (!capture.current) {
      capture.current = parseMyIdCallback(window.location.search);
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
  }, []);

  // A final answer from the server: drop the code and the tab's binding.
  function settle(value: MyIdSession) {
    code.current = "";
    setHasCode(false);
    if (capture.current) capture.current.code = "";
    setCanComplete(false);
    forgetMyIdBinding();
    if (value.status === "verified") void refreshPermissions();
  }

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    // A new owner (sign-out or account switch) or a retry starts from nothing:
    // nothing of the previous account's check may stay on screen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(false);
    setCurrent(null);
    setBinding(null);
    setCanComplete(false);
    setError("");
    if (!owner) {
      code.current = "";
      setLoaded(true);
      return;
    }
    const pending = readMyIdBinding(owner);
    const callback = capture.current;
    if (!pending || !callback || callback.invalid || (callback.providerSessionId && callback.providerSessionId !== pending.providerSessionId)) {
      code.current = "";
      setError(callback?.rejected ? "cancelledByUser" : "invalidReturn");
      setLoaded(true);
      return;
    }
    setBinding(pending);
    setReturnPath(pending.returnPath);
    code.current = callback.rejected ? "" : callback.code;
    setHasCode(!!code.current);
    if (callback.rejected) setError("cancelledByUser");
    getMyIdSession(pending.id)
      .then((value) => {
        if (!alive) return;
        if (value.provider_session_id !== pending.providerSessionId || value.platform !== "web") throw new Error("session_mismatch");
        setCurrent(value);
        if (isMyIdTerminal(value.status)) settle(value);
        else setCanComplete(!callback.rejected && value.status !== "processing");
      })
      .catch((e) => {
        if (!alive) return;
        const key = e instanceof Error && e.message === "session_mismatch" ? "invalidReturn" : myIdErrorKey(e);
        if (key === "notFound" || key === "invalidReturn") forgetMyIdBinding();
        setError(key === "network" || key === "generic" ? "loadFailed" : key);
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, ready, retryTick]);

  // The tab's binding ends with the capture window; after it, start again.
  useEffect(() => {
    if (!binding || !current || isMyIdTerminal(current.status)) return;
    const timeout = window.setTimeout(() => {
      code.current = "";
      setCanComplete(false);
      forgetMyIdBinding();
      setCurrent((value) => (value ? { ...value, status: "expired" } : value));
    }, Math.max(0, Date.parse(binding.expiresAt) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [binding, current]);

  // While MyID is still working, read the session now and then (bounded by
  // the binding's expiry); never completes anything by itself.
  useEffect(() => {
    if (!binding || !current || isMyIdTerminal(current.status) || busy) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await getMyIdSession(binding.id);
        if (!alive || activeOwner.current !== owner || value.provider_session_id !== binding.providerSessionId) return;
        setCurrent(value);
        if (isMyIdTerminal(value.status)) {
          settle(value);
          return;
        }
        setCanComplete(!capture.current?.rejected && value.status !== "processing");
      } catch {}
      if (alive && Date.parse(binding.expiresAt) > Date.now()) timer = setTimeout(() => void poll(), 4000);
    };
    timer = setTimeout(() => void poll(), 4000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding, current?.status, busy, owner]);

  async function confirm() {
    if (!binding || busy || waiting || !canComplete || activeOwner.current !== owner) return;
    setBusy(true);
    setError("");
    try {
      const value = await completeMyIdSession(binding.id, binding.state, code.current);
      if (activeOwner.current !== owner) return;
      setCurrent(value);
      if (isMyIdTerminal(value.status)) settle(value);
      else setCanComplete(value.status !== "processing");
    } catch (e) {
      if (activeOwner.current !== owner) return;
      const key = myIdErrorKey(e);
      setError(key);
      if (key === "rateLimited") wait.cooldown(myIdCooldown(e));
      // Wrong state/code/session, gone or expired: this result cannot be used.
      if (key === "mismatch" || key === "notFound" || key === "expired") {
        code.current = "";
        setCanComplete(false);
        forgetMyIdBinding();
        if (key === "expired") setCurrent((v) => (v ? { ...v, status: "expired" } : v));
      }
      // The server could not settle the exchange: it is under review now.
      if (key === "review" || key === "identityConflict") {
        code.current = "";
        setCanComplete(false);
        setRetryTick((n) => n + 1);
      }
    } finally {
      if (activeOwner.current === owner) setBusy(false);
    }
  }

  async function cancel() {
    if (!binding || busy || activeOwner.current !== owner) return;
    setBusy(true);
    setError("");
    try {
      const value = await cancelMyIdSession(binding.id, binding.state);
      if (activeOwner.current !== owner) return;
      setCurrent(value);
      settle(value);
    } catch (e) {
      if (activeOwner.current === owner) setError(myIdErrorKey(e));
    } finally {
      if (activeOwner.current === owner) setBusy(false);
    }
  }

  const back = returnPath || `/${locale}/portal/${session?.role ?? "client"}/profile`;
  const status = current?.status ?? "";
  const final = isMyIdTerminal(status);
  const test = isMyIdTest(current?.environment);
  const recovering = canComplete && !hasCode;

  let icon: ReactNode = <IconClock />;
  let tone = "";
  let title = t("title");
  let lead = current ? t(final ? `status.${status}` : status === "processing" ? "status.processing" : "status.pending") : t("returnIntro");
  if (status === "verified") {
    icon = <IconShieldCheck />;
    tone = test ? " myid-page__ic--test" : " myid-page__ic--ok";
    title = test ? t("sandboxVerified") : t("verifiedTitle");
    lead = test ? t("status.verifiedTest") : t("status.verified");
  } else if (final || (error && !current)) {
    icon = <IconAlert />;
    tone = " myid-page__ic--bad";
  }

  const errText = !error
    ? ""
    : error === "invalidReturn" || error === "cancelledByUser" || error === "loadFailed"
      ? t(error === "cancelledByUser" ? "cancelled" : error)
      : error === "rateLimited" && waiting
        ? t("errors.rateLimitedIn", { time: fmtClock(wait.resendIn) })
        : t(`errors.${error}`);

  return (
    <section className="myid-page" data-ra-sensitivity="secret" data-ai-private aria-busy={!ready || !loaded || busy}>
      {!ready || !loaded ? (
        <>
          <span className="myid-page__ic" aria-hidden>
            <IconClock />
          </span>
          <h1 className="myid-page__t">{t("title")}</h1>
          <p className="myid-form__lead" role="status">
            {t("loading")}
          </p>
        </>
      ) : !session ? (
        <>
          <span className="myid-page__ic myid-page__ic--bad" aria-hidden>
            <IconAlert />
          </span>
          <h1 className="myid-page__t">{t("title")}</h1>
          <p className="myid-err" role="alert">
            {t("signInAgain")}
          </p>
          <div className="myid-form__acts">
            <a className="btn btn--pri" href={`/${locale}/login`}>
              {t("signIn")}
            </a>
          </div>
        </>
      ) : (
        <>
          <span className={`myid-page__ic${tone}`} aria-hidden>
            {icon}
          </span>
          <h1 className="myid-page__t">{title}</h1>
          <p className="myid-form__lead" role="status">
            {lead}
          </p>
          {test ? (
            <p className="myid-note myid-note--test" role="note">
              <span className="myid-tag">{t("testTag")}</span>
              <span>{t("sandbox")}</span>
            </p>
          ) : null}
          {canComplete ? <p className="myid-note">{t(recovering ? "recoverHint" : "confirmHint")}</p> : null}
          {errText ? (
            <p className="myid-err" role="alert">
              {errText}
            </p>
          ) : null}
          {current && (status === "review_required" || status === "failed" || error === "review" || error === "identityConflict" || error === "provider") ? (
            <p className="myid-page__ref">
              {t("reference")} <code>{current.id}</code>
            </p>
          ) : null}
          <div className="myid-form__acts">
            {canComplete ? (
              <button type="button" className="btn btn--pri" disabled={busy || waiting} aria-busy={busy} onClick={() => void confirm()}>
                {t(busy ? "completing" : recovering ? "recover" : "confirm")}
              </button>
            ) : null}
            {binding && current && !final ? (
              <button type="button" className="btn btn--line" disabled={busy || status === "processing"} onClick={() => void cancel()}>
                {t("cancel")}
              </button>
            ) : null}
            {error && binding && !final ? (
              <button type="button" className="btn btn--line" disabled={busy} onClick={() => setRetryTick((tick) => tick + 1)}>
                {t("refresh")}
              </button>
            ) : null}
            <a className={`btn ${final || !binding ? "btn--pri" : "btn--line"}`} href={back}>
              {t("back")}
            </a>
          </div>
        </>
      )}
    </section>
  );
}
