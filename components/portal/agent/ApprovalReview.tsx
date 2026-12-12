"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { errorCode } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { decideAgentApproval, getAgentApproval, type AgentApproval } from "@/lib/services/agentControls";
import { approvalPreview } from "@/lib/agentControls/rules";
import { useAgentText } from "./shared";

// One pending approval of a workflow's run, opened from the item that waits
// for it. The decision carries the exact payload hash the lawyer saw; a
// client message stays a draft until it is approved here.
export default function ApprovalReview({ id, onDecided }: { id: string; onDecided: () => void }) {
  const { t, code, failure, status: statusText } = useAgentText();
  const locale = useLocale();
  const [approval, setApproval] = useState<AgentApproval>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getAgentApproval(id)
      .then((a) => live && setApproval(a))
      .catch(() => live && setProblem(t("ap.failed")));
    return () => {
      live = false;
    };
  }, [id, t]);

  async function decide(decision: "approve" | "reject") {
    if (!approval || busy) return;
    if (decision === "approve") {
      const ok = await confirmDialog({ title: t("ap.approveTitle"), text: t("ap.approveText"), confirmLabel: t("ap.approve"), cancelLabel: t("back") });
      if (!ok) return;
    }
    setBusy(true);
    setProblem("");
    try {
      setApproval(await decideAgentApproval(approval.id, decision, approval.payloadHash));
      onDecided();
    } catch (e) {
      const c = errorCode(e);
      if (c === "approval_expired") setProblem(t("ap.expired"));
      else if (c === "payload_hash_mismatch" || c === "approval_integrity_failed") setProblem(t("ap.changed"));
      else setProblem(c === "approval_already_decided" ? code(c) : failure(e));
      // The approval may have moved on; show its current state.
      getAgentApproval(approval.id).then(setApproval).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const action = approval ? (t.has(`tools.${approval.actionType}`) ? t(`tools.${approval.actionType}`) : "") : "";
  const preview = approval ? approvalPreview(approval.payload) : "";
  return (
    <div className="agc-approval" role="group" aria-label={t("ap.title")}>
      {problem ? <p className="agc-alert" role="alert">{problem}</p> : null}
      {approval ? (
        <>
          <b className="agc-approval__t">{approval.summary || t("ap.title")}</b>
          <div className="agc-meta">
            {action && action !== approval.summary ? <span>{t("ap.action", { name: action })}</span> : null}
            {approval.status && approval.status !== "pending" ? <span>{t("ap.state", { state: statusText(approval.status) })}</span> : null}
            {approval.status === "pending" && approval.expiresAt ? <span>{t("ap.until", { date: shortDateTime(approval.expiresAt, locale) })}</span> : null}
          </div>
          {preview ? (
            <div className="agc-approval__p">
              <small>{t("ap.preview")}</small>
              <p>{preview}</p>
            </div>
          ) : null}
          {approval.status === "pending" ? (
            <>
              <p className="agc-note">{t("ap.note")}</p>
              <div className="agc-acts">
                <button type="button" className="btn btn--pri btn--sm" disabled={busy || !approval.payloadHash} onClick={() => void decide("approve")}>{t("ap.approve")}</button>
                <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void decide("reject")}>{t("ap.reject")}</button>
              </div>
            </>
          ) : null}
        </>
      ) : !problem ? (
        <p className="agc-hint" role="status">{t("loading")}</p>
      ) : null}
    </div>
  );
}
