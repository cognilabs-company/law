"use client";

import { useEffect, useId, useRef, useState, type PointerEvent as RPointerEvent, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, CircleCheckIcon, EraserIcon, PenLineIcon } from "lucide-react";
import { MAX_POINTS, MAX_STROKES, isVisibleSignature, withinLimits, type Stroke } from "@/lib/services/serviceWorkflow";
import { SxButton } from "@/components/admin/studio/sx/Button";
import { glyph } from "@/components/admin/studio/sx/icons";

// A handwritten signature (contract 2026-12-15 §3): mouse, pen or touch on
// a canvas; every stroke is kept as points normalised to [0,1] — never an
// image, SVG or data URL. Clear redraws from scratch. The pad is a signing
// line: a quiet field with a dashed base line and a cross where to start.
export default function SignaturePad({ value, onChange, disabled, labelId }: { value: Stroke[]; onChange: (s: Stroke[]) => void; disabled?: boolean; labelId?: string }): ReactElement {
  const t = useTranslations("swf.sign");
  const hintId = useId();
  const box = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  // The one finger, pen or button that draws: a palm or a second finger on
  // the field neither joins the line nor cuts it.
  const pen = useRef(-1);
  // A stroke under way: the hint in the field steps aside.
  const [drawing, setDrawing] = useState(false);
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
    if (disabled || live.current || e.button !== 0 || value.length >= MAX_STROKES) return;
    pen.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    live.current = [at(e)];
    setDrawing(true);
  };
  const move = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (!live.current || e.pointerId !== pen.current || total + live.current.length >= MAX_POINTS) return;
    live.current.push(at(e));
    force((n) => n + 1);
  };
  const up = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== pen.current) return;
    pen.current = -1;
    const s = live.current;
    live.current = null;
    setDrawing(false);
    if (s && s.length >= 2) onChange([...value, s]);
  };

  const empty = !value.length && !drawing;
  const ok = isVisibleSignature(value) && withinLimits(value);
  const tone = !value.length ? "" : ok ? "ok" : "warn";
  return (
    <div className="swf-pad" data-disabled={disabled || undefined}>
      <div className="swf-pad__area">
        <span className="swf-pad__x" aria-hidden="true">
          ×
        </span>
        {empty ? (
          <span className="swf-pad__ph" aria-hidden="true">
            {glyph(PenLineIcon, { size: 20 })}
            <span>{t("draw")}</span>
          </span>
        ) : null}
        <canvas
          ref={box}
          className="swf-pad__canvas"
          role="img"
          aria-labelledby={labelId}
          aria-describedby={hintId}
          data-empty={value.length ? undefined : ""}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={up}
        />
      </div>
      <div className="swf-pad__row">
        <p id={hintId} className="swf-pad__hint" data-tone={tone || undefined} role="status">
          {tone === "ok" ? glyph(CircleCheckIcon, { size: 16 }) : tone === "warn" ? glyph(CircleAlertIcon, { size: 16 }) : null}
          <span>{!value.length ? t("hint") : ok ? t("ready") : withinLimits(value) ? t("tooSmall") : t("tooMuch")}</span>
        </p>
        <SxButton size="sm" variant="ghost" icon={EraserIcon} disabled={disabled || !value.length} onClick={() => onChange([])}>
          {t("clear")}
        </SxButton>
      </div>
    </div>
  );
}
