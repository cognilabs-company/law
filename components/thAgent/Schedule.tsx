"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { http } from "@/lib/http";
import { notify } from "@/lib/toast";
import CheckBox from "@/components/CheckBox";
import Select from "@/components/Select";
import TimePicker from "@/components/TimePicker";
import DatePicker from "@/components/DatePicker";
import { IconCalendar, IconClock, IconEye } from "@/components/icons";
import { CHANNELS, errKey, outreach, useData, write, type Schedule } from "./model";
import { Head, Wait } from "./bits";

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const SLOTS = ["briefing", "evening"] as const;

function Channels({ value, set, label }: { value: string[]; set: (v: string[]) => void; label: string }) {
  const t = useTranslations("thAgent.schedule");
  return (
    <div className="tha-checks" role="group" aria-label={label}>
      {CHANNELS.map((key) => (
        <CheckBox key={key} checked={value.includes(key)} onChange={(v) => set(v ? [...value, key] : value.filter((c) => c !== key))}>
          {t(`ch.${key}`)}
        </CheckBox>
      ))}
    </div>
  );
}

// Every field the server returned is sent back, so nothing it keeps is lost.
function body(s: Schedule) {
  const { briefing_opt_in, briefing_time, briefing_channels, evening_opt_in, evening_time, evening_channels, work_days, work_start, work_end, quiet_start, quiet_end, calls_enabled, phone_consent } = s;
  return { briefing_opt_in, briefing_time, briefing_channels, evening_opt_in, evening_time, evening_channels, work_days, work_start, work_end, quiet_start, quiet_end, calls_enabled, phone_consent };
}

function Hours({ value, reload }: { value: Schedule; reload: () => void }) {
  const t = useTranslations("thAgent.schedule");
  const te = useTranslations("thAgent.err");
  const [s, set] = useState<Schedule>({ ...value, work_days: value.work_days ?? [], briefing_channels: value.briefing_channels ?? [], evening_channels: value.evening_channels ?? [] });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ slot: string; text: string }>();
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState("morning");
  const [once, setOnce] = useState<string[]>([]);
  const dirty = JSON.stringify(body(s)) !== JSON.stringify(body({ ...value, work_days: value.work_days ?? [], briefing_channels: value.briefing_channels ?? [], evening_channels: value.evening_channels ?? [] }));

  async function save() {
    setBusy(true);
    try {
      await write(`${outreach}/settings`, body(s), "PUT");
      notify.success(t("saved"));
      reload();
    } catch (e) {
      notify.error(te(errKey(e)));
      if (errKey(e) === "stale") reload();
    } finally {
      setBusy(false);
    }
  }
  async function override() {
    setBusy(true);
    try {
      await write(`${outreach}/settings`, { override: { date, slot, channels: once } }, "PUT");
      notify.success(t("overrideSaved"));
      setDate("");
      setOnce([]);
    } catch (e) {
      notify.error(te(errKey(e)));
    } finally {
      setBusy(false);
    }
  }
  async function today(which: "morning" | "evening") {
    try {
      const r = await http<{ text?: string }>(`${outreach}/briefing/today?slot=${which}`);
      setPreview({ slot: which, text: r.text || t("previewEmpty") });
    } catch (e) {
      setPreview({ slot: which, text: te(errKey(e)) });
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
              <fieldset key={which} className="tha-slot">
                <legend>{t(`slot.${which}`)}</legend>
                <div className="tha-row">
                  <CheckBox checked={!!s[flag]} onChange={(v) => set({ ...s, [flag]: v })}>{t("receive")}</CheckBox>
                  <span className="tha-row__grow" />
                  <div className="tha-time">
                    <TimePicker value={s[time] || ""} onChange={(v) => set({ ...s, [time]: v })} placeholder="--:--" ariaLabel={t("timeOf", { slot: t(`slot.${which}`) })} />
                  </div>
                </div>
                <Channels value={s[list]} set={(v) => set({ ...s, [list]: v })} label={t("channelsOf", { slot: t(`slot.${which}`) })} />
                <button type="button" className="btn btn--line btn--sm tha-today" onClick={() => void today(api)}>
                  <IconEye aria-hidden="true" />
                  {t("today")}
                </button>
                {preview?.slot === api ? <blockquote className="tha-quote">{preview.text}</blockquote> : null}
              </fieldset>
            );
          })}
        </div>

        <h3 className="tha-sub">{t("workDays")}</h3>
        <div className="tha-checks tha-days" role="group" aria-label={t("workDays")}>
          {DAYS.map((d) => (
            <CheckBox key={d} checked={s.work_days.includes(d)} onChange={(v) => set({ ...s, work_days: v ? [...s.work_days, d].sort() : s.work_days.filter((n) => n !== d) })}>
              {t(`day.${d}`)}
            </CheckBox>
          ))}
        </div>
        <div className="tha-times">
          {(["work_start", "work_end", "quiet_start", "quiet_end"] as const).map((k) => (
            <div key={k} className="tha-field">
              <span>{t(`f.${k}`)}</span>
              <TimePicker value={s[k] || ""} onChange={(v) => set({ ...s, [k]: v })} placeholder="--:--" ariaLabel={t(`f.${k}`)} />
            </div>
          ))}
        </div>
        <h3 className="tha-sub">{t("calls")}</h3>
        <div className="tha-checks tha-checks--col">
          <CheckBox checked={!!s.calls_enabled} onChange={(calls_enabled) => set({ ...s, calls_enabled })} hint={t("callsHint")}>{t("callsEnabled")}</CheckBox>
          <CheckBox checked={!!s.phone_consent} onChange={(phone_consent) => set({ ...s, phone_consent })} hint={t("phoneHint")}>{t("phoneConsent")}</CheckBox>
        </div>
        <div className="tha-row tha-save">
          {dirty ? <small className="tha-row__grow tha-mute">{t("unsaved")}</small> : <span className="tha-row__grow" />}
          <button type="button" className="btn btn--pri btn--sm" disabled={busy || !dirty} onClick={() => void save()}>{t("save")}</button>
        </div>
      </section>

      <section className="lx-card lxp-main tha-once" aria-labelledby="tha-once-h" data-unsaved={!!date}>
        <Head id="tha-once-h" icon={<IconCalendar />} title={t("onceTitle")} lead={t("onceLead")} />
        <div className="tha-times">
          <div className="tha-field">
            <span>{t("date")}</span>
            <DatePicker value={date} onChange={setDate} placeholder={t("datePh")} ariaLabel={t("date")} />
          </div>
          <div className="tha-field">
            <span id="tha-once-slot">{t("report")}</span>
            <Select labelId="tha-once-slot" value={slot} onChange={setSlot} options={[{ value: "morning", label: t("slot.briefing") }, { value: "evening", label: t("slot.evening") }]} />
          </div>
        </div>
        <Channels value={once} set={setOnce} label={t("onceChannels")} />
        <div className="tha-row tha-save">
          <small className="tha-row__grow tha-mute">{once.length ? t("onceOnly") : t("onceSkip")}</small>
          <button type="button" className="btn btn--pri btn--sm" disabled={busy || !date} onClick={() => void override()}>{once.length ? t("onceApply") : t("onceSkipBtn")}</button>
        </div>
      </section>
    </>
  );
}

export function SchedulePanel() {
  const q = useData<{ settings: Schedule }>(`${outreach}/settings`);
  if (!q.data?.settings) {
    return (
      <section className="lx-card lxp-main">
        <Wait {...q} />
      </section>
    );
  }
  return <Hours key={JSON.stringify(q.data)} value={q.data.settings} reload={q.reload} />;
}
