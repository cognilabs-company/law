"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import { isAborted, logApiError } from "@/lib/http";
import { timeOnly } from "@/lib/date";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconCheck, IconClose, IconSparkle } from "@/components/icons";
import {
  approvalConflictOf,
  approvalFields,
  approveOutcomeOf,
  decideApproval,
  listPendingApprovals,
  type Approval,
} from "@/lib/services/agentApprovals";
import "./agentApprovals.css";

const POLL_MS = 60_000;
const humanize = (k: string) => k.replace(/[._]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

// What the lawyer's AI agent is waiting for (handoff 2026-12-06 §5.4): each
// action is shown with its summary and payload and runs only after the
// lawyer approves it here. Nothing renders while the agent is switched off,
// for roles without an agent, or when nothing is waiting. There is no push
// for new approvals, so the list is read again on focus and every minute.
export default function AgentApprovals({ compact = false, role }: { compact?: boolean; role: "advocate" | "lawyer" }) {
  const t = useTranslations("portal.agentApprovals");
  const tDraft = useTranslations("copilot.action.type");
  const locale = useLocale();
  const { session } = useAuth();
  const me = session?.id ?? "";
  const [rows, setRows] = useState<Approval[]>([]);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [nonce, setNonce] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!me) return;
    const ac = new AbortController();
    listPendingApprovals(ac.signal).then(
      (r) => {
        setRows(r);
        setNow(Date.now());
      },
      (e) => {
        if (!isAborted(e)) logApiError("agent approvals", e);
      },
    );
    return () => ac.abort();
  }, [me, nonce]);

  useEffect(() => {
    if (!me) return;
    const onVis = () => {
      if (document.visibilityState === "visible") reload();
    };
    const iv = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, POLL_MS);
    window.addEventListener("focus", reload);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener("focus", reload);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [me, reload]);

  async function decide(a: Approval, decision: "approve" | "reject") {
    if (busy) return;
    // Something that reaches the client is confirmed once more.
    if (decision === "approve" && a.risk === "external") {
      const ok = await confirmDialog({ title: t("confirmTitle"), text: t("confirmText"), confirmLabel: t("confirmOk"), cancelLabel: t("cancel") });
      if (!ok) return;
    }
    setBusy(a.id);
    const nid = `agent-approval-${a.id}`;
    try {
      const r = await decideApproval(a, decision);
      setRows((cur) => cur.filter((x) => x.id !== a.id));
      if (decision === "reject") notify.info(t("rejected"), { id: nid });
      else {
        const out = approveOutcomeOf(r);
        if (out === "executed") notify.success(t("executed"), { id: nid, body: a.summary || undefined });
        else if (out === "failed") notify.error(t("failed"), { id: nid, body: t("failedBody") });
        else notify.info(t("approved"), { id: nid });
      }
      reload();
    } catch (e) {
      const c = approvalConflictOf(e);
      if (c) {
        notify.warning(t(`conflict.${c}`), { id: nid });
        reload();
      } else notify.error(t("error"), { id: nid, error: e });
    } finally {
      setBusy("");
    }
  }

  if (!rows.length) return null;
  const shown = compact ? rows.slice(0, 3) : rows;
  const typeLabel = (a: Approval) => {
    const k = a.actionType.replace(/\./g, "_");
    return t.has(`type.${k}`) ? t(`type.${k}`) : humanize(a.actionType.replace(/^agent\./, ""));
  };
  const fieldLabel = (k: string) => (t.has(`field.${k}`) ? t(`field.${k}`) : humanize(k));
  return (
    <section className={`agap${compact ? " agap--compact" : ""}`} aria-labelledby="agap-h" data-ai-id="agent.approvals" data-ai-type="list">
      <div className="agap__h">
        <span className="agap__ic" aria-hidden="true">
          <IconSparkle />
        </span>
        <div className="agap__ht">
          <b id="agap-h">{t("title", { n: rows.length })}</b>
          <span>{t("lead")}</span>
        </div>
      </div>
      <ul className="agap__list">
        {shown.map((a) => {
          const expired = !!a.expiresAt && Date.parse(a.expiresAt) <= now;
          const fields = approvalFields(a);
          const isOpen = !!open[a.id];
          const risk = a.risk === "external" || a.risk === "draft" ? a.risk : "other";
          return (
            <li key={a.id} className="agap__row" data-risk={risk} data-ai-id={`agent.approval.${a.id}`}>
              <div className="agap__tags">
                <span className={`agap__risk agap__risk--${risk}`}>{t(`risk.${risk}`)}</span>
                <span className="agap__type">{typeLabel(a)}</span>
                {a.expiresAt ? <span className={`agap__exp${expired ? " is-late" : ""}`}>{expired ? t("expired") : t("until", { time: timeOnly(a.expiresAt, locale) })}</span> : null}
              </div>
              <p className="agap__sum">{a.summary || typeLabel(a)}</p>
              {fields.length ? (
                <>
                  <button type="button" className="agap__more" aria-expanded={isOpen} aria-controls={`agap-f-${a.id}`} onClick={() => setOpen((m) => ({ ...m, [a.id]: !isOpen }))}>
                    {isOpen ? t("hide") : t("details")}
                  </button>
                  {isOpen ? (
                    <dl className="agap__fields" id={`agap-f-${a.id}`}>
                      {fields.map((f) => (
                        <div key={f.key}>
                          <dt>{fieldLabel(f.key)}</dt>
                          <dd>{f.key === "action_type" && tDraft.has(f.value) ? tDraft(f.value) : f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </>
              ) : null}
              <div className="agap__acts">
                <button type="button" className="btn btn--line btn--sm" onClick={() => void decide(a, "reject")} disabled={!!busy} data-ai-id={`agent.approval.${a.id}.reject`}>
                  <IconClose />
                  {t("reject")}
                </button>
                <button
                  type="button"
                  className="btn btn--pri btn--sm"
                  onClick={() => void decide(a, "approve")}
                  disabled={!!busy || expired}
                  aria-busy={busy === a.id || undefined}
                  data-ai-id={`agent.approval.${a.id}.approve`}
                >
                  <IconCheck />
                  {busy === a.id ? t("saving") : t("approve")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {compact && rows.length > shown.length ? (
        <Link className="agap__all" href={`/portal/${role}/assistant`}>
          {t("all", { n: rows.length })}
        </Link>
      ) : null}
    </section>
  );
}
