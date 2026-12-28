"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { fmtClock, useDeadline, useOtpTimer } from "@/lib/useOtpTimer";
import { IconAlert, IconClock, IconShieldCheck } from "@/components/icons";
import { Skeleton } from "@/components/portal/DataState";
import {
  cancelMyIdSession,
  completeMyIdSession,
  forgetMyIdBinding,
  getMyIdSession,
  isMyIdTerminal,
  isMyIdTest,
  myIdCooldown,
  myIdErrorKey,
  myIdProfilePath,
  parseMyIdCallback,
  readMyIdBinding,
  type MyIdBinding,
  type MyIdCallback as MyIdCallbackData,
  type MyIdErrorKey,
  type MyIdSession,
} from "@/lib/myid";
import { getIdentityProfile } from "@/lib/identity";
import "./myid-form.css";

type Err = MyIdErrorKey | "invalidReturn" | "cancelledByUser" | "loadFailed" | "";

// Errors after which this result can no longer be used: the page then says
// what happened and leads to a new check, with nothing left to confirm.
const DEAD = new Set<Err>(["mismatch", "notFound", "invalidReturn", "expired"]);

// MyID always returns to the one registered address (/uz/identity/myid). A
// person who started in another language is taken to the same page in it:
// the answer crosses that client-side step here, in memory only.
let handoff: MyIdCallbackData | null = null;

// The MyID return page (/[locale]/identity/myid, 2026-12-12 DEV guide §6).
// The callback query is read once and stripped from the address bar before
// anything else runs; the one-time code stays in memory only. Nothing is
// sent until the signed-in owner of this tab's binding presses "Confirm";
// with no code (lost callback) the same button asks the server to recover
// the result of its own bound session. Every final state clears the binding.
export default function MyIdCallback() {
  const t = useTranslations("myid");
  const locale = useLocale();
  const router = useRouter();
  const { session, ready, refreshIdentity } = useAuth();
  const capture = useRef<MyIdCallbackData | null>(null);
  const [binding, setBinding] = useState<MyIdBinding | null>(null);
  const [current, setCurrent] = useState<MyIdSession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<"" | "confirm" | "cancel" | "refresh">("");
  const [error, setError] = useState<Err>("");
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
  const [rejected, setRejected] = useState(false);
  // A real check counts only once the account itself says so: /auth/me and
  // the private profile are read again before "verified" is shown.
  const [synced, setSynced] = useState<"" | "busy" | "ok" | "failed">("");
  const wait = useOtpTimer();
  const waiting = wait.resendIn > 0;
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    if (capture.current) return;
    capture.current = handoff ?? parseMyIdCallback(window.location.search);
    handoff = null;
    if (window.location.search) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  function dropCode() {
    code.current = "";
    setHasCode(false);
    if (capture.current) capture.current.code = "";
  }

  // A final answer from the server: drop the code and the tab's binding.
  function settle(value: MyIdSession) {
    dropCode();
    setCanComplete(false);
    forgetMyIdBinding();
    if (value.status !== "verified") return;
    if (isMyIdTest(value.environment)) void refreshIdentity();
    else void sync();
  }

  async function sync() {
    setSynced("busy");
    const [me, profile] = await Promise.all([refreshIdentity(), getIdentityProfile().catch(() => null)]);
    if (activeOwner.current !== owner) return;
    setSynced(me?.verified && profile?.identity.verified !== false ? "ok" : "failed");
  }

  // This result cannot be used: nothing here may ask for it again.
  function close(key: Err) {
    dropCode();
    setCanComplete(false);
    forgetMyIdBinding();
    setBinding(null);
    setError(key);
  }

  function take(value: MyIdSession, b: MyIdBinding) {
    if (value.provider_session_id !== b.providerSessionId || value.platform !== "web") {
      close("invalidReturn");
      return;
    }
    setCurrent(value);
    if (isMyIdTerminal(value.status)) settle(value);
    else setCanComplete(!capture.current?.rejected && value.status !== "processing");
  }

  function loadError(e: unknown) {
    const key = myIdErrorKey(e);
    if (DEAD.has(key)) close(key);
    else setError(key === "network" || key === "generic" ? "loadFailed" : key);
  }

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    // A new owner (sign-out or account switch) starts from nothing: nothing
    // of the previous account's check may stay on screen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoaded(false);
    setCurrent(null);
    setBinding(null);
    setCanComplete(false);
    setRejected(false);
    setSynced("");
    setBusy("");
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
    const lang = pending.returnPath.slice(1, 3);
    if (lang !== locale && (callback.code || callback.rejected)) {
      handoff = callback;
      router.replace("/identity/myid", { locale: lang });
      return;
    }
    setBinding(pending);
    setReturnPath(pending.returnPath);
    setRejected(callback.rejected);
    code.current = callback.rejected ? "" : callback.code;
    setHasCode(!!code.current);
    getMyIdSession(pending.id)
      .then((value) => {
        if (alive) take(value, pending);
      })
      .catch((e) => {
        if (alive) loadError(e);
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, ready]);

  // The tab's binding ends with the capture window; after it, start again.
  useEffect(() => {
    if (!binding || !current || isMyIdTerminal(current.status)) return;
    const timeout = window.setTimeout(() => {
      dropCode();
      setCanComplete(false);
      forgetMyIdBinding();
      setError("");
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
        if (!alive || activeOwner.current !== owner) return;
        take(value, binding);
      } catch (e) {
        if (!alive) return;
        const key = myIdErrorKey(e);
        if (DEAD.has(key)) return close(key);
      }
      if (alive && Date.parse(binding.expiresAt) > Date.now()) timer = setTimeout(() => void poll(), 4000);
    };
    timer = setTimeout(() => void poll(), 4000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding, current?.status, busy, owner]);

  // The result replaced the button that was pressed: focus moves to it.
  const final = isMyIdTerminal(current?.status);
  useEffect(() => {
    if (loaded && final) heading.current?.focus({ preventScroll: true });
  }, [loaded, final]);

  // Reads the session again, keeping what the page already says about it.
  async function reload(b: MyIdBinding, keep: Err) {
    try {
      const value = await getMyIdSession(b.id);
      if (activeOwner.current !== owner) return;
      setError(keep);
      take(value, b);
    } catch (e) {
      if (activeOwner.current === owner && !keep) loadError(e);
    }
  }

  async function refresh() {
    if (!binding || busy) return;
    setBusy("refresh");
    await reload(binding, "");
    if (activeOwner.current === owner) setBusy("");
  }

  async function confirm() {
    if (!binding || busy || waiting || !canComplete || activeOwner.current !== owner) return;
    setBusy("confirm");
    setError("");
    try {
      const value = await completeMyIdSession(binding.id, binding.state, code.current);
      if (activeOwner.current !== owner) return;
      take(value, binding);
    } catch (e) {
      if (activeOwner.current !== owner) return;
      const key = myIdErrorKey(e);
      if (key === "rateLimited") wait.cooldown(myIdCooldown(e));
      if (DEAD.has(key)) {
        // Wrong state/code/session, gone or expired: this result cannot be
        // used, and the check behind it must not block the next one.
        if (key === "mismatch") void cancelMyIdSession(binding.id, binding.state).catch(() => undefined);
        close(key);
      } else {
        setError(key);
        // The server has answered for good (refused, taken by another
        // account, under review): the code is spent, its verdict is read.
        if (key === "review" || key === "identityConflict" || key === "provider") {
          dropCode();
          setCanComplete(false);
          await reload(binding, key);
        }
      }
    } finally {
      if (activeOwner.current === owner) setBusy("");
    }
  }

  const back = returnPath || myIdProfilePath(locale, session?.role);
  const again = `${myIdProfilePath(returnPath.slice(1, 3) || locale, session?.role)}#myid`;

  // Closes the check on the server; "start again" goes on to a new one.
  async function cancel(then?: string) {
    if (!binding || busy || activeOwner.current !== owner) return;
    setBusy("cancel");
    setError("");
    try {
      const value = await cancelMyIdSession(binding.id, binding.state);
      if (activeOwner.current !== owner) return;
      if (then) {
        forgetMyIdBinding();
        window.location.assign(then);
        return;
      }
      take(value, binding);
    } catch (e) {
      if (activeOwner.current !== owner) return;
      const key = myIdErrorKey(e);
      if (DEAD.has(key)) close(key);
      else setError(key);
    }
    if (activeOwner.current === owner) setBusy("");
  }

  const status = current?.status ?? "";
  const test = isMyIdTest(current?.environment);
  const done = status === "verified";
  const verified = done && (test || (current?.production_verified === true && synced === "ok"));
  // The check passed, the account does not say so yet.
  const settling = done && !verified;
  const syncing = settling && synced === "busy";
  const dead = DEAD.has(error) || error === "cancelledByUser";
  // Taken by another account: asking again would only repeat the answer.
  const conflict = error === "identityConflict";
  const confirmable = canComplete && !conflict;
  const recovering = confirmable && !hasCode;
  const left = useDeadline(binding && current && !final ? Date.parse(binding.expiresAt) : 0);

  let icon: ReactNode = <IconClock />;
  let tone = "";
  let title = t("title");
  let lead = "";
  if (verified) {
    icon = <IconShieldCheck />;
    tone = test ? " myid-page__ic--test" : " myid-page__ic--ok";
    title = t(test ? "sandboxVerified" : "verifiedTitle");
    lead = t(test ? "status.verifiedTest" : "status.verified");
  } else if (settling) {
    title = t("titles.processing");
    lead = t(syncing ? "status.processing" : "syncFailed");
  } else if (dead) {
    icon = <IconAlert />;
    tone = " myid-page__ic--bad";
    title = t(error === "expired" ? "titles.expired" : error === "cancelledByUser" ? "titles.cancelled" : "titles.rejected");
  } else if (status === "review_required" || error === "review") {
    tone = " myid-page__ic--test";
    title = t("titles.review_required");
    lead = t("status.review_required");
  } else if (final || conflict) {
    icon = <IconAlert />;
    tone = " myid-page__ic--bad";
    title = t(status === "expired" || status === "cancelled" ? `titles.${status}` : "titles.failed");
    if (!conflict && error !== "provider") lead = t(`status.${status}`);
  } else if (rejected) {
    icon = <IconAlert />;
    tone = " myid-page__ic--bad";
    title = t("titles.cancelled");
    lead = t("cancelled");
  } else if (!current) {
    icon = <IconAlert />;
    tone = " myid-page__ic--bad";
    title = t("titles.loadFailed");
  } else if (status === "processing") {
    title = t("titles.processing");
    lead = t("status.processing");
  } else {
    lead = t(recovering ? "recoverHint" : "confirmHint");
  }

  const errText =
    !error || error === "review"
      ? ""
      : error === "cancelledByUser"
        ? t("cancelled")
        : error === "invalidReturn" || error === "loadFailed"
          ? t(error)
          : error === "rateLimited" && waiting
            ? t("errors.rateLimitedIn", { time: fmtClock(wait.resendIn) })
            : t(`errors.${error}`);

  // A new check is offered where the old one is over and a retry can help.
  const restart = !verified && !conflict && (dead || status === "failed" || status === "expired" || status === "cancelled");
  const reference = current && !verified && (status === "review_required" || status === "failed" || error === "review" || conflict || error === "provider");

  return (
    <section className="myid-page" data-ra-sensitivity="secret" data-ai-private aria-busy={!ready || !loaded || !!busy}>
      {!ready || !loaded ? (
        <>
          <span className="myid-page__ic" aria-hidden>
            <IconClock />
          </span>
          <h1 className="myid-page__t">{t("title")}</h1>
          <p className="myid-form__lead" role="status">
            {t("loading")}
          </p>
          <Skeleton rows={2} height={48} />
        </>
      ) : !session ? (
        <>
          <span className="myid-page__ic myid-page__ic--bad" aria-hidden>
            <IconAlert />
          </span>
          <h1 className="myid-page__t">{t("titles.signedOut")}</h1>
          <p className="myid-form__lead" role="alert">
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
          <h1 className="myid-page__t" ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {lead ? (
            <p className="myid-form__lead" role="status">
              {lead}
            </p>
          ) : null}
          {errText ? (
            <p className="myid-err" role="alert">
              {errText}
            </p>
          ) : null}
          {test && !verified ? (
            <p className="myid-note myid-note--test" role="note">
              <span className="myid-tag">{t("testTag")}</span>
              <span>{t("sandbox")}</span>
            </p>
          ) : null}
          {left > 0 && confirmable ? <p className="myid-page__ref">{t("timeLeft", { time: fmtClock(left) })}</p> : null}
          {reference ? (
            <p className="myid-page__ref">
              {t("reference")} <code>{current.id}</code>
            </p>
          ) : null}
          <div className="myid-form__acts">
            {confirmable ? (
              <button type="button" className="btn btn--pri" disabled={!!busy || waiting} aria-busy={busy === "confirm"} onClick={() => void confirm()}>
                {t(busy === "confirm" ? "completing" : recovering ? "recover" : "confirm")}
              </button>
            ) : null}
            {restart ? (
              <a className="btn btn--pri" href={again}>
                {t("again")}
              </a>
            ) : rejected && binding && !final ? (
              <button type="button" className="btn btn--pri" disabled={!!busy} aria-busy={busy === "cancel"} onClick={() => void cancel(again)}>
                {t("again")}
              </button>
            ) : null}
            {settling ? (
              <button type="button" className="btn btn--pri" disabled={syncing} aria-busy={syncing} onClick={() => void sync()}>
                {t(syncing ? "refreshing" : "refresh")}
              </button>
            ) : null}
            {binding && !final && !canComplete && !rejected && !conflict ? (
              <button type="button" className={`btn ${current ? "btn--line" : "btn--pri"}`} disabled={!!busy} aria-busy={busy === "refresh"} onClick={() => void refresh()}>
                {t(busy === "refresh" ? "refreshing" : "refresh")}
              </button>
            ) : null}
            {binding && current && !final && !rejected && status !== "processing" ? (
              <button type="button" className="btn btn--line" disabled={!!busy} aria-busy={busy === "cancel"} onClick={() => void cancel()}>
                {t(busy === "cancel" ? "cancelling" : "cancelCheck")}
              </button>
            ) : null}
            <a className={`btn ${verified || status === "review_required" || conflict ? "btn--pri" : "btn--line"}`} href={back}>
              {t(/\/profile(\?|$)/.test(back) ? "back" : "continue")}
            </a>
          </div>
        </>
      )}
    </section>
  );
}
