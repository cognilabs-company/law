"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslations, useLocale } from "next-intl";
import { listMyTasks, updateTaskStatus, createTask, updateTask, deleteTask, type WorkTask } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { notify } from "@/lib/toast";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import ScrollCue from "@/components/ui/ScrollCue";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import FilterBar from "@/components/filters/FilterBar";
import { useAiField, useAiModal } from "@/lib/ai/registry";
import { aiId } from "@/lib/ai/ids";
import { useAiReveal } from "@/lib/guide/targets";
import { taskParams } from "@/lib/agent/params";
import { dropAgentQuery, useAgentQuery } from "@/lib/agent/useAgentQuery";
import { useAgentFilters, useAgentSelection } from "@/lib/agent/selection";
import { clearAgentPrefill, useAgentPrefill } from "@/lib/agent/store";
import { Skeleton, EmptyState, ErrorState } from "./DataState";
import { IconClipboardCheck, IconChevronLeft, IconChevronRight, IconPlus, IconEdit, IconTrash, IconEye, IconAlert, IconCalendar, IconBriefcase, IconClose, IconSparkle } from "@/components/icons";
import { dateOnly } from "@/lib/date";
import { isForbidden } from "@/lib/http";
import "@/components/portal/dash/seller1920.css";
import "@/components/portal/pdf1920.css";

// Backend task statuses: todo · doing · review · done (+ blocked as a flag, deleted).
const STAGES = ["todo", "doing", "review", "done"] as const;
type Stage = (typeof STAGES)[number];
const LEGACY: Record<string, Stage> = {
  todo: "todo", new: "todo", open: "todo", pending: "todo", blocked: "todo",
  doing: "doing", in_progress: "doing", active: "doing",
  review: "review", quality_check: "review",
  done: "done", completed: "done", closed: "done",
};
const stageOf = (s: string): Stage => LEGACY[(s || "").toLowerCase()] ?? "todo";
const PRIO_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
const today = () => new Date().toISOString().slice(0, 10);
const fmtDue = (s: string, locale: string) => dateOnly(s, locale);

type Form = { title: string; priority: string; due: string; description: string; caseTitle: string; checklist: string };

// What an agent navigation may carry (LexGo Agent web guide §F, tasks).
const AGENT_KEYS = ["status", "client", "case", "q", "focus"] as const;
const FORM = "advocate.tasks.form";
const EMPTY: Form = { title: "", priority: "medium", due: "", description: "", caseTitle: "", checklist: "" };

// Seller task board: four stages, drag-and-drop or arrows, create / edit /
// delete, description and checklist, overdue and blocked markers, search.
// Moves are optimistic (the list is patched first, then synced).
export default function TaskBoard() {
  const t = useTranslations("portal.tasks");
  const ta = useTranslations("agent");
  const tfb = useTranslations("filterBar");
  const tn = useTranslations("common.notify");
  const locale = useLocale();
  const res = useResource(() => listMyTasks(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<Stage | null>(null);
  // The drop-preview slot (below) eases its height in on hover — nice while
  // dragging over a column. But on an actual drop the task list re-sorts
  // (overdue/priority/due-date) in the very same render, so the card that
  // was dropped can land somewhere else in the column while that 200ms ease
  // is still mid-flight, reading as a stutter: cards already resettled,
  // placeholder still shrinking. Set right before the drop-triggered
  // `setOverStage(null)` so that render removes the slot with no transition
  // at all, instead of racing the reflow; a plain drag-away (no drop) still
  // gets the smooth retreat.
  const [dropInstant, setDropInstant] = useState(false);
  const [q, setQ] = useState("");
  const [hideDone, setHideDone] = useState(false);
  // One stage only, when an agent link asked for it (?status=doing).
  const [onlyStage, setOnlyStage] = useState<Stage | null>(null);
  const [caseFilter, setCaseFilter] = useState("");
  const [editing, setEditing] = useState<WorkTask | null | "new">(null);
  // A 403 on any change means this account may not change its tasks: the
  // board stays readable, every edit affordance leaves the screen.
  const [readOnly, setReadOnly] = useState(false);
  const deny = (e: unknown) => {
    if (!isForbidden(e)) return false;
    setReadOnly(true);
    setEditing(null);
    return true;
  };

  const cols = useMemo(() => {
    const by: Record<Stage, WorkTask[]> = { todo: [], doing: [], review: [], done: [] };
    const needle = q.trim().toLowerCase();
    for (const x of res.data) {
      if (needle && !`${x.title} ${x.description ?? ""} ${x.caseTitle ?? ""}`.toLowerCase().includes(needle)) continue;
      if (caseFilter && x.caseId !== caseFilter) continue;
      by[stageOf(x.status)].push(x);
    }
    // Overdue first, then priority, then due date.
    const tod = today();
    for (const s of STAGES) by[s].sort((a, b) => {
      const ao = a.dueDate && a.dueDate.slice(0, 10) < tod && s !== "done" ? 0 : 1;
      const bo = b.dueDate && b.dueDate.slice(0, 10) < tod && s !== "done" ? 0 : 1;
      return ao - bo || (PRIO_RANK[a.priority] ?? 1) - (PRIO_RANK[b.priority] ?? 1) || (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9");
    });
    return by;
  }, [res.data, q, caseFilter]);
  const shownStages: Stage[] = onlyStage ? [onlyStage] : hideDone ? STAGES.filter((s) => s !== "done") : [...STAGES];
  const overdueCount = res.data.filter((x) => !!x.dueDate && x.dueDate.slice(0, 10) < today() && stageOf(x.status) !== "done").length;
  const shownCount = shownStages.reduce((n, s) => n + cols[s].length, 0);
  useAiField("advocate.tasks.search.input", { get: () => q, set: setQ, sensitive: true });
  useAiField("advocate.tasks.filters.show", {
    get: () => (hideDone ? "open" : ""),
    set: (v) => {
      if (v === "" || v === "open") setHideDone(v === "open");
    },
  });
  // ?status=&case=&q=&focus= from the agent, applied once.
  useAgentQuery(AGENT_KEYS, (sp) => {
    const p = taskParams(sp);
    const st = p.status;
    if (st) {
      setOnlyStage(st === "all" || st === "open" ? null : (st as Stage));
      setHideDone(st === "open");
    }
    if (sp.has("q")) setQ(p.q);
    if (sp.has("case")) setCaseFilter(p.case);
  });
  const clearStage = () => {
    setOnlyStage(null);
    setCaseFilter("");
    dropAgentQuery(["status", "case"]);
  };
  // A task the agent wants to show sits in a hidden stage: show them all.
  useAiReveal(/^advocate\.tasks\.item\./, (id) => {
    const tid = id.split(".").slice(3).join(".");
    const x = res.data.find((y) => aiId("advocate.tasks.item", y.id) === id || y.id === tid);
    if (!x) return;
    const st = stageOf(x.status);
    if (onlyStage && onlyStage !== st) setOnlyStage(null);
    if (hideDone && st === "done") setHideDone(false);
    if (q) setQ("");
    if (caseFilter && x.caseId !== caseFilter) setCaseFilter("");
  });
  useAiModal("advocate.tasks.add", () => !readOnly && setEditing("new"));
  useAiModal(FORM, () => !readOnly && setEditing((cur) => cur ?? "new"));
  useAgentSelection("task", editing && editing !== "new" ? editing.id : "");
  useAgentFilters({ status: onlyStage ?? (hideDone ? "open" : ""), q: q.trim(), case: caseFilter });
  const denied = { 403: t("forbidden") };
  const nid = (x: WorkTask) => `task-${x.id}`;

  async function moveTo(x: WorkTask, stage: Stage) {
    if (stageOf(x.status) === stage || busy) return;
    const before = res.data;
    setBusy(x.id);
    res.setData((cur) => cur.map((y) => (y.id === x.id ? { ...y, status: stage } : y)));
    try {
      await updateTaskStatus(x.id, stage);
      notify.dismiss(nid(x));
      void res.refresh();
    } catch (e) {
      res.setData(before);
      if (deny(e)) notify.error(t("forbidden"), { id: nid(x) });
      else notify.error(t("moveFailed"), { id: nid(x), error: e, map: denied, action: { label: tn("retry"), onClick: () => void moveTo(x, stage) } });
    } finally {
      setBusy(null);
    }
  }
  function move(x: WorkTask, dir: number) {
    const i = STAGES.indexOf(stageOf(x.status));
    const next = STAGES[Math.min(STAGES.length - 1, Math.max(0, i + dir))];
    void moveTo(x, next);
  }
  async function toggleBlocked(x: WorkTask) {
    if (busy) return;
    setBusy(x.id);
    const next = x.status === "blocked" ? "todo" : "blocked";
    try {
      await updateTaskStatus(x.id, next);
      notify.dismiss(nid(x));
      res.setData((cur) => cur.map((y) => (y.id === x.id ? { ...y, status: next } : y)));
    } catch (e) {
      if (deny(e)) notify.error(t("forbidden"), { id: nid(x) });
      else notify.error(t("statusFailed"), { id: nid(x), error: e, map: denied, action: { label: tn("retry"), onClick: () => void toggleBlocked(x) } });
    } finally {
      setBusy(null);
    }
  }
  async function askDelete(x: WorkTask) {
    if (busy) return;
    const ok = await confirmDialog({
      tone: "danger",
      title: t("deleteTitle"),
      text: t("deleteText", { title: x.title || "" }),
      confirmLabel: t("delete"),
      cancelLabel: t("cancel"),
      onConfirm: async () => {
        setBusy(x.id);
        try {
          await deleteTask(x.id);
          return true;
        } catch (e) {
          if (deny(e)) notify.error(t("forbidden"), { id: nid(x) });
          else notify.error(t("deleteFailed"), { id: nid(x), error: e, map: denied });
          return false;
        } finally {
          setBusy(null);
        }
      },
    });
    if (!ok) return;
    res.setData((cur) => cur.filter((y) => y.id !== x.id));
    notify.success(t("deleted"), { id: nid(x), body: x.title || undefined });
  }

  return (
    <div className="lxp tboard" data-ai-target={res.data.length ? undefined : "tasks:board"}>
      {/* Rebuilt in the dashboard's language (owner's PDF 2026-11-27, K3):
          the stages as KPI tiles, the board in its own card. */}
      <div className="lxs-kpis lxp-kpis">
        {STAGES.map((s, i) => (
          <button key={s} type="button" className={`lxs-kpi tboard__kpi tboard__kpi--${s}${i === 0 ? " lxs-kpi--pri" : ""}`} onClick={() => { if (s === "done") setHideDone(false); document.getElementById(`tcol-${s}`)?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" }); }}>
            <span className="lxs-kpi__top"><span className="lxs-kpi__ic"><i className="tboard__dot" /></span></span>
            <span className="lxs-kpi__l">{t(`stages.${s}`)}</span>
            <b className="lxs-kpi__v sx-num">{cols[s].length}</b>
            <span className="lxs-kpi__note">
              {s === "todo" && overdueCount ? <><IconAlert />{t("overdue")}: {overdueCount}</> : s === "done" ? t("count", { n: res.data.length, open: res.data.filter((x) => stageOf(x.status) !== "done").length }) : t(`stageNote.${s}`)}
            </span>
          </button>
        ))}
      </div>
      <section className="lx-card lxp-main tboard__card" aria-labelledby="tboard-h">
        <div className="lxs-h">
          <span className="lxs-h__ic"><IconClipboardCheck /></span>
          <div className="lxs-h__t">
            <h2 id="tboard-h">{t("title")}</h2>
            <small>{t("lead")}</small>
          </div>
          {readOnly ? null : <button className="btn btn--pri btn--sm" type="button" onClick={() => setEditing("new")} data-ai-target="button:new-task" data-ai-id="advocate.tasks.add"><IconPlus />{t("add")}</button>}
        </div>
      <FilterBar
        className="wfb"
        fields={[
          {
            key: "show",
            label: t("showLabel"),
            icon: IconEye,
            value: hideDone ? "open" : "",
            onChange: (v) => setHideDone(v === "open"),
            options: [
              { value: "", label: t("showAll") },
              { value: "open", label: t("showOpen") },
            ],
            aiId: "advocate.tasks.filters.show",
          },
        ]}
        search={{ value: q, onChange: setQ, placeholder: t("searchPh"), aiId: "advocate.tasks.search.input" }}
        count={res.status === "ready" ? shownCount : undefined}
        aiId="advocate.tasks.filters"
        aiTarget="tasks:filters"
        aiLabel={tfb("title")}
      />
      {onlyStage || caseFilter ? (
        <div className="agt-chips" role="group" aria-label={ta("filter.label")}>
          <span className="agt-chip" data-ai-id="advocate.tasks.filters.agent">
            <IconSparkle aria-hidden="true" />
            <span>{[onlyStage ? t(`stages.${onlyStage}`) : "", caseFilter ? res.data.find((x) => x.caseId === caseFilter)?.caseTitle || "" : ""].filter(Boolean).join(" · ") || ta("filter.label")}</span>
            <button type="button" onClick={clearStage} aria-label={ta("filter.clear")} title={ta("filter.clear")}>
              <IconClose aria-hidden="true" />
            </button>
          </span>
        </div>
      ) : null}
      {res.status === "loading" ? (
        <Skeleton rows={4} />
      ) : res.status === "error" ? (
        <ErrorState error={res.error} title={t("loadError")} onRetry={() => res.refresh()} />
      ) : !res.data.length ? (
        <EmptyState icon={<IconClipboardCheck />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <ScrollCue arrows hostClassName="pipe-host" className="pipe pipe--tasks" data-ai-target="tasks:board" data-ai-label={t("title")}>
          {shownStages.map((s) => {
            const si = STAGES.indexOf(s);
            return (
              <div
                id={`tcol-${s}`}
                className={`pipe__col pipe__col--${s === "todo" ? "new" : s === "doing" ? "contacted" : s === "review" ? "proposal" : "won"}${overStage === s ? " pipe__col--over" : ""}`}
                key={s}
                onDragOver={(e) => { if (dragId && !readOnly) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setDropInstant(false); setOverStage(s); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverStage((cur) => (cur === s ? null : cur)); }}
                onDrop={(e) => { e.preventDefault(); if (readOnly) return; const x = res.data.find((z) => z.id === dragId); if (x) void moveTo(x, s); setDragId(null); setDropInstant(true); setOverStage(null); }}
              >
                <div className="pipe__head">
                  <span className="pipe__dot" />
                  <b>{t(`stages.${s}`)}</b>
                  <span className="pipe__count">{cols[s].length}</span>
                </div>
                <div className="pipe__cards">
                  <div className={`pipe__slot${overStage === s && dragId ? " on" : ""}${dropInstant ? " pipe__slot--instant" : ""}`} aria-hidden />
                  {cols[s].length === 0 ? (
                    <div className="pipe__empty">{t("noneHere")}</div>
                  ) : (
                    cols[s].map((x) => {
                      const overdue = !!x.dueDate && x.dueDate.slice(0, 10) < today() && s !== "done";
                      const blocked = x.status === "blocked";
                      const done = x.checklist?.filter((c) => c.done).length ?? 0;
                      return (
                        <div
                          className={`pipe__card task task--p-${x.priority}${dragId === x.id ? " pipe__card--drag" : ""}${overdue ? " task--overdue" : ""}${blocked ? " task--blocked" : ""}`}
                          key={x.id}
                          data-ai-id={aiId("advocate.tasks.item", x.id)}
                          data-ai-type="card"
                          data-ai-label={x.title}
                          draggable={!readOnly}
                          onDragStart={(e) => { setDragId(x.id); e.dataTransfer.effectAllowed = "move"; }}
                          onDragEnd={() => { setDragId(null); setOverStage(null); }}
                        >
                          <div className="pipe__ctop">
                            <span className={`tprio tprio--${x.priority}`}>{t.has(`priority.${x.priority}`) ? t(`priority.${x.priority}`) : x.priority}</span>
                            {blocked ? <span className="tprio task__blocked">{t("blocked")}</span> : null}
                          </div>
                          <b className="task__t">{x.title || "—"}</b>
                          {x.description ? <p className="task__desc">{x.description}</p> : null}
                          <div className="task__meta">
                            {x.caseTitle ? <span className="pipe__meta"><IconBriefcase aria-hidden="true" />{x.caseTitle}</span> : null}
                            {x.dueDate ? <span className={`pipe__meta${overdue ? " task__due--over" : ""}`}>{overdue ? <IconAlert aria-hidden="true" /> : <IconCalendar aria-hidden="true" />}<span className="sr-only">{t("due")}: </span>{fmtDue(x.dueDate, locale)}</span> : null}
                          </div>
                          {x.checklist?.length ? (
                            <div className="task__prog" title={t("checklistCount", { done, total: x.checklist.length })}>
                              <span className="task__bar"><i style={{ width: `${Math.round((done / x.checklist.length) * 100)}%` }} /></span>
                              <small className="sx-num">{done}/{x.checklist.length}</small>
                            </div>
                          ) : null}
                          {readOnly ? null : <div className="pipe__actions">
                            <button className="pipe__mv" disabled={si === 0 || busy === x.id} onClick={() => move(x, -1)} aria-label={t("back")}><IconChevronLeft /></button>
                            <span className="task__tools">
                              <button type="button" className="aitem__act" onClick={() => setEditing(x)} aria-label={t("edit")} title={t("edit")}><IconEdit /></button>
                              <button type="button" className={`aitem__act${blocked ? " on" : ""}`} onClick={() => void toggleBlocked(x)} aria-label={t("toggleBlocked")} title={t("toggleBlocked")} disabled={busy === x.id}><IconAlert /></button>
                              <button type="button" className="aitem__act aitem__act--danger" onClick={() => void askDelete(x)} aria-label={t("delete")} title={t("delete")} disabled={busy === x.id}><IconTrash /></button>
                            </span>
                            <button className="pipe__mv" disabled={si === STAGES.length - 1 || busy === x.id} onClick={() => move(x, 1)} aria-label={t("fwd")}><IconChevronRight /></button>
                          </div>}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </ScrollCue>
      )}

      </section>
      <TaskModal
        target={readOnly ? null : editing}
        onClose={() => setEditing(null)}
        onForbidden={() => (setReadOnly(true), setEditing(null))}
        onSaved={(x, isNew) => {
          res.setData((cur) => (isNew ? [x, ...cur] : cur.map((y) => (y.id === x.id ? x : y))));
          setEditing(null);
          void res.refresh();
        }}
      />
    </div>
  );
}

function TaskModal({ target, onClose, onSaved, onForbidden }: { target: WorkTask | "new" | null; onClose: () => void; onSaved: (x: WorkTask, isNew: boolean) => void; onForbidden: () => void }) {
  const t = useTranslations("portal.tasks");
  const ta = useTranslations("agent");
  const isNew = target === "new";
  const [form, setForm] = useState<Form & { key: string }>({ ...EMPTY, key: "" });
  // Re-seed the form when another task opens (compared during render).
  const key = target === null ? "" : isNew ? "new" : target.id;
  if (target !== null && form.key !== key) {
    setForm(isNew ? { ...EMPTY, key } : { key, title: target.title, priority: target.priority || "medium", due: (target.dueDate ?? "").slice(0, 10), description: target.description ?? "", caseTitle: target.caseTitle ?? "", checklist: (target.checklist ?? []).map((c) => `${c.done ? "[x] " : ""}${c.text}`).join("\n") });
  }
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  // The agent may fill this form (prefill, §H.4/I.5); it never saves it.
  const open = target !== null;
  const byAgent = useAgentPrefill(FORM);
  const field = (name: string) => (open ? `${FORM}.${name}` : "");
  useAiField(field("title"), { get: () => form.title, set: (v) => set({ title: v.slice(0, 200) }) });
  useAiField(field("due"), { get: () => form.due, set: (v) => set({ due: /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : form.due }) });
  useAiField(field("description"), { get: () => form.description, set: (v) => set({ description: v.slice(0, 2000) }) });
  useAiField(field("case"), { get: () => form.caseTitle, set: (v) => set({ caseTitle: v.slice(0, 200) }) });
  useAiField(field("priority"), { get: () => form.priority, set: (v) => (["low", "medium", "high"].includes(v) ? set({ priority: v }) : undefined) });
  useEffect(() => {
    if (!open) clearAgentPrefill(FORM);
  }, [open]);
  const checklist = form.checklist.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => ({ text: l.replace(/^\[(x| )\]\s*/i, ""), done: /^\[x\]/i.test(l) }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || !form.title.trim()) return;
    setSaving(true);
    const nid = isNew ? "task-new" : `task-${(target as WorkTask).id}`;
    try {
      const body = { title: form.title.trim(), priority: form.priority, due_date: form.due || undefined, description: form.description.trim() || undefined, case_title: form.caseTitle.trim() || undefined, checklist };
      const x = isNew ? await createTask(body) : await updateTask((target as WorkTask).id, body);
      notify.success(isNew ? t("created") : t("saved"), { id: nid, body: x.title || body.title });
      onSaved(x, isNew);
    } catch (err) {
      if (isForbidden(err)) {
        notify.error(t("forbidden"), { id: nid });
        onForbidden();
      } else notify.error(isNew ? t("createFailed") : t("saveFailed"), { id: nid, error: err, map: { 403: t("forbidden") } });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={target !== null} onClose={onClose} title={isNew ? t("add") : t("editTitle")}>
      <form className="cform" style={{ maxWidth: "none" }} onSubmit={submit} data-ai-id={FORM}>
        {byAgent ? (
          <p className="agt-prefill" role="status" data-ai-id={`${FORM}.agent-note`}>
            <IconSparkle aria-hidden="true" />
            <span>{ta("prefill")}</span>
          </p>
        ) : null}
        <div>
          <label>{t("taskTitle")}</label>
          <input value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder={t("taskTitlePh")} required maxLength={200} data-ai-id={`${FORM}.title`} />
        </div>
        <div className="cform__row2">
          <div>
            <label>{t("priorityLabel")}</label>
            <Select value={form.priority} onChange={(v) => set({ priority: v })} options={["low", "medium", "high"].map((p) => ({ value: p, label: t(`priority.${p}`) }))} ariaLabel={t("priorityLabel")} />
          </div>
          <div>
            <label>{t("due")}</label>
            <DatePicker value={form.due} onChange={(v) => set({ due: v })} placeholder={t("due")} ariaLabel={t("due")} />
          </div>
        </div>
        <div>
          <label>{t("caseTitle")}</label>
          <input value={form.caseTitle} onChange={(e) => set({ caseTitle: e.target.value })} placeholder={t("caseTitlePh")} />
        </div>
        <div>
          <label>{t("description")}</label>
          <textarea rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} maxLength={2000} data-ai-id={`${FORM}.description`} />
        </div>
        <div>
          <label>{t("checklist")}</label>
          <textarea rows={3} value={form.checklist} onChange={(e) => set({ checklist: e.target.value })} placeholder={t("checklistPh")} />
          <p className="rf__hint">{t("checklistHint")}</p>
        </div>
        <button className="btn btn--pri btn--full" type="submit" disabled={saving || !form.title.trim()} data-ai-id={`${FORM}.submit`}>{saving ? t("saving") : t("save")}</button>
      </form>
    </Modal>
  );
}
