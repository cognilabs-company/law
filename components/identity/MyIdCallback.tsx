"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { cancelMyIdSession, completeMyIdSession, forgetMyIdBinding, getMyIdSession, parseMyIdCallback, readMyIdBinding, type MyIdBinding, type MyIdCallback as MyIdCallbackData, type MyIdSession } from "@/lib/myid";

const TERMINAL = new Set(["verified", "failed", "cancelled", "expired", "review_required"]);

export default function MyIdCallback() {
  const t = useTranslations("myid");
  const locale = useLocale();
  const { session, ready, refreshPermissions } = useAuth();
  const capture = useRef<MyIdCallbackData | null>(null);
  const [binding, setBinding] = useState<MyIdBinding | null>(null);
  const [current, setCurrent] = useState<MyIdSession | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryTick, setRetryTick] = useState(0);
  const owner = session?.id ?? "";
  const activeOwner = useRef(owner);
  activeOwner.current = owner;
  const code = useRef("");
  const [canComplete, setCanComplete] = useState(false);

  useLayoutEffect(() => {
    if (!capture.current) {
      capture.current = parseMyIdCallback(window.location.search);
      window.history.replaceState(window.history.state, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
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
      setError(t(callback?.rejected ? "cancelled" : "invalidReturn"));
      setLoaded(true);
      return;
    }
    setBinding(pending);
    code.current = callback.rejected ? "" : callback.code;
    if (callback.rejected) setError(t("cancelled"));
    getMyIdSession(pending.id).then((value) => {
      if (!alive) return;
      if (value.provider_session_id !== pending.providerSessionId || value.platform !== "web") throw new Error("session_mismatch");
      setCurrent(value);
      setCanComplete(!callback.rejected && !TERMINAL.has(value.status) && value.status !== "processing");
    }).catch(() => { if (alive) setError(t("loadFailed")); }).finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [owner, ready, retryTick, t]);

  useEffect(() => {
    if (!binding || !current || TERMINAL.has(current.status)) return;
    const timeout = window.setTimeout(() => {
      code.current = "";
      setCanComplete(false);
      setCurrent((value) => value ? { ...value, status: "expired" } : value);
    }, Math.max(0, Date.parse(binding.expiresAt) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [binding, current]);

  useEffect(() => {
    if (!binding || !current || TERMINAL.has(current.status) || busy) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await getMyIdSession(binding.id);
        if (!alive || activeOwner.current !== owner || value.provider_session_id !== binding.providerSessionId) return;
        setCurrent(value);
        setCanComplete(!capture.current?.rejected && !TERMINAL.has(value.status) && value.status !== "processing");
        if (TERMINAL.has(value.status)) {
          code.current = "";
          if (capture.current) capture.current.code = "";
          if (value.status === "verified") {
            forgetMyIdBinding();
            void refreshPermissions();
          }
          return;
        }
      } catch {}
      if (alive && Date.parse(binding.expiresAt) > Date.now()) timer = setTimeout(() => void poll(), 4000);
    };
    timer = setTimeout(() => void poll(), 4000);
    return () => { alive = false; clearTimeout(timer); };
  }, [binding, current?.status, busy, owner, refreshPermissions]);

  async function confirm() {
    if (!binding || busy || !canComplete || activeOwner.current !== owner) return;
    setBusy(true);
    setError("");
    try {
      const value = await completeMyIdSession(binding.id, binding.state, code.current);
      if (activeOwner.current !== owner) return;
      setCurrent(value);
      setCanComplete(!TERMINAL.has(value.status) && value.status !== "processing");
      if (TERMINAL.has(value.status)) {
        code.current = "";
        if (capture.current) capture.current.code = "";
        setCanComplete(false);
      }
      if (value.status === "verified") {
        forgetMyIdBinding();
        void refreshPermissions();
      }
    } catch {
      if (activeOwner.current === owner) setError(t("completeFailed"));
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
      setCanComplete(false);
      code.current = "";
      if (capture.current) capture.current.code = "";
      forgetMyIdBinding();
    } catch {
      if (activeOwner.current === owner) setError(t("completeFailed"));
    } finally {
      if (activeOwner.current === owner) setBusy(false);
    }
  }

  const back = binding?.returnPath || `/${locale}/portal/${session?.role ?? "client"}/profile`;
  const statusKey = current?.status && TERMINAL.has(current.status) ? current.status : "pending";

  return (
    <section className="myid-return" data-ra-sensitivity="secret" aria-busy={!ready || !loaded || busy}>
      <h1>{t("title")}</h1>
      {!ready || !loaded ? <p role="status">{t("loading")}</p> : !session ? <p role="alert">{t("signInAgain")}</p> : <>
        <p role="status">{current ? t(`status.${statusKey}`) : t("returnIntro")}</p>
        {current?.environment && current.environment !== "production" ? <p>{t("sandbox")}</p> : null}
        {canComplete ? <><p>{t("confirmHint")}</p><button type="button" className="myid-return__primary" disabled={busy} onClick={() => void confirm()}>{t(busy ? "completing" : "confirm")}</button></> : null}
        {binding && current && !TERMINAL.has(current.status) ? <button type="button" disabled={busy || current.status === "processing"} onClick={() => void cancel()}>{t("cancel")}</button> : null}
        {error ? <p role="alert">{error}</p> : null}
        {error && binding ? <button type="button" disabled={busy} onClick={() => setRetryTick((tick) => tick + 1)}>{t("refresh")}</button> : null}
      </>}
      {loaded ? <a href={back}>{t("back")}</a> : null}
    </section>
  );
}
