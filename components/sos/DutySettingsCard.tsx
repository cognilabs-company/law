"use client";

import "./wsos.css";
import "./duty1228.css";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, BriefcaseBusiness, CalendarClock, Check, ChevronDown, CircleAlert, CloudOff, Gavel, Hourglass, Landmark, Moon, Plus, Radio, RotateCcw, Siren, TrendingUp, Trash2, UsersRound, X, type LucideIcon } from "lucide-react";
import { Tile, type Tone } from "@/components/ui/fresh";
import TimePicker from "@/components/TimePicker";
import { isAborted, isRouteMissing, logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import {
  directionsFor,
  faultOf,
  getPractice,
  isOvernight,
  savePractice,
  shiftIssue,
  specialtyKey,
  type Direction,
  type Practice,
  type PracticeEdit,
  type ProRole,
  type Shift,
} from "@/lib/services/workspaceSos";
import { DUTY_CHANGED, nextShiftText } from "./dutyText";
import { faultText } from "./format";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const editOf = (p: Practice): PracticeEdit => ({ directions: p.directions, specialties: p.specialties, sos: p.sos, onDuty: p.onDuty, ordinaryDuringSos: p.ordinaryDuringSos, schedule: p.schedule });
const same = (a: PracticeEdit, b: PracticeEdit) => JSON.stringify(a) === JSON.stringify(b);

const HUES: Tone[] = ["blue", "teal", "amber", "green"];
const AREA: Record<Direction, [LucideIcon, Tone]> = { criminal: [Gavel, "rose"], civil: [UsersRound, "blue"], economic: [TrendingUp, "teal"], administrative: [Landmark, "amber"] };

function Toggle({ on, onChange, title, Icon, disabled, aiId }: { on: boolean; onChange: (v: boolean) => void; title: string; Icon: LucideIcon; disabled?: boolean; aiId: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="dty-tog" onClick={() => onChange(!on)} disabled={disabled} data-ai-id={aiId}>
      <Tile tone={on ? "green" : "slate"} px={40}><Icon /></Tile>
      <span>{title}</span>
      <i className="dty-tog__sw" aria-hidden />
    </button>
  );
}

const mins = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
};
const pct = (m: number) => `${(100 * m) / 1440}%`;

// The week as it will be: a row a day, 24 hours across. A night shift runs
// into the next day's row. Pressing a stretch opens the shift it belongs to.
function Week({ schedule, open, onOpen }: { schedule: Shift[]; open: number; onOpen: (i: number) => void }) {
  const t = useTranslations("wsos");
  const [now] = useState(() => new Date(Date.now() + 5 * 3600_000));
  const today = now.getUTCDay() || 7;
  const parts = DAYS.map((d) =>
    schedule.flatMap((s, i) => {
      const a = mins(s.start), b = mins(s.end);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return [];
      const over = isOvernight(s);
      const out: { i: number; a: number; b: number; from: boolean; to: boolean }[] = [];
      if (s.days.includes(d)) out.push({ i, a, b: over ? 1440 : b, from: true, to: !over });
      if (over && b > 0 && s.days.includes(d === 1 ? 7 : d - 1)) out.push({ i, a: 0, b, from: false, to: true });
      return out;
    }),
  );
  return (
    <div className="dty-week">
      {DAYS.map((d, k) => (
        <div key={d} className={`dty-week__r${d === today ? " is-today" : ""}`}>
          <b><span className="sr-only">{t(`pro.dayFull.${d}`)}</span><span aria-hidden>{t(`pro.day.${d}`)}</span></b>
          <div className="dty-week__t">
            {parts[k].map((x) => (
              <button key={`${x.i}-${x.a}`} type="button" tabIndex={-1} aria-hidden className={`t-${HUES[x.i % HUES.length]}${x.from ? " is-from" : ""}${x.to ? " is-to" : ""}${open === x.i ? " is-on" : ""}`} style={{ left: pct(x.a), width: pct(x.b - x.a) } as CSSProperties} onClick={() => onOpen(x.i)} />
            ))}
            {d === today ? <i style={{ left: pct(now.getUTCHours() * 60 + now.getUTCMinutes()) }} aria-hidden /> : null}
          </div>
        </div>
      ))}
      <div className="dty-week__h" aria-hidden>{[0, 6, 12, 18, 24].map((h) => <span key={h} style={{ left: pct(h * 60) }}>{h}</span>)}</div>
    </div>
  );
}

/** "Du – Ju" for days in a row, "Du, Ch, Ju" otherwise. */
const daysText = (days: number[], name: (d: number) => string) => {
  const run = days.length > 2 && days.every((d, i) => !i || d === days[i - 1] + 1);
  return run ? `${name(days[0])} – ${name(days[days.length - 1])}` : days.map(name).join(", ");
};

// §3 "Profile and availability": duty on/off, SOS willingness and ordinary
// work during an SOS (advocates only), the weekly schedule in Tashkent time,
// the practice areas with each one's own review state, and the optional
// specialties. GET /workspace/practice; PUT replaces the settings, so the
// save re-reads the profile, keeps what this card does not edit, and sends
// the whole editable object. The server's own `active` verdict and next
// shift are shown as they come; nothing here widens a selection.
export default function DutySettingsCard({ role }: { role: ProRole }) {
  const t = useTranslations("wsos");
  const locale = useLocale();
  const [p, setP] = useState<Practice | null>(null);
  const [edit, setEdit] = useState<PracticeEdit | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [note, setNote] = useState("");
  const [savedAt, setSavedAt] = useState(0);
  const [openShift, setOpenShift] = useState(-1);
  const lock = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const fresh = await getPractice(signal);
      setP(fresh);
      setEdit(editOf(fresh));
      setState("ready");
      return fresh;
    } catch (e) {
      if (isAborted(e)) return null;
      logApiError("practice.duty", e);
      setState(isRouteMissing(e) || faultOf(e) === "gone" ? "missing" : "failed");
      return null;
    }
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    void Promise.resolve().then(() => load(ctl.signal));
    return () => ctl.abort();
  }, [load]);

  const effRole: ProRole = p?.role ?? role;
  const allowed = directionsFor(effRole);
  const isAdv = effRole === "advocate";
  const dirty = !!p && !!edit && !same(editOf(p), edit);
  const issues = useMemo(() => (edit ? edit.schedule.map(shiftIssue) : []), [edit]);
  const noArea = !!edit && edit.directions.length === 0;

  const head = <h3 className="dty-h" id="wsx-duty-h">{t("pro.title")}</h3>;
  if (state === "loading") {
    return (
      <section className="lx-card wsx-duty dty" id="duty" aria-labelledby="wsx-duty-h" data-ai-id="profile.duty">
        {head}
        <WsxSkeleton label={t("common.loading")} />
      </section>
    );
  }
  if (state === "missing") return null;
  if (state === "failed" || !p || !edit) {
    return (
      <section className="lx-card wsx-duty dty" id="duty" aria-labelledby="wsx-duty-h" data-ai-id="profile.duty">
        {head}
        <WsxEmpty icon={<CloudOff />} tone="err" title={t("pro.loadFail")} text={t("common.retryHint")}>
          <button type="button" className="btn btn--line btn--sm" onClick={() => void load()} data-ai-id="profile.duty.retry">
            <RotateCcw />
            {t("common.retry")}
          </button>
        </WsxEmpty>
      </section>
    );
  }

  const set = (patch: Partial<PracticeEdit>) => setEdit((cur) => (cur ? { ...cur, ...patch } : cur));
  const setShift = (i: number, patch: Partial<Shift>) => set({ schedule: edit.schedule.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const toggleDir = (d: Direction) => {
    const on = edit.directions.includes(d);
    set({ directions: on ? edit.directions.filter((x) => x !== d) : [...edit.directions, d] });
  };
  const toggleSpec = (v: string) => set({ specialties: edit.specialties.includes(v) ? edit.specialties.filter((x) => x !== v) : [...edit.specialties, v] });
  const specLabel = (v: string, label: string) => {
    const k = specialtyKey(v) || specialtyKey(label);
    return k ? t(`pro.spec.${k}`) : label;
  };

  async function save() {
    setTried(true);
    const bad = issues.findIndex(Boolean);
    if (bad >= 0) setOpenShift(bad);
    if (!edit || lock.current || noArea || issues.some(Boolean)) return;
    lock.current = true;
    setBusy(true);
    setNote("");
    try {
      const saved = await savePractice(edit);
      setP(saved);
      setEdit(editOf(saved));
      setTried(false);
      setSavedAt(Date.now());
      notify.success(t("common.saved"));
      window.dispatchEvent(new Event(DUTY_CHANGED));
    } catch (e) {
      if (faultOf(e) === "conflict") {
        await load();
        setNote(t("pro.conflict"));
      } else setNote(faultText(t, e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  // The server's verdict: off, taking work now, or the next shift. A switch
  // turned but not saved yet says only what it will be.
  const asSaved = edit.onDuty === p.onDuty;
  const tone: Tone = !edit.onDuty ? "slate" : asSaved && p.active === false ? "blue" : "green";
  const statusText = !edit.onDuty ? t("pro.offNow") : !asSaved ? t("pro.onDuty") : p.active === false ? t("pro.inactiveNow") : t("pro.activeNow");
  const next = asSaved ? nextShiftText(t, p, locale, new Date()) : "";
  const StateIcon = !edit.onDuty ? Moon : tone === "blue" ? CalendarClock : Radio;

  return (
    <section className="lx-card wsx-duty dty" id="duty" aria-labelledby="wsx-duty-h" data-ai-id="profile.duty">
      <div className={`dty-hero t-${tone}`}>
        <span className={`dty-hero__ic${tone === "green" ? " fx-live" : ""}`} aria-hidden><StateIcon /></span>
        <div className="dty-hero__m">
          {head}
          <p data-ai-id="profile.duty.status">{statusText}</p>
          {next ? <small>{next}</small> : null}
        </div>
        <button type="button" role="switch" aria-checked={edit.onDuty} aria-label={t("pro.onDuty")} title={t("pro.onDuty")} className="dty-sw" onClick={() => set({ onDuty: !edit.onDuty })} disabled={busy} data-ai-id="profile.duty.on"><i aria-hidden /></button>
      </div>
      {!p.directions.length ? <p className="wsx-warn">{t("pro.completeFirst")}</p> : null}
      {isAdv ? (
        <div className="dty-togs">
          <Toggle on={edit.sos} onChange={(v) => set({ sos: v })} title={t("pro.sos")} Icon={Siren} disabled={busy} aiId="profile.duty.sos" />
          <Toggle on={edit.ordinaryDuringSos} onChange={(v) => set({ ordinaryDuringSos: v })} title={t("pro.ordinary")} Icon={BriefcaseBusiness} disabled={busy} aiId="profile.duty.ordinary" />
        </div>
      ) : null}

      <div className="dty-block">
        <div className="dty-bh">
          <h4>{t("pro.scheduleTitle")}</h4>
          <button
            type="button"
            className="dty-add"
            onClick={() => {
              setOpenShift(edit.schedule.length);
              set({ schedule: [...edit.schedule, { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" }] });
            }}
            disabled={busy}
            data-ai-id="profile.duty.add-shift"
          >
            <Plus aria-hidden />
            {t("pro.addShift")}
          </button>
        </div>
        {edit.schedule.length ? <Week schedule={edit.schedule} open={openShift} onOpen={setOpenShift} /> : <p className="dty-note">{t("pro.emptySchedule")}</p>}
        {edit.schedule.map((s, i) => {
          const on = openShift === i;
          const bad = tried && issues[i];
          return (
            <div className={`dty-shift t-${HUES[i % HUES.length]}${on ? " is-on" : ""}`} key={i} data-shift={i}>
              <button type="button" className="dty-shift__h" aria-expanded={on} onClick={() => setOpenShift(on ? -1 : i)}>
                <i aria-hidden />
                <b className="sx-num">{s.start || "--:--"} – {s.end || "--:--"}</b>
                <span>{daysText(s.days, (d) => t(`pro.day.${d}`))}</span>
                {!issues[i] && isOvernight(s) ? <Moon aria-hidden /> : null}
                <ChevronDown className="dty-shift__c" aria-hidden />
              </button>
              {on ? (
                <div className="dty-shift__b">
                  <div className="dty-days" role="group" aria-label={t("pro.scheduleTitle")}>
                    {DAYS.map((d) => (
                      <button key={d} type="button" aria-pressed={s.days.includes(d)} aria-label={t(`pro.dayFull.${d}`)} onClick={() => setShift(i, { days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort((a, b) => a - b) })} disabled={busy}>
                        {t(`pro.day.${d}`)}
                      </button>
                    ))}
                  </div>
                  <div className="dty-times">
                    <TimePicker value={s.start} onChange={(v) => setShift(i, { start: v })} placeholder="22:00" ariaLabel={t("pro.from")} disabled={busy} />
                    <ArrowRight aria-hidden />
                    <TimePicker value={s.end} onChange={(v) => setShift(i, { end: v })} placeholder="06:00" ariaLabel={t("pro.to")} disabled={busy} />
                    <button
                      type="button"
                      className="dty-rm"
                      aria-label={t("pro.removeShift")}
                      title={t("pro.removeShift")}
                      onClick={() => {
                        setOpenShift(-1);
                        set({ schedule: edit.schedule.filter((_, k) => k !== i) });
                      }}
                      disabled={busy}
                      data-ai-id="profile.duty.remove-shift"
                    >
                      <Trash2 aria-hidden />
                    </button>
                  </div>
                  {!issues[i] && isOvernight(s) ? <p className="dty-note"><Moon aria-hidden />{t("pro.overnight", { end: s.end })}</p> : null}
                </div>
              ) : null}
              {bad ? <span className="wsx-err" role="alert">{t(`pro.issue.${issues[i]}`)}</span> : null}
            </div>
          );
        })}
      </div>

      <div className="dty-block">
        <div className="dty-bh"><h4>{t("pro.areasTitle")}</h4></div>
        <div className="dty-areas">
          {allowed.map((d) => {
            const on = edit.directions.includes(d);
            const was = p.directions.includes(d);
            const st = p.areaStatus[d];
            const label = on && !was ? t("pro.area.new") : on && st ? t(`pro.area.${st}`) : "";
            const [Icon, hue] = AREA[d];
            const StIcon = !was ? Hourglass : st === "approved" ? Check : st === "rejected" ? X : Hourglass;
            return (
              <button key={d} type="button" aria-pressed={on} className="dty-area" onClick={() => toggleDir(d)} disabled={busy} data-direction={d}>
                <Tile tone={on ? hue : "slate"} solid={on} px={44}><Icon /></Tile>
                <span><b>{t(`dir.${d}`)}</b>{label ? <small className={`t-${was && st === "approved" ? "green" : was && st === "rejected" ? "rose" : "amber"}`}><StIcon aria-hidden />{label}</small> : null}</span>
                <i className="dty-area__c" aria-hidden>{on ? <Check /> : <Plus />}</i>
              </button>
            );
          })}
        </div>
        {tried && noArea ? <span className="wsx-err" role="alert">{t("pro.needArea")}</span> : null}
        {p.directions.some((d) => !edit.directions.includes(d)) ? <p className="dty-note is-warn"><CircleAlert aria-hidden />{t("pro.removeNote")}</p> : null}
      </div>

      {p.choices.length ? (
        <div className="dty-block">
          <div className="dty-bh">
            <h4>{t("pro.specTitle")}</h4>
            {edit.specialties.length ? <button type="button" className="dty-add" onClick={() => set({ specialties: [] })} disabled={busy}><X aria-hidden />{t("pro.specClear")}</button> : null}
          </div>
          <div className="dty-specs">
            {p.choices.map((c) => {
              const on = edit.specialties.includes(c.value);
              return <button key={c.value} type="button" aria-pressed={on} onClick={() => toggleSpec(c.value)} disabled={busy} data-value={c.value}>{on ? <Check aria-hidden /> : null}{specLabel(c.value, c.label)}</button>;
            })}
          </div>
          <p className={`dty-note${edit.specialties.length ? " is-warn" : ""}`} data-ai-id="profile.duty.spec-note">{edit.specialties.length ? <CircleAlert aria-hidden /> : null}{edit.specialties.length ? t("pro.specNarrow") : t("pro.specAll")}</p>
        </div>
      ) : null}

      {note ? <p className="wsx-err" role="alert">{note}</p> : null}
      <div className={`dty-foot${dirty ? " is-dirty" : ""}`}>
        <span aria-live="polite">{dirty ? t("common.unsaved") : savedAt ? t("common.saved") : ""}</span>
        {dirty || busy ? (
          <button type="button" className="btn btn--pri" onClick={save} disabled={busy} data-ai-id="profile.duty.save">
            <Check aria-hidden />
            {busy ? t("common.saving") : t("common.save")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
