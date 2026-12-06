"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import "./stepUp.css";
import Modal from "@/components/admin/Modal";
import CodeSlots from "@/components/CodeSlots";
import FieldError from "@/components/ui/FieldError";
import { IconShieldCheck } from "@/components/icons";
import { useAuth } from "@/lib/auth";
import { errDetail, setStepUpHandler } from "@/lib/http";
import { startStepUp, stepUpFailureOf, verifyStepUp, type StepUpChallenge } from "@/lib/services/stepUp";

// The global answer to HTTP 428 step_up_required (backend 99dea58): a short
// dialog that asks for a fresh second-factor code, swaps in the new access
// token and lets lib/http.ts replay the request that asked for it. Mounted
// once, inside AuthProvider. Closing it gives the request back its 428.
type Pending = { resolve: (token: string | null) => void };

export default function StepUpHost() {
  const t = useTranslations("common.stepUp");
  const { session, update } = useAuth();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [ch, setCh] = useState<StepUpChallenge | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const pending = useRef<Pending | null>(null);
  const updateRef = useRef(update);
  useEffect(() => {
    updateRef.current = update;
  }, [update]);

  const issue = useCallback(async () => {
    setStarting(true);
    setErr("");
    setCode("");
    try {
      setCh(await startStepUp());
    } catch (e) {
      setCh(null);
      setErr(stepUpFailureOf(e) === "rate" ? t("rate") : errDetail(e) || t("startFailed"));
    } finally {
      setStarting(false);
    }
  }, [t]);

  const finish = useCallback((token: string | null) => {
    const p = pending.current;
    pending.current = null;
    setOpen(false);
    setCh(null);
    setCode("");
    setErr("");
    p?.resolve(token);
  }, []);

  const signedIn = !!session?.token;
  useEffect(() => {
    if (!signedIn) return;
    setStepUpHandler(
      () =>
        new Promise<string | null>((resolve) => {
          pending.current = { resolve };
          setOpen(true);
          void issue();
        }),
    );
    return () => {
      setStepUpHandler(null);
      // A dialog left open by a logout gives its request back.
      pending.current?.resolve(null);
      pending.current = null;
    };
  }, [signedIn, issue]);

  async function confirm() {
    if (!ch || busy || code.length !== 6) return;
    setBusy(true);
    setErr("");
    try {
      const r = await verifyStepUp(ch.verificationId, code);
      if (!r.token) {
        setErr(t("startFailed"));
        return;
      }
      updateRef.current({ token: r.token });
      finish(r.token);
    } catch (e) {
      const f = stepUpFailureOf(e);
      setCode("");
      if (f === "expired") {
        setErr(t("expired"));
        setCh(null);
      } else setErr(f === "rate" ? t("rate") : f === "code" ? t("wrongCode") : errDetail(e) || t("startFailed"));
    } finally {
      setBusy(false);
    }
  }

  const totp = ch?.method === "totp";
  return (
    <Modal
      open={open}
      onClose={() => finish(null)}
      title={t("title")}
      icon={<IconShieldCheck />}
      size="sm"
      busy={busy}
      aiId="security.step-up"
      description={t("lead")}
      footer={
        <div className="stepup__acts">
          <button type="button" className="btn btn--line btn--sm" onClick={() => finish(null)} disabled={busy}>
            {t("cancel")}
          </button>
          {ch ? (
            <button type="button" className="btn btn--pri btn--sm" onClick={confirm} disabled={busy || code.length !== 6}>
              {busy ? t("checking") : t("confirm")}
            </button>
          ) : (
            <button type="button" className="btn btn--pri btn--sm" onClick={() => void issue()} disabled={starting}>
              {starting ? t("sending") : t("newCode")}
            </button>
          )}
        </div>
      }
    >
      <div className="stepup" data-ai-private>
        {ch ? (
          <>
            <p className="stepup__how">{totp ? t("howTotp") : ch.phone ? t("howCodeTo", { to: ch.phone }) : t("howCode")}</p>
            <label htmlFor={`${uid}-code`} className="stepup__l">{t("codeLabel")}</label>
            <CodeSlots
              id={`${uid}-code`}
              value={code}
              onChange={(v) => {
                setCode(v);
                if (err) setErr("");
              }}
              autoFocus
              describedBy={err ? `${uid}-err` : undefined}
            />
            {!totp ? (
              <button type="button" className="stepup__again" onClick={() => void issue()} disabled={starting || busy}>
                {starting ? t("sending") : t("resend")}
              </button>
            ) : null}
          </>
        ) : starting ? (
          <p className="stepup__how">{t("sending")}</p>
        ) : null}
        <FieldError id={`${uid}-err`} msg={err} />
      </div>
    </Modal>
  );
}
