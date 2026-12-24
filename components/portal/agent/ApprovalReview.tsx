"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { errorCode } from "@/lib/http";
import { shortDateTime } from "@/lib/date";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorState, Skeleton } from "@/components/portal/DataState";
import { decideAgentApproval, getAgentApproval, getClientDraft, type AgentApproval } from "@/lib/services/agentControls";
import { approvalAction, approvalDraftId, approvalPreview, draftMatchesApproval } from "@/lib/agentControls/rules";
import { useAgentText } from "./shared";

// A client message approval names only the draft: its text is read here.
type Draft = { state: "none" | "failed" | "changed" | "ok"; text: string };

// One pending approval of a run, opened from the item that waits for it.
// The decision carries the exact payload hash the lawyer saw; a client
// message stays a draft until it is approved here, and it cannot be
// approved while its text is not on the screen.
export default function ApprovalReview({ id, onDecided }: { id: string; onDecided: () => void }) {
  const { t, code, failure, tool, status: statusText } = useAgentText();
  const locale = useLocale();
  const [approval, setApproval] = useState<AgentApproval>();
  const [draft, setDraft] = useState<Draft>({ state: "none", text: "" });
  const [loadFailed, setLoadFailed] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const read = useCallback(async (): Promise<{ approval: AgentApproval; draft: Draft }> => {
    const a = await getAgentApproval(id);
    const draftId = approvalDraftId(a.payload);
    if (!draftId || approvalPreview(a.payload)) return { approval: a, draft: { state: "none", text: "" } };
    try {
      const d = await getClientDraft(draftId);
      return { approval: a, draft: { state: d.text && draftMatchesApproval(a.payload, d.contentHash) ? "ok" : "changed", text: d.text } };
    } catch {
      return { approval: a, draft: { state: "failed", text: "" } };
    }
  }, [id]);

  const load = useCallback(async () => {
    try {
      const got = await read();
      setApproval(got.approval);
      setDraft(got.draft);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [read]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the approval when it opens
    void load();
  }, [load]);

  async function decide(decision: "approve" | "reject") {
    if (!approval || busy) return;
    const ok = await confirmDialog(
      decision === "approve"
        ? { title: t("ap.approveTitle"), text: t("ap.approveText"), confirmLabel: t("ap.approve"), cancelLabel: t("back") }
        : { tone: "danger", title: t("ap.rejectTitle"), text: t("ap.rejectText"), confirmLabel: t("ap.reject"), cancelLabel: t("back") },
    );
    if (!ok) return;
    setBusy(true);
    setProblem("");
    try {
      const after = await decideAgentApproval(approval.id, decision, approval.payloadHash);
      setApproval(after);
      if (decision === "approve" && (after.executionState === "failed" || after.resultError)) {
        setProblem(t("ap.notDone"));
        return;
      }
      notify.success(decision === "approve" ? t("ap.done") : t("ap.rejected"), { id: `agent-approval-${id}` });
      onDecided();
    } catch (e) {
      const c = errorCode(e);
      if (c === "approval_expired") setProblem(t("ap.expired"));
      else if (c === "payload_hash_mismatch" || c === "approval_integrity_failed" || c === "payload_changed") setProblem(t("ap.changed"));
      else setProblem(c === "approval_already_decided" ? code(c) : failure(e));
      // The approval may have moved on; show its current state.
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!approval) return <div className="agc-approval" role="group" aria-label={t("ap.title")}>{loadFailed ? <ErrorState compact title={t("ap.failed")} onRetry={load} /> : <Skeleton rows={2} height={40} label={t("loading")} />}</div>;

  const action = tool(approvalAction(approval.actionType));
  const preview = approvalPreview(approval.payload) || draft.text;
  const pending = approval.status === "pending";
  const unseen = draft.state === "failed" || draft.state === "changed";
  return (
    <div className="agc-approval" role="group" aria-label={t("ap.title")}>
      {problem ? <p className="agc-alert" role="alert">{problem}</p> : null}
      <b className="agc-approval__t">{approval.summary || t("ap.title")}</b>
      <div className="agc-meta">
        {approval.actionType && action !== approval.summary ? <span>{t("ap.action", { name: action })}</span> : null}
        {approval.status && !pending ? <span>{t("ap.state", { state: statusText(approval.status) })}</span> : null}
        {pending && approval.expiresAt ? <span>{t("ap.until", { date: shortDateTime(approval.expiresAt, locale) })}</span> : null}
      </div>
      {preview ? (
        <div className="agc-approval__p">
          <small>{t("ap.preview")}</small>
          <p tabIndex={0}>{preview}</p>
        </div>
      ) : null}
      {pending ? (
        <>
          {draft.state === "failed" ? <ErrorState compact title={t("ap.draftFailed")} onRetry={load} /> : null}
          {draft.state === "changed" ? <p className="agc-alert" role="alert">{t("ap.draftChanged")}</p> : null}
          {!unseen ? <p className="agc-note">{t("ap.note")}</p> : null}
          <div className="agc-acts">
            <button type="button" className="btn btn--pri btn--sm" disabled={busy || !approval.payloadHash || unseen} onClick={() => void decide("approve")}>{t("ap.approve")}</button>
            <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void decide("reject")}>{t("ap.reject")}</button>
          </div>
        </>
      ) : null}
    </div>
  );
}
