import { describe, expect, it } from "vitest";
import { Bag, shares } from "@/components/sand/shapes/bag";
import { buildShape, META, type ShapeId, type ShapeSpec } from "@/components/sand/shapes/library";
import { canonicalOrder, permute3 } from "@/components/sand/shapes/order";
import { rngFrom } from "@/components/sand/shapes/rng";
import { mask, solidsVolume, surface } from "@/components/sand/shapes/sample";
import { sphere } from "@/components/sand/shapes/solids";

describe("shares", () => {
  it("always sums to the total", () => {
    for (const total of [0, 1, 7, 1000, 16384, 131072]) {
      const parts = shares(total, [0.3, 0.2, 0.17, 0.33, 0.001]);
      expect(parts.reduce((s, v) => s + v, 0)).toBe(total);
      expect(parts.every((v) => v >= 0 && Number.isInteger(v))).toBe(true);
    }
  });
});

describe("canonical order", () => {
  it("is a permutation", () => {
    const r = rngFrom(1);
    const n = 5000;
    const key = new Float32Array(n * 3).map(() => r());
    const order = canonicalOrder(key, n);
    const seen = new Uint8Array(n);
    for (const i of order) seen[i]++;
    expect(seen.every((v) => v === 1)).toBe(true);
  });

  it("matches a moved, shuffled copy of a shape grain for grain", () => {
    const r = rngFrom(7);
    const n = 4096;
    const a = new Float32Array(n * 3).map(() => r() * 2 - 1);
    // Same points, shifted and in a different order.
    const shuffle = Array.from({ length: n }, (_, i) => i).sort(() => r() - 0.5);
    const b = new Float32Array(n * 3);
    shuffle.forEach((src, i) => {
      b[i * 3] = a[src * 3] + 5;
      b[i * 3 + 1] = a[src * 3 + 1] - 2;
      b[i * 3 + 2] = a[src * 3 + 2] + 0.5;
    });
    const pa = permute3(a, canonicalOrder(a, n));
    const pb = permute3(b, canonicalOrder(b, n));
    let worst = 0;
    for (let i = 0; i < n; i++) {
      worst = Math.max(worst, Math.abs(pb[i * 3] - pa[i * 3] - 5), Math.abs(pb[i * 3 + 1] - pa[i * 3 + 1] + 2), Math.abs(pb[i * 3 + 2] - pa[i * 3 + 2] - 0.5));
    }
    expect(worst).toBeLessThan(1e-5);
  });

  it("matches a flat shape to its scaled copy exactly", () => {
    // A flat square becomes a bigger flat square: every grain must land on
    // the scaled copy of where it started (depth ties must not scramble it).
    const side = 64;
    const n = side * side;
    const a = new Float32Array(n * 3);
    const b = new Float32Array(n * 3);
    const r = rngFrom(3);
    for (let i = 0; i < n; i++) {
      const x = (i % side) / side + r() * 1e-4;
      const y = Math.floor(i / side) / side + r() * 1e-4;
      a.set([x, y, 0], i * 3);
      b.set([x * 2, y * 2, 0], ((i * 7919) % n) * 3);
    }
    const pa = permute3(a, canonicalOrder(a, n));
    const pb = permute3(b, canonicalOrder(b, n));
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.hypot(pb[i * 3] - pa[i * 3] * 2, pb[i * 3 + 1] - pa[i * 3 + 1] * 2);
    expect(sum / n).toBeLessThan(1e-5);
  });
});

describe("samplers", () => {
  it("fills a union of overlapping solids evenly (no double counting)", () => {
    const r = rngFrom(11);
    const bag = new Bag(60000);
    // Two unit spheres whose centres are 1 apart overlap in a lens.
    solidsVolume(bag, 60000, r, [sphere([0, 0, 0], 1), sphere([1, 0, 0], 1)]);
    let lens = 0;
    for (let i = 0; i < bag.n; i++) {
      const x = bag.data[i * 4];
      const y = bag.data[i * 4 + 1];
      const z = bag.data[i * 4 + 2];
      if (Math.hypot(x, y, z) < 1 && Math.hypot(x - 1, y, z) < 1) lens++;
    }
    // Lens volume / union volume for d = 1, R = 1: (5π/12) / (8π/3 − 5π/12) = 5/27.
    expect(lens / bag.n).toBeGreaterThan(5 / 27 - 0.015);
    expect(lens / bag.n).toBeLessThan(5 / 27 + 0.015);
  });

  it("spreads grains on a surface by area, not by parameter", () => {
    const r = rngFrom(5);
    const bag = new Bag(40000);
    // A unit sphere by latitude/longitude: the poles get far less area.
    surface(bag, 40000, r, (u, v, o) => {
      const lat = (u - 0.5) * Math.PI;
      const lon = v * Math.PI * 2;
      o[0] = Math.cos(lat) * Math.cos(lon);
      o[1] = Math.sin(lat);
      o[2] = Math.cos(lat) * Math.sin(lon);
    }, 1);
    let top = 0;
    for (let i = 0; i < bag.n; i++) if (bag.data[i * 4 + 1] > 0.5) top++;
    // The cap above y = 0.5 holds a quarter of the sphere's area.
    expect(top / bag.n).toBeGreaterThan(0.23);
    expect(top / bag.n).toBeLessThan(0.27);
  });

  it("puts mask grains only where the picture is drawn", () => {
    const w = 40;
    const h = 20;
    const alpha = new Uint8Array(w * h);
    for (let y = 5; y < 15; y++) for (let x = 0; x < 10; x++) alpha[y * w + x] = 255;
    const bag = new Bag(3000);
    mask(bag, 3000, rngFrom(2), { alpha, w, h }, 4, 2, 0);
    for (let i = 0; i < bag.n; i++) {
      const x = bag.data[i * 4];
      const y = bag.data[i * 4 + 1];
      // Picture is 4 × 2 world units, pixels 0..10 → x in [-2, -1].
      expect(x).toBeGreaterThanOrEqual(-2 - 1e-6);
      expect(x).toBeLessThanOrEqual(-1 + 1e-6);
      expect(Math.abs(y)).toBeLessThanOrEqual(0.5 + 1e-6);
    }
  });
});

describe("shape library", () => {
  const ids = Object.keys(META).filter((id) => id !== "text" && id !== "dust") as Exclude<ShapeId, "text" | "dust">[];
  const specs: ShapeSpec[] = [
    ...ids.map((id) => ({ id }) as ShapeSpec),
    { id: "dust", aspect: 1.6 },
    {
      id: "text",
      text: "Tezkor",
      mask: { alpha: new Uint8Array(64 * 16).map((_, i) => ((i % 64) % 9 < 6 ? 255 : 0)), w: 64, h: 16 },
    },
  ];

  for (const spec of specs) {
    it(`${spec.id}: exactly N finite grains, in reach`, () => {
      for (const n of [1000, 16384]) {
        const { data, key } = buildShape(spec, n);
        expect(data.length).toBe(n * 4);
        expect(key.length).toBe(n * 3);
        let far = 0;
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < 4; c++) expect(Number.isFinite(data[i * 4 + c])).toBe(true);
          const d = Math.hypot(key[i * 3], key[i * 3 + 1], key[i * 3 + 2]);
          // Dust fills the view; the handshake has stars and dunes behind.
          if (d > (spec.id === "dust" ? 3.5 : spec.id === "handshake" ? 3.0 : 2.2)) far++;
        }
        expect(far).toBe(0);
      }
    });
  }

  it("is deterministic", () => {
    const a = buildShape({ id: "handshake" }, 2000);
    const b = buildShape({ id: "handshake" }, 2000);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
