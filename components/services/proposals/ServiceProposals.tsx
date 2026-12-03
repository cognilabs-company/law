"use client";

import "@/components/admin/adminQueue.css";
import "./proposals.css";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Modal from "@/components/admin/Modal";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import { IconAlert, IconAward, IconEdit, IconEye, IconLightbulb, IconPlus, IconRefresh, IconSend, IconShieldCheck, IconClose } from "@/components/icons";
import { useResource, useResourceOne } from "@/lib/useResource";
import { dateTimeFull } from "@/lib/date";
import { errorCode, isForbidden } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  EDITABLE_STATUSES,
  OPEN_STATUSES,
  PROPOSAL_STATUSES,
  getAuthorProgress,
  getMyProposal,
  getProposalEligibility,
  listMyProposals,
  proposalAction,
  type Eligibility,
  type Proposal,
  type ProposalAction,
  type ProposalKind,
} from "@/lib/services/serviceProposals";
import ProposalEditor, { proposalErrorText } from "./ProposalEditor";
import ProposalView, { StatusBadge } from "./ProposalView";
import { AuthorShare } from "./Privilege";

type T = ReturnType<typeof useTranslations>;
const years = (n: number) => Math.round(n * 10) / 10;
type Seg = "all" | (typeof PROPOSAL_STATUSES)[number];

/** Why a seller can't propose, in plain words (§3.1 reasons). */
export function eligibilityReasons(e: Eligibility, t: T): string[] {
  const out = e.reasons.map((r) => (t.has(`elig.reason.${r}`) ? t(`elig.reason.${r}`, { legal: years(e.legalYears), adv: years(e.advokatYears) }) : t("elig.reason.other")));
  return out.length ? [...new Set(out)] : [t("elig.reason.other")];
}

function EligibilityCard({ role, elig, open, limit, onNew }: { role: "lawyer" | "advocate"; elig: Eligibility; open: number; limit: number; onNew: (k: ProposalKind) => void }) {
  const t = useTranslations("serviceProposals");
  const full = limit > 0 && open >= limit;
  return (
    <section className={`ppanel spx-elig${elig.eligible ? " is-ok" : " is-no"}`} data-ai-id="seller.proposals.eligibility" data-ai-type="section">
      <span className="spx-elig__ic" aria-hidden="true">
        {elig.eligible ? <IconLightbulb /> : <IconShieldCheck />}
      </span>
      <div className="spx-elig__m">
        <b>{elig.eligible ? t("elig.okTitle") : t("elig.noTitle")}</b>
        {elig.eligible ? (
          <p>{t("elig.okText", { legal: years(elig.legalYears), adv: years(elig.advokatYears) })}</p>
        ) : (
          <ul>
            {eligibilityReasons(elig, t).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <small>{t("elig.rule", { legal: elig.minLegalYears, adv: elig.minAdvokatYears })}</small>
      </div>
      <div className="spx-elig__acts">
        {elig.eligible ? (
          <>
            <button type="button" className="btn btn--pri btn--sm" onClick={() => onNew("new_service")} disabled={full} data-ai-id="seller.proposals.new">
              <IconPlus />
              {t("actions.newService")}
            </button>
            <button type="button" className="btn btn--line btn--sm" onClick={() => onNew("improvement")} disabled={full} data-ai-id="seller.proposals.improve">
              <IconEdit />
              {t("actions.improve")}
            </button>
          </>
        ) : (
          <Link href={`/portal/${role}/profile?tab=professional`} className="btn btn--pri btn--sm" data-ai-id="seller.proposals.verify">
            <IconShieldCheck />
            {t("elig.verify")}
          </Link>
        )}
        <span className={`spx-open${full ? " is-full" : ""}`}>{full ? t("openFull", { n: open, limit }) : t("openCount", { n: open, limit })}</span>
      </div>
    </section>
  );
}

// Seller service proposals (contract 2026-12-03 §3.1): can I propose, my
// proposals by status, create / edit / submit / withdraw / rebase, and the
// reviewer's note on a returned or rejected one.
export default function ServiceProposals({ role }: { role: "lawyer" | "advocate" }) {
  const t = useTranslations("serviceProposals");
  const locale = useLocale();
  const [key, setKey] = useState(0);
  const reload = () => setKey((k) => k + 1);
  const elig = useResourceOne(() => getProposalEligibility("new_service"), [key]);
  const authors = useResourceOne(() => getAuthorProgress(), [key]);
  const [page, setPage] = useState<{ key: number; open: number; limit: number } | null>(null);
  const list = useResource(
    () =>
      listMyProposals({ limit: 100 }).then((p) => {
        setPage({ key, open: p.openCount, limit: p.openLimit });
        return p.items;
      }),
    [key],
  );
  const [seg, setSeg] = useState<Seg>("all");
  const [editor, setEditor] = useState<{ kind: ProposalKind; existing: Proposal | null } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState("");

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of list.data) c[p.status] = (c[p.status] ?? 0) + 1;
    return c;
  }, [list.data]);
  const segs: Seg[] = ["all", ...PROPOSAL_STATUSES.filter((s) => counts[s])];
  const rows = seg === "all" ? list.data : list.data.filter((p) => p.status === seg);
  const open = page?.open ?? list.data.filter((p) => OPEN_STATUSES.includes(p.status)).length;
  const loading = list.status === "loading";

  // 403 service_proposal_seller_required: not an external seller account.
  const denied = list.status === "error" && isForbidden(list.error);

  async function openEditor(p: Proposal) {
    setBusy(p.id);
    try {
      const full = await getMyProposal(p.id).catch(() => p);
      setEditor({ kind: full.kind, existing: full });
    } finally {
      setBusy("");
    }
  }

  async function act(p: Proposal, action: ProposalAction) {
    if (action !== "rebase") {
      const ok = await confirmDialog({
        title: t(`confirm.${action}Title`),
        text: t(`confirm.${action}Text`, { title: p.title || p.serviceTitle }),
        confirmLabel: t(`actions.${action}`),
        tone: action === "withdraw" ? "danger" : "primary",
      });
      if (!ok) return;
    }
    setBusy(p.id);
    try {
      await proposalAction(p.id, action, p.lockVersion);
      notify.success(t(`notify.${action}`), { id: `proposal-${p.id}`, body: p.title || undefined });
      reload();
    } catch (e) {
      const code = errorCode(e);
      notify.error(proposalErrorText(e, t, t("notify.actionFailed")), {
        id: `proposal-${p.id}`,
        action: code === "proposal_base_outdated" ? { label: t("actions.rebase"), onClick: () => void act(p, "rebase") } : undefined,
      });
      if (code === "service_proposal_version_conflict") reload();
    } finally {
      setBusy("");
    }
  }

  if (denied) {
    return (
      <div className="spx">
        <EmptyState icon={<IconShieldCheck />} title={t("errors.service_proposal_seller_required")} />
      </div>
    );
  }

  return (
    <div className="spx" data-ai-target="seller:proposals">
      {elig.status === "loading" ? (
        <div className="ppanel">
          <Skeleton rows={2} />
        </div>
      ) : elig.data ? (
        <EligibilityCard role={role} elig={elig.data} open={open} limit={page?.limit ?? 10} onNew={(k) => setEditor({ kind: k, existing: null })} />
      ) : null}

      {authors.data?.length ? <AuthorShare items={authors.data} /> : null}

      <section className="ppanel spx-mine" data-ai-id="seller.proposals.list" data-ai-type="section">
        <div className="ppanel__h">
          <b className="ppanel__t">
            <span className="pico">
              <IconAward />
            </span>
            {t("mine")}
            {!loading && list.data.length ? <span className="cx-count">{list.data.length}</span> : null}
          </b>
          <button type="button" className="btn btn--line btn--sm" onClick={reload} aria-label={t("refresh")} title={t("refresh")}>
            <IconRefresh />
          </button>
        </div>
        <p className="ppanel__note">{t("mineLead")}</p>
        {list.data.length ? (
          <div className="aq-bar">
            <div className="aq-seg" role="tablist" aria-label={t("statusFilter")}>
              {segs.map((s) => (
                <button key={s} type="button" role="tab" aria-selected={seg === s} className={seg === s ? "is-on" : undefined} onClick={() => setSeg(s)}>
                  {s === "all" ? t("segAll") : t(`status.${s}`)}
                  <small className="sx-num">{s === "all" ? list.data.length : counts[s] ?? 0}</small>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {loading ? (
          <Skeleton rows={3} />
        ) : list.status === "error" ? (
          <ErrorState error={list.error} onRetry={reload} compact />
        ) : !rows.length ? (
          <EmptyState size="sm" icon={<IconLightbulb />} title={t("empty")} text={t("emptyText")} />
        ) : (
          <ul className="aq-list spx-rows">
            {rows.map((p) => {
              const editable = EDITABLE_STATUSES.includes(p.status);
              const title = p.title || p.serviceTitle || t("untitled");
              return (
                <li className="aq-row spx-row" key={p.id} data-st={p.status}>
                  <span className="aq-row__av" aria-hidden="true">
                    {p.kind === "improvement" ? <IconEdit /> : <IconLightbulb />}
                  </span>
                  <div className="aq-row__m">
                    <div className="aq-row__top">
                      <button type="button" className="aq-row__name" onClick={() => setDetail(p.id)}>
                        {title}
                      </button>
                      <span className="atag atag--muted">{t(`kind.${p.kind}`)}</span>
                    </div>
                    {p.kind === "improvement" && p.serviceTitle && p.serviceTitle !== title ? <p className="aq-row__c">{t("forService", { name: p.serviceTitle })}</p> : null}
                    {p.reviewNote && (p.status === "changes_requested" || p.status === "rejected") ? (
                      <p className={`spx-rnote spx-rnote--${p.status}`}>
                        <b>{t("view.reviewNote")}:</b> {p.reviewNote}
                      </p>
                    ) : null}
                    {p.baseOutdated ? (
                      <p className="spx-rnote spx-rnote--changes_requested">
                        <IconAlert aria-hidden="true" /> {t("view.outdated")}
                      </p>
                    ) : null}
                    <div className="aq-row__meta">
                      <StatusBadge status={p.status} />
                      {p.updatedAt || p.createdAt ? <span>{dateTimeFull(p.updatedAt || p.createdAt, locale)}</span> : null}
                    </div>
                  </div>
                  <div className="aq-row__acts">
                    {editable ? (
                      <button type="button" className="btn btn--line btn--sm" onClick={() => void openEditor(p)} disabled={busy === p.id}>
                        <IconEdit />
                        {t("actions.edit")}
                      </button>
                    ) : null}
                    {editable ? (
                      <button type="button" className="btn btn--pri btn--sm" onClick={() => void act(p, "submit")} disabled={busy === p.id}>
                        <IconSend />
                        {p.status === "changes_requested" ? t("actions.resubmit") : t("actions.submit")}
                      </button>
                    ) : null}
                    {p.baseOutdated && OPEN_STATUSES.includes(p.status) ? (
                      <button type="button" className="btn btn--line btn--sm" onClick={() => void act(p, "rebase")} disabled={busy === p.id}>
                        <IconRefresh />
                        {t("actions.rebase")}
                      </button>
                    ) : null}
                    {OPEN_STATUSES.includes(p.status) ? (
                      <button type="button" className="btn btn--line btn--sm" onClick={() => void act(p, "withdraw")} disabled={busy === p.id}>
                        <IconClose />
                        {t("actions.withdraw")}
                      </button>
                    ) : null}
                    <button type="button" className="aitem__act" aria-label={t("actions.view")} title={t("actions.view")} onClick={() => setDetail(p.id)}>
                      <IconEye />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editor ? (
        <ProposalEditor
          role={role}
          kind={editor.kind}
          existing={editor.existing}
          onClose={() => setEditor(null)}
          onDone={() => {
            setEditor(null);
            reload();
          }}
        />
      ) : null}
      {detail ? <SellerDetail id={detail} fallback={list.data.find((p) => p.id === detail) ?? null} onClose={() => setDetail(null)} /> : null}
    </div>
  );
}

function SellerDetail({ id, fallback, onClose }: { id: string; fallback: Proposal | null; onClose: () => void }) {
  const t = useTranslations("serviceProposals");
  const res = useResourceOne(() => getMyProposal(id).catch(() => fallback ?? Promise.reject(new Error("load"))), [id]);
  const p = res.data;
  return (
    <Modal open onClose={onClose} title={p?.title || p?.serviceTitle || t("detailTitle")} size="lg" aiId="seller.proposals.detail">
      {res.status === "loading" ? <Skeleton rows={4} /> : !p ? <ErrorState title={t("detailError")} /> : <ProposalView p={p} />}
    </Modal>
  );
}
