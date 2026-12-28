import "./fresh.css";
import type { CSSProperties, ReactNode } from "react";

export type Tone = "blue" | "violet" | "teal" | "green" | "amber" | "rose" | "slate";

const size = (px?: number) => (px ? ({ "--sz": `${px}px` } as CSSProperties) : undefined);

/** An icon on its tone: what kind of thing this is, before any word is read. */
export function Tile({ tone = "blue", solid, px, className, children }: { tone?: Tone; solid?: boolean; px?: number; className?: string; children: ReactNode }) {
  return <span className={`fx-tile t-${tone}${solid ? " fx-tile--solid" : ""}${className ? ` ${className}` : ""}`} style={size(px)} aria-hidden>{children}</span>;
}

const FACES: Tone[] = ["blue", "violet", "teal", "green", "amber"];

/** A person: their photo or initials, always the same colour for the same name. */
export function Face({ name, src, px, badge, badgeTone = "green", className }: { name?: string | null; src?: string | null; px?: number; badge?: ReactNode; badgeTone?: Tone; className?: string }) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  const tone = FACES[[...(name ?? "")].reduce((n, c) => (n * 31 + (c.codePointAt(0) ?? 0)) % 9973, 7) % FACES.length];
  return (
    <span className={`fx-face t-${tone}${className ? ` ${className}` : ""}`} style={size(px)} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt="" /> : words.slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?"}
      {badge ? <span className={`fx-face__b t-${badgeTone}`}>{badge}</span> : null}
    </span>
  );
}

/** How much of something is done or left, 0..1. The number inside is the caller's. */
export function Ring({ value, tone = "blue", px, width = 9, className, children }: { value: number; tone?: Tone; px?: number; width?: number; className?: string; children?: ReactNode }) {
  const v = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const r = 50 - width / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className={`fx-ring t-${tone}${className ? ` ${className}` : ""}`} style={{ ...size(px), "--sw": width } as CSSProperties}>
      <svg viewBox="0 0 100 100" aria-hidden><circle cx="50" cy="50" r={r} /><circle cx="50" cy="50" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - v)} opacity={v ? 1 : 0} /></svg>
      {children != null ? <span>{children}</span> : null}
    </span>
  );
}
