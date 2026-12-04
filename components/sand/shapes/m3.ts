// 3×3 rotations, row-major: [m00 m01 m02, m10 m11 m12, m20 m21 m22].

export type M3 = readonly number[];

export const I3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function rx(a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

export function ry(a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

export function rz(a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

export function mul(a: M3, b: M3): M3 {
  const o: number[] = new Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}

/** Tilt applied as X, then Y, then Z (= Rz·Ry·Rx). */
export function euler(x: number, y: number, z: number): M3 {
  return mul(rz(z), mul(ry(y), rx(x)));
}

export function apply(m: M3, x: number, y: number, z: number, out: number[]): void {
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
}

/** Transposed apply = inverse rotation. */
export function applyT(m: M3, x: number, y: number, z: number, out: number[]): void {
  out[0] = m[0] * x + m[3] * y + m[6] * z;
  out[1] = m[1] * x + m[4] * y + m[7] * z;
  out[2] = m[2] * x + m[5] * y + m[8] * z;
}
