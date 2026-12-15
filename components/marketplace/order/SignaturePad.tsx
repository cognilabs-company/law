"use client";

import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { MAX_POINTS, MAX_STROKES, isVisibleSignature, type Stroke } from "@/lib/services/serviceWorkflow";

// A handwritten signature (contract 2026-12-15 §3): mouse, pen or touch on
// a canvas; every stroke is kept as points normalised to [0,1] — never an
// image, SVG or data URL. Clear redraws from scratch.
export default function SignaturePad({ value, onChange, disabled, labelId }: { value: Stroke[]; onChange: (s: Stroke[]) => void; disabled?: boolean; labelId?: string }): ReactElement {
  const t = useTranslations("swf.sign");
  const box = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const [, force] = useState(0);

  useEffect(() => {
    const c = box.current;
    if (!c) return;
    const draw = () => {
      const r = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
      const g = c.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, r.width, r.height);
      g.lineWidth = 2.4;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = getComputedStyle(c).color || "#0b1b3a";
      for (const s of [...value, ...(live.current ? [live.current] : [])]) {
        g.beginPath();
        s.forEach(([x, y], i) => (i ? g.lineTo(x * r.width, y * r.height) : g.moveTo(x * r.width, y * r.height)));
        g.stroke();
      }
    };
    draw();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(draw) : null;
    ro?.observe(c);
    return () => ro?.disconnect();
  });

  const at = (e: RPointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const total = value.reduce((n, s) => n + s.length, 0);

  const down = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (disabled || value.length >= MAX_STROKES) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    live.current = [at(e)];
    force((n) => n + 1);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!live.current || total + live.current.length >= MAX_POINTS) return;
    live.current.push(at(e));
    force((n) => n + 1);
  };
  const up = () => {
    const s = live.current;
    live.current = null;
    if (s && s.length >= 2) onChange([...value, s]);
    else force((n) => n + 1);
  };

  const ok = isVisibleSignature(value);
  return (
    <div className="swf-pad">
      <canvas
        ref={box}
        className="swf-pad__canvas"
        role="img"
        aria-labelledby={labelId}
        aria-describedby="swf-pad-hint"
        data-empty={value.length ? undefined : ""}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => live.current && up()}
      />
      {!value.length ? (
        <span className="swf-pad__ph" aria-hidden="true">
          {t("draw")}
        </span>
      ) : null}
      <div className="swf-pad__row">
        <p id="swf-pad-hint" className="swf-pad__hint" role="status">
          {value.length ? (ok ? t("ready") : t("tooSmall")) : t("hint")}
        </p>
        <button type="button" className="sx-btn sx-btn--ghost sx-btn--sm" disabled={disabled || !value.length} onClick={() => onChange([])}>
          {t("clear")}
        </button>
      </div>
    </div>
  );
}
