// Solid primitives for building objects out of sand (people, scales, …).
//
// Each one knows its signed distance (negative inside), its volume and surface
// area, and how to draw a uniformly distributed point inside it or on its
// surface. A union of them is then sampled exactly (see sample.ts): pick a
// primitive by volume, draw a point inside it, keep it with probability
// 1/(number of primitives covering it). Overlaps are not counted twice, so the
// grains are spread evenly over the whole object.

import { type M3, I3, apply, applyT } from "./m3";
import type { Rng } from "./rng";

export type V3 = readonly [number, number, number];

export interface Solid {
  sd(x: number, y: number, z: number): number;
  readonly vol: number;
  readonly area: number;
  inside(r: Rng, out: number[]): void;
  surface(r: Rng, out: number[]): void;
  readonly tone: number;
}

const TAU = Math.PI * 2;

function dirOnSphere(r: Rng, out: number[]): void {
  const z = 2 * r() - 1;
  const p = TAU * r();
  const s = Math.sqrt(Math.max(0, 1 - z * z));
  out[0] = s * Math.cos(p);
  out[1] = s * Math.sin(p);
  out[2] = z;
}

function inBall(r: Rng, out: number[]): void {
  dirOnSphere(r, out);
  const k = Math.cbrt(r());
  out[0] *= k;
  out[1] *= k;
  out[2] *= k;
}

/** Two unit vectors perpendicular to the unit vector (ux, uy, uz) and each other. */
function frame(ux: number, uy: number, uz: number): [number[], number[]] {
  const ax = Math.abs(ux) < 0.9 ? 1 : 0;
  const ay = ax ? 0 : 1;
  let e1x = uy * 0 - uz * ay;
  let e1y = uz * ax - ux * 0;
  let e1z = ux * ay - uy * ax;
  const l = Math.hypot(e1x, e1y, e1z) || 1;
  e1x /= l;
  e1y /= l;
  e1z /= l;
  return [
    [e1x, e1y, e1z],
    [uy * e1z - uz * e1y, uz * e1x - ux * e1z, ux * e1y - uy * e1x],
  ];
}

/** A segment a→b thickened by r (a sphere when a = b). */
export function capsule(a: V3, b: V3, r: number, tone = 1): Solid {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const L = Math.hypot(dx, dy, dz);
  const ux = L > 0 ? dx / L : 0;
  const uy = L > 0 ? dy / L : 1;
  const uz = L > 0 ? dz / L : 0;
  const [e1, e2] = frame(ux, uy, uz);
  const volCyl = Math.PI * r * r * L;
  const volBall = (4 / 3) * Math.PI * r * r * r;
  const areaCyl = TAU * r * L;
  const areaBall = 4 * Math.PI * r * r;
  const q = [0, 0, 0];
  const ring = (rho: number, t: number, ph: number, out: number[]) => {
    const c = Math.cos(ph) * rho;
    const s = Math.sin(ph) * rho;
    out[0] = a[0] + ux * t + e1[0] * c + e2[0] * s;
    out[1] = a[1] + uy * t + e1[1] * c + e2[1] * s;
    out[2] = a[2] + uz * t + e1[2] * c + e2[2] * s;
  };
  const cap = (out: number[]) => {
    const base = q[0] * ux + q[1] * uy + q[2] * uz >= 0 ? b : a;
    out[0] = base[0] + q[0];
    out[1] = base[1] + q[1];
    out[2] = base[2] + q[2];
  };
  return {
    tone,
    vol: volCyl + volBall,
    area: areaCyl + areaBall,
    sd(x, y, z) {
      const px = x - a[0];
      const py = y - a[1];
      const pz = z - a[2];
      const t = L > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (L * L))) : 0;
      return Math.hypot(px - t * dx, py - t * dy, pz - t * dz) - r;
    },
    inside(rr, out) {
      if (rr() * (volCyl + volBall) < volCyl) {
        ring(r * Math.sqrt(rr()), rr() * L, TAU * rr(), out);
      } else {
        inBall(rr, q);
        q[0] *= r;
        q[1] *= r;
        q[2] *= r;
        cap(out);
      }
    },
    surface(rr, out) {
      if (rr() * (areaCyl + areaBall) < areaCyl) {
        ring(r, rr() * L, TAU * rr(), out);
      } else {
        dirOnSphere(rr, q);
        q[0] *= r;
        q[1] *= r;
        q[2] *= r;
        cap(out);
      }
    },
  };
}

export const sphere = (c: V3, r: number, tone = 1): Solid => capsule(c, c, r, tone);

/** Ellipsoid with radii `rad`, turned by `rot` around its centre. */
export function ellipsoid(c: V3, rad: V3, rot: M3 = I3, tone = 1): Solid {
  const [ra, rb, rc] = rad;
  const p = 1.6075;
  const area = 4 * Math.PI * Math.pow((Math.pow(ra * rb, p) + Math.pow(ra * rc, p) + Math.pow(rb * rc, p)) / 3, 1 / p);
  const t = [0, 0, 0];
  const place = (x: number, y: number, z: number, out: number[]) => {
    apply(rot, x, y, z, t);
    out[0] = c[0] + t[0];
    out[1] = c[1] + t[1];
    out[2] = c[2] + t[2];
  };
  return {
    tone,
    vol: (4 / 3) * Math.PI * ra * rb * rc,
    area,
    sd(x, y, z) {
      applyT(rot, x - c[0], y - c[1], z - c[2], t);
      const k0 = Math.hypot(t[0] / ra, t[1] / rb, t[2] / rc);
      const k1 = Math.hypot(t[0] / (ra * ra), t[1] / (rb * rb), t[2] / (rc * rc));
      return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(ra, rb, rc);
    },
    inside(rr, out) {
      const q = [0, 0, 0];
      inBall(rr, q);
      place(q[0] * ra, q[1] * rb, q[2] * rc, out);
    },
    surface(rr, out) {
      const q = [0, 0, 0];
      dirOnSphere(rr, q);
      place(q[0] * ra, q[1] * rb, q[2] * rc, out);
    },
  };
}

/** Solid cylinder from a to b with radius r. */
export function cylinder(a: V3, b: V3, r: number, tone = 1): Solid {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const L = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / L;
  const uy = dy / L;
  const uz = dz / L;
  const [e1, e2] = frame(ux, uy, uz);
  const lateral = TAU * r * L;
  const caps = TAU * r * r;
  const at = (rho: number, s: number, ph: number, out: number[]) => {
    const c = Math.cos(ph) * rho;
    const sn = Math.sin(ph) * rho;
    out[0] = a[0] + ux * s + e1[0] * c + e2[0] * sn;
    out[1] = a[1] + uy * s + e1[1] * c + e2[1] * sn;
    out[2] = a[2] + uz * s + e1[2] * c + e2[2] * sn;
  };
  return {
    tone,
    vol: Math.PI * r * r * L,
    area: lateral + caps,
    sd(x, y, z) {
      const px = x - a[0];
      const py = y - a[1];
      const pz = z - a[2];
      const s = px * ux + py * uy + pz * uz;
      const radial = Math.hypot(px - s * ux, py - s * uy, pz - s * uz);
      const dr = radial - r;
      const da = Math.max(-s, s - L);
      if (dr <= 0 && da <= 0) return Math.max(dr, da);
      return Math.hypot(Math.max(dr, 0), Math.max(da, 0));
    },
    inside(rr, out) {
      at(r * Math.sqrt(rr()), rr() * L, TAU * rr(), out);
    },
    surface(rr, out) {
      if (rr() * (lateral + caps) < lateral) at(r, rr() * L, TAU * rr(), out);
      else at(r * Math.sqrt(rr()), rr() < 0.5 ? 0 : L, TAU * rr(), out);
    },
  };
}

/** Box with half sizes `h`, turned by `rot` around its centre. */
export function box(c: V3, h: V3, rot: M3 = I3, tone = 1): Solid {
  const [hx, hy, hz] = h;
  const axy = 4 * hx * hy;
  const ayz = 4 * hy * hz;
  const axz = 4 * hx * hz;
  const t = [0, 0, 0];
  const place = (x: number, y: number, z: number, out: number[]) => {
    apply(rot, x, y, z, t);
    out[0] = c[0] + t[0];
    out[1] = c[1] + t[1];
    out[2] = c[2] + t[2];
  };
  return {
    tone,
    vol: 8 * hx * hy * hz,
    area: 2 * (axy + ayz + axz),
    sd(x, y, z) {
      applyT(rot, x - c[0], y - c[1], z - c[2], t);
      const qx = Math.abs(t[0]) - hx;
      const qy = Math.abs(t[1]) - hy;
      const qz = Math.abs(t[2]) - hz;
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
      return out + Math.min(Math.max(qx, qy, qz), 0);
    },
    inside(rr, out) {
      place((2 * rr() - 1) * hx, (2 * rr() - 1) * hy, (2 * rr() - 1) * hz, out);
    },
    surface(rr, out) {
      const pick = rr() * (axy + ayz + axz);
      const sgn = rr() < 0.5 ? -1 : 1;
      const u = 2 * rr() - 1;
      const v = 2 * rr() - 1;
      if (pick < axy) place(u * hx, v * hy, sgn * hz, out);
      else if (pick < axy + ayz) place(sgn * hx, u * hy, v * hz, out);
      else place(u * hx, sgn * hy, v * hz, out);
    },
  };
}

/**
 * A block of a ring around the y axis: radii R1..R2, angles a0..a1,
 * heights y0..y1 (the segmented ring is twelve of these).
 */
export function sector(R1: number, R2: number, a0: number, a1: number, y0: number, y1: number, tone = 1): Solid {
  const span = a1 - a0;
  const mid = (a0 + a1) / 2;
  const h = y1 - y0;
  const flat = 0.5 * (R2 * R2 - R1 * R1) * span;
  const inner = R1 * span * h;
  const outer = R2 * span * h;
  const ends = (R2 - R1) * h;
  const area = 2 * flat + inner + outer + 2 * ends;
  const at = (rad: number, ang: number, y: number, out: number[]) => {
    out[0] = rad * Math.cos(ang);
    out[1] = y;
    out[2] = rad * Math.sin(ang);
  };
  const radius = (u: number) => Math.sqrt(R1 * R1 + u * (R2 * R2 - R1 * R1));
  return {
    tone,
    vol: flat * h,
    area,
    sd(x, y, z) {
      const rad = Math.hypot(x, z);
      let d = Math.atan2(z, x) - mid;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      return Math.max(R1 - rad, rad - R2, y0 - y, y - y1, (Math.abs(d) - span / 2) * rad);
    },
    inside(rr, out) {
      at(radius(rr()), a0 + rr() * span, y0 + rr() * h, out);
    },
    surface(rr, out) {
      const pick = rr() * area;
      if (pick < 2 * flat) at(radius(rr()), a0 + rr() * span, rr() < 0.5 ? y0 : y1, out);
      else if (pick < 2 * flat + inner) at(R1, a0 + rr() * span, y0 + rr() * h, out);
      else if (pick < 2 * flat + inner + outer) at(R2, a0 + rr() * span, y0 + rr() * h, out);
      else at(R1 + rr() * (R2 - R1), rr() < 0.5 ? a0 : a1, y0 + rr() * h, out);
    },
  };
}
