"use client";

import { useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import DatePicker from "@/components/DatePicker";
import Segmented from "@/components/ui/Segmented";
import type { BackendOrder } from "@/lib/services/backend";
import { IconAlert, IconArrowRight, IconBriefcase, IconCalendar, IconChevronDown, IconClipboardCheck, IconClipboardList, IconClock, IconGavel, IconHourglass, IconUser } from "@/components/icons";
import { root } from "./model";
import { CaseName, Head, Wait, useAim, type Aim } from "./bits";
import { orderLabel } from "./Inbox";
import { shortDate } from "@/lib/date";
import { HORIZON, WATCH_KINDS, addDays, conflictCount, dayOffset, groupWatch, tk, tkToday, tkWhen, useDesk, watchTarget, type Agenda, type WatchItem, type WatchTarget } from "./plan";

const MORE = 3;
// Only whether the overview is folded is remembered, never what is in it.
const FOLD = "lexgo_th_plan_fold";
const folded = () => {
  try {
    return localStorage.getItem(FOLD) === "1";
  } catch {
    return false;
  }
};

function KindIcon({ kind }: { kind: string }) {
  if (kind === "overlap") return <IconCalendar />;
  if (kind === "late_task") return <IconClipboardList />;
  if (kind === "legal_deadline") return <IconGavel />;
  if (kind === "review" || kind === "requested") return <IconClipboardCheck />;
  if (kind === "human") return <IconUser />;
  if (kind === "idle") return <IconHourglass />;
  return <IconAlert />;
}

// The work overview above the agent's desk (contract 2026-12-22): what needs
// attention, and one Tashkent day of events and open tasks. Both lists are
// read in parallel and only ever show; nothing is booked or decided here.
export function Planner({ orders, onOpen }: { orders?: BackendOrder[]; onOpen: (target: WatchTarget) => void }) {
  const t = useTranslations("thAgent.planner");
  const ta = useTranslations("thAgent");
  const locale = useLocale();
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(() => !folded());
  const [all, setAll] = useState(false);
  const [aim, setAim] = useState<Aim>();
  const [note, setNote] = useState("");
  const bodyId = useId();
  const watch = useDesk<{ items?: WatchItem[] }>(`${root}/watch`);
  const agenda = useDesk<Agenda>(`${root}/agenda?day_offset=${offset}`);

  const today = tkToday();
  const items = watch.data?.items ?? [];
  const groups = groupWatch(items);
  const shown = new Set((all ? groups : cut(groups, MORE)).flatMap((g) => g.items));
  const mine = (id: string) => orders?.find((o) => o.id === id);

  function fold() {
    setOpen(!open);
    try {
      localStorage.setItem(FOLD, open ? "1" : "0");
    } catch {}
  }

  // A day picked by hand forgets the event an alert pointed at.
  function goDay(n: number) {
    if (n < 0 || n > HORIZON) return;
    setAim(undefined);
    setNote("");
    setOffset(n);
  }

  function pick(i: WatchItem) {
    const to = watchTarget(i);
    if (!to) return;
    setNote("");
    if (to.type === "task") return onOpen({ ...to, order: mine(to.order) ? to.order : "" });
    if (to.type !== "event") {
      // Only an order found among this professional's own is opened.
      if (!mine(to.order)) return setNote(t(orders ? "notYours" : "ordersWait"));
      return onOpen(to);
    }
    const day = tk(to.at)?.day;
    // One that began before midnight is still going on: it is on today's page.
    const next = day ? Math.max(0, dayOffset(day)) : offset;
    if (next > HORIZON) return setNote(t("outOfRange"));
    setOffset(next);
    setAim({ key: `event:${to.id}`, n: (aim?.n ?? 0) + 1 });
  }

  return (
    <section className="lx-card lxp-main tha-plan" aria-labelledby="tha-plan-h">
      <Head id="tha-plan-h" icon={<IconCalendar />} title={t("title")} lead={t("lead")}>
        <button type="button" className="btn btn--line btn--sm tha-plan__fold" aria-expanded={open} aria-controls={bodyId} onClick={fold}>
          {!open && items.length ? <span className="tha-badge" aria-label={t("queueN", { n: items.length })}>{items.length}</span> : null}
          {open ? t("hide") : t("show")}
          <IconChevronDown aria-hidden="true" />
        </button>
      </Head>
      <div id={bodyId} hidden={!open}>
        <div className="tha-plan__cols">
          <section className="tha-queue" aria-labelledby="tha-queue-h">
            <h3 id="tha-queue-h" className="tha-plan__h">
              {t("queue")}
              {items.length ? <span className="tha-count" aria-label={t("queueN", { n: items.length })}>{items.length}</span> : null}
            </h3>
            {watch.error && watch.data ? <p className="tha-mute" role="status">{t("old")}</p> : null}
            {note ? <p className="tha-warn" role="alert">{note}</p> : null}
            {!watch.data ? (
              <Wait {...watch} rows={2} />
            ) : !items.length ? (
              <p className="tha-mute">{t("queueEmpty")}</p>
            ) : (
              groups.map((g) => {
                const rows = g.items.filter((i) => shown.has(i));
                if (!rows.length) return null;
                return (
                  <div key={g.group} className={`tha-queue__g tha-queue__g--${g.group}`}>
                    <h4>{t(`group.${g.group}`)}</h4>
                    <ul>
                      {rows.map((i) => (
                        <li key={i.kind + ":" + i.id}>
                          <Alert item={i} order={mine(i.order_id || (watchTarget(i)?.order ?? ""))} untitled={ta("orders.untitled")} onPick={() => pick(i)} />
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })
            )}
            {items.length > MORE ? (
              <button type="button" className="btn btn--line btn--sm tha-queue__more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                {all ? t("less") : t("more", { n: items.length - MORE })}
              </button>
            ) : null}
          </section>

          <section className="tha-day" aria-labelledby="tha-day-h">
            <div className="tha-day__bar">
              <h3 id="tha-day-h" className="tha-plan__h">{tkWhen(addDays(today, offset), locale)}</h3>
              <Segmented size="sm" label={t("day")} value={offset === 0 ? "0" : offset === 1 ? "1" : null} options={[{ value: "0", label: t("today") }, { value: "1", label: t("tomorrow") }]} onChange={(v) => goDay(Number(v))} />
              <div className="tha-day__pick">
                <DatePicker
                  value={addDays(today, offset)}
                  min={today}
                  max={addDays(today, HORIZON)}
                  placeholder={t("pickDay")}
                  ariaLabel={t("pickDay")}
                  onChange={(v) => goDay(v ? dayOffset(v) : 0)}
                />
              </div>
            </div>
            {agenda.error && agenda.data ? <p className="tha-mute" role="status">{t("old")}</p> : null}
            {!agenda.data ? <Wait {...agenda} rows={3} /> : <Day key={agenda.data.date} data={agenda.data} aim={aim} mine={mine} untitled={ta("orders.untitled")} onOpen={onOpen} />}
          </section>
        </div>
      </div>
    </section>
  );
}

// The first n rows across the groups, in their order.
function cut(groups: ReturnType<typeof groupWatch>, n: number) {
  let left = n;
  return groups.map((g) => {
    const items = g.items.slice(0, Math.max(0, left));
    left -= items.length;
    return { ...g, items };
  });
}

function Alert({ item, order, untitled, onPick }: { item: WatchItem; order?: BackendOrder; untitled: string; onPick: () => void }) {
  const t = useTranslations("thAgent.planner");
  const locale = useLocale();
  const known = (WATCH_KINDS as readonly string[]).includes(item.kind);
  const at = item.at ? tkWhen(item.at, locale) : "";
  const body = (
    <>
      <span className="tha-alert__ic" aria-hidden="true"><KindIcon kind={item.kind} /></span>
      <span className="tha-alert__t">
        <b>{t(`kind.${known ? item.kind : "unknown"}`)}</b>
        {known ? <span>{t(`advice.${item.kind}`)}</span> : null}
        {order || at ? (
          <small>
            {order ? <span><CaseName text={orderLabel(order, untitled)} /></span> : null}
            {at ? <span>{t(item.kind === "idle" ? "updated" : "at", { at })}</span> : null}
          </small>
        ) : null}
      </span>
    </>
  );
  if (!watchTarget(item)) return <div className="tha-alert is-plain">{body}</div>;
  return (
    <button type="button" className="tha-alert" onClick={onPick}>
      {body}
      <IconArrowRight aria-hidden="true" />
    </button>
  );
}

function Day({ data, aim, mine, untitled, onOpen }: { data: Agenda; aim?: Aim; mine: (id: string) => BackendOrder | undefined; untitled: string; onOpen: (target: WatchTarget) => void }) {
  const t = useTranslations("thAgent.planner");
  const locale = useLocale();
  const events = data.events ?? [];
  const tasks = data.tasks ?? [];
  const clashes = conflictCount(data);
  const free = tk(data.free_at);
  const missed = useAim(aim, true);
  // Another day's edge of an event is dated, so 23:30–00:30 reads right.
  const clock = (v?: string | null) => {
    const m = tk(v);
    if (!m) return null;
    return m.day === data.date ? m.hm : <><i>{shortDate(m.day, locale)}</i>{m.hm}</>;
  };
  return (
    <>
      <div className="tha-day__facts">
        {clashes ? (
          <span className="tha-fact tha-fact--bad"><IconAlert aria-hidden="true" />{t("conflicts", { n: clashes })}</span>
        ) : (
          <span className="tha-fact"><IconCalendar aria-hidden="true" />{t("noConflicts")}</span>
        )}
        <span className="tha-fact"><IconClock aria-hidden="true" />{free ? t("free", { at: free.hm }) : t("noFree")}</span>
      </div>
      {missed ? <p className="tha-warn" role="alert">{t("eventGone")}</p> : null}
      {events.length ? (
        <ol className="tha-line" aria-label={t("events")}>
          {events.map((e) => {
            const o = e.order_id ? mine(e.order_id) : undefined;
            const end = clock(e.end);
            return (
              <li key={e.id} data-aim={`event:${e.id}`} tabIndex={-1} className={e.conflict ? "is-clash" : ""}>
                <span className="tha-line__at">
                  <b>{clock(e.start) || "—"}</b>
                  {end ? <small>{end}</small> : null}
                </span>
                <div className="tha-line__b">
                  <b>{e.title || t("untitledEvent")}</b>
                  {o ? <small><CaseName text={orderLabel(o, untitled)} /></small> : null}
                  {e.conflict || e.estimated ? (
                    <span className="tha-line__tags">
                      {e.conflict ? <span className="tha-tag tha-tag--high">{t("clash")}</span> : null}
                      {e.estimated ? <span className="tha-tag" title={t("estimatedHint")}>{t("estimated")}</span> : null}
                    </span>
                  ) : null}
                </div>
                {o ? (
                  <button type="button" className="btn btn--line btn--sm" onClick={() => onOpen({ type: "order", order: o.id, tab: "case" })}>
                    <IconBriefcase aria-hidden="true" />
                    {t("openCase")}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="tha-mute">{t("noEvents")}</p>
      )}
      {events.some((e) => e.estimated) ? <p className="tha-mute">{t("estimatedHint")}</p> : null}
      <h4 className="tha-day__sub">{t("tasks")}</h4>
      {tasks.length ? (
        <ul className="tha-dues">
          {tasks.map((x) => (
            <li key={x.id}>
              <button type="button" className="tha-due" onClick={() => onOpen({ type: "task", id: x.id, order: x.order_id && mine(x.order_id) ? x.order_id : "" })}>
                <span className="tha-due__t">
                  <b>{x.title}</b>
                  <small>{x.due_at ? t("due", { at: tkWhen(x.due_at, locale) }) : t("noDue")}</small>
                </span>
                {x.overdue ? <span className="tha-tag tha-tag--high">{t("overdue")}</span> : null}
                <IconArrowRight aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tha-mute">{t("noTasks")}</p>
      )}
    </>
  );
}
