"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export type Tone = "blue" | "violet" | "cyan" | "ok" | "warn" | "err" | "mute";

const DURATION = 700;

export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let t0 = 0;
    const step = (now: number) => {
      if (!t0) t0 = now;
      const p = still ? 1 : Math.min(1, (now - t0) / DURATION);
      setShown(start + (value - start) * (1 - Math.pow(1 - p, 4)));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

export type Slice = { key: string; label: string; value: number; tone: Tone };

export function Donut({ slices, center, sub, label }: { slices: Slice[]; center: ReactNode; sub: string; label: string }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  let at = 0;
  return (
    <div className="aov-donut" role="img" aria-label={label}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="aov-donut__track" cx="60" cy="60" r="48" pathLength={100} />
        {total > 0
          ? slices.map((s) => {
              const len = (s.value / total) * 100;
              const gap = slices.length > 1 && len > 1.6 ? 0.8 : 0;
              const seg = (
                <circle
                  key={s.key}
                  className={`aov-donut__seg aov-t-${s.tone}`}
                  cx="60"
                  cy="60"
                  r="48"
                  pathLength={100}
                  strokeDasharray={`${Math.max(0, len - gap)} ${100 - Math.max(0, len - gap)}`}
                  strokeDashoffset={-at}
                />
              );
              at += len;
              return seg;
            })
          : null}
      </svg>
      <span className="aov-donut__c">
        <b>{center}</b>
        <small>{sub}</small>
      </span>
    </div>
  );
}

// How many are left at each step, as one narrowing shape. A step wider than
// the one before (more orders than leads) simply widens again.
export function Funnel({ stages, format, label }: { stages: { key: string; label: string; value: number; note?: string }[]; format: (n: number) => string; label: string }) {
  const top = Math.max(1, ...stages.map((s) => s.value));
  const h = (v: number) => Math.max(5, (v / top) * 46);
  const w = 300 / stages.length;
  // Flat over a stage's middle, one curve between two of them.
  const edge = (sign: 1 | -1, list: typeof stages, dir: 1 | -1) =>
    list
      .map((s, i) => {
        const at = dir === 1 ? i : stages.length - 1 - i;
        const y = (50 + sign * h(s.value)).toFixed(1);
        const from = at * w + (dir === 1 ? 0 : w);
        const mid = from + dir * w * 0.62;
        const end = from + dir * w;
        const next = list[i + 1];
        const y2 = next ? (50 + sign * h(next.value)).toFixed(1) : y;
        return `L${from.toFixed(1)} ${y} L${mid.toFixed(1)} ${y} C${((mid + end) / 2).toFixed(1)} ${y} ${((mid + end) / 2).toFixed(1)} ${y2} ${end.toFixed(1)} ${y2}`;
      })
      .join(" ");
  const d = `M${edge(-1, stages, 1).slice(1)} ${edge(1, [...stages].reverse(), -1)} Z`;
  return (
    <div className="ovw-fun" role="group" aria-label={label}>
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="ovw-fun" x1="0" x2="1"><stop offset="0" stopColor="var(--fun-a)" /><stop offset="1" stopColor="var(--fun-b)" /></linearGradient></defs>
        <path d={d} fill="url(#ovw-fun)" />
      </svg>
      <ol>
        {stages.map((s) => (
          <li key={s.key}>
            {s.note ? <em aria-hidden="true">{s.note}</em> : null}
            <b><CountUp value={s.value} format={format} /></b>
            <span>{s.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// The same things at each stage of their way, side by side.
export function StageBars({ slices, format, label }: { slices: Slice[]; format: (n: number) => string; label: string }) {
  const top = Math.max(1, ...slices.map((s) => s.value));
  return (
    <ul className="ovw-stages" aria-label={label}>
      {slices.map((s) => (
        <li key={s.key} className={`aov-t-${s.tone}${s.value ? "" : " is-zero"}`}>
          <b>{format(s.value)}</b>
          <i aria-hidden="true"><u style={{ height: `${s.value ? Math.max(6, (s.value / top) * 100) : 0}%` }} /></i>
          <span>{s.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function SegmentBar({ slices, label }: { slices: Slice[]; label: string }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  return (
    <div className="aov-seg" role="img" aria-label={label}>
      {total > 0
        ? slices
            .filter((s) => s.value > 0)
            .map((s) => <span key={s.key} className={`aov-t-${s.tone}`} style={{ flexGrow: s.value }} />)
        : null}
    </div>
  );
}

export function Legend({ slices, format, onPick }: { slices: Slice[]; format: (n: number) => string; onPick?: (key: string) => void }) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <ul className="aov-legend">
      {slices.map((s) => (
        <li key={s.key} className={s.value ? undefined : "is-zero"}>
          <i className={`aov-t-${s.tone}`} aria-hidden="true" />
          {onPick ? (
            <button type="button" onClick={() => onPick(s.key)}>
              {s.label}
            </button>
          ) : (
            <span>{s.label}</span>
          )}
          <b>{format(s.value)}</b>
          <small>{Math.round((s.value / total) * 100)}%</small>
        </li>
      ))}
    </ul>
  );
}

export function Meter({ pct, tone }: { pct: number; tone: Tone }) {
  return (
    <span className="aov-meter" aria-hidden="true">
      <span className={`aov-t-${tone}`} style={{ width: pct > 0 ? `${Math.max(2, Math.min(100, pct))}%` : 0 }} />
    </span>
  );
}
