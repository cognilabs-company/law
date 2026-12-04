// How many grains a device gets. The state lives in W × H textures, one texel
// per grain; the engine starts from a guess and steps down if frames are slow.

export interface Tier {
  w: number;
  h: number;
  /** Highest device pixel ratio to render at. */
  dpr: number;
  /** Streaks behind fast grains. */
  trails: boolean;
}

export const TIERS: readonly Tier[] = [
  { w: 128, h: 128, dpr: 1.5, trails: false }, // 16 384 grains
  { w: 256, h: 128, dpr: 1.75, trails: true }, // 32 768
  { w: 256, h: 256, dpr: 2, trails: true }, // 65 536
  { w: 512, h: 256, dpr: 2, trails: true }, // 131 072
];

/** A first guess from the device and the GPU name. */
export function pickTier(gpu: string): number {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const small = Math.min(window.screen.width, window.screen.height) < 820;
  const g = gpu.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render/.test(g)) return 0;
  if (coarse && small) return mem <= 4 || cores <= 4 ? 0 : 1;
  if (coarse) return mem <= 4 ? 1 : 2;
  if (/apple m\d|apple gpu|nvidia|geforce|rtx|quadro|radeon rx|radeon pro/.test(g)) return 3;
  if (/intel|iris|uhd|mali|adreno|powervr/.test(g)) return cores >= 8 ? 2 : 1;
  return cores >= 8 && mem >= 8 ? 2 : 1;
}

/** The GPU's name, when the browser tells it. */
export function gpuName(gl: WebGL2RenderingContext): string {
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof name === "string" ? name : "";
  } catch {
    return "";
  }
}
