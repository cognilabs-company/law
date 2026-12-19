"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CalendarRange, ChevronDown } from "lucide-react";
import {
  COMPARE_LABEL,
  EMPTY_FILTERS,
  EXTRA_FILTERS,
  PRESET_LABEL,
  compareRange,
  presetRange,
  type CompareMode,
  type Filters,
  type Preset,
} from "./wsCore";

type Props = {
  applied: Filters;
  loading: boolean;
  onApply: (f: Filters) => void;
};

function initialMode(f: Filters): CompareMode {
  if (!f.compare_from && !f.compare_to) return "previous";
  if (f.date_from && f.date_to) {
    const p = compareRange(f.date_from, f.date_to, "previous");
    if (p.compare_from === f.compare_from && p.compare_to === f.compare_to) return "previous";
    const y = compareRange(f.date_from, f.date_to, "year");
    if (y.compare_from === f.compare_from && y.compare_to === f.compare_to) return "year";
  }
  return "custom";
}

export default function WsFilters({ applied, loading, onApply }: Props) {
  const [form, setForm] = useState<Filters>(() =>
    applied.date_from || applied.date_to ? applied : { ...applied, ...presetRange("30") },
  );
  const [mode, setMode] = useState<CompareMode>(() => initialMode(applied));
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pid = useId();
  const set = (k: keyof Filters, v: string) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const finish = (f: Filters, m: CompareMode): Filters =>
    m !== "custom" && f.date_from && f.date_to ? { ...f, ...compareRange(f.date_from, f.date_to, m) } : f;

  const activePreset = (["7", "30", "90", "month"] as Preset[]).find((p) => {
    const r = presetRange(p);
    return r.date_from === applied.date_from && r.date_to === applied.date_to;
  });
  const defaultRange = !applied.date_from && !applied.date_to;
  const current: Preset | undefined = activePreset ?? (defaultRange ? "30" : undefined);

  const choose = (p: Preset) => {
    const m = mode === "custom" ? "previous" : mode;
    setMode(m);
    const next = { ...form, ...presetRange(p, m) };
    setForm(next);
    onApply(next);
  };

  const changeMode = (m: CompareMode) => {
    setMode(m);
    setForm((f) => finish(f, m));
  };

  const extraCount = EXTRA_FILTERS.filter((x) => applied[x.key]).length;
  const shown = current
    ? current === "month"
      ? "Joriy oy"
      : `Oxirgi ${PRESET_LABEL[current]}`
    : `${applied.date_from || "…"} — ${applied.date_to || "…"}`;

  return (
    <div className="wsf" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="wsf__btn"
        aria-expanded={open}
        aria-controls={pid}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <CalendarRange size={16} aria-hidden="true" />
        <span className="wsf__txt">
          <b>{shown}</b>
          <small>
            {applied.compare_from || defaultRange ? "oldingi davr bilan solishtirish" : "solishtirishsiz"}
          </small>
        </span>
        {extraCount > 0 && (
          <em className="wsr__badge">
            {extraCount}
            <span className="sr-only"> ta filtr faol</span>
          </em>
        )}
        <ChevronDown size={15} aria-hidden="true" className="wsf__chev" data-open={open || undefined} />
      </button>

      {open && (
        <form
          id={pid}
          role="dialog"
          aria-label="Davr va filtrlar"
          className="wsf__pop"
          onSubmit={(e) => {
            e.preventDefault();
            onApply(finish(form, mode));
          }}
        >
          <fieldset className="wsf__sec">
            <legend>Davr</legend>
            <div className="wsf__presets">
              {(Object.keys(PRESET_LABEL) as Preset[]).map((p) => (
                <button key={p} type="button" aria-pressed={current === p} onClick={() => choose(p)}>
                  {PRESET_LABEL[p]}
                </button>
              ))}
            </div>
            <div className="wsf__row">
              <label className="wsp-field">
                <span>Boshi</span>
                <input
                  type="date"
                  value={form.date_from}
                  max={form.date_to || undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    setForm((f) => finish({ ...f, date_from: v }, mode));
                  }}
                />
              </label>
              <label className="wsp-field">
                <span>Oxiri</span>
                <input
                  type="date"
                  value={form.date_to}
                  min={form.date_from || undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    setForm((f) => finish({ ...f, date_to: v }, mode));
                  }}
                />
              </label>
            </div>
          </fieldset>

          <fieldset className="wsf__sec">
            <legend>Solishtirish</legend>
            <label className="wsp-field">
              <span>Qaysi davr bilan</span>
              <select value={mode} onChange={(e) => changeMode(e.target.value as CompareMode)}>
                {(Object.keys(COMPARE_LABEL) as CompareMode[]).map((m) => (
                  <option key={m} value={m}>
                    {COMPARE_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            <div className="wsf__row">
              <label className="wsp-field">
                <span>Solishtirish boshi</span>
                <input
                  type="date"
                  value={form.compare_from}
                  disabled={mode !== "custom"}
                  onChange={(e) => set("compare_from", e.target.value)}
                />
              </label>
              <label className="wsp-field">
                <span>Solishtirish oxiri</span>
                <input
                  type="date"
                  value={form.compare_to}
                  disabled={mode !== "custom"}
                  onChange={(e) => set("compare_to", e.target.value)}
                />
              </label>
            </div>
          </fieldset>

          <fieldset className="wsf__sec">
            <legend>Qo&apos;shimcha filtrlar</legend>
            <div className="wsf__row">
              {EXTRA_FILTERS.map((x) => (
                <label key={x.key} className="wsp-field">
                  <span>{x.label}</span>
                  <input type="text" value={form[x.key]} placeholder={x.hint} onChange={(e) => set(x.key, e.target.value)} />
                </label>
              ))}
            </div>
          </fieldset>

          <div className="wsf__act">
            <button
              type="button"
              className="wsp-btn wsp-btn--quiet"
              onClick={() => {
                setForm(EMPTY_FILTERS);
                setMode("previous");
                onApply(EMPTY_FILTERS);
              }}
            >
              Tozalash
            </button>
            <button type="submit" className="wsp-btn wsp-btn--pri" disabled={loading}>
              {loading ? "Yangilanmoqda…" : "Qo'llash"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
