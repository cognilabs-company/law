"use client";

import { useState } from "react";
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
  const [form, setForm] = useState<Filters>(() => applied.date_from || applied.date_to ? applied : {...applied,...presetRange("30")});
  const [mode, setMode] = useState<CompareMode>(() => initialMode(applied));
  const set = (k: keyof Filters, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const finish = (f: Filters, m: CompareMode): Filters =>
    m !== "custom" && f.date_from && f.date_to ? { ...f, ...compareRange(f.date_from, f.date_to, m) } : f;

  const activePreset = (["7", "30", "90", "month"] as Preset[]).find((p) => {
    const r = presetRange(p);
    return r.date_from === applied.date_from && r.date_to === applied.date_to;
  });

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

  const hasOther = EXTRA_FILTERS.some((x) => form[x.key]);
  const defaultRange = !applied.date_from && !applied.date_to;

  return (
    <form
      className="wsp-filters"
      aria-label="Davr va filtrlar"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(finish(form, mode));
      }}
    >
      <div className="wsp-filters__top">
        <div className="wsp-seg" role="group" aria-label="Tez tanlash">
          {(Object.keys(PRESET_LABEL) as Preset[]).map((p) => (
            <button key={p} type="button" aria-pressed={activePreset === p || (defaultRange && p === "30")} onClick={() => choose(p)}>
              {PRESET_LABEL[p]}
            </button>
          ))}
        </div>
        <p className="wsp-filters__hint">
          {defaultRange
            ? "Hozir: oxirgi 30 kun, oldingi 30 kun bilan solishtirilmoqda."
            : `Hozir: ${applied.date_from || "…"} — ${applied.date_to || "…"}${
                applied.compare_from ? `, solishtirish: ${applied.compare_from} — ${applied.compare_to || "…"}` : ""
              }`}
        </p>
      </div>
      <details className="wsp-period">
        <summary>{hasOther ? "Filtrlar faol · O‘zgartirish" : "Davrni solishtirish va filtrlar"}</summary>
      <div className="wsp-filters__grid">
        <label className="wsp-field">
          <span>Davr boshi</span>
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
          <span>Davr oxiri</span>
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
        <label className="wsp-field">
          <span>Solishtirish</span>
          <select value={mode} onChange={(e) => changeMode(e.target.value as CompareMode)}>
            {(Object.keys(COMPARE_LABEL) as CompareMode[]).map((m) => (
              <option key={m} value={m}>
                {COMPARE_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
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
      <details className="wsp-more" open={hasOther || undefined}>
        <summary>Qo&apos;shimcha filtrlar</summary>
        <div className="wsp-filters__grid">
          {EXTRA_FILTERS.map((x) => (
            <label key={x.key} className="wsp-field">
              <span>{x.label}</span>
              <input
                type="text"
                value={form[x.key]}
                placeholder={x.hint}
                onChange={(e) => set(x.key, e.target.value)}
              />
            </label>
          ))}
        </div>
      </details>
      <div className="wsp-filters__act">
        <button type="submit" className="wsp-btn wsp-btn--pri" disabled={loading}>
          {loading ? "Yangilanmoqda…" : "Qo'llash"}
        </button>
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
      </div>
      </details>
    </form>
  );
}
