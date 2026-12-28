"use client";

import { useId, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import DatePicker from "@/components/DatePicker";
import Segmented from "@/components/ui/Segmented";
import type { BackendOrder } from "@/lib/services/backend";
import { AlertTriangle, ArrowRight, CalendarClock, CalendarX2, Check, ChevronDown, ClipboardCheck, Clock3, Gavel, Hourglass, ListChecks, UserRound, type LucideIcon } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";
import { root } from "./model";
import { CaseName, Wait, useAim, type Aim } from "./bits";
import { orderLabel } from "./Inbox";
import { shortDate } from "@/lib/date";
import { HORIZON, WATCH_KINDS, addDays, conflictCount, dayOffset, groupWatch, tk, tkToday, tkWhen, useDesk, watchTarget, type Agenda, type AgendaEvent, type WatchItem, type WatchTarget } from "./plan";

const MORE = 3;
// Only whether the overview is folded is remembered, never what is in it.
const FOLD = "lexgo_th_plan_fold";
const folded = () => {
  try {
    // Until the person says otherwise, a phone opens on the conversation.
    return (localStorage.getItem(FOLD) ?? (window.matchMedia("(max-width:900px)").matches ? "1" : "0")) === "1";
  } catch {
    return false;
  }
};

const KIND: Record<string, LucideIcon> = { overlap: CalendarX2, late_task: ListChecks, legal_deadline: Gavel, review: ClipboardCheck, requested: ClipboardCheck, human: UserRound, idle: Hourglass, order_due: CalendarClock };
const TONE: Record<string, Tone> = { now: "rose", waiting: "blue", today: "amber", later: "teal", check: "slate" };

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
    <section className={`lx-card tha-plan${open ? "" : " is-folded"}`} aria-labelledby="tha-plan-h">
      <div className="tha-plan__top">
        <Tile tone={items.length ? "rose" : "blue"} solid px={40}><CalendarClock /></Tile>
        <div className="tha-plan__t">
          <h2 id="tha-plan-h">{t("title")}</h2>
          {!open && agenda.data ? <small><Glance data={agenda.data} /></small> : null}
        </div>
        {!open && items.length ? <span className="tha-badge" aria-label={t("queueN", { n: items.length })}>{items.length}</span> : null}
        <button type="button" className="tha-plan__fold" aria-expanded={open} aria-controls={bodyId} aria-label={open ? t("hide") : t("show")} title={open ? t("hide") : t("show")} onClick={fold}>
          <ChevronDown aria-hidden="true" />
        </button>
      </div>
      <div id={bodyId} hidden={!open}>
        <div className="tha-plan__cols">
          <section className="tha-queue" aria-labelledby="tha-queue-h">
            <h3 id="tha-queue-h" className="sr-only">
              {t("queue")}
              {items.length ? ` · ${t("queueN", { n: items.length })}` : ""}
            </h3>
            {watch.error && watch.data ? <p className="tha-mute" role="status">{t("old")}</p> : null}
            {note ? <p className="tha-warn" role="alert">{note}</p> : null}
            {!watch.data ? (
              <Wait {...watch} rows={2} />
            ) : !items.length ? (
              <p className="tha-calm"><Check aria-hidden="true" />{t("queueEmpty")}</p>
            ) : (
              groups.map((g) => {
                const rows = g.items.filter((i) => shown.has(i));
                if (!rows.length) return null;
                return (
                  <div key={g.group} className={`tha-queue__g tha-queue__g--${g.group}`}>
                    <h4 className="sr-only">{t(`group.${g.group}`)}</h4>
                    <ul>
                      {rows.map((i) => (
                        <li key={i.kind + ":" + i.id}>
                          <Alert item={i} tone={TONE[g.group]} order={mine(i.order_id || (watchTarget(i)?.order ?? ""))} untitled={ta("orders.untitled")} onPick={() => pick(i)} />
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })
            )}
            {items.length > MORE ? (
              <button type="button" className="tha-queue__more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                {all ? t("less") : t("more", { n: items.length - MORE })}
                <ChevronDown aria-hidden="true" />
              </button>
            ) : null}
          </section>

          <section className="tha-day" aria-labelledby="tha-day-h">
            <div className="tha-day__bar">
              <h3 id="tha-day-h" className="sr-only">{tkWhen(addDays(today, offset), locale)}</h3>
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

// The day in a line, for the folded plan: what comes next, else when it is free.
function Glance({ data }: { data: Agenda }) {
  const t = useTranslations("thAgent.planner");
  const [now] = useState(() => Date.now());
  const next = (data.events ?? []).find((e) => (tk(e.end || e.start)?.ms ?? 0) >= now);
  const free = tk(data.free_at);
  if (next) return <><b>{tk(next.start)?.hm}</b> {next.title || t("untitledEvent")}</>;
  return <>{free ? t("free", { at: free.hm }) : t("noEvents")}</>;
}

// A moment without its year: everything here is within days of today.
const brief = (v: string, locale: string) => {
  const m = tk(v);
  return m ? [shortDate(m.day, locale), m.hm].filter(Boolean).join(", ") : "";
};

function Alert({ item, order, untitled, tone, onPick }: { item: WatchItem; order?: BackendOrder; untitled: string; tone: Tone; onPick: () => void }) {
  const t = useTranslations("thAgent.planner");
  const locale = useLocale();
  const known = (WATCH_KINDS as readonly string[]).includes(item.kind);
  const at = item.at ? brief(item.at, locale) : "";
  const Icon = KIND[item.kind] ?? AlertTriangle;
  const body = (
    <>
      <Tile tone={tone} solid={tone === "rose"} px={36}><Icon /></Tile>
      <span className="tha-alert__t">
        <b>{t(`kind.${known ? item.kind : "unknown"}`)}</b>
        {order || at ? (
          <small>
            {at ? <span>{t(item.kind === "idle" ? "updated" : "at", { at })}</span> : null}
            {order ? <span><CaseName text={orderLabel(order, untitled)} /></span> : null}
          </small>
        ) : null}
      </span>
    </>
  );
  const tip = known ? t(`advice.${item.kind}`) : undefined;
  if (!watchTarget(item)) return <div className={`tha-alert is-plain t-${tone}`} title={tip}>{body}</div>;
  return (
    <button type="button" className={`tha-alert t-${tone}`} title={tip} onClick={onPick}>
      {body}
      <ArrowRight aria-hidden="true" />
    </button>
  );
}

const HOUR = 68;
const CROWD = 86;
const GAP = 20;
const MIN_PX = 48;
type Placed = { e: AgendaEvent; top: number; height: number; lane: number; lanes: number };

// Where every event stands: hours with something in them are tall, empty
// ones short, and events that overlap share the width side by side.
export function layDay(events: AgendaEvent[], date: string) {
  const rows = events.map((e) => {
    const a = tk(e.start);
    const b = tk(e.end);
    const from = !a ? 0 : a.day < date ? 0 : (a.ms - Date.parse(`${date}T00:00:00+05:00`)) / 60_000;
    const to = !b ? from + 30 : Math.min(1440, (b.ms - Date.parse(`${date}T00:00:00+05:00`)) / 60_000);
    return { e, from: Math.max(0, Math.min(1439, from)), to: Math.max(from + 15, to) };
  });
  const first = Math.floor(Math.min(...rows.map((r) => r.from)) / 60);
  const last = Math.min(24, Math.ceil(Math.max(...rows.map((r) => Math.max(r.to, r.from + 45))) / 60));
  const busy = (h: number) => rows.some((r) => r.from < (h + 1) * 60 && Math.max(r.to, r.from + 45) > h * 60);
  const hours: { h: number; top: number; px: number }[] = [];
  let top = 0;
  for (let h = first; h < last; h++) {
    const px = !busy(h) ? GAP : rows.some((r) => r.e.conflict && r.from < (h + 1) * 60 && r.to > h * 60) ? CROWD : HOUR;
    hours.push({ h, top, px });
    top += px;
  }
  const y = (m: number) => {
    const at = hours.find((x) => m < (x.h + 1) * 60) ?? hours[hours.length - 1];
    return at.top + Math.min(1, Math.max(0, (m - at.h * 60) / 60)) * at.px;
  };
  const out: Placed[] = [];
  let group: Placed[] = [];
  let end = -1;
  const close = () => {
    const lanes = Math.max(0, ...group.map((g) => g.lane + 1));
    group.forEach((g) => (g.lanes = lanes));
    group = [];
  };
  for (const r of [...rows].sort((p, q) => p.from - q.from || q.to - p.to)) {
    const t0 = y(r.from);
    const h = Math.max(r.e.conflict ? 62 : MIN_PX, y(r.to) - t0 - 3);
    if (t0 >= end) close();
    let lane = 0;
    while (group.some((g) => g.lane === lane && g.top + g.height > t0)) lane++;
    const p: Placed = { e: r.e, top: t0, height: h, lane, lanes: 1 };
    group.push(p);
    out.push(p);
    end = Math.max(end, t0 + h);
  }
  close();
  return { hours, height: Math.max(top, ...out.map((o) => o.top + o.height)), place: new Map(out.map((o) => [o.e.id, o])), y, first, last };
}

function Day({ data, aim, mine, untitled, onOpen }: { data: Agenda; aim?: Aim; mine: (id: string) => BackendOrder | undefined; untitled: string; onOpen: (target: WatchTarget) => void }) {
  const t = useTranslations("thAgent.planner");
  const locale = useLocale();
  const events = data.events ?? [];
  const tasks = data.tasks ?? [];
  const clashes = conflictCount(data);
  const free = tk(data.free_at);
  const missed = useAim(aim, true);
  const [now] = useState(() => tk(new Date().toISOString()));
  // Another day's edge of an event is dated, so 23:30–00:30 reads right.
  const clock = (v?: string | null) => {
    const m = tk(v);
    return !m ? "" : m.day === data.date ? m.hm : `${shortDate(m.day, locale)} ${m.hm}`;
  };
  const day = events.length ? layDay(events, data.date) : null;
  const nowMin = now && now.day === data.date ? Number(now.hm.slice(0, 2)) * 60 + Number(now.hm.slice(3)) : -1;
  return (
    <>
      <div className="tha-day__facts">
        {clashes ? (
          <span className="fx-pill t-rose"><CalendarX2 aria-hidden="true" />{t("conflicts", { n: clashes })}</span>
        ) : (
          <span className="fx-pill t-green"><Check aria-hidden="true" />{t("noConflicts")}</span>
        )}
        <span className="fx-pill t-slate"><Clock3 aria-hidden="true" />{free ? t("free", { at: free.hm }) : t("noFree")}</span>
      </div>
      {missed ? <p className="tha-warn" role="alert">{t("eventGone")}</p> : null}
      {day ? (
        <div className="tha-hours" style={{ height: day.height }}>
          {day.hours.map((h) => <span key={h.h} style={{ top: h.top }} aria-hidden="true">{h.px > GAP ? `${String(h.h).padStart(2, "0")}:00` : ""}</span>)}
          {nowMin >= day.first * 60 && nowMin <= day.last * 60 ? <i className="tha-hours__now" style={{ top: day.y(nowMin) }} aria-hidden="true" /> : null}
          <ol className="tha-line" aria-label={t("events")}>
            {events.map((e) => {
              const o = e.order_id ? mine(e.order_id) : undefined;
              const p = day.place.get(e.id)!;
              const end = clock(e.end);
              const inner = (
                <>
                  <small className="tha-line__at">{clock(e.start) || "—"}{end ? ` – ${e.estimated ? "~" : ""}${end}` : ""}</small>
                  <b>{e.title || t("untitledEvent")}</b>
                  {o && p.height >= (e.conflict ? 82 : 64) ? <small className="tha-line__o"><CaseName text={orderLabel(o, untitled)} /></small> : null}
                  {e.conflict ? <span className="sr-only">{t("clash")}</span> : null}
                  {e.estimated ? <span className="sr-only">{t("estimated")}</span> : null}
                </>
              );
              return (
                <li key={e.id} data-aim={`event:${e.id}`} tabIndex={-1} className={e.conflict ? "is-clash" : ""} title={e.estimated ? t("estimatedHint") : undefined} style={{ top: p.top, height: p.height, left: `${(100 * p.lane) / p.lanes}%`, width: `calc(${100 / p.lanes}% - ${p.lane < p.lanes - 1 ? 5 : 0}px)`, "--n": e.conflict || p.height >= 84 ? 2 : 1 } as CSSProperties}>
                  {o ? (
                    <button type="button" onClick={() => onOpen({ type: "order", order: o.id, tab: "case" })}>
                      {inner}
                      <span className="sr-only">{t("openCase")}</span>
                    </button>
                  ) : (
                    <div>{inner}</div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      ) : (
        <p className="tha-calm"><CalendarClock aria-hidden="true" />{t("noEvents")}</p>
      )}
      {tasks.length ? (
        <>
          <h4 className="sr-only">{t("tasks")}</h4>
          <ul className="tha-dues">
            {tasks.map((x) => (
              <li key={x.id}>
                <button type="button" className={`tha-due${x.overdue ? " is-late" : ""}`} onClick={() => onOpen({ type: "task", id: x.id, order: x.order_id && mine(x.order_id) ? x.order_id : "" })}>
                  <i aria-hidden="true" />
                  <span className="tha-due__t">
                    <b>{x.title}</b>
                    <small>{x.due_at ? t("due", { at: brief(x.due_at, locale) }) : t("noDue")}{x.overdue ? ` · ${t("overdue")}` : ""}</small>
                  </span>
                  <ArrowRight aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
