"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { updateCase, type BackendCase } from "@/lib/services/backend";
import { notify } from "@/lib/toast";
import { isForbidden } from "@/lib/http";
import { humanizeSlug } from "@/lib/lawyers";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import { IconUser } from "@/components/icons";
import OrderStatusPanel from "@/components/portal/OrderStatusPanel";
import CaseAiTools from "@/components/portal/CaseAiTools";
import IntakeLauncher from "@/components/lawyerAi/IntakeLauncher";
import CopilotLauncher from "@/components/copilot/CopilotLauncher";
import { useCopilotAvailable } from "@/components/copilot/store";

import { humanText } from "@/lib/humanText";
const STATUSES = ["new", "active", "investigation", "court", "appeal", "completed", "archived"];

export default function CaseManageModal({
  target,
  onClose,
  onSaved,
}: {
  target: (BackendCase & { clientName?: string }) | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("portal.caseManage");
  const tc = useTranslations("portal.common");
  const [status, setStatus] = useState(target?.status || "active");
  const [stage, setStage] = useState(target?.stage || "");
  const [nextAction, setNextAction] = useState(target?.nextAction || "");
  const [busy, setBusy] = useState(false);
  // 403 on save: this account may not change this case — the form turns
  // into a read-only summary instead of offering the save again.
  const [denied, setDenied] = useState(false);
  const copilotCase = target ? { type: "legal_case", id: target.id, code: target.caseNumber || undefined, title: target.caseType || target.title || undefined } : null;
  const copilotOn = useCopilotAvailable(copilotCase ?? false);

  // Reset the form when a different case is opened (during render, not in an effect).
  const [prevTarget, setPrevTarget] = useState(target);
  if (target !== prevTarget) {
    setPrevTarget(target);
    setDenied(false);
    if (target) {
      setStatus(target.status || "active");
      setStage(target.stage || "");
      setNextAction(target.nextAction || "");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target || busy || denied) return;
    setBusy(true);
    const nid = `case-save-${target.id}`;
    try {
      await updateCase(target.id, {
        status,
        stage: stage.trim() || undefined,
        next_action: nextAction.trim() || undefined,
      });
      notify.success(t("saved"), { id: nid, body: target.caseType || target.title || undefined });
      onSaved();
      onClose();
    } catch (err) {
      if (isForbidden(err)) setDenied(true);
      notify.error(t("saveFailed"), { id: nid, error: err });
    } finally {
      setBusy(false);
    }
  }

  const statusOpts = STATUSES.map((s) => ({ value: s, label: tc.has(`status.${s}`) ? tc(`status.${s}`) : humanText(s, "status") }));

  return (
    <Modal open={!!target} onClose={onClose} title={t("title")}>
      {target ? (
        <form className="cform" style={{ maxWidth: "none" }} onSubmit={submit}>
          <div className="cmcase__head">
            {target.clientName ? <span className="pcase__client"><IconUser />{target.clientName}</span> : null}
            <b>{target.caseType || target.title || "—"}</b>
            {target.description ? <p className="advmuted">{target.description}</p> : null}
            {copilotOn ? (
              <div style={{ marginTop: 8 }}>
                <CopilotLauncher
                  surface="lawyer_case_detail"
                  entity={copilotCase}
                  title={[target.caseNumber, target.caseType || target.title].filter(Boolean).join(" · ") || undefined}
                  context={{ status: target.status || undefined }}
                />
              </div>
            ) : null}
          </div>
          {denied ? (
            <dl style={{ display: "grid", gap: 10, margin: 0 }}>
              <div>
                <dt className="advmuted">{t("status")}</dt>
                <dd style={{ margin: 0, fontWeight: 600 }}>{statusOpts.find((o) => o.value === (target.status || "active"))?.label ?? humanizeSlug(target.status)}</dd>
              </div>
              {target.stage ? (
                <div>
                  <dt className="advmuted">{t("stage")}</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>{target.stage}</dd>
                </div>
              ) : null}
              {target.nextAction ? (
                <div>
                  <dt className="advmuted">{t("nextAction")}</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>{target.nextAction}</dd>
                </div>
              ) : null}
            </dl>
          ) : (
            <>
              <div data-ai-target="case:status">
                <label>{t("status")}</label>
                <Select value={status} onChange={setStatus} options={statusOpts} ariaLabel={t("status")} />
              </div>
              <div>
                <label>{t("stage")}</label>
                <input value={stage} onChange={(e) => setStage(e.target.value)} placeholder={t("stagePh")} />
              </div>
              <div>
                <label>{t("nextAction")}</label>
                <input value={nextAction} onChange={(e) => setNextAction(e.target.value)} placeholder={t("nextActionPh")} />
              </div>
              <button className="btn btn--pri btn--full" type="submit" disabled={busy}>
                {busy ? t("saving") : t("save")}
              </button>
            </>
          )}
          {target.orderId ? <OrderStatusPanel orderId={target.orderId} side="seller" onChanged={onSaved} /> : null}
          <CaseAiTools caseId={target.id} />
          <IntakeLauncher context={{ case_id: target.id }} title={target.clientName || target.caseType || target.title || undefined} />
        </form>
      ) : null}
    </Modal>
  );
}
