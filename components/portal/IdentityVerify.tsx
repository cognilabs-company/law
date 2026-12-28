"use client";

import "./profile1920.css";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  getIdentity,
  isProductionIdentityVerified,
  identityStart,
  identityVerifyDemo,
  isIdentityPending,
  type IdentityProvider,
  type IdentityStatus,
} from "@/lib/services/backend";
import { ApiError, errDetail, isDemoUnavailable, isProviderUnavailable, isRateLimited, retryAfterSec } from "@/lib/http";
import { fmtClock, useOtpTimer } from "@/lib/useOtpTimer";
import { useResourceOne } from "@/lib/useResource";
import { Skeleton } from "./DataState";
import { notify } from "@/lib/toast";
import FieldError from "@/components/ui/FieldError";
import { IconArrowRight, IconInfo, IconShieldCheck } from "@/components/icons";
import MyIdStart from "@/components/identity/MyIdStart";
import { isMyIdTest, readMyIdBinding } from "@/lib/myid";
import { useAuth } from "@/lib/auth";
import { mustVerify } from "@/lib/identity";
import VerifiedBadge from "@/components/identity/VerifiedBadge";

const provName = (p: IdentityProvider | null) => (p === "myid" ? "MyID" : "OneID");
// The dashboard's identity picture (navy + blue line art) on a light plate.
const ID_ART = { "--art": "url(/img/doc-catalog/ID_tasdiqlash-sq.webp)" } as CSSProperties;
const NID = "identity-verify";
const NONE: IdentityStatus = { verified: false, provider: "", status: "" };
// 404 = this account has no checks yet; any other failure is said as one,
// so a verified person is never asked to verify again.
const loadIdentity = () =>
  getIdentity().catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) return NONE;
    throw e;
  });

// OneID / MyID identity verification through the backend provider interface.
// Start either returns a provider URL (followed in the same tab) or, on a
// staging demo provider, a state for code entry. Codes are never read from the
// response. 503 = provider not connected.
export default function IdentityVerify() {
  const t = useTranslations("portal.client.identity");
  const tcommon = useTranslations("common");
  const tm = useTranslations("myid");
  const uid = useId();
  const [key, setKey] = useState(0);
  const res = useResourceOne(loadIdentity, [key]);
  const [id, setId] = useState<IdentityStatus | null>(null);
  const last = id ?? res.data;
  const [prov, setProv] = useState<IdentityProvider | null>(null);
  const [flow, setFlow] = useState<{ state: string; provider: IdentityProvider } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [myIdForm, setMyIdForm] = useState(false);
  const locale = useLocale();
  const { session, identity } = useAuth();
  // The account's own word (/auth/me) decides; an old session row does not.
  const me = identity.status === "ready" ? identity.data : null;
  const official = !!me?.verified;
  const onlyMyId = mustVerify(me);
  const owner = session?.id ?? "";
  // A MyID check this tab started and has not finished: it can be resumed on
  // the return page (an explicit recovery), never completed from here.
  const [resumable, setResumable] = useState(false);
  useEffect(() => {
    // sessionStorage exists only in the browser, after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResumable(!!owner && !!readMyIdBinding(owner));
  }, [owner, key]);
  // "Start a new check" on the MyID return page leads straight to the form.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== "#myid") return;
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      setMyIdForm(true);
      card.current?.scrollIntoView({ block: "start" });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  function closeMyId() {
    setMyIdForm(false);
    // The check may have been cancelled in the form: the status is read again.
    if (resumable && !readMyIdBinding(owner)) refresh();
    else requestAnimationFrame(() => card.current?.querySelector<HTMLElement>("[data-myid-open]")?.focus({ preventScroll: true }));
  }
  // A MyID row the account does not confirm is no verification.
  const stale = !!me?.action && !official && last?.provider === "myid" && isProductionIdentityVerified(last);
  const cur = stale ? NONE : last;
  const [codeErr, setCodeErr] = useState("");
  const redirectedRef = useRef(false);
  // 429 → count down the server's wait; the provider buttons stay disabled.
  const wait = useOtpTimer();
  const waiting = wait.resendIn > 0;

  // Back from the provider page may restore this page from the bfcache with the
  // buttons still busy (they stay busy while the browser navigates away) and the
  // redirect message still up; the status is re-read in case it changed there.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted || !redirectedRef.current) return;
      redirectedRef.current = false;
      setBusy(false);
      setProv(null);
      notify.dismiss(NID);
      setId(null);
      setKey((k) => k + 1);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const errMsg = (e: unknown) =>
    isProviderUnavailable(e) || isDemoUnavailable(e)
      ? tcommon("identityUnavailable")
      : isRateLimited(e)
        ? errDetail(e) || tcommon("rateLimited")
        : t("error");
  const fail = (e: unknown) => {
    const plain = !(isProviderUnavailable(e) || isDemoUnavailable(e) || isRateLimited(e));
    notify.error(errMsg(e), { id: NID, error: plain ? e : undefined });
  };

  function refresh() {
    setId(null);
    setKey((k) => k + 1);
  }

  async function start(p: IdentityProvider) {
    if (busy) return;
    if (p === "myid") {
      setMyIdForm(true);
      return;
    }
    setBusy(true);
    setProv(p);
    let leaving = false;
    try {
      const r = await identityStart(p);
      if (r.mode === "redirect") {
        // The provider page returns to the app; /identity/me shows the result.
        leaving = true;
        redirectedRef.current = true;
        notify.info(t("redirecting", { provider: provName(p) }), { id: NID });
        window.location.assign(r.authUrl);
        return;
      }
      if (!r.state) {
        notify.error(t("error"), { id: NID });
        setProv(null);
        return;
      }
      notify.dismiss(NID);
      setFlow({ state: r.state, provider: p });
      setCode("");
      setCodeErr("");
    } catch (e) {
      if (isRateLimited(e)) wait.cooldown(retryAfterSec(e, 60));
      fail(e);
      setProv(null);
    } finally {
      if (!leaving) setBusy(false);
    }
  }
  async function verify() {
    if (!flow || busy || !code.trim()) return;
    setBusy(true);
    setCodeErr("");
    try {
      const r = await identityVerifyDemo(flow.provider, flow.state, code.trim());
      setId(r);
      if (r.verified) {
        setFlow(null);
        notify.success(t("done"), { id: NID });
      } else {
        setCodeErr(t("failed"));
      }
    } catch (e) {
      if (isRateLimited(e)) wait.cooldown(retryAfterSec(e, 60));
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  const providers = (
    <div className="idv__providers">
      {waiting ? <p className="advmuted" role="status">{t("retryIn", { time: fmtClock(wait.resendIn) })}</p> : null}
      <button className="idv__prov idv__prov--main" type="button" disabled={busy || waiting} onClick={() => start("myid")} data-myid-open data-ai-id="profile.identity.myid">
        <span className="idv__provtx">
          <b>MyID <em className="idv__tag">{t("primary")}</em></b>
          <span>{t("myidSub")}</span>
        </span>
        <span className="idv__go" aria-hidden="true"><IconArrowRight /></span>
      </button>
      {onlyMyId ? null : <button className="idv__prov" type="button" disabled={busy || waiting} onClick={() => start("oneid")} data-ai-id="profile.identity.oneid">
        <span className="idv__provtx">
          <b>OneID</b>
          <span>{t("oneidSub")}</span>
        </span>
        <span className="idv__go" aria-hidden="true"><IconArrowRight /></span>
      </button>}
      <p className="idv__privacy advmuted">{t("noBiometrics")}</p>
    </div>
  );

  return (
    <div ref={card} className="ppanel idv" data-ai-target="profile:identity" data-ai-id="profile.identity" data-ai-type="section">
      <div className="ppanel__h"><b className="ppanel__t"><span className="pico"><IconShieldCheck /></span>{t("title")}</b></div>
      <div className="idv__intro">
        <span className="idv__art" style={ID_ART} aria-hidden="true" />
        {official ? null : <p className="ppanel__note">{t("lead")}</p>}
      </div>

      {official ? (
        <div className="idv__ok idv__ok--me">
          <span className="idv__oki"><IconShieldCheck /></span>
          <p>{tm("badge.text")}</p>
          <VerifiedBadge />
        </div>
      ) : myIdForm ? (
        <MyIdStart onCancel={closeMyId} />
      ) : res.status === "loading" && !id ? (
        <Skeleton rows={2} />
      ) : res.status === "error" && !id ? (
        <>
          <p className="myid-err" role="alert">{tm("loadFailed")}</p>
          <div className="idv__acts"><button className="btn btn--line btn--sm" type="button" onClick={refresh}>{tm("retry")}</button></div>
        </>
      ) : cur?.verified ? (
        <>
        <div className={`idv__ok${isMyIdTest(cur.environment) ? " idv__ok--test" : ""}`} data-ai-private>
          <span className="idv__oki"><IconShieldCheck /></span>
          <div>
            <b>{isMyIdTest(cur.environment) ? tm("sandboxVerified") : t("verified")}</b>
            {cur.fullName ? <span>{cur.fullName}</span> : null}
          </div>
        </div>
        {isMyIdTest(cur.environment) ? (
          <p className="myid-note myid-note--test" role="note"><span className="myid-tag">{tm("testTag")}</span><span>{tm("sandbox")}</span></p>
        ) : null}
        {cur.provider !== "myid" ? <div className="idv__acts"><button className="btn btn--pri" type="button" data-myid-open onClick={() => setMyIdForm(true)}>{tm("title")}</button></div> : null}
        </>
      ) : flow ? (
        <div className="idv__flow" data-ai-private>
          <p className="advmuted">{t("codeHint", { provider: provName(prov) })}</p>
          <div>
            <label htmlFor={`${uid}-idcode`}>{t("codeLabel")}</label>
            <input
              id={`${uid}-idcode`}
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                if (codeErr) setCodeErr("");
              }}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-invalid={codeErr ? true : undefined}
              aria-describedby={codeErr ? `${uid}-code` : undefined}
            />
            <FieldError id={`${uid}-code`} msg={codeErr} />
          </div>
          {waiting ? <p className="advmuted" role="status">{t("retryIn", { time: fmtClock(wait.resendIn) })}</p> : null}
          <div className="idv__acts">
            <button className="btn btn--pri" type="button" disabled={busy || waiting || !code.trim()} onClick={verify}>
              {busy ? t("verifying") : t("verify")}
            </button>
            <button className="btn btn--line" type="button" onClick={() => { setFlow(null); setProv(null); setCodeErr(""); }}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : isIdentityPending(cur) ? (
        <div className="idv__flow">
          <p className="advmuted">{t("pending")}</p>
          <div className="idv__acts">
            {resumable ? (
              <a className="btn btn--pri btn--sm" href={`/${locale}/identity/myid`}>
                {tm("resume")}
              </a>
            ) : null}
            <button className="btn btn--line btn--sm" type="button" disabled={busy} onClick={refresh}>
              {t("refresh")}
            </button>
          </div>
          {providers}
        </div>
      ) : (
        <>
          {cur?.provider === "myid" && (cur.status === "review_required" || cur.status === "failed" || cur.status === "expired") ? (
            <p className="myid-note" role="note"><IconInfo /><span>{tm(`last.${cur.status}`)}</span></p>
          ) : null}
          {providers}
        </>
      )}
    </div>
  );
}
