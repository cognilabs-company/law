// Turns a word into a picture the sand can take the shape of: the text is
// drawn with the site's own font and only its coverage (alpha) is kept.

import type { Mask } from "./shapes/sample";

const SIZE = 150;
const MAX_LINE = 14;

/** One line, or two split at the space nearest the middle. */
export function splitWords(text: string): string[] {
  const t = text.trim().replace(/\s+/g, " ");
  if (t.length <= MAX_LINE || !t.includes(" ")) return [t];
  let best = -1;
  for (let i = 0; i < t.length; i++) if (t[i] === " " && (best < 0 || Math.abs(i - t.length / 2) < Math.abs(best - t.length / 2))) best = i;
  return [t.slice(0, best), t.slice(best + 1)];
}

export function textMask(text: string, family: string): Mask | null {
  const lines = splitWords(text);
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  const font = `700 ${SIZE}px ${family}`;
  g.font = font;
  const width = Math.ceil(Math.max(...lines.map((l) => g.measureText(l).width))) + SIZE * 0.3;
  const lineH = SIZE * 1.08;
  const height = Math.ceil(lineH * lines.length + SIZE * 0.3);
  canvas.width = Math.max(1, Math.min(4096, width));
  canvas.height = Math.max(1, height);
  g.font = font;
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  // A line wider than the 4096 px cap is squeezed to fit, not cut off.
  const fit = Math.max(1, canvas.width - SIZE * 0.3);
  lines.forEach((line, i) => g.fillText(line, canvas.width / 2, SIZE * 0.15 + lineH * (i + 0.5), fit));
  const rgba = g.getImageData(0, 0, canvas.width, canvas.height).data;
  const alpha = new Uint8Array(canvas.width * canvas.height);
  let ink = 0;
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = rgba[i * 4 + 3];
    ink += alpha[i];
  }
  return ink > 0 ? { alpha, w: canvas.width, h: canvas.height } : null;
}
