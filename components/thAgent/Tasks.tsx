"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { notify } from "@/lib/toast";
import DatePicker from "@/components/DatePicker";
import TimePicker from "@/components/TimePicker";
import { EmptyState } from "@/components/portal/DataState";
import { IconBell, IconCheck, IconClipboardList, IconEdit, IconPlus } from "@/components/icons";
import { BellOff, BellRing, Check, Hourglass } from "lucide-react";
import { Tile } from "@/components/ui/fresh";
import { dueIso, errKey, useData, write, type AgentTask } from "./model";
import { Head, Pick, Wait, useAim, type Aim } from "./bits";
import { pingDesk, tk, tkToday, tkWhen } from "./plan";

// The agent's tasks (scoped to the selected order when there is one) and,
// in the general view, the reminders still scheduled.
export function Tasks({ order, aim }: { order: string; aim?: Aim }) {
  const t = useTranslations("thAgent.tasks");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const tasks = useData<{ items: AgentTask[] }>(`/agent/tasks?limit=100${order ? `&order_id=${encodeURIComponent(order)}` : ""}`);
  const reminders = useData<{ items: AgentTask[] }>(order ? null : "/agent/reminders?status=scheduled&limit=100");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [remind, setRemind] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState("");
  const missed = useAim(aim, !!tasks.data);

  // One idempotency key per draft: a retry of the same draft is the same task.
  const touch = () => setRequestId("");
  async function add() {
    const key = requestId || crypto.randomUUID();
    setRequestId(key);
    setBusy("new");
    const due = dueIso(date, time);
    try {
      await write("/agent/tasks", { title: title.trim(), order_id: order || undefined, client_request_id: key, due_at: due || undefined, reminder_minutes_before: due && remind ? 15 : undefined });
      setRequestId("");
      setTitle("");
      setDate("");
      setTime("");
      setRemind(false);
      notify.success(t("added"));
      tasks.reload();
      reminders.reload();
      pingDesk();
    } catch (e) {
      notify.error(te(errKey(e)));
    } finally {
      setBusy("");
    }
  }
  async function done(id: string) {
    setBusy(id);
    try {
      await write(`/agent/tasks/${encodeURIComponent(id)}`, { status: "done" }, "PATCH");
      tasks.reload();
      reminders.reload();
      pingDesk();
    } catch (e) {
      notify.error(te(errKey(e)));
    } finally {
      setBusy("");
    }
  }
  function saved() {
    setEditing("");
    notify.success(t("saved"));
    tasks.reload();
    reminders.reload();
    pingDesk();
  }
  async function cancel(id: string) {
    setBusy(id);
    try {
      await write(`/agent/reminders/${encodeURIComponent(id)}/cancel`, {});
      notify.success(t("reminderCancelled"));
      reminders.reload();
    } catch (e) {
      notify.error(te(errKey(e)));
    } finally {
      setBusy("");
    }
  }
  const list = tasks.data?.items ?? [];
  return (
    <>
      <section className="lx-card lxp-main tha-tasks" aria-labelledby="tha-tasks-h" data-unsaved={!!title.trim()}>
        <Head id="tha-tasks-h" tone="teal" icon={<IconClipboardList />} title={t("title")} />
        <div className="tha-add">
          <input value={title} maxLength={300} placeholder={t("namePh")} aria-label={t("name")} onChange={(e) => (setTitle(e.target.value), touch())} />
          <DatePicker value={date} min={tkToday()} onChange={(v) => (setDate(v), touch())} placeholder={t("datePh")} ariaLabel={t("date")} />
          <TimePicker value={time} onChange={(v) => (setTime(v), touch())} placeholder="--:--" ariaLabel={t("time")} disabled={!date} />
          <button type="button" className="btn btn--pri" disabled={!!busy || !title.trim()} onClick={() => void add()}>
            <IconPlus aria-hidden="true" />
            {t("add")}
          </button>
          {date ? <Pick on={remind} icon={<BellRing aria-hidden="true" />} onChange={(v) => (setRemind(v), touch())}>{t("remind")}</Pick> : null}
        </div>
        {missed ? <p className="tha-warn" role="alert">{t("notFound")}</p> : null}
        {!tasks.data ? (
          <Wait {...tasks} />
        ) : !list.length ? (
          <EmptyState icon={<IconClipboardList />} title={t("empty")} text={t("emptyText")} />
        ) : (
          <ul className="tha-list">
            {list.map((x) => {
              const open = ["open", "in_progress"].includes(x.status);
              if (open && editing === x.id) return <li key={x.id} className="tha-item tha-item--edit"><EditTask task={x} onSaved={saved} onClose={() => setEditing("")} /></li>;
              return (
                <li key={x.id} data-aim={`task:${x.id}`} tabIndex={-1} className={`tha-item${open ? "" : " is-done"}${open && late(x.due_at) ? " is-late" : ""}`}>
                  {open ? (
                    <button type="button" className="tha-tickbox" aria-label={`${t("markDone")}: ${x.title}`} title={t("markDone")} disabled={busy === x.id} onClick={() => void done(x.id)}><Check aria-hidden="true" /></button>
                  ) : (
                    <span className={`tha-tickbox${x.status === "done" ? " is-on" : ""}`} aria-hidden="true">{x.status === "done" ? <Check /> : <BellOff />}</span>
                  )}
                  <div className="tha-item__t">
                    <b>{x.title}</b>
                    <small>{open ? null : `${x.status === "done" ? t("done") : t("cancelled")} · `}{x.due_at ? t("due", { at: tkWhen(x.due_at, locale) }) : t("noDue")}</small>
                  </div>
                  {open ? (
                    <button type="button" className="tha-ico tha-ico--quiet" aria-label={`${t("edit")}: ${x.title}`} title={t("edit")} onClick={() => setEditing(x.id)}>
                      <IconEdit aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {!order ? (
        <section className="lx-card lxp-main tha-rem" aria-labelledby="tha-rem-h">
          <Head id="tha-rem-h" tone="amber" icon={<IconBell />} title={t("remTitle")} />
          {!reminders.data ? (
            <Wait {...reminders} rows={2} />
          ) : !reminders.data.items?.length ? (
            <p className="tha-mute">{t("remEmpty")}</p>
          ) : (
            <ul className="tha-list">
              {reminders.data.items.map((r) => (
                <li key={r.id} className="tha-item">
                  <Tile tone="amber" px={38}><Hourglass /></Tile>
                  <div className="tha-item__t">
                    <b>{r.title}</b>
                    {r.remind_at ? <small>{tkWhen(r.remind_at, locale)}</small> : null}
                  </div>
                  <button type="button" className="tha-ico tha-ico--quiet" aria-label={`${t("cancelReminder")}: ${r.title}`} title={t("cancelReminder")} disabled={busy === r.id} onClick={() => void cancel(r.id)}><BellOff aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </>
  );
}

const late = (due?: string | null) => (tk(due)?.ms ?? Infinity) < Date.now();

// One task being changed: only what was changed is sent. Without a due time
// there is nothing to remind of, so the reminder goes with it.
function EditTask({ task, onSaved, onClose }: { task: AgentTask; onSaved: () => void; onClose: () => void }) {
  const t = useTranslations("thAgent.tasks");
  const te = useTranslations("thAgent.err");
  const was = tk(task.due_at);
  const before = task.reminder_minutes_before ?? null;
  const [title, setTitle] = useState(task.title);
  const [date, setDate] = useState(was?.day ?? "");
  const [time, setTime] = useState(was?.hm ?? "");
  const [remind, setRemind] = useState(before !== null);
  const [busy, setBusy] = useState(false);
  const dueChanged = date !== (was?.day ?? "") || (!!date && time !== (was?.hm ?? ""));
  const minutes = date && remind ? (before ?? 15) : null;
  const change = {
    ...(title.trim() !== task.title ? { title: title.trim() } : {}),
    ...(dueChanged ? { due_at: dueIso(date, time) || null } : {}),
    ...(minutes !== before ? { reminder_minutes_before: minutes } : {}),
  };
  const dirty = Object.keys(change).length > 0;
  async function save() {
    setBusy(true);
    try {
      await write(`/agent/tasks/${encodeURIComponent(task.id)}`, change, "PATCH");
      onSaved();
    } catch (e) {
      notify.error(te(errKey(e)));
      setBusy(false);
    }
  }
  return (
    <form
      className="tha-new tha-new--task"
      aria-label={t("edit")}
      data-unsaved={dirty}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && dirty && title.trim()) void save();
      }}
    >
      <label className="tha-field tha-field--block">
        <span>{t("name")}</span>
        <input autoFocus value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="tha-times">
        <div className="tha-field">
          <span>{t("date")}</span>
          <DatePicker value={date} min={was && was.day < tkToday() ? was.day : tkToday()} onChange={setDate} placeholder={t("datePh")} ariaLabel={t("date")} />
        </div>
        <div className="tha-field">
          <span>{t("time")}</span>
          <TimePicker value={time} onChange={setTime} placeholder="--:--" ariaLabel={t("time")} disabled={!date} />
        </div>
      </div>
      <div className="tha-row">
        {date ? (
          <Pick on={remind} onChange={setRemind} icon={<BellRing aria-hidden="true" />}>
            {before !== null && before !== 15 ? t("remindN", { n: before }) : t("remind")}
          </Pick>
        ) : null}
        <span className="tha-row__grow" />
        <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={onClose}>{t("cancel")}</button>
        <button type="submit" className="btn btn--pri btn--sm" disabled={busy || !dirty || !title.trim()}>
          <IconCheck aria-hidden="true" />
          {t("save")}
        </button>
      </div>
    </form>
  );
}
