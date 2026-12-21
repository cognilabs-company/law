"use client";

import "./wsos.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarClock, CloudOff, Plus, RotateCcw, Trash2 } from "lucide-react";
import TimePicker from "@/components/TimePicker";
import { shortDateTime } from "@/lib/date";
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
import { faultText } from "./format";
import { WsxEmpty, WsxSkeleton } from "./WsxState";

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const editOf = (p: Practice): PracticeEdit => ({ directions: p.directions, specialties: p.specialties, sos: p.sos, onDuty: p.onDuty, ordinaryDuringSos: p.ordinaryDuringSos, schedule: p.schedule });
const same = (a: PracticeEdit, b: PracticeEdit) => JSON.stringify(a) === JSON.stringify(b);

function Switch({ on, onChange, title, hint, disabled, aiId }: { on: boolean; onChange: (v: boolean) => void; title: string; hint?: string; disabled?: boolean; aiId: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="wsx-switch" onClick={() => onChange(!on)} disabled={disabled} data-ai-id={aiId}>
      <span className="wsx-switch__sw" aria-hidden />
      <span className="wsx-switch__m">
        <span className="wsx-switch__t">{title}</span>
        {hint ? <span className="wsx-switch__s">{hint}</span> : null}
      </span>
    </button>
  );
}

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

  const head = (
    <div className="wsx-duty__head">
      <span className="wsx-duty__ic" aria-hidden><CalendarClock /></span>
      <div className="wsx-duty__hm">
        <h3 className="cx-h3" id="wsx-duty-h">{t("pro.title")}</h3>
        <p className="wsx-lead">{t("pro.lead")}</p>
      </div>
    </div>
  );
  if (state === "loading") {
    return (
      <section className="lx-card wsx-duty" id="duty" aria-labelledby="wsx-duty-h" data-ai-id="profile.duty">
        {head}
        <WsxSkeleton label={t("common.loading")} />
      </section>
    );
  }
  if (state === "missing") return null;
  if (state === "failed" || !p || !edit) {
    return (
      <section className="lx-card wsx-duty" id="duty" aria-labelledby="wsx-duty-h" data-ai-id="profile.duty">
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

  // The server's verdict: off, taking work now, or the next shift.
  const statusTone = !p.onDuty ? "gray" : p.active ? "ok" : "warn";
  const statusText = !p.onDuty ? t("pro.offNow") : p.active === false ? t("pro.inactiveNow") : t("pro.activeNow");
  const next = p.onDuty && p.active === false && p.nextShiftStart ? (p.nextShiftEnd ? t("pro.next", { from: shortDateTime(p.nextShiftStart, locale), to: shortDateTime(p.nextShiftEnd, locale) }) : t("pro.nextFrom", { from: shortDateTime(p.nextShiftStart, locale) })) : "";

  return (
    <section className="lx-card wsx-duty" id="duty" aria-labelledby="wsx-duty-h" data-ai-id="profile.duty">
      <div className="wsx-duty__head">
        <span className="wsx-duty__ic" aria-hidden><CalendarClock /></span>
        <div className="wsx-duty__hm">
          <h3 className="cx-h3" id="wsx-duty-h">{t("pro.title")}</h3>
          <p className="wsx-lead">{t("pro.lead")}</p>
        </div>
        <span className="wsx-duty__st">
          <span className={`wsx-pill wsx-pill--${statusTone}`} data-ai-id="profile.duty.status">{statusText}</span>
          {next ? <span className="wsx-note">{next}</span> : null}
        </span>
      </div>
      {!p.directions.length ? <p className="wsx-warn">{t("pro.completeFirst")}</p> : null}

      <div className="wsx-duty__sw">
        <Switch on={edit.onDuty} onChange={(v) => set({ onDuty: v })} title={t("pro.onDuty")} hint={t("pro.onDutyHint")} disabled={busy} aiId="profile.duty.on" />
        {isAdv ? <Switch on={edit.sos} onChange={(v) => set({ sos: v })} title={t("pro.sos")} hint={t("pro.sosHint")} disabled={busy} aiId="profile.duty.sos" /> : null}
        {isAdv ? <Switch on={edit.ordinaryDuringSos} onChange={(v) => set({ ordinaryDuringSos: v })} title={t("pro.ordinary")} hint={t("pro.ordinaryHint")} disabled={busy} aiId="profile.duty.ordinary" /> : null}
      </div>

      <div className="wsx-duty__block">
        <h4 className="wsx-field__l">{t("pro.scheduleTitle")}</h4>
        {!edit.schedule.length ? <p className="wsx-note">{t("pro.emptySchedule")}</p> : null}
        {edit.schedule.map((s, i) => (
          <div className="wsx-shift" key={i} data-shift={i}>
            <div className="wsx-chips wsx-shift__days" role="group" aria-label={t("pro.scheduleTitle")}>
              {DAYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={s.days.includes(d)}
                  aria-label={t(`pro.dayFull.${d}`)}
                  className={`wsx-chip wsx-chip--day${s.days.includes(d) ? " on" : ""}`}
                  onClick={() => setShift(i, { days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort((a, b) => a - b) })}
                  disabled={busy}
                >
                  <span>{t(`pro.day.${d}`)}</span>
                </button>
              ))}
            </div>
            <div className="wsx-shift__times">
              <label className="wsx-field">
                <span className="wsx-field__l">{t("pro.from")}</span>
                <TimePicker value={s.start} onChange={(v) => setShift(i, { start: v })} placeholder="22:00" ariaLabel={t("pro.from")} disabled={busy} />
              </label>
              <label className="wsx-field">
                <span className="wsx-field__l">{t("pro.to")}</span>
                <TimePicker value={s.end} onChange={(v) => setShift(i, { end: v })} placeholder="06:00" ariaLabel={t("pro.to")} disabled={busy} />
              </label>
            </div>
            {tried && issues[i] ? <span className="wsx-err" role="alert">{t(`pro.issue.${issues[i]}`)}</span> : null}
            <div className="wsx-shift__foot">
              {!issues[i] && isOvernight(s) ? <span className="wsx-note">{t("pro.overnight", { end: s.end })}</span> : null}
              <button type="button" className="btn btn--line btn--sm wsx-btn-quiet wsx-shift__rm" onClick={() => set({ schedule: edit.schedule.filter((_, k) => k !== i) })} disabled={busy} data-ai-id="profile.duty.remove-shift">
                <Trash2 aria-hidden />
                {t("pro.removeShift")}
              </button>
            </div>
          </div>
        ))}
        <button type="button" className="btn btn--line btn--sm wsx-self" onClick={() => set({ schedule: [...edit.schedule, { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" }] })} disabled={busy} data-ai-id="profile.duty.add-shift">
          <Plus />
          {t("pro.addShift")}
        </button>
      </div>

      <div className="wsx-duty__block">
        <h4 className="wsx-field__l">{t("pro.areasTitle")}</h4>
        <p className="wsx-note">{isAdv ? t("pro.areasLead") : t("pro.areasLeadLawyer")}</p>
        <div className="wsx-areas">
          {allowed.map((d) => {
            const on = edit.directions.includes(d);
            const was = p.directions.includes(d);
            const st = p.areaStatus[d];
            const label = on && !was ? t("pro.area.new") : on && st ? t(`pro.area.${st}`) : "";
            const tone = !on ? "" : !was ? "blue" : st === "approved" ? "ok" : st === "rejected" ? "red" : "warn";
            return (
              <button key={d} type="button" aria-pressed={on} className={`wsx-area${on ? " on" : ""}`} onClick={() => toggleDir(d)} disabled={busy} data-direction={d}>
                <span className="wsx-area__t">{t(`dir.${d}`)}</span>
                {label ? <span className={`wsx-pill wsx-pill--${tone}`}>{label}</span> : null}
              </button>
            );
          })}
        </div>
        {tried && noArea ? <span className="wsx-err" role="alert">{t("pro.needArea")}</span> : null}
        {p.directions.some((d) => !edit.directions.includes(d)) ? <span className="wsx-note">{t("pro.removeNote")}</span> : null}
      </div>

      {p.choices.length ? (
        <div className="wsx-duty__block">
          <h4 className="wsx-field__l">{t("pro.specTitle")}</h4>
          <p className={edit.specialties.length ? "wsx-warn" : "wsx-note"} data-ai-id="profile.duty.spec-note">{edit.specialties.length ? t("pro.specNarrow") : t("pro.specAll")}</p>
          <div className="wsx-chips">
            {p.choices.map((c) => (
              <button key={c.value} type="button" aria-pressed={edit.specialties.includes(c.value)} className={`wsx-chip${edit.specialties.includes(c.value) ? " on" : ""}`} onClick={() => toggleSpec(c.value)} disabled={busy} data-value={c.value}>
                <span>{specLabel(c.value, c.label)}</span>
              </button>
            ))}
          </div>
          {edit.specialties.length ? (
            <button type="button" className="cx-link wsx-self" onClick={() => set({ specialties: [] })} disabled={busy}>
              {t("pro.specClear")}
            </button>
          ) : null}
        </div>
      ) : null}

      {note ? <p className="wsx-err" role="alert">{note}</p> : null}
      <div className="wsx-duty__foot">
        <span className="wsx-note" aria-live="polite">{dirty ? t("common.unsaved") : savedAt ? t("common.saved") : ""}</span>
        <button type="button" className="btn btn--pri" onClick={save} disabled={busy || !dirty} data-ai-id="profile.duty.save">
          {busy ? t("common.saving") : t("common.save")}
        </button>
      </div>
    </section>
  );
}
