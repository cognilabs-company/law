"use client";

import "./proposals.css";
import { useId, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import Modal from "@/components/admin/Modal";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import FieldError from "@/components/ui/FieldError";
import ServicePicker from "@/components/services/ServicePicker";
import { IconAlert, IconClose, IconPlus, IconSend, IconTrash } from "@/components/icons";
import { useResource } from "@/lib/useResource";
import { errDetail, errorCode, isRateLimited } from "@/lib/http";
import { notify } from "@/lib/toast";
import { categoryPathLabel, flattenCategoryTree, getCategoryTree } from "@/lib/services/categoryTree";
import { categoryTitleName } from "@/lib/categoryNames";
import type { BackendService } from "@/lib/services/backend";
import {
  ACCEPTANCE_PERCENT,
  PLATFORM_COMMISSION_PERCENT,
  PROPOSAL_ERROR_CODES,
  SECTIONS_TOTAL,
  VERIFICATION_METHODS,
  checklistKey,
  createProposal,
  emptyPlan,
  getMyProposal,
  nextSectionKey,
  payoutPlanIssues,
  proposalAction,
  sectionsSum,
  updateProposal,
  type ChecklistItem,
  type PayoutPlan,
  type PayoutSection,
  type Proposal,
  type ProposalInput,
  type ProposalKind,
  type ServiceDefinition,
} from "@/lib/services/serviceProposals";

type T = ReturnType<typeof useTranslations>;
export const AI_NOTE_MIN = 10;
export const RATIONALE_MIN = 10;

/** A proposal error in the seller's words; the server's own text otherwise. */
export function proposalErrorText(e: unknown, t: T, fallback: string): string {
  const code = errorCode(e);
  if ((PROPOSAL_ERROR_CODES as readonly string[]).includes(code)) return t(`errors.${code}`);
  if (isRateLimited(e)) return t("errors.service_proposal_open_limit");
  return errDetail(e) || fallback;
}

function blankDefinition(role: "lawyer" | "advocate"): ServiceDefinition {
  return {
    categoryId: "",
    categoryTitle: "",
    title: "",
    description: "",
    basePrice: 0,
    currency: "UZS",
    durationValue: 1,
    durationUnit: "day",
    executorTypes: [role === "advocate" ? "advokat" : "yurist"],
    requiredDocuments: [],
    discoveryTerms: [],
    checklist: [blankStep([], "part1")],
    payoutPlan: emptyPlan(),
  };
}
function blankStep(used: string[], sectionKey: string): ChecklistItem {
  return { key: checklistKey("", used), executorTitle: "", clientTitle: "", required: true, verificationMethods: ["checkbox"], sectionKey };
}

// ── Small builders ──
function Field({ label, id, error, hint, children }: { label: string; id: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="spx-f">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error ? <small className="spx-f__hint">{hint}</small> : null}
      <FieldError id={`${id}-e`} msg={error || ""} />
    </div>
  );
}

function ListInput({ id, values, onChange, placeholder, addLabel, removeLabel }: { id: string; values: string[]; onChange: (v: string[]) => void; placeholder: string; addLabel: string; removeLabel: (v: string) => string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setDraft("");
  };
  return (
    <div className="spx-list">
      <div className="spx-list__in">
        <input
          id={id}
          value={draft}
          maxLength={120}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn btn--line btn--sm" onClick={add} disabled={!draft.trim()}>
          <IconPlus />
          {addLabel}
        </button>
      </div>
      {values.length ? (
        <ul className="spx-chips">
          {values.map((v) => (
            <li key={v}>
              <span>{v}</span>
              <button type="button" aria-label={removeLabel(v)} title={removeLabel(v)} onClick={() => onChange(values.filter((x) => x !== v))}>
                <IconClose />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ChecklistBuilder({ items, onChange, sections, showErrors }: { items: ChecklistItem[]; onChange: (v: ChecklistItem[]) => void; sections: PayoutSection[]; showErrors: boolean }) {
  const t = useTranslations("serviceProposals");
  const uid = useId();
  const secOpts = sections.map((s, i) => ({ value: s.key, label: s.title.trim() || t("plan.sectionN", { n: i + 1 }) }));
  const set = (i: number, patch: Partial<ChecklistItem>) => onChange(items.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="spx-ck">
      {items.map((c, i) => {
        const id = `${uid}-${i}`;
        const missing = showErrors && (!c.executorTitle.trim() || !c.clientTitle.trim());
        const orphan = showErrors && !sections.some((s) => s.key === c.sectionKey);
        return (
          <div className={`spx-ck__row${missing || orphan ? " is-bad" : ""}`} key={i}>
            <span className="spx-ck__n" aria-hidden="true">{i + 1}</span>
            <div className="spx-ck__f">
              <div className="spx-ck__two">
                <div className="spx-f">
                  <label htmlFor={`${id}-ex`}>{t("ck.executor")}</label>
                  <input
                    id={`${id}-ex`}
                    value={c.executorTitle}
                    maxLength={160}
                    placeholder={t("ck.executorPh")}
                    onChange={(e) => {
                      // A key made from the title follows it; a server's own key stays.
                      const others = items.filter((_, j) => j !== i).map((x) => x.key);
                      set(i, { executorTitle: e.target.value, key: c.key === checklistKey(c.executorTitle, others) ? checklistKey(e.target.value, others) : c.key });
                    }}
                  />
                </div>
                <div className="spx-f">
                  <label htmlFor={`${id}-cl`}>{t("ck.client")}</label>
                  <input id={`${id}-cl`} value={c.clientTitle} maxLength={160} placeholder={t("ck.clientPh")} onChange={(e) => set(i, { clientTitle: e.target.value })} />
                </div>
              </div>
              <div className="spx-ck__opts">
                <div className="spx-ck__methods" role="group" aria-label={t("ck.methods")}>
                  <span>{t("ck.methods")}</span>
                  {VERIFICATION_METHODS.map((m) => {
                    const on = c.verificationMethods.includes(m);
                    return (
                      <button key={m} type="button" className={`spx-pill${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => set(i, { verificationMethods: on ? c.verificationMethods.filter((x) => x !== m) : [...c.verificationMethods, m] })}>
                        {t(`method.${m}`)}
                      </button>
                    );
                  })}
                </div>
                <div className="spx-ck__sec">
                  <span id={`${id}-sl`}>{t("ck.section")}</span>
                  <Select value={c.sectionKey} onChange={(v) => set(i, { sectionKey: v })} options={secOpts} labelId={`${id}-sl`} invalid={orphan} />
                </div>
                <CheckBox checked={c.required} onChange={(on) => set(i, { required: on })}>
                  {t("ck.required")}
                </CheckBox>
              </div>
              {missing ? <p className="spx-err">{t("ck.missing")}</p> : orphan ? <p className="spx-err">{t("plan.issue.orphanChecklist")}</p> : null}
            </div>
            <button type="button" className="spx-x" onClick={() => onChange(items.filter((_, j) => j !== i))} disabled={items.length <= 1} aria-label={t("ck.remove", { n: i + 1 })} title={t("ck.remove", { n: i + 1 })}>
              <IconTrash />
            </button>
          </div>
        );
      })}
      <button type="button" className="btn btn--line btn--sm spx-add" onClick={() => onChange([...items, blankStep(items.map((x) => x.key), items[items.length - 1]?.sectionKey || sections[0]?.key || "part1")])}>
        <IconPlus />
        {t("ck.add")}
      </button>
    </div>
  );
}

function PlanBuilder({ plan, onChange, issues, showErrors }: { plan: PayoutPlan; onChange: (p: PayoutPlan) => void; issues: string[]; showErrors: boolean }) {
  const t = useTranslations("serviceProposals");
  const uid = useId();
  const sum = sectionsSum(plan);
  const left = Math.round((SECTIONS_TOTAL - sum) * 100) / 100;
  const set = (i: number, patch: Partial<PayoutSection>) => onChange({ ...plan, sections: plan.sections.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <div className="spx-pb">
      <div className="spx-pb__fixed">
        <span>{t("plan.acceptance")}</span>
        <b>{ACCEPTANCE_PERCENT}%</b>
        <small>{t("plan.acceptanceHint")}</small>
      </div>
      {plan.sections.map((s, i) => {
        const id = `${uid}-${i}`;
        return (
          <div className="spx-pb__row" key={s.key}>
            <div className="spx-f spx-pb__title">
              <label htmlFor={`${id}-t`}>{t("plan.sectionTitle", { n: i + 1 })}</label>
              <input id={`${id}-t`} value={s.title} maxLength={80} placeholder={i === plan.sections.length - 1 ? t("plan.finalPh") : t("plan.sectionPh", { n: i + 1 })} onChange={(e) => set(i, { title: e.target.value })} aria-invalid={showErrors && !s.title.trim() ? true : undefined} />
            </div>
            <div className="spx-f spx-pb__pct">
              <label htmlFor={`${id}-p`}>{t("plan.percent")}</label>
              <div className="spx-pct">
                <input id={`${id}-p`} inputMode="decimal" value={Number.isFinite(s.percent) && s.percent ? String(s.percent) : ""} placeholder="0" onChange={(e) => set(i, { percent: Math.max(0, Math.min(60, parseFloat(e.target.value.replace(",", ".")) || 0)) })} />
                <span aria-hidden="true">%</span>
              </div>
            </div>
            <div className="spx-pb__rel">
              <CheckBox checked={s.release === "after_completion_window"} onChange={(on) => set(i, { release: on ? "after_completion_window" : "on_section_complete" })} hint={t("plan.afterWindowHint")}>
                {t("plan.afterWindowToggle")}
              </CheckBox>
            </div>
            <button type="button" className="spx-x" onClick={() => onChange({ ...plan, sections: plan.sections.filter((_, j) => j !== i) })} disabled={plan.sections.length <= 1} aria-label={t("plan.remove", { n: i + 1 })} title={t("plan.remove", { n: i + 1 })}>
              <IconTrash />
            </button>
          </div>
        );
      })}
      <div className="spx-pb__foot">
        <button type="button" className="btn btn--line btn--sm" onClick={() => onChange({ ...plan, sections: [...plan.sections, { key: nextSectionKey(plan.sections), title: "", percent: Math.max(0, left), release: "on_section_complete" }] })}>
          <IconPlus />
          {t("plan.add")}
        </button>
        <div className={`spx-left${left === 0 ? " is-ok" : " is-bad"}`} aria-live="polite">
          <span>{t("plan.total", { sum: ACCEPTANCE_PERCENT + sum })}</span>
          <b>{left === 0 ? t("plan.leftNone") : left > 0 ? t("plan.left", { n: left }) : t("plan.over", { n: -left })}</b>
        </div>
      </div>
      {issues.length ? (
        <ul className="spx-issues">
          {issues.map((k) => (
            <li key={k}>
              <IconAlert aria-hidden="true" />
              {t(`plan.issue.${k}`, { total: SECTIONS_TOTAL, commission: PLATFORM_COMMISSION_PERCENT })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="spx-f__hint">{t("plan.rules", { total: SECTIONS_TOTAL, commission: PLATFORM_COMMISSION_PERCENT })}</p>
      )}
    </div>
  );
}

type Errors = Partial<Record<"category" | "title" | "description" | "price" | "duration" | "executors" | "aiNote" | "checklist" | "plan" | "service" | "rationale" | "changes", string>>;

// Create or edit a proposal (§3.1): a new service with its checklist and
// payout plan, or an improvement of a live service (only the changed fields
// are sent). "Save" keeps a draft; "Send for review" saves and submits.
export default function ProposalEditor({ role, kind, existing, onClose, onDone }: { role: "lawyer" | "advocate"; kind: ProposalKind; existing?: Proposal | null; onClose: () => void; onDone: (p: Proposal) => void }) {
  const t = useTranslations("serviceProposals");
  const locale = useLocale();
  const uid = useId();
  const [def, setDef] = useState<ServiceDefinition>(() => existing?.definition ?? blankDefinition(role));
  const [aiNote, setAiNote] = useState(existing?.aiNote ?? "");
  const [rationale, setRationale] = useState(existing?.rationale ?? "");
  const [service, setService] = useState<BackendService | null>(() => (existing?.serviceId ? ({ id: existing.serviceId, name: existing.serviceTitle || existing.title, slug: "", isActive: true, executorTypes: [], advokatRequired: false } as BackendService) : null));
  const ch = existing?.changes ?? {};
  const [descOn, setDescOn] = useState(ch.description !== undefined);
  const [desc, setDesc] = useState(ch.description ?? "");
  const [docsOn, setDocsOn] = useState(ch.requiredDocuments !== undefined);
  const [docs, setDocs] = useState<string[]>(ch.requiredDocuments ?? []);
  const [listOn, setListOn] = useState(ch.checklist !== undefined);
  const [list, setList] = useState<ChecklistItem[]>(ch.checklist ?? [blankStep([], "part1")]);
  const [lock, setLock] = useState(existing?.lockVersion ?? 0);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "submit">("");
  const [formErr, setFormErr] = useState("");
  const [titleErr, setTitleErr] = useState("");
  const [serviceErr, setServiceErr] = useState("");

  const cats = useResource(
    () =>
      kind === "new_service"
        ? getCategoryTree()
            .then(flattenCategoryTree)
            .then((rows) => rows.filter((r) => r.node.isActive !== false))
        : Promise.resolve([]),
    [kind],
  );
  const catOpts = useMemo(() => cats.data.map((r) => ({ value: r.node.id, label: categoryPathLabel(r, (x) => categoryTitleName(x, locale)) })), [cats.data, locale]);
  // An improvement's steps point at the live service's sections, which the
  // web can't read yet; part1…/final are offered and the backend checks.
  const impSections: PayoutSection[] = useMemo(() => {
    const keys = [...new Set(["part1", "final", ...list.map((c) => c.sectionKey).filter(Boolean)])];
    return keys.map((k) => ({ key: k, title: k === "final" ? t("plan.finalPh") : k.replace(/^part(\d+)$/, (_, n) => t("plan.sectionN", { n })), percent: 0, release: "on_section_complete" }));
  }, [list, t]);

  const planIssues = kind === "new_service" ? payoutPlanIssues(def.payoutPlan, def.checklist) : [];
  const errors: Errors = {};
  if (kind === "new_service") {
    if (!def.categoryId) errors.category = t("form.err.category");
    if (def.title.trim().length < 3) errors.title = t("form.err.title");
    if (def.description.trim().length < 10) errors.description = t("form.err.description");
    if (!(def.basePrice > 0)) errors.price = t("form.err.price");
    if (!(def.durationValue > 0)) errors.duration = t("form.err.duration");
    if (!def.executorTypes.length) errors.executors = t("form.err.executors");
    if (!def.checklist.length || def.checklist.some((c) => !c.executorTitle.trim() || !c.clientTitle.trim())) errors.checklist = t("ck.missing");
    if (planIssues.length) errors.plan = t("plan.fix");
  } else {
    if (!service) errors.service = t("form.err.service");
    if (rationale.trim().length < RATIONALE_MIN) errors.rationale = t("form.err.rationale", { n: RATIONALE_MIN });
    if (!descOn && !docsOn && !listOn) errors.changes = t("form.err.changes");
    else if (listOn && list.some((c) => !c.executorTitle.trim() || !c.clientTitle.trim())) errors.changes = t("ck.missing");
    else if (descOn && !desc.trim()) errors.changes = t("form.err.description");
  }
  if (aiNote.trim().length < AI_NOTE_MIN) errors.aiNote = t("form.err.aiNote", { n: AI_NOTE_MIN });
  const shown = (k: keyof Errors) => (showErrors ? errors[k] : undefined);

  function input(): ProposalInput {
    if (kind === "new_service") return { kind, aiNote, definition: { ...def, categoryTitle: catOpts.find((o) => o.value === def.categoryId)?.label ?? def.categoryTitle } };
    return {
      kind,
      serviceId: service?.id ?? "",
      aiNote,
      rationale,
      changes: { ...(descOn ? { description: desc } : {}), ...(docsOn ? { requiredDocuments: docs } : {}), ...(listOn ? { checklist: list } : {}) },
    };
  }

  async function save(submit: boolean) {
    if (busy) return;
    setShowErrors(true);
    setFormErr("");
    setTitleErr("");
    setServiceErr("");
    if (Object.keys(errors).length) {
      setFormErr(t("form.err.fix"));
      return;
    }
    setBusy(submit ? "submit" : "save");
    let saved: Proposal | null = null;
    try {
      saved = existing?.id ? await updateProposal(existing.id, lock, input()) : await createProposal(input());
      setLock(saved.lockVersion);
      if (submit) saved = await proposalAction(saved.id, "submit", saved.lockVersion);
      notify.success(submit ? t("notify.submitted") : t("notify.saved"), { id: `proposal-${saved.id}`, body: saved.title || undefined });
      onDone(saved);
    } catch (e) {
      const code = errorCode(e);
      if (code === "service_proposal_version_conflict" && (existing?.id || saved?.id)) {
        // Someone (another tab) changed it: take the latest version, keep the form.
        const fresh = await getMyProposal((existing?.id || saved?.id) as string).catch(() => null);
        if (fresh) setLock(fresh.lockVersion);
        setFormErr(t("errors.service_proposal_version_conflict"));
      } else if (code === "service_title_exists") {
        setTitleErr(t("errors.service_title_exists"));
      } else if (code === "advokat_only_service" || code === "service_proposal_duplicate_open") {
        setServiceErr(t(`errors.${code}`));
      } else {
        setFormErr(proposalErrorText(e, t, submit ? t("notify.submitFailed") : t("notify.saveFailed")));
      }
      // Saved but the submit failed: the draft exists now; later saves edit it.
      if (saved && !existing?.id) onDone(saved);
    } finally {
      setBusy("");
    }
  }

  const title = existing ? t(kind === "improvement" ? "editor.editImprovement" : "editor.editNew") : t(kind === "improvement" ? "editor.newImprovement" : "editor.newService");
  const foot = (
    <div className="spx-foot">
      {formErr ? (
        <p className="spx-err spx-foot__err" role="alert">
          {formErr}
        </p>
      ) : null}
      <button type="button" className="btn btn--line" onClick={onClose} disabled={!!busy}>
        {t("editor.cancel")}
      </button>
      <button type="button" className="btn btn--line" onClick={() => void save(false)} disabled={!!busy} data-ai-id="seller.proposals.save">
        {busy === "save" ? t("editor.saving") : t("editor.saveDraft")}
      </button>
      <button type="button" className="btn btn--pri" onClick={() => void save(true)} disabled={!!busy} data-ai-id="seller.proposals.submit">
        <IconSend />
        {busy === "submit" ? t("editor.submitting") : t("editor.submit")}
      </button>
    </div>
  );
  const id = (k: string) => `${uid}-${k}`;

  return (
    <Modal open onClose={onClose} title={title} size="xl" busy={!!busy} dirty footer={foot} aiId="seller.proposals.editor">
      <div className="spx-ed" data-kind={kind}>
        <p className="spx-ed__lead">{kind === "improvement" ? t("editor.leadImprovement") : t("editor.leadNew")}</p>
        {existing?.reviewNote && existing.status === "changes_requested" ? (
          <div className="spx-note spx-note--changes_requested">
            <b>{t("view.reviewNote")}</b>
            <p>{existing.reviewNote}</p>
          </div>
        ) : null}

        {kind === "new_service" ? (
          <>
            <fieldset className="spx-sec">
              <legend>{t("editor.secService")}</legend>
              <div className="spx-grid">
                <div className="spx-f spx-span2">
                  <span className="spx-lbl" id={id("cat-l")}>{t("form.category")}</span>
                  <Select value={def.categoryId} onChange={(v) => setDef({ ...def, categoryId: v })} options={catOpts} labelId={id("cat-l")} placeholder={cats.status === "loading" ? t("form.loading") : t("form.categoryPh")} search invalid={!!shown("category")} />
                  <FieldError id={id("cat-e")} msg={shown("category") || ""} />
                </div>
                <div className="spx-span2">
                  <Field label={t("form.title")} id={id("title")} error={shown("title") || titleErr}>
                    <input id={id("title")} value={def.title} maxLength={160} placeholder={t("form.titlePh")} onChange={(e) => (setDef({ ...def, title: e.target.value }), setTitleErr(""))} />
                  </Field>
                </div>
                <div className="spx-span2">
                  <Field label={t("form.description")} id={id("desc")} error={shown("description")}>
                    <textarea id={id("desc")} rows={3} maxLength={2000} value={def.description} placeholder={t("form.descriptionPh")} onChange={(e) => setDef({ ...def, description: e.target.value })} />
                  </Field>
                </div>
                <Field label={t("form.price")} id={id("price")} error={shown("price")} hint={t("form.priceHint")}>
                  <div className="spx-pct spx-price">
                    <input id={id("price")} inputMode="numeric" value={def.basePrice ? String(def.basePrice) : ""} placeholder="300000" onChange={(e) => setDef({ ...def, basePrice: parseInt(e.target.value.replace(/\D/g, "").slice(0, 10) || "0", 10) })} />
                    <span aria-hidden="true">{t("form.som")}</span>
                  </div>
                </Field>
                <div className="spx-f">
                  <label htmlFor={id("dur")}>{t("form.duration")}</label>
                  <div className="spx-dur">
                    <input id={id("dur")} inputMode="numeric" value={def.durationValue ? String(def.durationValue) : ""} onChange={(e) => setDef({ ...def, durationValue: parseInt(e.target.value.replace(/\D/g, "").slice(0, 3) || "0", 10) })} />
                    <Select value={def.durationUnit} onChange={(v) => setDef({ ...def, durationUnit: v === "hour" ? "hour" : "day" })} options={[{ value: "hour", label: t("form.unit.hour") }, { value: "day", label: t("form.unit.day") }]} ariaLabel={t("form.unitLabel")} />
                  </div>
                  <FieldError id={id("dur-e")} msg={shown("duration") || ""} />
                </div>
                <div className="spx-f spx-span2">
                  <span className="spx-lbl">{t("form.executors")}</span>
                  <div className="spx-inline">
                    {(["advokat", "yurist"] as const).map((x) => (
                      <CheckBox key={x} checked={def.executorTypes.includes(x)} onChange={(on) => setDef({ ...def, executorTypes: on ? [...def.executorTypes, x] : def.executorTypes.filter((y) => y !== x) })}>
                        {t(`executor.${x}`)}
                      </CheckBox>
                    ))}
                  </div>
                  <FieldError id={id("ex-e")} msg={shown("executors") || ""} />
                </div>
                <div className="spx-span2">
                  <Field label={t("form.documents")} id={id("docs")}>
                    <ListInput id={id("docs")} values={def.requiredDocuments} onChange={(v) => setDef({ ...def, requiredDocuments: v })} placeholder={t("form.documentsPh")} addLabel={t("form.add")} removeLabel={(v) => t("form.remove", { v })} />
                  </Field>
                </div>
                <div className="spx-span2">
                  <Field label={t("form.terms")} id={id("terms")} hint={t("form.termsHint")}>
                    <ListInput id={id("terms")} values={def.discoveryTerms} onChange={(v) => setDef({ ...def, discoveryTerms: v })} placeholder={t("form.termsPh")} addLabel={t("form.add")} removeLabel={(v) => t("form.remove", { v })} />
                  </Field>
                </div>
              </div>
            </fieldset>
            <fieldset className="spx-sec">
              <legend>{t("plan.title")}</legend>
              <p className="spx-f__hint">{t("plan.lead")}</p>
              <PlanBuilder plan={def.payoutPlan} onChange={(p) => setDef({ ...def, payoutPlan: p })} issues={planIssues} showErrors={showErrors} />
            </fieldset>
            <fieldset className="spx-sec">
              <legend>{t("form.checklist")}</legend>
              <p className="spx-f__hint">{t("ck.lead")}</p>
              <ChecklistBuilder items={def.checklist} onChange={(v) => setDef({ ...def, checklist: v })} sections={def.payoutPlan.sections} showErrors={showErrors} />
            </fieldset>
          </>
        ) : (
          <>
            <fieldset className="spx-sec">
              <legend>{t("editor.secImprove")}</legend>
              <div className="spx-f">
                <label htmlFor={id("svc")}>{t("form.service")}</label>
                {existing?.id ? (
                  <p className="spx-fixed">{service?.name}</p>
                ) : (
                  <ServicePicker value={service} onChange={(s) => (setService(s), setServiceErr(""))} taken={new Set()} lawyer={role === "lawyer"} inputId={id("svc")} invalid={shown("service") || serviceErr || undefined} />
                )}
                <FieldError id={id("svc-e")} msg={existing?.id ? serviceErr : ""} />
              </div>
              <Field label={t("form.rationale")} id={id("why")} error={shown("rationale")} hint={t("form.rationaleHint")}>
                <textarea id={id("why")} rows={3} maxLength={2000} value={rationale} placeholder={t("form.rationalePh")} onChange={(e) => setRationale(e.target.value)} />
              </Field>
            </fieldset>
            <fieldset className="spx-sec">
              <legend>{t("editor.secChanges")}</legend>
              <p className="spx-f__hint">{t("editor.changesLead")}</p>
              <div className="spx-chg">
                <CheckBox checked={descOn} onChange={setDescOn}>
                  {t("editor.changeDescription")}
                </CheckBox>
                {descOn ? (
                  <textarea aria-label={t("form.description")} rows={3} maxLength={2000} value={desc} placeholder={t("form.descriptionPh")} onChange={(e) => setDesc(e.target.value)} />
                ) : null}
                <CheckBox checked={docsOn} onChange={setDocsOn}>
                  {t("editor.changeDocuments")}
                </CheckBox>
                {docsOn ? <ListInput id={id("cdocs")} values={docs} onChange={setDocs} placeholder={t("form.documentsPh")} addLabel={t("form.add")} removeLabel={(v) => t("form.remove", { v })} /> : null}
                <CheckBox checked={listOn} onChange={setListOn}>
                  {t("editor.changeChecklist")}
                </CheckBox>
                {listOn ? <ChecklistBuilder items={list} onChange={setList} sections={impSections} showErrors={showErrors} /> : null}
              </div>
              {shown("changes") ? <p className="spx-err">{shown("changes")}</p> : null}
            </fieldset>
          </>
        )}

        <fieldset className="spx-sec">
          <legend>{t("form.aiNote")}</legend>
          <Field label={t("form.aiNoteLabel")} id={id("ai")} error={shown("aiNote")} hint={t("form.aiNoteHint")}>
            <textarea id={id("ai")} rows={3} maxLength={2000} value={aiNote} placeholder={t("form.aiNotePh")} onChange={(e) => setAiNote(e.target.value)} />
          </Field>
        </fieldset>
      </div>
    </Modal>
  );
}
