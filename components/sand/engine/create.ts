// Picks the renderer: the GPU sand when WebGL2 float targets work, the still
// 2D fallback otherwise. Loaded on demand, so three.js stays off other pages.

import { SandEngine, type Sand, type SandOptions } from "./engine";
import { FlatSand } from "./flat";

export function createSand(canvas: HTMLCanvasElement, still: boolean, opts?: SandOptions): Sand {
  return SandEngine.create(canvas, still, opts) ?? new FlatSand(canvas, opts);
}

export type { Sand, SandOptions, Slot, Spot, Point } from "./engine";
