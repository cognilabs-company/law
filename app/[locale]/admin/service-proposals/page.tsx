"use client";

import "@/components/admin/adminQueue.css";
import "@/components/services/proposals/proposals.css";
import { useEffect, useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import { useReload } from "@/components/admin/AdminBits";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import FieldError from "@/components/ui/FieldError";
import ProposalView, { StatusBadge } from "@/components/services/proposals/ProposalView";
import { PrivilegePicker, PrivilegeRevoke, initialChoice, privilegeText, reviewerDecidesPrivilege } from "@/components/services/proposals/Privilege";
import { IconAlert, IconCheck, IconClose, IconEdit, IconEye, IconLightbulb, IconSearch } from "@/components/icons";
import { useResourceOne } from "@/lib/useResource";
import { dateTimeFull } from "@/lib/date";
import { errDetail, errorCode, isForbidden } from "@/lib/http";
import { notify } from "@/lib/toast";
import { useAiSelection } from "@/lib/ai/registry";
import { REVIEW_NOTE_MIN, getAdminProposal, listAdminProposals, reviewProposal, type PrivilegeChoice, type Proposal, type ReviewDecision } from "@/lib/services/serviceProposals";

const SEGS = ["submitted", "changes_requested", "approved", "rejected", "all"] as const;
type Seg = (typeof SEGS)[number];
const KINDS = ["", "new_service", "improvement"] as const;

function Decide({ p, onDone }: { p: Proposal; onDone: (reload: boolean) => void }) {
  const t = useTranslations("serviceProposals.review");
  const tp = useTranslations("proposalPrivilege");
  const uid = useId();
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [priv, setPriv] = useState<PrivilegeChoice>(() => initialChoice(p));
  const [privErr, setPrivErr] = useState("");
  const needsNote = decision === "reject" || decision === "request-changes";
  const short = needsNote && note.trim().length < REVIEW_NOTE_MIN;

  async function send() {
    if (!decision || busy) return;
    if (short) return setErr(t("noteMin", { n: REVIEW_NOTE_MIN }));
    // §6: the reviewer's privilege choice goes with an improvement's approval.
    const decides = decision === "approve" && reviewerDecidesPrivilege(p);
    if (decides && priv.grant && !priv.userId) return setPrivErr(tp("pickFirst"));
    setBusy(true);
    setErr("");
    setPrivErr("");
    try {
      const done = await reviewProposal(p.id, decision, p.lockVersion, note, decides ? priv : undefined);
      const privNote = decision === "approve" ? privilegeText(done.privilege, tp) : "";
      notify.success(t(`done.${decision}`), { id: `review-${p.id}`, body: privNote || p.title || p.serviceTitle || undefined });
      onDone(true);
    } catch (e) {
      const code = errorCode(e);
      if (code === "service_proposal_version_conflict") {
        notify.warning(t("conflict"), { id: `review-${p.id}` });
        onDone(true);
        return;
      }
      setErr(isForbidden(e) ? errDetail(e) || t("forbidden") : errDetail(e) || t("failed"));
    } finally {
      setBusy(false);
    }
  }

  if (p.status === "approved" && p.privilege) return <PrivilegeRevoke privilege={p.privilege} onDone={() => onDone(true)} />;
  if (p.status !== "submitted") return null;
  return (
    <div className="spx-decide" data-ai-id="admin.serviceProposals.decide">
      {!decision ? (
        <div className="spx-decide__btns">
          <button type="button" className="btn btn--pri btn--sm" onClick={() => setDecision("approve")}>
            <IconCheck />
            {t("approve")}
          </button>
          <button type="button" className="btn btn--line btn--sm" onClick={() => setDecision("request-changes")}>
            <IconEdit />
            {t("requestChanges")}
          </button>
          <button type="button" className="btn btn--line btn--sm spx-danger" onClick={() => setDecision("reject")}>
            <IconClose />
            {t("reject")}
          </button>
        </div>
      ) : (
        <div className="spx-decide__form">
          {decision === "approve" ? <PrivilegePicker p={p} value={priv} onChange={(v) => (setPriv(v), setPrivErr(""))} error={privErr} /> : null}
          <label htmlFor={`${uid}-n`}>{needsNote ? t(`noteLabel.${decision}`) : t("noteLabel.approve")}</label>
          <textarea id={`${uid}-n`} rows={3} maxLength={2000} value={note} autoFocus placeholder={needsNote ? t("notePh") : t("notePhOptional")} onChange={(e) => (setNote(e.target.value), setErr(""))} aria-invalid={err ? true : undefined} />
          <FieldError id={`${uid}-e`} msg={err} />
          <div className="spx-decide__btns">
            <button type="button" className="btn btn--line btn--sm" onClick={() => (setDecision(null), setErr(""))} disabled={busy}>
              {t("back")}
            </button>
            <button type="button" className={`btn btn--sm ${decision === "reject" ? "spx-danger btn--line" : "btn--pri"}`} onClick={() => void send()} disabled={busy}>
              {busy ? t("sending") : t(`confirm.${decision}`)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Detail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations("serviceProposals");
  const [tick, retry] = useReload();
  const res = useResourceOne(() => getAdminProposal(id), [id, tick]);
  const p = res.data;
  return (
    <Modal open onClose={onClose} title={p?.title || p?.serviceTitle || t("detailTitle")} size="lg" aiId="admin.serviceProposals.detail" footer={p ? <Decide p={p} onDone={(r) => (r ? (onChanged(), onClose()) : undefined)} /> : undefined}>
      {res.status === "loading" ? <Skeleton rows={4} /> : !p ? <ErrorState title={t("detailError")} onRetry={retry} /> : <ProposalView p={p} staff />}
    </Modal>
  );
}

// Service proposals review (contract 2026-12-03 §3.2, services.proposals.review):
// the waiting queue first, counts per status on top, the proposal with the
// proposer's verified experience and — for an improvement — the field diff.
export default function AdminServiceProposals() {
  const t = useTranslations("serviceProposals");
  const locale = useLocale();
  const [key, reload] = useReload();
  const [seg, setSeg] = useState<Seg>("submitted");
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<string | null>(null);
  useAiSelection("admin_service_proposals_status", seg);
  useEffect(() => {
    const h = setTimeout(() => setQuery(q), 300);
    return () => clearTimeout(h);
  }, [q]);
  const tc = useTranslations("portal.common");
  const [res, setRes] = useState<{ key: string; items: Proposal[]; counts: Record<string, number>; hasMore: boolean } | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [failed, setFailed] = useState<{ key: string; error: unknown } | null>(null);
  const want = `${seg}|${kind}|${query}|${key}`;
  useEffect(() => {
    let alive = true;
    listAdminProposals({ status: seg, kind, q: query })
      .then((p) => alive && setRes({ key: want, items: p.items, counts: p.statusCounts, hasMore: p.hasMore }))
      .catch((error: unknown) => alive && setFailed({ key: want, error }));
    return () => {
      alive = false;
    };
  }, [seg, kind, query, want]);
  const cur = res?.key === want ? res : null;
  const err = failed?.key === want ? failed : null;
  const counts = cur?.counts ?? res?.counts ?? {};
  const n = (s: string) => (s === "all" ? Object.values(counts).reduce((a, b) => a + b, 0) : counts[s] ?? 0);
  const rows = cur?.items ?? [];
  const known = Object.keys(counts).length > 0;
  async function more() {
    if (!cur || moreBusy) return;
    setMoreBusy(true);
    try {
      const p = await listAdminProposals({ status: seg, kind, q: query, offset: cur.items.length });
      const seen = new Set(cur.items.map((x) => x.id));
      setRes({ ...cur, items: [...cur.items, ...p.items.filter((x) => !seen.has(x.id))], hasMore: p.hasMore });
    } catch (e) {
      notify.error(t("review.moreFailed"), { id: "service-proposals-more", error: e });
    } finally {
      setMoreBusy(false);
    }
  }

  return (
    <>
      <div className="adm-kpis" data-ai-id="admin.serviceProposals.stats" data-ai-type="section" data-ai-label={t("review.title")}>
        <div className="adm-kpi adm-kpi--pri">
          <span>{t("status.submitted")}</span>
          <b className="sx-num">{known ? n("submitted") : "…"}</b>
        </div>
        <div className="adm-kpi adm-kpi--warn">
          <span>{t("status.changes_requested")}</span>
          <b className="sx-num">{known ? n("changes_requested") : "…"}</b>
        </div>
        <div className="adm-kpi">
          <span>{t("status.approved")}</span>
          <b className="sx-num">{known ? n("approved") : "…"}</b>
        </div>
        <div className="adm-kpi">
          <span>{t("status.rejected")}</span>
          <b className="sx-num">{known ? n("rejected") : "…"}</b>
        </div>
      </div>
      <div className="ppanel">
        <div className="ppanel__h">
          <b>{t("review.title")}</b>
        </div>
        <p className="advmuted spx-lead">{t("review.lead")}</p>
        <div className="aq-bar">
          <div className="aq-seg" role="tablist" aria-label={t("statusFilter")}>
            {SEGS.map((s) => (
              <button key={s} type="button" role="tab" aria-selected={seg === s} className={seg === s ? "is-on" : undefined} onClick={() => setSeg(s)}>
                {s === "all" ? t("segAll") : t(`status.${s}`)}
                <small className="sx-num">{known ? n(s) : ""}</small>
              </button>
            ))}
          </div>
          <div className="aq-seg" role="tablist" aria-label={t("review.kindFilter")}>
            {KINDS.map((k) => (
              <button key={k || "all"} type="button" role="tab" aria-selected={kind === k} className={kind === k ? "is-on" : undefined} onClick={() => setKind(k)}>
                {k ? t(`kind.${k}`) : t("review.allKinds")}
              </button>
            ))}
          </div>
          <label className="spx-search">
            <IconSearch aria-hidden="true" />
            <span className="sr-only">{t("review.search")}</span>
            <input type="search" value={q} placeholder={t("review.searchPh")} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
        {err ? (
          <ErrorState error={err.error} onRetry={reload} />
        ) : !cur ? (
          <Skeleton rows={4} />
        ) : !rows.length ? (
          <EmptyState icon={seg === "submitted" ? <IconCheck /> : <IconLightbulb />} title={seg === "submitted" ? t("review.queueEmpty") : t("review.empty")} text={seg === "submitted" ? t("review.queueEmptyText") : undefined} />
        ) : (
          <ul className="aq-list spx-rows" data-ai-target="service-proposals:list">
            {rows.map((p) => {
              const title = p.title || p.serviceTitle || t("untitled");
              return (
                <li className="aq-row spx-row" key={p.id} data-st={p.status === "submitted" ? "pending" : p.status}>
                  <span className="aq-row__av" aria-hidden="true">
                    {(p.proposer?.name || "?").trim().slice(0, 1).toUpperCase()}
                  </span>
                  <div className="aq-row__m">
                    <div className="aq-row__top">
                      <button type="button" className="aq-row__name" onClick={() => setDetail(p.id)}>
                        {title}
                      </button>
                      <span className="atag atag--muted">{t(`kind.${p.kind}`)}</span>
                      {p.baseOutdated ? (
                        <span className="spx-st spx-st--changes_requested">
                          <IconAlert aria-hidden="true" />
                          {t("review.outdated")}
                        </span>
                      ) : null}
                    </div>
                    {p.kind === "improvement" ? <p className="aq-row__c">{p.rationale || t("forService", { name: p.serviceTitle })}</p> : p.definition?.categoryTitle ? <p className="aq-row__c">{p.definition.categoryTitle}</p> : null}
                    <div className="aq-row__meta">
                      <StatusBadge status={p.status} />
                      {p.proposer ? <span>{[p.proposer.name, t.has(`executor.${p.proposer.role}`) ? t(`executor.${p.proposer.role}`) : ""].filter(Boolean).join(" · ")}</span> : null}
                      {p.submittedAt || p.createdAt ? <span>{dateTimeFull(p.submittedAt || p.createdAt, locale)}</span> : null}
                    </div>
                  </div>
                  <div className="aq-row__acts">
                    <button type="button" className="btn btn--line btn--sm" onClick={() => setDetail(p.id)}>
                      <IconEye />
                      {p.status === "submitted" ? t("review.open") : t("actions.view")}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {cur?.hasMore && rows.length ? (
          <div className="spx-more">
            <button type="button" className="btn btn--line btn--sm" onClick={() => void more()} disabled={moreBusy} data-ai-id="admin.serviceProposals.more">
              {tc("loadMore")}
            </button>
          </div>
        ) : null}
      </div>
      {detail ? <Detail id={detail} onClose={() => setDetail(null)} onChanged={reload} /> : null}
    </>
  );
}
