// Canonical order: the rule that decides which grain goes where.
//
// Every shape is exactly N points. Sorting each shape into the same canonical
// order makes "grain i" mean the same thing in all of them, so any shape can
// turn into any other: grain i simply travels from point i of the first to
// point i of the second, with no pairwise matching between the two shapes.
//
// The order is a recursive median split (a balanced k-d tree): split the
// points at the median of x, then each half at the median of y, and so on,
// cycling the axes (see AXES); grain i is the i-th leaf. Two shapes with the same
// N get the same tree, so grain i sits in the same "quantile cell" of both:
// the left-most, top-most part of one shape goes to the left-most, top-most
// part of the other. The result is close to
// an optimal-transport matching (grains move short, non-crossing paths) at a
// cost of O(N log N) per shape, computed once when the shape is built.

/**
 * Floyd–Rivest selection: rearranges idx[left..right] so idx[k] holds the
 * element whose key on `axis` is k-th smallest, with no larger key before it
 * and no smaller one after it. Robust to many equal keys.
 */
function select(idx: Uint32Array, key: Float32Array, axis: number, k: number, left: number, right: number): void {
  const at = (i: number) => key[idx[i] * 3 + axis];
  const swap = (i: number, j: number) => {
    const t = idx[i];
    idx[i] = idx[j];
    idx[j] = t;
  };
  while (right > left) {
    if (right - left > 600) {
      const n = right - left + 1;
      const m = k - left + 1;
      const z = Math.log(n);
      const s = 0.5 * Math.exp((2 * z) / 3);
      const sd = 0.5 * Math.sqrt((z * s * (n - s)) / n) * (m - n / 2 < 0 ? -1 : 1);
      const l2 = Math.max(left, Math.floor(k - (m * s) / n + sd));
      const r2 = Math.min(right, Math.floor(k + ((n - m) * s) / n + sd));
      select(idx, key, axis, k, l2, r2);
    }
    const t = at(k);
    let i = left;
    let j = right;
    swap(left, k);
    if (at(right) > t) swap(left, right);
    while (i < j) {
      swap(i, j);
      i++;
      j--;
      while (at(i) < t) i++;
      while (at(j) > t) j--;
    }
    if (at(left) === t) swap(left, j);
    else {
      j++;
      swap(j, right);
    }
    if (j <= k) left = j + 1;
    if (k <= j) right = j - 1;
  }
}

/**
 * Split axes by depth: x, y, x, y, … Only the screen axes. A depth split of
 * a flat shape (text, a sheet) would cut it at random, and every split below
 * it would then match grains to the wrong place; leaving depth out keeps a
 * flat shape and a deep one (a globe) matched by where grains are on screen.
 */
export const AXES = [0, 1] as const;

/**
 * The canonical order of `n` points whose positions are `key`
 * ([x,y,z, x,y,z, …]): returns the point index of each leaf.
 */
export function canonicalOrder(key: Float32Array, n: number): Uint32Array {
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  // Explicit stack of [lo, hi) ranges with their depth.
  const stack: number[] = [0, n, 0];
  while (stack.length > 0) {
    const depth = stack.pop() as number;
    const hi = stack.pop() as number;
    const lo = stack.pop() as number;
    if (hi - lo < 2) continue;
    const mid = lo + ((hi - lo) >> 1);
    select(idx, key, AXES[depth % AXES.length], mid, lo, hi - 1);
    stack.push(lo, mid, depth + 1, mid, hi, depth + 1);
  }
  return idx;
}

/** Rearranges 4-float records by `order` (out[i] = data[order[i]]). */
export function permute4(data: Float32Array, order: Uint32Array): Float32Array {
  const out = new Float32Array(order.length * 4);
  for (let i = 0; i < order.length; i++) {
    const s = order[i] * 4;
    const d = i * 4;
    out[d] = data[s];
    out[d + 1] = data[s + 1];
    out[d + 2] = data[s + 2];
    out[d + 3] = data[s + 3];
  }
  return out;
}

/** Rearranges 3-float records by `order`. */
export function permute3(data: Float32Array, order: Uint32Array): Float32Array {
  const out = new Float32Array(order.length * 3);
  for (let i = 0; i < order.length; i++) {
    const s = order[i] * 3;
    const d = i * 3;
    out[d] = data[s];
    out[d + 1] = data[s + 1];
    out[d + 2] = data[s + 2];
  }
  return out;
}
