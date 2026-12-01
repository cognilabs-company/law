"use client";

import "./accountClosure.css";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { isClosurePending, useAuth } from "@/lib/auth";
import { canCancelClosure, cancelAccountClosure, cannotCancel, getAccountClosure, type ClosureRequest } from "@/lib/services/accountClosure";
import { dateTimeFull } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import InlineAlert from "@/components/ui/InlineAlert";
import { IconLogo, IconLogoText, IconCircleCheck, IconClock, IconAlert } from "@/components/icons";
import ClosureBlockers from "@/components/account/ClosureBlockers";

// Account closure (TEZKOR_HIMOYA_ACCOUNT_CLOSURE_AVAILABILITY 2026-11-27 §1).
// Mounted around the whole app in the locale layout. While the signed-in
// account waits for closure (`account_status = deletion_pending`) nothing of
// the normal app is mounted — no shell, chat, calls, watchers or analytics —
// only the closure status with its cancel action — offered only before the
// server's scheduled_for (2026-11-28 §5: at or after it the server refuses
// with account_deletion_cancellation_expired and nothing is restored).
// Right after a request is
// accepted or cancelled (the server has revoked the session and it has been
// wiped here) a short confirmation is shown in place of the app.

type Notice = { kind: "requested"; scheduledFor: string } | { kind: "cancelled" };
let notice: Notice | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export function showClosureNotice(n: Notice | null): void {
  notice = n;
  listeners.forEach((fn) => fn());
}
const readNotice = () => notice;
const noNotice = () => null;

export default function AccountClosureGate({ children }: { children: ReactNode }) {
  const { session, ready } = useAuth();
  const n = useSyncExternalStore(subscribe, readNotice, noNotice);
  if (n) return <ClosureNoticeScreen notice={n} />;
  if (ready && isClosurePending(session)) return <ClosurePendingScreen />;
  return <>{children}</>;
}

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <main className="aclose" aria-label={label}>
      <div className="aclose__card" data-ai-id="account.closure" data-ai-type="section">
        <span className="aclose__logo">
          <span className="logo__m">
            <IconLogo />
          </span>
          <IconLogoText />
        </span>
        {children}
      </div>
    </main>
  );
}

function ClosureNoticeScreen({ notice: n }: { notice: Notice }) {
  const t = useTranslations("accountClosure");
  const locale = useLocale();
  const router = useRouter();
  const go = (href: string) => {
    showClosureNotice(null);
    router.replace(href);
  };
  const requested = n.kind === "requested";
  const title = requested ? t("done.title") : t("cancelled.title");
  return (
    <Frame label={title}>
      <span className="aclose__ic aclose__ic--ok" aria-hidden>
        <IconCircleCheck />
      </span>
      <h1 className="aclose__h">{title}</h1>
      {requested ? (
        <>
          <p className="aclose__p">{n.scheduledFor ? t.rich("done.text", { date: dateTimeFull(n.scheduledFor, locale), b: (c) => <b>{c}</b> }) : t("done.textNoDate")}</p>
          <p className="aclose__p aclose__p--muted">{t("done.final")}</p>
          <p className="aclose__p aclose__p--muted">{t("done.signedOut")}</p>
        </>
      ) : (
        <p className="aclose__p">{t("cancelled.text")}</p>
      )}
      <div className="aclose__acts">
        <button type="button" className="btn btn--pri" onClick={() => go("/login")} data-ai-id="account.closure.login">
          {t("toLogin")}
        </button>
        <button type="button" className="btn btn--line" onClick={() => go("/")}>
          {t("toHome")}
        </button>
      </div>
    </Frame>
  );
}

function ClosurePendingScreen() {
  const t = useTranslations("accountClosure");
  const locale = useLocale();
  const { logout, endRevokedSession } = useAuth();
  const router = useRouter();
  const [req, setReq] = useState<ClosureRequest | null | "none">(null);
  const [loadErr, setLoadErr] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // When the request was last read: the deadline is compared with it.
  const [readAt, setReadAt] = useState(0);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let alive = true;
    getAccountClosure()
      .then((r) => {
        if (!alive) return;
        setLoadErr(false);
        setReadAt(Date.now());
        setReq(r ?? "none");
      })
      .catch(() => {
        if (alive) setLoadErr(true);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const cancel = useCallback(async () => {
    if (busy) return;
    const ok = await confirmDialog({ title: t("pending.cancelConfirmTitle"), text: t("pending.cancelConfirmText"), confirmLabel: t("pending.cancelConfirm"), cancelLabel: t("pending.keep"), tone: "primary" });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    try {
      await cancelAccountClosure();
      // Cancelling revokes this restricted sign-in too: wipe it and sign in again.
      showClosureNotice({ kind: "cancelled" });
      endRevokedSession();
    } catch (e) {
      setErr(cannotCancel(e) ? t("pending.cannotCancel") : t("pending.cancelError"));
      if (cannotCancel(e)) {
        setExpired(true);
        setAttempt((x) => x + 1);
      }
    } finally {
      setBusy(false);
    }
  }, [busy, t, endRevokedSession]);

  const r = req && req !== "none" ? req : null;
  const status = r?.status ?? "";
  const open = status === "pending" || status === "processing";
  const late = open && !!r && (expired || !canCancelClosure(r.scheduledFor, readAt || undefined));
  return (
    <Frame label={t("pending.title")}>
      <span className={`aclose__ic${status === "processing" ? " aclose__ic--warn" : ""}`} aria-hidden>
        {status === "processing" ? <IconAlert /> : <IconClock />}
      </span>
      <h1 className="aclose__h">{t("pending.title")}</h1>
      {loadErr ? (
        <InlineAlert tone="error" action={{ label: t("pending.retry"), onClick: () => setAttempt((x) => x + 1) }}>
          {t("pending.loadError")}
        </InlineAlert>
      ) : req === null ? (
        <p className="aclose__p aclose__p--muted" aria-busy="true">
          {t("pending.loading")}
        </p>
      ) : !r || status === "cancelled" ? (
        <p className="aclose__p">{t("pending.noneText")}</p>
      ) : status === "completed" ? (
        <p className="aclose__p">{t("pending.completedText")}</p>
      ) : (
        <>
          <span className={`aclose__st aclose__st--${status === "processing" ? "warn" : "wait"}`}>{t.has(`status.${status}`) ? t(`status.${status}`) : status}</span>
          {r.scheduledFor ? (
            <p className="aclose__p">{t.rich("pending.text", { date: dateTimeFull(r.scheduledFor, locale), b: (c) => <b>{c}</b> })}</p>
          ) : null}
          {r.requestedAt ? <p className="aclose__p aclose__p--muted">{t("pending.requestedAt", { date: dateTimeFull(r.requestedAt, locale) })}</p> : null}
          {late ? <p className="aclose__p">{t("pending.expiredText")}</p> : <p className="aclose__p aclose__p--muted">{t("pending.restricted")}</p>}
          {status === "processing" && r.blockers.length ? (
            <div className="aclose__blk">
              <p className="aclose__p">{t("pending.processingText")}</p>
              <ClosureBlockers blockers={r.blockers} />
            </div>
          ) : null}
        </>
      )}
      {err ? (
        <InlineAlert tone="error" role="alert">
          {err}
        </InlineAlert>
      ) : null}
      <div className="aclose__acts">
        {open && !late ? (
          <button type="button" className="btn btn--pri" onClick={() => void cancel()} disabled={busy} data-ai-id="account.closure.cancel">
            {busy ? t("pending.cancelling") : t("pending.cancel")}
          </button>
        ) : null}
        {!open && req !== null && !loadErr ? (
          <button type="button" className="btn btn--pri" onClick={() => {
              endRevokedSession();
              router.replace("/login");
            }}>
            {t("toLogin")}
          </button>
        ) : (
          <button type="button" className="btn btn--line" onClick={logout} data-ai-id="account.closure.sign-out">
            {t("pending.signOut")}
          </button>
        )}
      </div>
    </Frame>
  );
}
