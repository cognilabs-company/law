// The point buffer every sampler writes into.
//
// Each grain is 4 floats for the GPU (`data`) and 3 floats of position at
// t = 0 (`key`) that the canonical order sorts by. For a still shape the two
// are the same point; a flowing shape (vortex, burst) stores the parameters of
// its motion in `data` and only its starting position in `key`.

export class Bag {
  readonly data: Float32Array;
  readonly key: Float32Array;
  n = 0;

  constructor(readonly cap: number) {
    this.data = new Float32Array(cap * 4);
    this.key = new Float32Array(cap * 3);
  }

  /** Room left. */
  get room(): number {
    return this.cap - this.n;
  }

  /** A still grain at (x, y, z) with brightness `tone` (0..1). */
  put(x: number, y: number, z: number, tone: number): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    const d = i * 4;
    const k = i * 3;
    this.data[d] = x;
    this.data[d + 1] = y;
    this.data[d + 2] = z;
    this.data[d + 3] = tone;
    this.key[k] = x;
    this.key[k + 1] = y;
    this.key[k + 2] = z;
  }

  /** A grain whose GPU payload differs from where it starts. */
  putRaw(a: number, b: number, c: number, w: number, x: number, y: number, z: number): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    const d = i * 4;
    const k = i * 3;
    this.data[d] = a;
    this.data[d + 1] = b;
    this.data[d + 2] = c;
    this.data[d + 3] = w;
    this.key[k] = x;
    this.key[k + 1] = y;
    this.key[k + 2] = z;
  }
}

/**
 * Splits `total` into integer parts in proportion to `weights` (largest
 * remainder), so a shape always gets exactly the grains it was given.
 */
export function shares(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0) || 1;
  const raw = weights.map((w) => (Math.max(0, w) / sum) * total);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (let j = 0; left > 0 && order.length > 0; j = (j + 1) % order.length, left--) out[order[j][1]]++;
  return out;
}
