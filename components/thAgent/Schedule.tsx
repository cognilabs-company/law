"use client";

import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { notify } from "@/lib/toast";
import Select from "@/components/Select";
import TimePicker from "@/components/TimePicker";
import DatePicker from "@/components/DatePicker";
import { IconBell, IconCalendar, IconClock, IconEye, IconPhone } from "@/components/icons";
import { AppWindow, ArrowRight, BellRing, MoonStar, Phone, PhoneCall, Send, Sun, X, type LucideIcon } from "lucide-react";
import { Tile } from "@/components/ui/fresh";
import { DayTile } from "./PlannerCard";
import { errKey, errText, outreach, useHold, write, type Schedule } from "./model";
import { Head, Pick, Rule, Wait } from "./bits";
import { HORIZON, addDays, nextDelivery, offeredChannels, oneOffs, pausedUntil, slotOn, tkToday, tkWhen, useDesk, type SlotName } from "./plan";

import { humanText } from "@/lib/humanText";
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const SLOTS = ["briefing", "evening"] as const;

const CH: Record<string, LucideIcon> = { in_app: AppWindow, push: BellRing, telegram: Send, in_app_call: PhoneCall, phone: Phone };

function Channels({ value, set, label, invalid, offer }: { value: string[]; set: (v: string[]) => void; label: string; invalid?: boolean; offer: readonly string[] }) {
  const t = useTranslations("thAgent.schedule");
  return (
    <div className="tha-picks" role="group" aria-label={label}>
      {offer.map((key) => {
        const Icon = CH[key] ?? BellRing;
        return (
          <Pick key={key} invalid={invalid} on={value.includes(key)} icon={<Icon aria-hidden="true" />} onChange={(v) => set(v ? [...value, key] : value.filter((c) => c !== key))}>
            {t(`ch.${key}`)}
          </Pick>
        );
      })}
    </div>
  );
}

// The recurring timetable alone; one-off changes are written on their own.
function body(s: Schedule) {
  const { briefing_opt_in, briefing_time, briefing_channels, evening_opt_in, evening_time, evening_channels, work_days, work_start, work_end, quiet_start, quiet_end, calls_enabled, phone_consent } = s;
  return { briefing_opt_in, briefing_time, briefing_channels, evening_opt_in, evening_time, evening_channels, work_days, work_start, work_end, quiet_start, quiet_end, calls_enabled, phone_consent };
}

function Hours({ value, calls, reload }: { value: Schedule; calls: boolean; reload: () => void }) {
  const t = useTranslations("thAgent.schedule");
  const te = useTranslations("thAgent.err");
  const [s, set] = useState<Schedule>({ ...value, work_days: value.work_days ?? [], briefing_channels: value.briefing_channels ?? [], evening_channels: value.evening_channels ?? [] });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ slot: string; text: string; failed?: boolean }>();
  const [reading, setReading] = useState("");
  const offer = offeredChannels(value, calls);
  // Said on the field itself, and nothing half-set is saved.
  const lacks = (which: (typeof SLOTS)[number]) => (!s[`${which}_opt_in`] ? "" : !s[`${which}_time`] ? "needTime" : !s[`${which}_channels`].length ? "needChannel" : "");
  const hoursBad = !!s.work_start && !!s.work_end && s.work_end <= s.work_start;
  const bad = hoursBad || SLOTS.some((w) => !!lacks(w));
  const dirty = JSON.stringify(body(s)) !== JSON.stringify(body({ ...value, work_days: value.work_days ?? [], briefing_channels: value.briefing_channels ?? [], evening_channels: value.evening_channels ?? [] }));

  async function save() {
    setBusy(true);
    try {
      await write(`${outreach}/settings`, body(s), "PUT");
      notify.success(t("saved"));
      reload();
    } catch (e) {
      notify.error(errText(te, e));
      if (errKey(e) === "stale") reload();
    } finally {
      setBusy(false);
    }
  }
  async function today(which: "morning" | "evening") {
    if (reading) return;
    setReading(which);
    setPreview(undefined);
    try {
      const r = await http<{ text?: string }>(`${outreach}/briefing/today?slot=${which}`);
      setPreview({ slot: which, text: r.text || t("previewEmpty") });
    } catch (e) {
      const k = errKey(e);
      setPreview({ slot: which, text: te(k === "generic" ? "load" : k), failed: true });
    } finally {
      setReading("");
    }
  }

  return (
    <>
      <section className="lx-card lxp-main tha-sched" aria-labelledby="tha-sched-h" data-unsaved={dirty}>
        <Head id="tha-sched-h" icon={<IconClock />} title={t("title")} lead={t("lead")} />
        <div className="tha-slots">
          {SLOTS.map((which) => {
            const flag = `${which}_opt_in` as const;
            const time = `${which}_time` as const;
            const list = `${which}_channels` as const;
            const api = which === "briefing" ? "morning" : "evening";
            return (
              <fieldset key={which} className={`tha-slot${s[flag] ? " is-on" : ""}`}>
                <legend className="sr-only">{t(`slot.${which}`)}</legend>
                <div className="tha-slot__h">
                  <Tile tone={which === "briefing" ? "amber" : "violet"} solid={!!s[flag]} px={46}>{which === "briefing" ? <Sun /> : <MoonStar />}</Tile>
                  <b aria-hidden="true">{t(`slot.${which}`)}</b>
                  <button type="button" role="switch" aria-checked={!!s[flag]} aria-label={`${t("receive")}: ${t(`slot.${which}`)}`} className="tha-sw" onClick={() => set({ ...s, [flag]: !s[flag] })}><i aria-hidden="true" /></button>
                </div>
                <div className="tha-slot__t">
                  <TimePicker value={s[time] || ""} onChange={(v) => set({ ...s, [time]: v })} placeholder="--:--" ariaLabel={t("timeOf", { slot: t(`slot.${which}`) })} />
                  <button type="button" className="tha-ico" disabled={!!reading} aria-busy={reading === api} aria-label={reading === api ? t("todayBusy") : t("today")} title={t("today")} onClick={() => void today(api)}>
                    <IconEye aria-hidden="true" />
                  </button>
                </div>
                <Channels value={s[list]} set={(v) => set({ ...s, [list]: v })} label={t("channelsOf", { slot: t(`slot.${which}`) })} invalid={lacks(which) === "needChannel"} offer={offer} />
                {lacks(which) ? <small className="tha-danger" role="alert">{t(lacks(which))}</small> : null}
                {preview?.slot === api && preview.failed ? <p className="tha-warn" role="alert">{preview.text}</p> : preview?.slot === api ? <blockquote className="tha-quote">{preview.text}</blockquote> : null}
              </fieldset>
            );
          })}
        </div>

        <div className="tha-hrs">
          <div className="tha-slot">
            <h3 className="tha-sub">{t("workDays")}</h3>
            <div className="tha-days" role="group" aria-label={t("workDays")}>
              {DAYS.map((d) => (
                <button key={d} type="button" aria-pressed={s.work_days.includes(d)} onClick={() => set({ ...s, work_days: s.work_days.includes(d) ? s.work_days.filter((n) => n !== d) : [...s.work_days, d].sort() })}>{t(`day.${d}`)}</button>
              ))}
            </div>
            <Span from="work_start" to="work_end" s={s} set={set} />
          </div>
          <div className="tha-slot">
            <div className="tha-quiet">
              <Span from="quiet_start" to="quiet_end" s={s} set={set} icon={<MoonStar aria-hidden="true" />} />
            </div>
          </div>
        </div>
        {hoursBad ? <small className="tha-danger" role="alert">{t("hoursOrder")}</small> : null}
        {offer.includes("in_app_call") || offer.includes("phone") ? (
          <div className="tha-rules">
            {offer.includes("in_app_call") ? <Rule on={!!s.calls_enabled} onChange={(calls_enabled) => set({ ...s, calls_enabled })} icon={<PhoneCall />}>{t("callsEnabled")}</Rule> : null}
            {offer.includes("phone") ? <Rule on={!!s.phone_consent} onChange={(phone_consent) => set({ ...s, phone_consent })} icon={<Phone />} hint={t("phoneHint")}>{t("phoneConsent")}</Rule> : null}
          </div>
        ) : null}
        <div className={`tha-save${dirty ? " is-dirty" : ""}`}>
          <small>{dirty ? t(bad ? "fixFirst" : "unsaved") : ""}</small>
          <button type="button" className="btn btn--pri" disabled={busy || !dirty || bad} onClick={() => void save()}>{t("save")}</button>
        </div>
      </section>
    </>
  );
}

// From one time to another, on one line.
type SpanKey = "work_start" | "work_end" | "quiet_start" | "quiet_end";
function Span({ from, to, s, set, icon = <ArrowRight aria-hidden="true" /> }: { from: SpanKey; to: SpanKey; s: Schedule; set: (s: Schedule) => void; icon?: ReactNode }) {
  const t = useTranslations("thAgent.schedule");
  const one = (k: SpanKey) => (
    <div className="tha-field">
      <span>{t(`f.${k}`)}</span>
      <TimePicker value={s[k] || ""} onChange={(v) => set({ ...s, [k]: v })} placeholder="--:--" ariaLabel={t(`f.${k}`)} />
    </div>
  );
  return <div className="tha-span">{one(from)}{icon}{one(to)}</div>;
}

// "HH:mm" channels in words; none means that day's report is skipped.
function useDeliveryText() {
  const t = useTranslations("thAgent.schedule");
  return (channels: string[]) => (channels.length ? channels.map((c) => (t.has(`ch.${c}`) ? t(`ch.${c}`) : humanText(c))).join(", ") : t("skipped"));
}
const slotKey = (s: SlotName) => (s === "evening" ? "slot.evening" : "slot.briefing") as "slot.evening" | "slot.briefing";

// What will really be sent next: one-off changes over the timetable, in
// Tashkent time. The server still applies quiet and working hours.
function Next({ value }: { value: Schedule }) {
  const t = useTranslations("thAgent.schedule");
  const locale = useLocale();
  const channels = useDeliveryText();
  const next = nextDelivery(value);
  return (
    <section className="lx-card lxp-main tha-next" aria-labelledby="tha-next-h">
      <h2 id="tha-next-h" className="tha-sub"><IconBell aria-hidden="true" />{t("nextTitle")}</h2>
      {next ? (
        <div className="tha-tick" role="status">
          <DayTile day={next.date} />
          <div className="tha-tick__m">
            <b>{t(slotKey(next.slot))}{next.once ? <span className="tha-tag">{t("onceTag")}</span> : null}</b>
            <span><IconClock aria-hidden="true" /><strong className="sx-num">{next.time}</strong></span>
            <span><IconBell aria-hidden="true" />{channels(next.channels)}</span>
            <span className="sr-only">{tkWhen(next.date, locale)}</span>
          </div>
        </div>
      ) : (
        <p className="tha-mute" role="status">{t("nextNone")}</p>
      )}
      {next?.quiet ? <p className="tha-warn">{t("nextQuiet")}</p> : null}
    </section>
  );
}

// "Do not call me until 15:00", said to the agent: calls wait until then, and
// it can be taken back here.
function Paused({ until, reload }: { until: string; reload: () => void }) {
  const t = useTranslations("thAgent.schedule");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [held, hold] = useHold();
  async function resume() {
    setBusy(true);
    try {
      await write(`${outreach}/settings`, { calls_paused_until: "" }, "PUT");
      notify.success(t("resumed"));
    } catch (e) {
      notify.error(errText(te, e));
      hold(e);
    } finally {
      setBusy(false);
      reload();
    }
  }
  return (
    <section className="lx-card lxp-main tha-paused" aria-label={t("calls")}>
      <div className="tha-row">
        <p className="tha-info tha-row__grow" role="status">
          <IconPhone aria-hidden="true" />
          {t("paused", { at: tkWhen(until, locale) })}
        </p>
        <button type="button" className="btn btn--line btn--sm" disabled={busy || held} onClick={() => void resume()}>{t("resume")}</button>
      </div>
    </section>
  );
}

// One delivery on one day, apart from the timetable above. Only the override
// is written; the regular time and channels are never part of the request.
function Once({ value, calls, reload }: { value: Schedule; calls: boolean; reload: () => void }) {
  const t = useTranslations("thAgent.schedule");
  const te = useTranslations("thAgent.err");
  const locale = useLocale();
  const channels = useDeliveryText();
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState<SlotName>("morning");
  const [time, setTime] = useState("");
  const [once, setOnce] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [held, hold] = useHold();
  const today = tkToday();
  const list = oneOffs(value);
  const usual = date ? slotOn({ ...value, overrides: {}, override_times: {} }, date, slot) : null;

  async function send(override: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      await write(`${outreach}/settings`, { override }, "PUT");
      notify.success(done);
      setDate("");
      setTime("");
      setOnce([]);
      reload();
    } catch (e) {
      notify.error(errText(te, e));
      hold(e);
      // Unknown or stale: read the settings again, never send twice.
      if (!["invalid", "busy"].includes(errKey(e))) reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lx-card lxp-main tha-once" aria-labelledby="tha-once-h" data-unsaved={!!date}>
      <Head id="tha-once-h" tone="teal" icon={<IconCalendar />} title={t("onceTitle")} />
      <div className="tha-times">
        <div className="tha-field">
          <span>{t("date")}</span>
          <DatePicker value={date} onChange={setDate} min={today} max={addDays(today, HORIZON)} placeholder={t("datePh")} ariaLabel={t("date")} />
        </div>
        <div className="tha-field">
          <span id="tha-once-slot">{t("report")}</span>
          <Select labelId="tha-once-slot" value={slot} onChange={(v) => setSlot(v as SlotName)} options={[{ value: "morning", label: t("slot.briefing") }, { value: "evening", label: t("slot.evening") }]} />
        </div>
        <div className="tha-field">
          <span>{t("onceTime")}</span>
          <TimePicker value={time} onChange={setTime} placeholder={usual?.time || "--:--"} ariaLabel={t("onceTime")} disabled={!date || !once.length} />
        </div>
      </div>
      <Channels value={once} set={setOnce} label={t("onceChannels")} offer={offeredChannels(value, calls)} />
      {usual ? <p className="tha-mute">{t("usual", { time: usual.time || "—", channels: usual.channels.length ? channels(usual.channels) : t("usualNone") })}</p> : null}
      <div className="tha-save">
        <small>{once.length ? t("onceOnly") : t("onceSkip")}</small>
        <button type="button" className="btn btn--pri" disabled={busy || held || !date} onClick={() => void send({ date, slot, channels: once, ...(once.length && time ? { time } : {}) }, t("overrideSaved"))}>{once.length ? t("onceApply") : t("onceSkipBtn")}</button>
      </div>
      {list.length ? (
        <>
          <h3 className="tha-sub">{t("onceList")}</h3>
          <ul className="tha-list">
            {list.map((o) => (
              <li key={o.date + o.slot} className="tha-item">
                <Tile tone={o.slot === "evening" ? "violet" : "amber"} px={38}>{o.slot === "evening" ? <MoonStar /> : <Sun />}</Tile>
                <div className="tha-item__t">
                  <b>{tkWhen(o.date, locale)}{o.channels.length && o.time ? `, ${o.time}` : ""}</b>
                  <small>{t(slotKey(o.slot))} · {channels(o.channels)}</small>
                </div>
                <button type="button" className="tha-ico tha-ico--quiet" aria-label={t("onceRemove")} title={t("onceRemove")} disabled={busy || held} onClick={() => void send({ date: o.date, slot: o.slot, reset: true }, t("onceRemoved"))}><X aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

// `calls`: this account's agent really can call in the app.
export function SchedulePanel({ calls }: { calls: boolean }) {
  const q = useDesk<{ settings: Schedule }>(`${outreach}/settings`);
  const s = q.data?.settings;
  if (!s) {
    return (
      <section className="lx-card lxp-main">
        <Wait {...q} />
      </section>
    );
  }
  const until = pausedUntil(s);
  // The timetable form restarts only when the timetable itself changed, so a
  // one-off change never drops what is being edited there.
  return (
    <>
      {until ? <Paused until={until} reload={q.reload} /> : null}
      <Next value={s} />
      <Hours key={JSON.stringify(body(s))} value={s} calls={calls} reload={q.reload} />
      <Once value={s} calls={calls} reload={q.reload} />
    </>
  );
}
