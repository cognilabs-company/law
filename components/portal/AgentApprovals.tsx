"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { notify } from "@/lib/toast";
import { ApiError, isAborted, isStepUpRequired, logApiError } from "@/lib/http";
import { dateOnly, localDay, shortDateTime, timeOnly } from "@/lib/date";
import { fmtUzs } from "@/lib/money";
import InlineAlert from "@/components/ui/InlineAlert";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { IconCheck, IconClose, IconSparkle } from "@/components/icons";
import {
  approvalConflictOf,
  approvalFields,
  approveOutcomeOf,
  decideApproval,
  lacksMessageText,
  listPendingApprovals,
  needsCarefulConfirm,
  riskLevel,
  type Approval,
  type ApprovalField,
} from "@/lib/services/agentApprovals";
import { onApprovalFocus } from "@/lib/agentBus";
import "./agentApprovals.css";

const POLL_MS = 60_000;

// What the lawyer's AI agent is waiting for (handoff 2026-12-06 §5.4): each
// action is shown with its summary and payload and runs only after the
// lawyer approves it here. Nothing renders while the agent is switched off,
// for roles without an agent, or when nothing is waiting. The list is read
// again on focus and every minute; an `agent.approval` push or the voice
// session opens one approval directly (?approval=<id> or focusApproval()).
//
// FINAL contract §5/§11: the exact payload is on screen before Approve works
// (open by default on the full page; on the compact dashboard the first press
// opens it), and anything high-risk or touching money or documents is
// confirmed once more. Nothing is ever approved automatically.
export default function AgentApprovals({ compact = false, role, agentOn = false }: { compact?: boolean; role: "advocate" | "lawyer"; agentOn?: boolean }) {
  const t = useTranslations("portal.agentApprovals");
  const tDraft = useTranslations("copilot.action.type");
  const tStatus = useTranslations("agent.status");
  const tStep = useTranslations("common.stepUp");
  const locale = useLocale();
  const { session } = useAuth();
  const me = session?.id ?? "";
  const [rows, setRows] = useState<Approval[]>([]);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [nonce, setNonce] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [focus, setFocus] = useState("");
  const [look, setLook] = useState("");
  // The approval asked for that the last answer of the server did not have.
  const [gone, setGone] = useState("");
  const [failed, setFailed] = useState(false);
  const focusRef = useRef("");
  const scrolled = useRef("");
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // ?approval=<id> from a notification, or the voice session asking.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("approval") ?? "";
    focusRef.current = fromUrl;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fromUrl) setFocus(fromUrl);
    return onApprovalFocus((id) => {
      focusRef.current = id;
      setFocus(id);
      setGone("");
      scrolled.current = "";
      reload();
    });
  }, [reload]);

  useEffect(() => {
    if (!focus || scrolled.current === focus || !rows.some((r) => r.id === focus)) return;
    scrolled.current = focus;
    setOpen((m) => ({ ...m, [focus]: true }));
    requestAnimationFrame(() => document.getElementById(`agap-${focus}`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, [focus, rows]);

  useEffect(() => {
    if (!me) return;
    const ac = new AbortController();
    listPendingApprovals(ac.signal).then(
      (r) => {
        setRows(r);
        setNow(Date.now());
        setFailed(false);
        const want = focusRef.current;
        if (want && !r.some((x) => x.id === want)) {
          setGone(want);
          focusRef.current = "";
        }
      },
      (e) => {
        if (isAborted(e)) return;
        logApiError("agent approvals", e);
        setFailed(true);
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

  const isOpen = (a: Approval) => open[a.id] ?? (!compact || a.id === focus);

  async function decide(a: Approval, decision: "approve" | "reject") {
    if (busy) return;
    // The exact payload is seen before anything is approved.
    if (decision === "approve" && approvalFields(a).length && !isOpen(a)) {
      setOpen((m) => ({ ...m, [a.id]: true }));
      setLook(a.id);
      return;
    }
    // Something that reaches the client, moves money or touches documents
    // is confirmed once more.
    if (decision === "approve" && needsCarefulConfirm(a)) {
      const external = a.risk === "external" || /client|message|send/.test(a.actionType);
      const ok = await confirmDialog({
        title: external ? t("confirmTitle") : t("confirmCarefulTitle"),
        text: external ? t("confirmText") : t("confirmCarefulText"),
        confirmLabel: external ? t("confirmOk") : t("confirmCarefulOk"),
        cancelLabel: t("cancel"),
      });
      if (!ok) return;
    }
    setLook("");
    if (focusRef.current === a.id) focusRef.current = "";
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
      // The lawyer closed the security-code dialog: nothing went wrong.
      if (isStepUpRequired(e)) return void notify.warning(tStep("cancelled"), { id: nid });
      const c = approvalConflictOf(e);
      if (c) {
        notify.warning(t(`conflict.${c}`), { id: nid });
        reload();
      } else {
        notify.error(t("error"), { id: nid, error: e });
        // An expired sign-in is never replayed for a decision (lib/http.ts).
        // Reading the list renews it, so the next press can go through.
        if (e instanceof ApiError && e.status === 401) reload();
      }
    } finally {
      setBusy("");
    }
  }

  // A failed first read is said where the lawyer came for the approvals (the
  // AI page with the agent on, or a notification's link), not elsewhere.
  const notice =
    !compact && failed && !rows.length && (agentOn || focus) ? (
      <InlineAlert tone="error" className="agap-note" action={{ label: t("retry"), onClick: reload, aiId: "agent.approvals.retry" }} aiId="agent.approvals.error">
        {t("loadFailed")}
      </InlineAlert>
    ) : !compact && gone ? (
      <InlineAlert tone="info" className="agap-note agap-note--gone" onDismiss={() => setGone("")} dismissLabel={t("close")} aiId="agent.approvals.gone">
        {t("gone")}
      </InlineAlert>
    ) : null;
  if (!rows.length) return notice;
  const shown = compact ? rows.slice(0, 3) : rows;
  const typeLabel = (a: Approval) => {
    const k = a.actionType.replace(/\./g, "_");
    return t.has(`type.${k}`) ? t(`type.${k}`) : t("type.other");
  };
  const fieldLabel = (k: string) => (t.has(`field.${k}`) ? t(`field.${k}`) : t("field.other"));
  // The time alone is enough today; another day is named.
  const until = (iso: string) => (localDay(iso) === localDay(now) ? timeOnly(iso, locale) : shortDateTime(iso, locale));
  const fieldValue = (f: ApprovalField) => {
    if (f.kind === "money") return `${fmtUzs(Number(f.value))} ${t("sum")}`;
    if (f.kind === "date") return f.value.length > 10 ? shortDateTime(f.value, locale) : dateOnly(f.value, locale);
    if (f.kind === "bool") return t(f.value === "true" ? "yes" : "no");
    if (f.kind === "order")
      return (
        <Link className="agap__link" href={`/portal/${role}/marketplace-orders/${encodeURIComponent(f.value)}`}>
          {t("openOrder")}
        </Link>
      );
    if (f.key === "action_type" && tDraft.has(f.value)) return tDraft(f.value);
    if (f.key === "status" && tStatus.has(f.value)) return tStatus(f.value);
    if (f.key === "priority" && t.has(`priority.${f.value}`)) return t(`priority.${f.value}`);
    if (f.key === "language" && t.has(`language.${f.value}`)) return t(`language.${f.value}`);
    return f.value;
  };
  return (
    <>
    {notice}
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
          const shown = isOpen(a);
          const risk = riskLevel(a);
          return (
            <li key={a.id} id={`agap-${a.id}`} className={`agap__row${a.id === focus ? " is-focus" : ""}`} data-risk={risk} data-ai-id={`agent.approval.${a.id}`}>
              <div className="agap__tags">
                <span className={`agap__risk agap__risk--${risk}`}>{t(`risk.${a.risk === "external" || a.risk === "draft" ? a.risk : risk}`)}</span>
                <span className="agap__type">{typeLabel(a)}</span>
                {a.expiresAt ? <span className={`agap__exp${expired ? " is-late" : ""}`}>{expired ? t("expired") : t("until", { time: until(a.expiresAt) })}</span> : null}
              </div>
              <p className="agap__sum">{a.summary || typeLabel(a)}</p>
              {fields.length ? (
                <>
                  <button type="button" className="agap__more" aria-expanded={shown} aria-controls={`agap-f-${a.id}`} onClick={() => setOpen((m) => ({ ...m, [a.id]: !shown }))}>
                    {shown ? t("hide") : t("details")}
                  </button>
                  {shown ? (
                    <dl className="agap__fields" id={`agap-f-${a.id}`}>
                      {fields.map((f) => (
                        <div key={f.key}>
                          <dt>{fieldLabel(f.key)}</dt>
                          <dd>{fieldValue(f)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                  {look === a.id ? (
                    <p className="agap__look" role="status">
                      {t("lookFirst")}
                    </p>
                  ) : null}
                </>
              ) : null}
              {lacksMessageText(a) ? <p className="agap__look">{t("noText")}</p> : null}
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
    </>
  );
}
