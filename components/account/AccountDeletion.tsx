"use client";

import "./deletion.css";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import { Link, useRouter } from "@/i18n/navigation";
import { OtpCountdown, OtpResendButton } from "@/components/auth/OtpStatus";
import { Skeleton } from "@/components/portal/DataState";
import { IconAlert, IconCheck, IconClock, IconLogout, IconTrash } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import { useResourceOne } from "@/lib/useResource";
import { useOtpTimer } from "@/lib/useOtpTimer";
import { dateTimeFull } from "@/lib/date";
import { errorCode, isRateLimited, retryAfterSec } from "@/lib/http";
import {
  cancelDeletionRequest,
  deletionBlockersOf,
  getDeletionRequest,
  requestDeletionOtp,
  submitDeletionRequest,
  type DeletionBlocker,
  type DeletionOtp,
  type DeletionRequest,
} from "@/lib/services/backend";

// Account deletion (contract 2026-12-01 §5): code → explicit consent → the
// request waits 72 hours, during which signing in again leads to the status
// screen with "Cancel deletion". The deadline is always the server's
// scheduled_for, shown in the viewer's time zone and never recalculated.

const DONE_KEY = "lexgo_deletion_done";
const ERR_CODES = [
  "account_deletion_verification_invalid",
  "otp_expired_or_blocked",
  "otp_invalid",
  "account_deletion_consent_required",
  "account_deletion_cancellation_expired",
] as const;

// What the status screen shows after sign-out: the deadline and notice the
// server returned (sessionStorage: this tab only, gone when it closes).
// signOut: the request was just sent and this tab still holds the revoked
// tokens — the status screen drops them on arrival. (Signing out on the
// profile itself would let its guard send the user to /login first.)
type DoneNote = { scheduledFor: string; notice: string; signOut: boolean };
function saveDone(r: Pick<DoneNote, "scheduledFor" | "notice">, signOut: boolean): void {
  try {
    sessionStorage.setItem(DONE_KEY, JSON.stringify({ scheduledFor: r.scheduledFor, notice: r.notice, signOut } satisfies DoneNote));
  } catch {
    /* storage blocked: the status screen asks to sign in instead */
  }
}
function readDone(): DoneNote | null {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(DONE_KEY) || "null");
    if (!v || typeof v !== "object") return null;
    const d = v as Partial<DoneNote>;
    return typeof d.scheduledFor === "string" ? { scheduledFor: d.scheduledFor, notice: typeof d.notice === "string" ? d.notice : "", signOut: d.signOut === true } : null;
  } catch {
    return null;
  }
}
function dropDone(): void {
  try {
    sessionStorage.removeItem(DONE_KEY);
  } catch {
    /* nothing stored */
  }
}

function useErrText() {
  const t = useTranslations("accountDeletion");
  return (e: unknown) => {
    const code = errorCode(e);
    return (ERR_CODES as readonly string[]).includes(code) ? t(`err.${code}`) : t("err.generic");
  };
}

function Blockers({ list }: { list: DeletionBlocker[] }) {
  const t = useTranslations("accountDeletion");
  const text = (b: DeletionBlocker) => b.text || (t.has(`blocker.${b.code}`) ? t(`blocker.${b.code}`) : t("blockedNone"));
  const rows = [...new Set((list.length ? list : [{ code: "", text: "" }]).map(text))];
  return (
    <div className="adel__blocked" role="alert">
      <b>
        <IconAlert />
        {t("blockedTitle")}
      </b>
      <p>{t("blockedText")}</p>
      <ul>
        {rows.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="adel__muted">{t("blockedSupport")}</p>
    </div>
  );
}

function Deadline({ at }: { at: string }) {
  const t = useTranslations("accountDeletion");
  const locale = useLocale();
  return (
    <div className="adel__when">
      <span className="adel__when-ic" aria-hidden>
        <IconClock />
      </span>
      <span>
        <small>{t("deadline")}</small>
        <b>{at ? dateTimeFull(at, locale) : "—"}</b>
      </span>
    </div>
  );
}

type Step = "load" | "intro" | "blocked" | "code" | "pending";

/** The deletion flow in a dialog, opened from the profile's "Your data".
 *  Mounted only while open, so every opening starts from a clean state. */
export function DeletionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <DeletionFlow onClose={onClose} /> : null;
}

function DeletionFlow({ onClose }: { onClose: () => void }) {
  const t = useTranslations("accountDeletion");
  const uid = useId();
  const router = useRouter();
  const errText = useErrText();
  const timer = useOtpTimer();
  const [step, setStep] = useState<Step>("load");
  const [pending, setPending] = useState<DeletionRequest | null>(null);
  const [blockers, setBlockers] = useState<DeletionBlocker[]>([]);
  const [otp, setOtp] = useState<DeletionOtp | null>(null);
  const [code, setCode] = useState("");
  const [consent, setConsent] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    getDeletionRequest()
      .then((r) => {
        if (!alive) return;
        if (r && r.status === "pending") {
          setPending(r);
          setStep("pending");
        } else setStep("intro");
      })
      .catch(() => alive && setStep("intro"));
    return () => {
      alive = false;
    };
  }, []);

  async function sendCode() {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const o = await requestDeletionOtp();
      setOtp(o);
      timer.issue(o.expiresAt);
      setCode("");
      setStep("code");
    } catch (e) {
      const b = deletionBlockersOf(e);
      if (b) {
        setBlockers(b);
        setStep("blocked");
      } else if (isRateLimited(e)) {
        timer.cooldown(retryAfterSec(e, 60));
        setErr(errText(e));
      } else setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (busy || !otp) return;
    if (!consent) {
      setErr(t("err.account_deletion_consent_required"));
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const r = await submitDeletionRequest({ verificationId: otp.verificationId, code: code.trim(), consent, reason });
      // Every session is revoked now: the status screen shows the deadline
      // and drops the stale tokens as it opens.
      saveDone(r, true);
      router.replace("/account/deletion");
    } catch (e) {
      const b = deletionBlockersOf(e);
      if (b) {
        setBlockers(b);
        setStep("blocked");
        return;
      }
      const c = errorCode(e);
      if (c === "otp_expired_or_blocked" || c === "account_deletion_verification_invalid") timer.expire();
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const channel = otp?.deliveryMethod && t.has(`channel.${otp.deliveryMethod}`) ? t(`channel.${otp.deliveryMethod}`) : "";
  const canSubmit = !busy && consent && code.trim().length >= 4 && !timer.expired && timer.blockedIn === 0;

  let body: ReactNode;
  let foot: ReactNode;
  if (step === "load") {
    body = <Skeleton rows={3} />;
    foot = null;
  } else if (step === "pending" && pending) {
    body = (
      <div className="adel">
        <p className="adel__lead">{t("pendingLead")}</p>
        <Deadline at={pending.scheduledFor} />
      </div>
    );
    foot = (
      <div className="adel__foot">
        <button type="button" className="btn btn--line" onClick={onClose}>
          {t("close")}
        </button>
        <Link href="/account/deletion" className="btn btn--pri">
          {t("openStatus")}
        </Link>
      </div>
    );
  } else if (step === "blocked") {
    body = (
      <div className="adel">
        <Blockers list={blockers} />
      </div>
    );
    foot = (
      <div className="adel__foot">
        <button type="button" className="btn btn--line" onClick={onClose}>
          {t("close")}
        </button>
      </div>
    );
  } else if (step === "code") {
    body = (
      <form id={`${uid}-f`} className="adel cform" onSubmit={submit} noValidate data-ai-private>
        <p className="adel__lead">{channel ? t("codeSent", { channel }) : t("codeSentPlain")}</p>
        <div>
          <label htmlFor={`${uid}-code`}>{t("codeLabel")}</label>
          <input
            id={`${uid}-code`}
            className="adel__code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, "").slice(0, 8));
              if (err) setErr("");
            }}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={8}
            placeholder="••••••"
            aria-invalid={err ? true : undefined}
          />
          <div className="adel__otp">
            <OtpCountdown timer={timer} />
            <OtpResendButton timer={timer} busy={busy} onResend={() => void sendCode()} />
          </div>
        </div>
        <div>
          <label htmlFor={`${uid}-why`}>{t("reasonLabel")}</label>
          <textarea id={`${uid}-why`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("reasonPh")} />
        </div>
        <CheckBox
          className={`adel__consent${consent ? " is-on" : ""}`}
          checked={consent}
          onChange={(on) => {
            setConsent(on);
            if (err) setErr("");
          }}
        >
          {t("consent")}
        </CheckBox>
        {err ? (
          <p className="adel__err" role="alert">
            {err}
          </p>
        ) : null}
      </form>
    );
    foot = (
      <div className="adel__foot">
        <button type="button" className="btn btn--line" onClick={() => (setStep("intro"), setErr(""))} disabled={busy}>
          {t("back")}
        </button>
        <button type="submit" form={`${uid}-f`} className="btn adel__danger" disabled={!canSubmit}>
          <IconTrash />
          {busy ? t("submitting") : t("submit")}
        </button>
      </div>
    );
  } else {
    body = (
      <div className="adel">
        <p className="adel__lead">{t("lead")}</p>
        <b className="adel__h">{t("stepsTitle")}</b>
        <ol className="adel__steps">
          {(t.raw("steps") as string[]).map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <div className="adel__note">
          <b>{t("beforeTitle")}</b>
          <p>{t("before")}</p>
        </div>
        <Link href="/legal/account-deletion" target="_blank" rel="noopener noreferrer" className="adel__link">
          {t("whatIsDeleted")}
        </Link>
        {err ? (
          <p className="adel__err" role="alert">
            {err}
          </p>
        ) : null}
      </div>
    );
    foot = (
      <div className="adel__foot">
        <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>
          {t("close")}
        </button>
        <button type="button" className="btn adel__danger" onClick={() => void sendCode()} disabled={busy || timer.resendIn > 0}>
          {busy ? t("sending") : t("sendCode")}
        </button>
      </div>
    );
  }

  return (
    <Modal open onClose={onClose} title={t("title")} icon={<IconTrash />} size="sm" busy={busy} dirty={step === "code" && (code !== "" || consent)} footer={foot} aiId="profile.account-delete">
      {body}
    </Modal>
  );
}

type View = { kind: "load" } | { kind: "error" } | { kind: "none" } | { kind: "pending"; req: DeletionRequest } | { kind: "done"; note: DoneNote } | { kind: "signedOut" } | { kind: "cancelled" };

/** /account/deletion: the request's deadline and "Cancel deletion". */
export function DeletionStatus() {
  const t = useTranslations("accountDeletion");
  const { session, ready, logout } = useAuth();
  const errText = useErrText();
  const [cancelled, setCancelled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [key, setKey] = useState(0);
  const signedIn = !!session?.token;
  const note = ready ? readDone() : null;
  const justSent = signedIn && !!note?.signOut;
  const req = useResourceOne(() => (ready && signedIn && !readDone()?.signOut ? getDeletionRequest() : Promise.resolve(null)), [ready, signedIn, key]);

  // Arriving right after the request: its tokens are already revoked.
  useEffect(() => {
    const n = readDone();
    if (!ready || !signedIn || !n?.signOut) return;
    saveDone(n, false);
    logout();
  }, [ready, signedIn, logout]);

  let view: View;
  if (cancelled) view = { kind: "cancelled" };
  else if (!ready) view = { kind: "load" };
  else if (!signedIn || justSent) view = note ? { kind: "done", note } : { kind: "signedOut" };
  else if (req.status === "loading") view = { kind: "load" };
  else if (req.status === "error") view = { kind: "error" };
  else view = req.data?.status === "pending" ? { kind: "pending", req: req.data } : { kind: "none" };

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await cancelDeletionRequest();
      // The restricted token is revoked: sign out and ask for a fresh login.
      dropDone();
      setCancelled(true);
      logout();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const signIn = (
    <Link href="/login" className="btn btn--pri">
      {t("signIn")}
    </Link>
  );

  let content: ReactNode;
  if (view.kind === "load") content = <Skeleton rows={3} />;
  else if (view.kind === "error")
    content = (
      <>
        <h1 className="adel-page__t">{t("pendingTitle")}</h1>
        <p className="adel__err" role="alert">
          {t("loadFailed")}
        </p>
        <div className="adel__foot adel__foot--page">
          <button type="button" className="btn btn--pri" onClick={() => setKey((k) => k + 1)}>
            {t("retry")}
          </button>
        </div>
      </>
    );
  else if (view.kind === "none")
    content = (
      <>
        <span className="adel-page__ic adel-page__ic--ok" aria-hidden>
          <IconCheck />
        </span>
        <h1 className="adel-page__t">{t("noneTitle")}</h1>
        <p className="adel__lead">{t("noneText")}</p>
        <div className="adel__foot adel__foot--page">
          <Link href="/" className="btn btn--pri">
            {t("toProfile")}
          </Link>
        </div>
      </>
    );
  else if (view.kind === "pending")
    content = (
      <>
        <span className="adel-page__ic" aria-hidden>
          <IconTrash />
        </span>
        <h1 className="adel-page__t">{t("pendingTitle")}</h1>
        <p className="adel__lead">{view.req.notice || t("pendingLead")}</p>
        <Deadline at={view.req.scheduledFor} />
        {err ? (
          <p className="adel__err" role="alert">
            {err}
          </p>
        ) : null}
        <div className="adel__foot adel__foot--page">
          <button type="button" className="btn btn--line" onClick={logout} disabled={busy}>
            <IconLogout />
            {t("signOut")}
          </button>
          <button type="button" className="btn btn--pri" onClick={() => void cancel()} disabled={busy}>
            {busy ? t("cancelling") : t("cancelBtn")}
          </button>
        </div>
      </>
    );
  else if (view.kind === "done")
    content = (
      <>
        <span className="adel-page__ic" aria-hidden>
          <IconClock />
        </span>
        <h1 className="adel-page__t">{t("doneTitle")}</h1>
        <p className="adel__lead">{view.note.notice || t("doneText")}</p>
        <Deadline at={view.note.scheduledFor} />
        <p className="adel__muted">{t("signedOutNote")}</p>
        <div className="adel__foot adel__foot--page">{signIn}</div>
      </>
    );
  else if (view.kind === "cancelled")
    content = (
      <>
        <span className="adel-page__ic adel-page__ic--ok" aria-hidden>
          <IconCheck />
        </span>
        <h1 className="adel-page__t">{t("cancelledTitle")}</h1>
        <p className="adel__lead">{t("cancelledText")}</p>
        <div className="adel__foot adel__foot--page">{signIn}</div>
      </>
    );
  else
    content = (
      <>
        <h1 className="adel-page__t">{t("title")}</h1>
        <p className="adel__lead">{t("signedOutLead")}</p>
        <div className="adel__foot adel__foot--page">{signIn}</div>
      </>
    );

  return (
    <section className="adel-page" aria-live="polite" data-ai-id="account.deletion-status" data-ai-type="section">
      {content}
    </section>
  );
}
