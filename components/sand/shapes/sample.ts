// Universal samplers: everything the sand can take the shape of goes through
// one of these, and each writes exactly the number of grains it is given.
//
//   solidsVolume / solidsSurface  — any object built from solid primitives
//   lines                         — wires, edges, text lines, rays (any polyline)
//   surface                       — any parametric surface f(u, v)
//   field                         — any height field y = h(x, z) (dunes, waves)
//   mask                          — any 2D picture: text, logo, icon, photo
//   mesh                          — any triangle mesh (a loaded 3D model)
//   cloud                         — any point list, resampled to the count

import type { Bag } from "./bag";
import { gauss, type Rng } from "./rng";
import type { Solid } from "./solids";

const TAU = Math.PI * 2;

/** Index into a cumulative table (binary search). */
function pick(cum: Float64Array | number[], x: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function cumulative(values: number[]): Float64Array {
  const c = new Float64Array(values.length);
  let s = 0;
  for (let i = 0; i < values.length; i++) c[i] = s += Math.max(0, values[i]);
  return c;
}

/**
 * Tops a sampler up when it could not place every grain (an almost empty
 * mask, say): repeats grains it did place, nudged a little.
 */
function topUp(bag: Bag, from: number, want: number, r: Rng): void {
  const placed = bag.n - from;
  for (let k = placed; k < want && bag.room > 0; k++) {
    if (placed <= 0) {
      bag.put(gauss(r) * 0.05, gauss(r) * 0.05, gauss(r) * 0.05, 0.1);
      continue;
    }
    const j = (from + Math.floor(r() * placed)) * 4;
    bag.put(bag.data[j] + gauss(r) * 0.01, bag.data[j + 1] + gauss(r) * 0.01, bag.data[j + 2] + gauss(r) * 0.01, bag.data[j + 3]);
  }
}

/** Grains filling the union of `solids` evenly. */
export function solidsVolume(bag: Bag, count: number, r: Rng, solids: Solid[], tone = 1): void {
  if (count <= 0 || solids.length === 0) return;
  const from = bag.n;
  const cum = cumulative(solids.map((s) => s.vol));
  const total = cum[cum.length - 1];
  const p = [0, 0, 0];
  for (let tries = 0, made = 0; made < count && tries < count * 40; tries++) {
    const k = pick(cum, r() * total);
    solids[k].inside(r, p);
    let cover = 1;
    for (let j = 0; j < solids.length; j++) if (j !== k && solids[j].sd(p[0], p[1], p[2]) < 0) cover++;
    if (cover > 1 && r() * cover >= 1) continue;
    bag.put(p[0], p[1], p[2], solids[k].tone * tone * (0.8 + 0.4 * r()));
    made++;
  }
  topUp(bag, from, count, r);
}

/** Grains on the visible outer skin of the union of `solids`. */
export function solidsSurface(bag: Bag, count: number, r: Rng, solids: Solid[], tone = 1): void {
  if (count <= 0 || solids.length === 0) return;
  const from = bag.n;
  const cum = cumulative(solids.map((s) => s.area));
  const total = cum[cum.length - 1];
  const p = [0, 0, 0];
  for (let tries = 0, made = 0; made < count && tries < count * 40; tries++) {
    const k = pick(cum, r() * total);
    solids[k].surface(r, p);
    let hidden = false;
    for (let j = 0; j < solids.length && !hidden; j++) if (j !== k && solids[j].sd(p[0], p[1], p[2]) < -0.004) hidden = true;
    if (hidden) continue;
    bag.put(p[0], p[1], p[2], solids[k].tone * tone * (0.85 + 0.3 * r()));
    made++;
  }
  topUp(bag, from, count, r);
}

/**
 * Grains along polylines. `segs` is a flat list of segments
 * [x0,y0,z0, x1,y1,z1, …]; longer segments get more grains. `tone` may vary
 * along the line; `bead` (0..1) thins the line into dots, links, words.
 */
export function lines(
  bag: Bag,
  count: number,
  r: Rng,
  segs: number[],
  tone: number | ((t: number, seg: number) => number),
  jitter = 0.004,
  bead?: (t: number, seg: number) => number,
): void {
  const nSeg = Math.floor(segs.length / 6);
  if (count <= 0 || nSeg === 0) return;
  const from = bag.n;
  const len: number[] = [];
  for (let s = 0; s < nSeg; s++) {
    const o = s * 6;
    len.push(Math.hypot(segs[o + 3] - segs[o], segs[o + 4] - segs[o + 1], segs[o + 5] - segs[o + 2]));
  }
  const cum = cumulative(len);
  const total = cum[cum.length - 1];
  if (total <= 0) return;
  for (let tries = 0, made = 0; made < count && tries < count * 30; tries++) {
    const s = pick(cum, r() * total);
    const t = r();
    if (bead && r() > bead(t, s)) continue;
    const o = s * 6;
    const tn = typeof tone === "number" ? tone : tone(t, s);
    bag.put(
      segs[o] + (segs[o + 3] - segs[o]) * t + gauss(r) * jitter,
      segs[o + 1] + (segs[o + 4] - segs[o + 1]) * t + gauss(r) * jitter,
      segs[o + 2] + (segs[o + 5] - segs[o + 2]) * t + gauss(r) * jitter,
      tn * (0.85 + 0.3 * r()),
    );
    made++;
  }
  topUp(bag, from, count, r);
}

/** Appends the polyline through `pts` ([x,y,z, x,y,z, …]) to `segs`. */
export function path(segs: number[], pts: number[], closed = false): number[] {
  const n = Math.floor(pts.length / 3);
  for (let i = 0; i + 1 < n; i++) segs.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], pts[i * 3 + 3], pts[i * 3 + 4], pts[i * 3 + 5]);
  if (closed && n > 2) segs.push(pts[(n - 1) * 3], pts[(n - 1) * 3 + 1], pts[(n - 1) * 3 + 2], pts[0], pts[1], pts[2]);
  return segs;
}

/** Points of a curve f(t), t in [0, 1], as a polyline list. */
export function curve(f: (t: number, out: number[]) => void, steps: number): number[] {
  const out: number[] = [];
  const p = [0, 0, 0];
  for (let i = 0; i <= steps; i++) {
    f(i / steps, p);
    out.push(p[0], p[1], p[2]);
  }
  return out;
}

/**
 * Grains spread evenly over a parametric surface f(u, v), u and v in [0, 1]:
 * (u, v) is drawn with probability proportional to the area element
 * |∂f/∂u × ∂f/∂v|, so stretched parts are not left thin.
 */
export function surface(
  bag: Bag,
  count: number,
  r: Rng,
  f: (u: number, v: number, out: number[]) => void,
  tone: number | ((u: number, v: number) => number),
  jitter = 0,
): void {
  if (count <= 0) return;
  const from = bag.n;
  const p = [0, 0, 0];
  const pu = [0, 0, 0];
  const pv = [0, 0, 0];
  const h = 1e-3;
  const jac = (u: number, v: number) => {
    f(u, v, p);
    f(Math.min(1, u + h), v, pu);
    f(u, Math.min(1, v + h), pv);
    const ax = pu[0] - p[0];
    const ay = pu[1] - p[1];
    const az = pu[2] - p[2];
    const bx = pv[0] - p[0];
    const by = pv[1] - p[1];
    const bz = pv[2] - p[2];
    return Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
  };
  let jmax = 0;
  for (let i = 0; i < 600; i++) jmax = Math.max(jmax, jac(r() * (1 - h), r() * (1 - h)));
  jmax *= 1.25;
  for (let tries = 0, made = 0; made < count && tries < count * 40; tries++) {
    const u = r() * (1 - h);
    const v = r() * (1 - h);
    if (jmax > 0 && r() * jmax > jac(u, v)) continue;
    f(u, v, p);
    const tn = typeof tone === "number" ? tone : tone(u, v);
    bag.put(p[0] + gauss(r) * jitter, p[1] + gauss(r) * jitter, p[2] + gauss(r) * jitter, tn * (0.85 + 0.3 * r()));
    made++;
  }
  topUp(bag, from, count, r);
}

/**
 * Grains on a height field y = h(x, z) over a rectangle. `weight` (0..1)
 * says how likely a grain is to stay at a spot (ridges, fading edges) and
 * `tone` how bright it is.
 */
export function field(
  bag: Bag,
  count: number,
  r: Rng,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  h: (x: number, z: number) => number,
  weight: (x: number, z: number, y: number) => number,
  tone: (x: number, z: number, y: number) => number,
): void {
  if (count <= 0) return;
  const from = bag.n;
  for (let tries = 0, made = 0; made < count && tries < count * 60; tries++) {
    const x = x0 + r() * (x1 - x0);
    const z = z0 + r() * (z1 - z0);
    const y = h(x, z);
    if (r() > weight(x, z, y)) continue;
    bag.put(x, y + gauss(r) * 0.006, z, tone(x, z, y) * (0.85 + 0.3 * r()));
    made++;
  }
  topUp(bag, from, count, r);
}

export type Mask = { alpha: Uint8Array | Uint8ClampedArray; w: number; h: number };

/**
 * Grains on a 2D picture (alpha 0..255 per pixel): text, a logo, an icon, a
 * silhouette. The picture is fitted into `maxW` × `maxH` world units, centred,
 * with a little depth so it reads as a sculpture, not a sticker.
 */
export function mask(bag: Bag, count: number, r: Rng, m: Mask, maxW: number, maxH: number, depth = 0.16, tone = 1): void {
  if (count <= 0) return;
  const from = bag.n;
  const weights = new Float64Array(m.w * m.h);
  let s = 0;
  for (let i = 0; i < weights.length; i++) weights[i] = s += m.alpha[i] / 255;
  if (s <= 0) {
    topUp(bag, from, count, r);
    return;
  }
  const scale = Math.min(maxW / m.w, maxH / m.h);
  for (let made = 0; made < count; made++) {
    const i = pick(weights, r() * s);
    const px = (i % m.w) + r();
    const py = Math.floor(i / m.w) + r();
    const a = m.alpha[i] / 255;
    bag.put((px - m.w / 2) * scale, (m.h / 2 - py) * scale, (r() - 0.5) * depth, tone * Math.pow(a, 0.7) * (0.8 + 0.4 * r()));
  }
}

/** Grains on a triangle soup [ax,ay,az, bx,by,bz, cx,cy,cz, …] (any 3D model). */
export function mesh(bag: Bag, count: number, r: Rng, tris: Float32Array, tone = 1): void {
  const nTri = Math.floor(tris.length / 9);
  if (count <= 0 || nTri === 0) return;
  const from = bag.n;
  const area: number[] = [];
  for (let t = 0; t < nTri; t++) {
    const o = t * 9;
    const ux = tris[o + 3] - tris[o];
    const uy = tris[o + 4] - tris[o + 1];
    const uz = tris[o + 5] - tris[o + 2];
    const vx = tris[o + 6] - tris[o];
    const vy = tris[o + 7] - tris[o + 1];
    const vz = tris[o + 8] - tris[o + 2];
    area.push(0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx));
  }
  const cum = cumulative(area);
  const total = cum[cum.length - 1];
  if (total <= 0) {
    topUp(bag, from, count, r);
    return;
  }
  for (let made = 0; made < count; made++) {
    const o = pick(cum, r() * total) * 9;
    const s = Math.sqrt(r());
    const b = r();
    const wa = 1 - s;
    const wb = s * (1 - b);
    const wc = s * b;
    bag.put(
      tris[o] * wa + tris[o + 3] * wb + tris[o + 6] * wc,
      tris[o + 1] * wa + tris[o + 4] * wb + tris[o + 7] * wc,
      tris[o + 2] * wa + tris[o + 5] * wb + tris[o + 8] * wc,
      tone * (0.8 + 0.4 * r()),
    );
  }
}

/** Any point list [x,y,z, …] resampled to `count` grains. */
export function cloud(bag: Bag, count: number, r: Rng, pts: Float32Array, tone = 1): void {
  const m = Math.floor(pts.length / 3);
  if (count <= 0 || m === 0) return;
  for (let made = 0; made < count; made++) {
    const j = Math.floor(r() * m) * 3;
    const dup = made >= m ? 0.008 : 0;
    bag.put(pts[j] + gauss(r) * dup, pts[j + 1] + gauss(r) * dup, pts[j + 2] + gauss(r) * dup, tone * (0.8 + 0.4 * r()));
  }
}

/** Uniform grains inside a ball (soft haze around or inside a shape). */
export function haze(bag: Bag, count: number, r: Rng, cx: number, cy: number, cz: number, radius: number, sy: number, tone: () => number): void {
  for (let made = 0; made < count; made++) {
    const z = 2 * r() - 1;
    const p = TAU * r();
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const k = radius * Math.cbrt(r());
    bag.put(cx + s * Math.cos(p) * k, cy + s * Math.sin(p) * k * sy, cz + z * k, tone());
  }
}
