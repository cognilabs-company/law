"use client";

import "./identity.css";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BriefcaseBusiness, Headset, LogOut, RefreshCw } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { mustVerify } from "@/lib/identity";
import { readMyIdBinding } from "@/lib/myid";
import { IconArrowRight } from "@/components/icons";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import MyIdStart from "./MyIdStart";

const ART = { "--art": "url(/img/doc-catalog/ID_tasdiqlash-sq.webp)" } as CSSProperties;

// Professional setup of an advocate or lawyer opens after MyID. Nothing of
// the editor is mounted before the server's answer; once it is on screen it
// stays (a later refusal is said over it, see MyIdRequiredHost), so nothing
// typed is lost. `rest` is what the page still offers meanwhile.
export default function MyIdGate({ children, rest, desk }: { children: ReactNode; rest?: ReactNode; desk?: boolean }) {
  const { identity, session, refreshIdentity } = useAuth();
  const owner = session?.id ?? "";
  const [passed, setPassed] = useState("");
  const locked = identity.status === "ready" && mustVerify(identity.data);
  if (owner && passed !== owner && identity.status === "ready" && !locked) setPassed(owner);
  if (owner && passed === owner) return <>{children}</>;
  if (identity.status === "loading") {
    return (
      <div className="ppanel">
        <Skeleton rows={4} />
      </div>
    );
  }
  if (identity.status === "error") {
    return (
      <div className="ppanel">
        <ErrorState onRetry={() => void refreshIdentity()} />
      </div>
    );
  }
  if (!locked) return <>{children}</>;
  return (
    <div className="idg__page">
      <MyIdRequired key={owner} desk={desk} />
      {rest}
    </div>
  );
}

function MyIdRequired({ desk }: { desk?: boolean }) {
  const t = useTranslations("myid.gate");
  const { session, logout, refreshIdentity } = useAuth();
  const role = session?.role ?? "advocate";
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [started, setStarted] = useState(false);
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The address and sessionStorage exist only in the browser, after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStarted(!!session?.id && !!readMyIdBinding(session.id));
    if (window.location.hash !== "#myid") return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    setForm(true);
  }, [session?.id]);
  return (
    <section className="idg" aria-labelledby="idg-t" data-ai-target="profile:identity" data-ai-id="profile.identity.required">
      <div className="idg__head">
        <span className="idg__art" style={ART} aria-hidden />
        <div>
          <h2 id="idg-t">{t("title")}</h2>
          <p>{t("text")}</p>
        </div>
      </div>
      {form ? (
        <div className="idg__form">
          <MyIdStart
            onCancel={() => {
              setForm(false);
              setStarted(!!session?.id && !!readMyIdBinding(session.id));
              requestAnimationFrame(() => go.current?.focus({ preventScroll: true }));
            }}
          />
        </div>
      ) : (
        <div className="idg__acts">
          <button ref={go} type="button" className="btn btn--pri" onClick={() => setForm(true)} data-ai-id="profile.identity.myid">
            {t(started ? "resume" : "start")}
            <IconArrowRight />
          </button>
          <button
            type="button"
            className="btn btn--line"
            disabled={busy}
            aria-busy={busy}
            onClick={() => {
              setBusy(true);
              void refreshIdentity().finally(() => (setBusy(false), setChecked(true)));
            }}
          >
            <RefreshCw aria-hidden />
            {t("refresh")}
          </button>
          {checked && !busy ? (
            <span className="idg__still" role="status">
              {t("still")}
            </span>
          ) : null}
        </div>
      )}
      {desk ? null : (
        <nav className="idg__links" aria-label={t("other")}>
          <Link href={`/portal/${role}`}>
            <BriefcaseBusiness aria-hidden />
            {t("work")}
          </Link>
          <Link href={`/portal/${role}/support`}>
            <Headset aria-hidden />
            {t("support")}
          </Link>
          <button type="button" onClick={logout}>
            <LogOut aria-hidden />
            {t("logout")}
          </button>
        </nav>
      )}
    </section>
  );
}
