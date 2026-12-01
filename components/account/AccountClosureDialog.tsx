"use client";

import "@/components/auth/accountClosure.css";
import { useId, useState, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import InlineAlert from "@/components/ui/InlineAlert";
import CheckBox from "@/components/CheckBox";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { notify } from "@/lib/toast";
import { useAuth } from "@/lib/auth";
import { CLOSURE_REASON_MAX, disableClosureAutoRenew, requestAccountClosure, type ClosureBlocker } from "@/lib/services/accountClosure";
import { showClosureNotice } from "@/components/auth/AccountClosureGate";
import ClosureBlockers from "./ClosureBlockers";

// Asking to close the account (2026-11-27 §1): the current deletion notice,
// an optional reason and an explicit confirmation, then POST. A 409 shows
// every blocker and never looks like a sent request; an auto-renewing
// subscription can have its renewal turned off here, separately and only
// after its own confirmation. On success the server has revoked the
// session: it is wiped here and the confirmation screen takes over.
export default function AccountClosureDialog({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement {
  const t = useTranslations("accountClosure");
  const { endRevokedSession } = useAuth();
  const [reason, setReason] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const [blocked, setBlocked] = useState<ClosureBlocker[] | null>(null);
  const [renewBusy, setRenewBusy] = useState(false);
  const [renewOff, setRenewOff] = useState(false);
  const reasonId = useId();

  const close = () => {
    if (busy) return;
    setBlocked(null);
    setErr(false);
    setAgree(false);
    setRenewOff(false);
    onClose();
  };

  async function submit() {
    if (busy || !agree) return;
    setBusy(true);
    setErr(false);
    try {
      const r = await requestAccountClosure(reason);
      if (!r.ok) {
        setBlocked(r.blockers);
        return;
      }
      showClosureNotice({ kind: "requested", scheduledFor: r.request.scheduledFor });
      endRevokedSession();
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  }

  async function stopRenewal() {
    if (renewBusy) return;
    const ok = await confirmDialog({ title: t("blocked.renewConfirmTitle"), text: t("blocked.renewConfirmText"), confirmLabel: t("blocked.renewConfirm"), cancelLabel: t("blocked.renewKeep"), tone: "danger" });
    if (!ok) return;
    setRenewBusy(true);
    try {
      await disableClosureAutoRenew();
      setRenewOff(true);
      notify.success(t("blocked.renewDone"), { id: "closure-renew" });
    } catch (e) {
      notify.error(t("blocked.renewError"), { id: "closure-renew", error: e });
    } finally {
      setRenewBusy(false);
    }
  }

  const renewable = !renewOff && !!blocked?.some((b) => b.kind === "active_subscription" && b.autoRenew === true);
  const hasSub = !!blocked?.some((b) => b.kind === "active_subscription");

  return (
    <Modal
      open={open}
      onClose={close}
      title={blocked ? t("blocked.title") : t("dialog.title")}
      busy={busy}
      dirty={!blocked && (!!reason.trim() || agree)}
      aiId="profile.account-closure"
      footer={
        blocked ? (
          <div className="aclose__mfoot">
            <button type="button" className="btn btn--line btn--sm" onClick={close}>
              {t("blocked.close")}
            </button>
            <button type="button" className="btn btn--soft btn--sm" onClick={() => void submit()} disabled={busy}>
              {busy ? t("dialog.sending") : t("blocked.recheck")}
            </button>
          </div>
        ) : (
          <div className="aclose__mfoot">
            <button type="button" className="btn btn--line btn--sm" onClick={close} disabled={busy}>
              {t("dialog.cancel")}
            </button>
            <button type="button" className="btn btn--danger btn--sm" onClick={() => void submit()} disabled={busy || !agree} data-ai-id="profile.account-closure.submit">
              {busy ? t("dialog.sending") : t("dialog.submit")}
            </button>
          </div>
        )
      }
    >
      {blocked ? (
        <div className="aclose__dlg" data-ai-id="profile.account-closure.blocked">
          <p className="aclose__p">{t("blocked.lead")}</p>
          <ClosureBlockers blockers={blocked} renewOff={renewOff} />
          {hasSub ? <p className="aclose__p aclose__p--muted">{t("blocked.subNote")}</p> : null}
          {renewable ? (
            <button type="button" className="btn btn--line btn--sm aclose__renew" onClick={() => void stopRenewal()} disabled={renewBusy} data-ai-id="profile.account-closure.renew-off">
              {renewBusy ? t("dialog.sending") : t("blocked.renewOff")}
            </button>
          ) : null}
          <p className="aclose__p aclose__p--muted">{t("blocked.noRefund")}</p>
        </div>
      ) : (
        <div className="aclose__dlg">
          <p className="aclose__p">{t("dialog.lead")}</p>
          <div className="aclose__notice" data-ai-id="profile.account-closure.notice">
            <b>{t("notice.title")}</b>
            <ul>
              <li>{t("notice.wait")}</li>
              <li>{t("notice.restricted")}</li>
              <li>{t("notice.blockers")}</li>
              <li>{t("notice.noRefund")}</li>
              <li>{t("notice.final")}</li>
            </ul>
            <p>
              {t.rich("notice.docs", {
                privacy: (c) => (
                  <Link href="/legal/privacy" target="_blank" rel="noopener noreferrer">
                    {c}
                  </Link>
                ),
                deletion: (c) => (
                  <Link href="/legal/account-deletion" target="_blank" rel="noopener noreferrer">
                    {c}
                  </Link>
                ),
              })}
            </p>
          </div>
          <div className="aclose__field">
            <label htmlFor={reasonId}>{t("dialog.reason")}</label>
            <textarea id={reasonId} rows={3} maxLength={CLOSURE_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value.slice(0, CLOSURE_REASON_MAX))} placeholder={t("dialog.reasonPh")} />
            <small className="aclose__count">{t("dialog.count", { n: reason.length, max: CLOSURE_REASON_MAX })}</small>
          </div>
          <CheckBox checked={agree} onChange={setAgree} id="aclose-agree" className="aclose__agree">
            {t("dialog.agree")}
          </CheckBox>
          {err ? (
            <InlineAlert tone="error" role="alert">
              {t("dialog.error")}
            </InlineAlert>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
