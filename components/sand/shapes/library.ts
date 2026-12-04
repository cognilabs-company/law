// The shape library: everything the sand turns into on the AI page.
//
// Each builder writes exactly N grains (any N) in its own local space: about
// one unit in radius, y up, +z towards the viewer. Ring-like shapes are built
// around the y axis and turned to face the viewer by their tilt. New shapes
// need nothing else: write grains with the samplers and add the id here.

import { Bag, shares } from "./bag";
import { apply, euler, rz } from "./m3";
import { canonicalOrder, permute3, permute4 } from "./order";
import { gauss, hashSeed, rngFrom, type Rng } from "./rng";
import { curve, field, lines, mask, path, solidsSurface, solidsVolume, surface, type Mask } from "./sample";
import { box, capsule, cylinder, ellipsoid, sector, sphere, type Solid, type V3 } from "./solids";

export type ShapeId =
  | "dust"
  | "ring"
  | "codex"
  | "vortex"
  | "scales"
  | "document"
  | "segring"
  | "handshake"
  | "sphere"
  | "galaxy"
  | "burst"
  | "shield"
  | "text";

/** How the target moves: 0 still, 1 spiral inflow (vortex), 2 radial outflow (burst). */
export type Kind = 0 | 1 | 2;

export interface ShapeMeta {
  kind: Kind;
  /** Base turn (x, y, z radians, applied in that order) that faces it to the viewer. */
  tilt: readonly [number, number, number];
  /** Spin around the shape's own y axis, rad/s. */
  spin: number;
  /** Differential spin: inner parts turn faster (0 = rigid). */
  diff: number;
  /** Flow parameters. Vortex: Rout, Rin, twist, speed. Burst: Rin, Rout, power, speed. */
  flow: readonly [number, number, number, number];
  /** Slow sway amplitude, radians. */
  wobble: number;
}

export type ShapeSpec =
  | { id: Exclude<ShapeId, "text" | "dust"> }
  | { id: "dust"; aspect: number }
  | { id: "text"; text: string; mask: Mask };

const meta = (p: Partial<ShapeMeta>): ShapeMeta => ({
  kind: 0,
  tilt: [0, 0, 0],
  spin: 0,
  diff: 0,
  flow: [0, 0, 0, 0],
  wobble: 0,
  ...p,
});

const HALF_PI = Math.PI / 2;

export const META: Record<ShapeId, ShapeMeta> = {
  dust: meta({}),
  ring: meta({ tilt: [HALF_PI - 0.24, 0, 0.1], spin: (Math.PI * 2) / 36, diff: 0.35 }),
  codex: meta({ tilt: [-0.62, 0, 0], wobble: 0.16 }),
  vortex: meta({ kind: 1, tilt: [HALF_PI - 0.62, 0, -0.18], spin: 0.04, flow: [1.05, 0.03, 2.2, 0.085] }),
  scales: meta({ tilt: [0.12, 0, 0], wobble: 0.42 }),
  document: meta({ tilt: [-0.2, 0.32, 0.04], wobble: 0.14 }),
  segring: meta({ tilt: [0.98, 0, 0.16], spin: 0.11 }),
  handshake: meta({ tilt: [0.1, 0, 0], wobble: 0.12 }),
  sphere: meta({ tilt: [0.28, 0, 0.32], spin: 0.16 }),
  galaxy: meta({ tilt: [1.12, 0, 0.26], spin: 0.1 }),
  burst: meta({ kind: 2, spin: 0.035, flow: [0.04, 1.15, 1.7, 0.16] }),
  shield: meta({ wobble: 0.24 }),
  text: meta({ wobble: 0.12 }),
};

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
/** Smoothstep from a to b (a may be greater than b for a falling edge). */
const ramp = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A smooth random function of an angle, roughly in [-1, 1]. */
function periodic(r: Rng, terms: number, from = 2): (a: number) => number {
  const ph = Array.from({ length: terms }, () => r() * TAU);
  const amp = Array.from({ length: terms }, (_, j) => (0.6 + 0.8 * r()) / (j + 1));
  const norm = amp.reduce((s, v) => s + v, 0) * 0.6;
  return (a) => {
    let s = 0;
    for (let j = 0; j < terms; j++) s += amp[j] * Math.sin((j + from) * a + ph[j]);
    return s / norm;
  };
}

/** Faint loose grains around a shape, with a few brighter ones. */
function specks(bag: Bag, count: number, r: Rng, radius: number, squash = 0.7): void {
  for (let i = 0; i < count; i++) {
    const z = 2 * r() - 1;
    const p = TAU * r();
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const k = radius * (0.3 + 0.7 * Math.cbrt(r()));
    const tone = r() < 0.05 ? 0.5 + 0.5 * r() : 0.05 + 0.22 * r() * r();
    bag.put(s * Math.cos(p) * k, s * Math.sin(p) * k * squash, z * k * squash, tone);
  }
}

/** A tight cluster of grains: one bright dot. */
function dot(bag: Bag, count: number, r: Rng, x: number, y: number, z: number, sigma: number, tone: number): void {
  for (let i = 0; i < count; i++) bag.put(x + gauss(r) * sigma, y + gauss(r) * sigma, z + gauss(r) * sigma, tone * (0.8 + 0.4 * r()));
}

/** Points of a circle, in the xy or xz plane. */
function circle(cx: number, cy: number, cz: number, rad: number, steps: number, plane: "xy" | "xz"): number[] {
  return curve((t, o) => {
    const a = t * TAU;
    o[0] = cx + rad * Math.cos(a);
    if (plane === "xy") {
      o[1] = cy + rad * Math.sin(a);
      o[2] = cz;
    } else {
      o[1] = cy;
      o[2] = cz + rad * Math.sin(a);
    }
  }, steps);
}

/** Word-like ink intervals [a0, b0, a1, b1, …] along a line of length `end`. */
function words(r: Rng, end: number, min: number, max: number, gap: number): number[] {
  const out: number[] = [];
  let p = 0;
  while (p < end) {
    const w = min + (max - min) * r();
    out.push(p, Math.min(end, p + w));
    p += w + gap * (0.7 + 0.6 * r());
  }
  return out;
}

type Row = { ink: number[]; f: (t: number, out: number[]) => void; tone: number; thick: number };

/** Grains along rows of "text": each row is a curve with word-like gaps. */
function textRows(bag: Bag, count: number, r: Rng, rows: Row[]): void {
  if (count <= 0 || rows.length === 0) return;
  const len = rows.map((row) => {
    let s = 0;
    for (let i = 0; i < row.ink.length; i += 2) s += row.ink[i + 1] - row.ink[i];
    return s;
  });
  const total = len.reduce((s, v) => s + v, 0);
  const p = [0, 0, 0];
  for (let made = 0; made < count; made++) {
    let x = r() * total;
    let k = 0;
    while (k < rows.length - 1 && x > len[k]) x -= len[k++];
    const row = rows[k];
    let t = row.ink[0];
    for (let i = 0; i < row.ink.length; i += 2) {
      const w = row.ink[i + 1] - row.ink[i];
      if (x <= w || i + 2 >= row.ink.length) {
        t = row.ink[i] + Math.min(x, w);
        break;
      }
      x -= w;
    }
    row.f(t, p);
    bag.put(p[0] + gauss(r) * row.thick * 0.4, p[1] + gauss(r) * row.thick, p[2] + gauss(r) * row.thick * 0.5, row.tone * (0.85 + 0.3 * r()));
  }
}

/** Even-odd point-in-polygon for a flat [x, y, x, y, …] outline. */
function inside(poly: number[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i];
    const yi = poly[i + 1];
    const xj = poly[j];
    const yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// ─── Shapes ───────────────────────────────────────────────────────────────

/** Loose grains filling the whole view (the start, and "scattered"). */
function dust(bag: Bag, n: number, r: Rng, aspect: number): void {
  const ax = Math.max(0.5, aspect) * 1.12;
  for (let i = 0; i < n; i++) {
    const tone = r() < 0.04 ? 0.45 + 0.5 * r() : 0.05 + 0.3 * r() * r();
    bag.put((2 * r() - 1) * ax, (2 * r() - 1) * 1.12, -1.4 + 2.4 * r(), tone);
  }
}

/** The turbulent ring: a bright band with wisps torn off it (built around y). */
function ring(bag: Bag, n: number, r: Rng): void {
  const R = 0.78;
  const [band, wisp, mist, inner, sp] = shares(n, [0.58, 0.22, 0.1, 0.04, 0.06]);
  const width = periodic(r, 12);
  const centre = periodic(r, 12);
  const thick = periodic(r, 8);
  for (let i = 0; i < band; i++) {
    const a = r() * TAU;
    const sig = 0.045 + 0.03 * (0.5 + 0.5 * width(a));
    const g = gauss(r);
    const rad = R + 0.03 * centre(a) + g * sig;
    const y = gauss(r) * (0.02 + 0.012 * (0.5 + 0.5 * thick(a)));
    const tone = (0.35 + 0.65 * Math.exp(-g * g * 0.7)) * (g < 0 ? 1 : 0.82);
    bag.put(rad * Math.cos(a), y, rad * Math.sin(a), tone);
  }
  const K = 72;
  const wisps = Array.from({ length: K }, () => ({
    a: r() * TAU,
    len: 0.08 + 0.4 * Math.pow(r(), 1.6),
    out: r() < 0.62 ? 1 : -1,
    curl: (r() < 0.5 ? -1 : 1) * (0.6 + 1.6 * r()),
    w: 0.006 + 0.012 * r(),
    tone: 0.5 + 0.5 * r(),
  }));
  const total = wisps.reduce((s, w) => s + w.len, 0);
  for (let i = 0; i < wisp; i++) {
    let x = r() * total;
    let k = 0;
    while (k < K - 1 && x > wisps[k].len) x -= wisps[k++].len;
    const w = wisps[k];
    const s = Math.pow(r(), 0.8);
    const rad = R + w.out * (0.04 + s * w.len) + gauss(r) * w.w * (0.6 + 2 * s);
    const a = w.a + (w.curl * s * w.len * 0.9) / R;
    const y = gauss(r) * (0.01 + 0.03 * s);
    bag.put(rad * Math.cos(a), y, rad * Math.sin(a), w.tone * Math.pow(1 - s, 1.4) * 0.9 + 0.05);
  }
  for (let i = 0; i < mist; i++) {
    const a = r() * TAU;
    const rad = R + gauss(r) * 0.16;
    bag.put(rad * Math.cos(a), gauss(r) * 0.06, rad * Math.sin(a), 0.06 + 0.14 * r());
  }
  for (let i = 0; i < inner; i++) {
    const a = r() * TAU;
    const rad = 0.22 + 0.4 * r();
    bag.put(rad * Math.cos(a), gauss(r) * 0.04, rad * Math.sin(a), 0.04 + 0.1 * r());
  }
  specks(bag, sp, r, 1.4, 0.5);
}

/** An open law book: two curved pages with lines of text, edges and a page block. */
function codex(bag: Bag, n: number, r: Rng): void {
  const W = 0.84;
  const H = 1.1;
  const zPage = (u: number) => 0.2 * Math.pow(Math.sin(Math.PI * clamp(u, 0, 1)), 0.7) + 0.035 * u;
  const page = (side: number, u: number, v: number, out: number[]) => {
    out[0] = side * W * u;
    out[1] = (v - 0.5) * H;
    out[2] = zPage(u);
  };
  const [paper, ink, edges, block, motes, ribbon, sp] = shares(n, [0.22, 0.34, 0.12, 0.1, 0.1, 0.02, 0.1]);

  surface(bag, paper, r, (u, v, out) => page(u < 0.5 ? -1 : 1, Math.abs(2 * u - 1), v, out), 0.15);

  const rows: Row[] = [];
  for (const side of [-1, 1]) {
    for (let k = 0; k < 16; k++) {
      const v = 0.87 - k * 0.048;
      const head = k === 0;
      const last = k % 5 === 4;
      const end = head ? 0.35 + 0.25 * r() : last ? 0.35 + 0.4 * r() : 1;
      const u0 = 0.1;
      const u1 = 0.9;
      rows.push({
        ink: words(r, end, head ? 0.08 : 0.035, head ? 0.2 : 0.14, 0.028),
        tone: head ? 1 : 0.78,
        thick: head ? 0.007 : 0.0035,
        f: (t, out) => {
          page(side, side < 0 ? u1 - (u1 - u0) * t : u0 + (u1 - u0) * t, v, out);
          out[2] += 0.003;
        },
      });
    }
  }
  textRows(bag, ink, r, rows);

  const segs: number[] = [];
  for (const side of [-1, 1]) {
    path(segs, curve((t, o) => page(side, t, 1, o), 24));
    path(segs, curve((t, o) => page(side, t, 0, o), 24));
    path(segs, curve((t, o) => page(side, 1, t, o), 12));
  }
  path(segs, curve((t, o) => page(1, 0, t, o), 12));
  lines(bag, edges, r, segs, 0.95, 0.003);

  const layers = shares(block, [6, 5, 4, 3, 2, 1]);
  layers.forEach((count, i) => {
    const k = i + 1;
    const st: number[] = [];
    const off = (o: number[]) => {
      o[0] *= 1 + 0.004 * k;
      o[1] -= 0.005 * k;
      o[2] -= 0.014 * k;
    };
    for (const side of [-1, 1]) {
      path(st, curve((t, o) => { page(side, 1, t, o); off(o); }, 10));
      path(st, curve((t, o) => { page(side, t, 0, o); off(o); }, 16));
    }
    lines(bag, count, r, st, 0.55 * (1 - k / 8), 0.0025);
  });

  const p = [0, 0, 0];
  for (let i = 0; i < motes; i++) {
    page(r() < 0.5 ? -1 : 1, 0.1 + 0.8 * r(), 0.15 + 0.75 * r(), p);
    const h = 0.04 + 0.75 * Math.pow(r(), 1.7);
    bag.put(p[0] + gauss(r) * 0.15 * h, p[1] + gauss(r) * 0.07 * h, p[2] + h, 0.06 + 0.7 * Math.pow(Math.max(0, 1 - h / 0.8), 2));
  }

  const rib = curve((t, o) => {
    o[0] = 0.02 + 0.06 * t + 0.02 * Math.sin(t * 5);
    o[1] = 0.55 - 1.3 * t;
    o[2] = 0.01 + 0.1 * t * (1 - t);
  }, 20);
  lines(bag, ribbon, r, path([], rib), 0.7, 0.006);
  specks(bag, sp, r, 1.3, 0.8);
}

/**
 * The vortex. Grains flow in along log-spiral arms: each stores its phase,
 * arm angle, height and tone, and the GPU moves it (kind 1). The position
 * stored as the key is where it is at time 0.
 */
function vortex(bag: Bag, n: number, r: Rng): void {
  const [Rout, Rin, twist] = META.vortex.flow;
  const arms = 3;
  for (let i = 0; i < n; i++) {
    const u0 = r();
    const onArm = r() < 0.74;
    const th0 = onArm ? (Math.floor(r() * arms) * TAU) / arms + gauss(r) * 0.3 : r() * TAU;
    const zr = gauss(r);
    const tone = onArm ? 0.5 + 0.5 * r() : 0.16 + 0.24 * r();
    const rad = Rout + (Rin - Rout) * u0;
    const th = th0 + twist * Math.log(Rout / rad);
    bag.putRaw(u0, th0, zr, tone, rad * Math.cos(th), zr * (0.02 + (0.05 * rad) / Rout), rad * Math.sin(th));
  }
}

/** Scales of justice: base, pillar, beam, chains and two pans. */
function scales(bag: Bag, n: number, r: Rng): void {
  const [frameS, frameV, chains, pans, rims, glow, sp] = shares(n, [0.3, 0.06, 0.12, 0.27, 0.12, 0.05, 0.08]);
  const beamY = 0.52;
  const panY = -0.1;
  const panR = 0.3;
  const ax = 0.74;
  const parts: Solid[] = [
    ellipsoid([0, -0.86, 0], [0.44, 0.055, 0.44]),
    ellipsoid([0, -0.79, 0], [0.27, 0.05, 0.27]),
    cylinder([0, -0.8, 0], [0, 0.62, 0], 0.032),
    ellipsoid([0, -0.35, 0], [0.055, 0.02, 0.055]),
    ellipsoid([0, 0.2, 0], [0.055, 0.02, 0.055]),
    sphere([0, 0.7, 0], 0.055),
    capsule([0, 0.74, 0], [0, 0.84, 0], 0.012),
    sphere([0, beamY, 0], 0.045),
    capsule([-ax, beamY, 0], [ax, beamY, 0], 0.02),
    sphere([-ax, beamY, 0], 0.032),
    sphere([ax, beamY, 0], 0.032),
    capsule([-ax, beamY, 0], [-ax, beamY - 0.06, 0], 0.012),
    capsule([ax, beamY, 0], [ax, beamY - 0.06, 0], 0.012),
  ];
  solidsSurface(bag, frameS, r, parts, 0.92);
  solidsVolume(bag, frameV, r, parts, 0.6);

  const segs: number[] = [];
  for (const cx of [-ax, ax]) {
    for (let j = 0; j < 3; j++) {
      const a = HALF_PI + (j * TAU) / 3;
      segs.push(cx, beamY - 0.06, 0, cx + panR * Math.cos(a), panY, panR * Math.sin(a));
    }
  }
  lines(bag, chains, r, segs, 0.75, 0.0025, (t) => (Math.sin(t * 150) > -0.2 ? 1 : 0.15));

  const pan = (cx: number) => (u: number, v: number, out: number[]) => {
    const rho = panR * u;
    const ph = TAU * v;
    out[0] = cx + rho * Math.cos(ph);
    out[1] = panY - 0.09 * (1 - u * u);
    out[2] = rho * Math.sin(ph);
  };
  const [pl, pr] = shares(pans, [1, 1]);
  surface(bag, pl, r, pan(-ax), 0.55);
  surface(bag, pr, r, pan(ax), 0.55);

  const rs: number[] = [];
  for (const cx of [-ax, ax]) {
    path(rs, circle(cx, panY, 0, panR, 48, "xz"));
    path(rs, circle(cx, panY - 0.012, 0, panR * 0.9, 48, "xz"));
  }
  lines(bag, rims, r, rs, 1, 0.003);
  dot(bag, glow, r, 0, beamY, 0, 0.05, 0.7);
  specks(bag, sp, r, 1.25, 0.8);
}

/** A stack of documents: lines of text, a title, a signature and a stamp. */
function documents(bag: Bag, n: number, r: Rng): void {
  type Sheet = { c: V3; a: number; w: number; h: number };
  const sheets: Sheet[] = [
    { c: [-0.2, 0.08, -0.16], a: -0.13, w: 0.6, h: 0.84 },
    { c: [0.14, -0.05, -0.08], a: 0.09, w: 0.6, h: 0.84 },
    { c: [0, 0, 0], a: -0.025, w: 0.6, h: 0.84 },
  ];
  const place = (s: Sheet, x: number, y: number, out: number[], lift = 0) => {
    const c = Math.cos(s.a);
    const sn = Math.sin(s.a);
    out[0] = s.c[0] + c * x - sn * y;
    out[1] = s.c[1] + sn * x + c * y;
    out[2] = s.c[2] + 0.05 * (x / s.w) ** 2 + lift;
  };
  const front = sheets[2];
  const [s0, s1, s2, o0, o1, o2, title, text, sign, stamp, sp] = shares(n, [0.05, 0.06, 0.1, 0.04, 0.05, 0.07, 0.05, 0.3, 0.08, 0.12, 0.08]);
  const paper = [s0, s1, s2];
  const outline = [o0, o1, o2];
  const paperTone = [0.12, 0.15, 0.2];
  const edgeTone = [0.4, 0.5, 0.95];
  sheets.forEach((s, i) => {
    surface(bag, paper[i], r, (u, v, o) => place(s, (u - 0.5) * 2 * s.w, (v - 0.5) * 2 * s.h, o), paperTone[i]);
    const corners = [
      [-s.w, -s.h],
      [s.w, -s.h],
      [s.w, s.h],
      [-s.w, s.h],
    ];
    const pts: number[] = [];
    const p = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = corners[k];
      const [bx, by] = corners[(k + 1) % 4];
      for (let j = 0; j < 8; j++) {
        place(s, ax + ((bx - ax) * j) / 8, ay + ((by - ay) * j) / 8, p);
        pts.push(p[0], p[1], p[2]);
      }
    }
    lines(bag, outline[i], r, path([], pts, true), edgeTone[i], 0.0028);
  });

  const row = (x0: number, x1: number, y: number, ink: number[], tone: number, thick: number): Row => ({
    ink,
    tone,
    thick,
    f: (t, o) => place(front, x0 + (x1 - x0) * t, y, o, 0.004),
  });
  textRows(bag, title, r, [
    row(-0.3, 0.3, 0.68, [0, 1], 1, 0.009),
    row(-0.2, 0.2, 0.6, words(r, 1, 0.15, 0.35, 0.06), 0.85, 0.006),
  ]);
  const rows: Row[] = [];
  for (let k = 0; k < 13; k++) {
    const y = 0.47 - k * 0.07;
    const start = k % 4 === 0;
    const end = k % 4 === 3 ? 0.4 + 0.4 * r() : 1;
    rows.push(row(start ? -0.42 : -0.48, 0.48, y, words(r, end, 0.04, 0.16, 0.03), 0.75, 0.0035));
  }
  textRows(bag, text, r, rows);

  const signPts = curve((t, o) => {
    const x = 0.06 + 0.36 * t + 0.025 * Math.cos(TAU * 5.5 * t);
    const y = -0.6 + 0.045 * Math.sin(TAU * 2.2 * t) * (1 - 0.5 * t) + 0.022 * Math.sin(TAU * 6.5 * t + 0.6);
    place(front, x, y, o, 0.004);
  }, 90);
  const signSegs = path([], signPts);
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  place(front, 0.08, -0.68, a, 0.004);
  place(front, 0.44, -0.66, b, 0.004);
  signSegs.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  lines(bag, sign, r, signSegs, 0.95, 0.003);

  const sc = [-0.27, -0.58];
  const turn = 0.3;
  const onStamp = (x: number, y: number, o: number[]) => {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    place(front, sc[0] + c * x - s * y, sc[1] + s * x + c * y, o, 0.006);
  };
  const ringPts = (rad: number) => curve((t, o) => onStamp(rad * Math.cos(t * TAU), rad * Math.sin(t * TAU), o), 64);
  const starPts: number[] = [];
  const p = [0, 0, 0];
  for (let k = 0; k <= 10; k++) {
    const ang = HALF_PI + (k * Math.PI) / 5;
    const rad = k % 2 === 0 ? 0.06 : 0.025;
    onStamp(rad * Math.cos(ang), rad * Math.sin(ang), p);
    starPts.push(p[0], p[1], p[2]);
  }
  const [rings, letters, star] = shares(stamp, [0.5, 0.3, 0.2]);
  lines(bag, rings, r, path(path([], ringPts(0.15)), ringPts(0.112)), 0.85, 0.003);
  lines(bag, letters, r, path([], ringPts(0.131)), 0.75, 0.004, (t, seg) => ((seg * 7 + Math.floor(t * 3)) % 5 !== 0 ? 1 : 0));
  lines(bag, star, r, path([], starPts), 0.9, 0.003);
  specks(bag, sp, r, 1.3, 0.8);
}

/** The segmented ring: blocks with bright outlines, like a chronology dial. */
function segring(bag: Bag, n: number, r: Rng): void {
  const B = 14;
  const R1 = 0.6;
  const R2 = 0.9;
  const gap = 0.07;
  const blocks = Array.from({ length: B }, (_, i) => {
    const h = i === 0 ? 0.3 : 0.1 + 0.14 * (0.5 + 0.5 * Math.sin(i * 1.7 + 0.4));
    return { a0: (i * TAU) / B + gap / 2, a1: ((i + 1) * TAU) / B - gap / 2, y0: -h / 2, y1: h / 2, hot: i === 0 };
  });
  const [edges, faces, innerRing, core, ticks, sp] = shares(n, [0.42, 0.32, 0.07, 0.05, 0.06, 0.08]);
  const segs: number[] = [];
  for (const b of blocks) {
    const arc = (R: number, y: number) =>
      curve((t, o) => {
        const a = b.a0 + (b.a1 - b.a0) * t;
        o[0] = R * Math.cos(a);
        o[1] = y;
        o[2] = R * Math.sin(a);
      }, 8);
    path(segs, arc(R1, b.y0));
    path(segs, arc(R1, b.y1));
    path(segs, arc(R2, b.y0));
    path(segs, arc(R2, b.y1));
    for (const a of [b.a0, b.a1]) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      segs.push(R1 * c, b.y0, R1 * s, R2 * c, b.y0, R2 * s);
      segs.push(R1 * c, b.y1, R1 * s, R2 * c, b.y1, R2 * s);
      segs.push(R1 * c, b.y0, R1 * s, R1 * c, b.y1, R1 * s);
      segs.push(R2 * c, b.y0, R2 * s, R2 * c, b.y1, R2 * s);
    }
  }
  const perBlock = segs.length / 6 / B;
  lines(bag, edges, r, segs, (_t, seg) => (blocks[Math.floor(seg / perBlock)]?.hot ? 1.15 : 0.85), 0.0028);
  solidsSurface(
    bag,
    faces,
    r,
    blocks.map((b) => sector(R1, R2, b.a0, b.a1, b.y0, b.y1, b.hot ? 0.36 : 0.22)),
  );
  lines(bag, innerRing, r, path([], circle(0, 0, 0, 0.45, 96, "xz")), 0.5, 0.003, (_t, seg) => (seg % 2 === 0 ? 1 : 0));
  dot(bag, core, r, 0, 0, 0, 0.06, 0.35);
  const tk: number[] = [];
  for (let k = 0; k < 60; k++) {
    const a = (k * TAU) / 60;
    const outer = k % 5 === 0 ? 1.04 : 1.0;
    tk.push(0.96 * Math.cos(a), 0, 0.96 * Math.sin(a), outer * Math.cos(a), 0, outer * Math.sin(a));
  }
  lines(bag, ticks, r, tk, 0.45, 0.002);
  specks(bag, sp, r, 1.35, 0.7);
}

/** Two people shaking hands on sand dunes under the stars. */
function handshake(bag: Bag, n: number, r: Rng): void {
  const dune = (x: number, z: number) =>
    -0.6 +
    0.08 * Math.sin(1.9 * x + 0.7 * z + 0.4) +
    0.05 * Math.sin(3.3 * x - 1.2 * z + 1.7) +
    0.025 * Math.sin(6.1 * x + 2.3 * z) +
    0.16 * ramp(-0.2, -1.4, z);
  const fade = (x: number, z: number) => ramp(1.75, 1.2, Math.abs(x)) * ramp(-1.45, -1.05, z) * ramp(0.75, 0.45, z);
  const light = [-0.55, 0.62, 0.56];
  const lit = (x: number, z: number) => {
    const e = 0.01;
    const hx = (dune(x + e, z) - dune(x - e, z)) / (2 * e);
    const hz = (dune(x, z + e) - dune(x, z - e)) / (2 * e);
    const d = (-hx * light[0] + light[1] - hz * light[2]) / Math.hypot(hx, 1, hz);
    return 0.12 + 0.88 * Math.pow(Math.max(0, d), 2.2);
  };

  const person = (x0: number, f: 1 | -1, briefcase: boolean): Solid[] => {
    const yF = dune(x0, 0) + 0.005;
    const P = (dx: number, y: number, z: number): V3 => [x0 + f * dx, yF + y, z];
    const zR = 0.15 * f;
    const zL = -zR;
    const parts: Solid[] = [
      ellipsoid(P(0.01, 1.12, 0), [0.075, 0.09, 0.068]),
      sphere(P(0.078, 1.105, 0), 0.016),
      capsule(P(0, 1.03, 0), P(0.005, 0.97, 0), 0.032),
      ellipsoid(P(0.012, 0.82, 0), [0.09, 0.16, 0.15]),
      ellipsoid(P(0, 0.63, 0), [0.08, 0.12, 0.13]),
      ellipsoid(P(-0.005, 0.5, 0), [0.088, 0.08, 0.14]),
      sphere(P(0, 0.93, zR), 0.05),
      sphere(P(0, 0.93, zL), 0.05),
      capsule(P(0, 0.92, zR), P(0.13, 0.71, zR * 0.75), 0.04),
      capsule(P(0.13, 0.71, zR * 0.75), [-f * 0.05, yF + 0.63, zR * 0.22], 0.032),
      ellipsoid([-f * 0.012, yF + 0.625, zR * 0.08], [0.048, 0.03, 0.032]),
      capsule(P(0, 0.92, zL), P(-0.025, 0.67, zL * 1.06), 0.04),
      capsule(P(-0.025, 0.67, zL * 1.06), P(0.01, 0.45, zL * 1.02), 0.032),
      sphere(P(0.012, 0.41, zL * 1.02), 0.034),
    ];
    for (const z of [-0.075, 0.075]) {
      parts.push(
        capsule(P(0, 0.48, z), P(0.015, 0.27, z * 1.05), 0.056),
        capsule(P(0.015, 0.27, z * 1.05), P(-0.01, 0.06, z * 1.05), 0.042),
        capsule(P(-0.01, 0.045, z * 1.05), P(0.1, 0.02, z * 1.05), 0.03),
      );
    }
    if (briefcase) {
      parts.push(box(P(0.015, 0.28, zL * 1.15), [0.12, 0.085, 0.028]), capsule(P(-0.03, 0.375, zL * 1.15), P(0.06, 0.375, zL * 1.15), 0.01));
    }
    return parts;
  };

  const [left, right, dunes, stars, glow, sp] = shares(n, [0.25, 0.2, 0.43, 0.08, 0.02, 0.02]);
  const you = person(-0.3, 1, false);
  const lawyer = person(0.3, -1, true);
  const [ls, lv] = shares(left, [0.78, 0.22]);
  solidsSurface(bag, ls, r, you, 1);
  solidsVolume(bag, lv, r, you, 0.7);
  const [rs, rv] = shares(right, [0.78, 0.22]);
  solidsSurface(bag, rs, r, lawyer, 0.45);
  solidsVolume(bag, rv, r, lawyer, 0.32);

  field(
    bag,
    dunes,
    r,
    -1.75,
    1.75,
    -1.45,
    0.75,
    dune,
    (x, z) => 0.25 + 0.75 * fade(x, z),
    (x, z) => lit(x, z) * (0.3 + 0.7 * fade(x, z)),
  );

  const [dim, bright] = shares(stars, [0.55, 0.45]);
  for (let i = 0; i < dim; i++) bag.put(-1.8 + 3.6 * r(), 0.05 + 1.2 * r(), -1.35 - 0.3 * r(), 0.06 + 0.3 * r() * r());
  const per = shares(bright, Array.from({ length: 70 }, () => 0.3 + r()));
  for (const count of per) dot(bag, count, r, -1.8 + 3.6 * r(), 0.1 + 1.15 * r(), -1.35 - 0.3 * r(), 0.004, 0.5 + 0.6 * r());
  dot(bag, glow, r, 0, dune(0, 0) + 0.63, 0, 0.035, 0.9);
  specks(bag, sp, r, 1.3, 0.8);
}

/** The globe: dots on latitude rings, an orbit and a faint atmosphere. */
function globe(bag: Bag, n: number, r: Rng): void {
  const R = 0.8;
  const [dots, orbit, atmo, sp] = shares(n, [0.78, 0.1, 0.08, 0.04]);
  const sites: number[] = [];
  for (let k = -18; k <= 18; k++) {
    const lat = (k * 4.5 * Math.PI) / 180;
    const m = Math.max(1, Math.round(Math.cos(lat) * 100));
    const off = (k & 1) * 0.5;
    for (let j = 0; j < m; j++) {
      const lon = ((j + off) / m) * TAU;
      sites.push(R * Math.cos(lat) * Math.cos(lon), R * Math.sin(lat), R * Math.cos(lat) * Math.sin(lon));
    }
  }
  const S = sites.length / 3;
  const base = Math.floor(dots / S);
  let extra = dots - base * S;
  for (let s = 0; s < S; s++) {
    const count = base + (extra-- > 0 ? 1 : 0);
    dot(bag, count, r, sites[s * 3], sites[s * 3 + 1], sites[s * 3 + 2], 0.0042, 0.7 + 0.3 * r());
  }
  const tilt = rz(0.4);
  const q = [0, 0, 0];
  const [ringN, moon] = shares(orbit, [0.94, 0.06]);
  for (let i = 0; i < ringN; i++) {
    const a = r() * TAU;
    const rad = 1.12 + gauss(r) * 0.008;
    apply(tilt, rad * Math.cos(a), gauss(r) * 0.006, rad * Math.sin(a), q);
    bag.put(q[0], q[1], q[2], 0.45 * (0.8 + 0.4 * r()));
  }
  apply(tilt, 1.12 * Math.cos(2.2), 0, 1.12 * Math.sin(2.2), q);
  dot(bag, moon, r, q[0], q[1], q[2], 0.018, 1);
  for (let i = 0; i < atmo; i++) {
    const z = 2 * r() - 1;
    const p = TAU * r();
    const s = Math.sqrt(1 - z * z);
    const k = R * (1.02 + 0.06 * r() * r());
    bag.put(s * Math.cos(p) * k, z * k, s * Math.sin(p) * k, 0.05 + 0.09 * r());
  }
  specks(bag, sp, r, 1.45, 0.8);
}

/** A spiral galaxy: bulge, two arms with bright knots, and a dusty disc. */
function galaxy(bag: Bag, n: number, r: Rng): void {
  const [bulge, arms, knots, disc, sp] = shares(n, [0.15, 0.48, 0.07, 0.2, 0.1]);
  for (let i = 0; i < bulge; i++) bag.put(gauss(r) * 0.1, gauss(r) * 0.055, gauss(r) * 0.1, 0.55 + 0.45 * r());
  const armAt = (rad: number, k: number) => k * Math.PI + 2.75 * Math.log(rad / 0.1);
  for (let i = 0; i < arms; i++) {
    const rad = 0.1 + 0.88 * Math.pow(r(), 0.85);
    const a = armAt(rad, r() < 0.5 ? 0 : 1) + gauss(r) * (0.1 + 0.22 * rad);
    bag.put(rad * Math.cos(a), gauss(r) * (0.015 + 0.02 * rad), rad * Math.sin(a), (0.4 + 0.6 * r()) * (1 - 0.45 * rad));
  }
  const per = shares(knots, Array.from({ length: 50 }, () => 0.5 + r()));
  for (const count of per) {
    const rad = 0.2 + 0.75 * r();
    const a = armAt(rad, r() < 0.5 ? 0 : 1) + gauss(r) * 0.08;
    dot(bag, count, r, rad * Math.cos(a), 0, rad * Math.sin(a), 0.014, 0.85 + 0.3 * r());
  }
  for (let i = 0; i < disc; i++) {
    const rad = Math.min(1.1, -0.32 * Math.log(1 - r() * 0.97));
    const a = r() * TAU;
    bag.put(rad * Math.cos(a), gauss(r) * 0.025, rad * Math.sin(a), 0.1 + 0.18 * r());
  }
  specks(bag, sp, r, 1.4, 0.7);
}

/**
 * The starburst. Grains stream out along rays (kind 2): each stores its ray
 * angle, ray tilt (z), ray length and phase; the GPU moves it.
 */
function burst(bag: Bag, n: number, r: Rng): void {
  const [Rin, Rout, pw] = META.burst.flow;
  const K = 280;
  const rays = Array.from({ length: K }, () => ({
    th: r() * TAU,
    c: (r() - 0.5) * 0.9,
    L: r() < 0.16 ? 0.85 + 0.15 * r() : 0.22 + 0.5 * r(),
  }));
  const total = rays.reduce((s, ray) => s + ray.L, 0);
  const [main, core] = shares(n, [0.82, 0.18]);
  const put = (th: number, c: number, L: number, u0: number) => {
    const s = Math.sqrt(1 - c * c);
    const rad = Rin + (Rout * L - Rin) * Math.pow(u0, pw);
    bag.putRaw(th, c, L, u0, Math.cos(th) * s * rad, Math.sin(th) * s * rad, c * rad);
  };
  for (let i = 0; i < main; i++) {
    let x = r() * total;
    let k = 0;
    while (k < K - 1 && x > rays[k].L) x -= rays[k++].L;
    const ray = rays[k];
    put(ray.th + gauss(r) * 0.003, clamp(ray.c + gauss(r) * 0.003, -0.95, 0.95), ray.L, r());
  }
  for (let i = 0; i < core; i++) put(r() * TAU, clamp((r() - 0.5) * 1.6, -0.95, 0.95), 0.06 + 0.16 * r(), r());
}

/** A shield with a check mark: protection. */
function shield(bag: Bag, n: number, r: Rng): void {
  const outline: number[] = [];
  const topY = (x: number) => 0.62 + 0.1 * (1 - (x / 0.6) ** 2);
  for (let i = 0; i <= 24; i++) {
    const x = -0.6 + (1.2 * i) / 24;
    outline.push(x, topY(x));
  }
  const bz = (t: number, a: number, b: number, c: number, d: number) => {
    const s = 1 - t;
    return s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
  };
  for (let i = 1; i <= 30; i++) {
    const t = i / 30;
    outline.push(bz(t, 0.6, 0.62, 0.45, 0), bz(t, 0.62, 0, -0.55, -0.88));
  }
  for (let i = 29; i >= 1; i--) {
    const t = i / 30;
    outline.push(-bz(t, 0.6, 0.62, 0.45, 0), bz(t, 0.62, 0, -0.55, -0.88));
  }
  const bulge = (x: number, y: number) => 0.13 * Math.max(0, 1 - (x / 0.62) ** 2) * Math.max(0, 1 - ((y + 0.1) / 0.95) ** 2);
  const to3 = (pts: number[], scale: number, lift: number) => {
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i] * scale;
      const y = -0.04 + (pts[i + 1] + 0.04) * scale;
      out.push(x, y, bulge(x, y) + lift);
    }
    return out;
  };
  const [fill, outer, inner, check, halo, sp] = shares(n, [0.24, 0.18, 0.1, 0.3, 0.1, 0.08]);
  for (let made = 0, tries = 0; made < fill && tries < fill * 20; tries++) {
    const x = -0.62 + 1.24 * r();
    const y = -0.9 + 1.64 * r();
    if (!inside(outline, x, y)) continue;
    const z = bulge(x, y);
    bag.put(x, y, z, 0.12 + 0.12 * (z / 0.13));
    made++;
  }
  const rim = path([], to3(outline, 1, 0.005), true);
  lines(bag, outer, r, rim, 1, 0.004);
  lines(bag, inner, r, path([], to3(outline, 0.86, 0.01), true), 0.55, 0.003);
  const zc = 0.17;
  const mark: Solid[] = [capsule([-0.27, 0, zc], [-0.07, -0.21, zc], 0.048), capsule([-0.07, -0.21, zc], [0.31, 0.28, zc], 0.048)];
  const [cs, cv] = shares(check, [0.6, 0.4]);
  solidsSurface(bag, cs, r, mark, 1);
  solidsVolume(bag, cv, r, mark, 0.85);
  lines(bag, halo, r, rim, 0.14, 0.035);
  specks(bag, sp, r, 1.3, 0.8);
}

/** Any text (or picture): the mask comes rasterised from the page. */
function text(bag: Bag, n: number, r: Rng, m: Mask): void {
  const [glyph, glow, sp] = shares(n, [0.7, 0.16, 0.14]);
  const maxW = 2.0;
  const maxH = 0.66;
  mask(bag, glyph, r, m, maxW, maxH, 0.12, 1);
  const s = Math.min(maxW / Math.max(1, m.w), maxH / Math.max(1, m.h));
  const tw = m.w * s;
  const th = m.h * s;
  const g = () => clamp(gauss(r), -2.6, 2.6);
  for (let i = 0; i < glow; i++) bag.put(g() * tw * 0.3, g() * th * 0.6, -0.06 + g() * 0.05, 0.04 + 0.12 * r());
  specks(bag, sp, r, 1.3, 0.6);
}

// ─── Building ─────────────────────────────────────────────────────────────

/** A stable cache key for a spec. */
export function specKey(spec: ShapeSpec): string {
  if (spec.id === "text") return `text:${spec.text}`;
  if (spec.id === "dust") return `dust:${spec.aspect.toFixed(2)}`;
  return spec.id;
}

export interface Built {
  /** N × RGBA for the GPU, in canonical order. */
  data: Float32Array;
  /** N × xyz positions at time 0, turned to face the viewer, same order. */
  key: Float32Array;
}

/** Builds a shape with exactly `n` grains, sorted into the canonical order. */
export function buildShape(spec: ShapeSpec, n: number): Built {
  const bag = new Bag(n);
  const r = rngFrom(hashSeed(specKey(spec)));
  switch (spec.id) {
    case "dust":
      dust(bag, n, r, spec.aspect);
      break;
    case "ring":
      ring(bag, n, r);
      break;
    case "codex":
      codex(bag, n, r);
      break;
    case "vortex":
      vortex(bag, n, r);
      break;
    case "scales":
      scales(bag, n, r);
      break;
    case "document":
      documents(bag, n, r);
      break;
    case "segring":
      segring(bag, n, r);
      break;
    case "handshake":
      handshake(bag, n, r);
      break;
    case "sphere":
      globe(bag, n, r);
      break;
    case "galaxy":
      galaxy(bag, n, r);
      break;
    case "burst":
      burst(bag, n, r);
      break;
    case "shield":
      shield(bag, n, r);
      break;
    case "text":
      text(bag, n, r, spec.mask);
      break;
  }
  // Whatever a builder could not place becomes faint dust, so N is exact.
  while (bag.n < n) bag.put(gauss(r) * 0.5, gauss(r) * 0.5, gauss(r) * 0.5, 0.04);

  // Order in view space (after the base tilt), so "left", "up" and "front"
  // mean the same thing in every shape and grains travel coherently.
  const m = euler(...META[spec.id].tilt);
  const view = new Float32Array(n * 3);
  const t = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    apply(m, bag.key[i * 3], bag.key[i * 3 + 1], bag.key[i * 3 + 2], t);
    view[i * 3] = t[0];
    view[i * 3 + 1] = t[1];
    view[i * 3 + 2] = t[2];
  }
  const order = canonicalOrder(view, n);
  return { data: permute4(bag.data, order), key: permute3(view, order) };
}
