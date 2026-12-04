// Fallback without WebGL2 float targets: the same shapes, drawn still on a
// 2D canvas. Nothing moves, but every scene still shows its shape.

import { META, type Built, type ShapeSpec } from "../shapes/library";
import { CAM_Z, FOV, frameFor, type Sand, type Slot } from "./engine";
import { ShapeSource } from "./source";

const N = 16384;
const DRAW = 12000;

export class FlatSand implements Sand {
  readonly n = N;
  private readonly g: CanvasRenderingContext2D | null;
  private readonly source = new ShapeSource(N);
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;
  private shown: { spec: ShapeSpec; built: Built } | null = null;
  private slot: Slot = "side";
  private ticket = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.g = canvas.getContext("2d");
  }

  show(spec: ShapeSpec, _style?: unknown, slot: Slot = "side"): void {
    const ticket = ++this.ticket;
    this.source
      .get(spec)
      .then((built) => {
        if (ticket !== this.ticket) return;
        this.shown = { spec, built };
        this.slot = slot;
        this.paint();
      })
      .catch(() => {});
  }

  place(slot: Slot): void {
    this.slot = slot;
    this.paint();
  }

  prefetch(): void {}

  resize(cssW: number, cssH: number): void {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    this.paint();
  }

  pointer(): void {}

  burst(): boolean {
    return false;
  }

  setActive(): void {}

  dispose(): void {
    this.source.dispose();
  }

  private paint(): void {
    const g = this.g;
    if (!g) return;
    const { width, height } = this.canvas;
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.fillStyle = "#000";
    g.fillRect(0, 0, width, height);
    if (!this.shown) return;
    const { spec, built } = this.shown;
    const kind = META[spec.id].kind;
    const fr = frameFor(this.slot, this.cssW, this.cssH);
    const f = height / (2 * Math.tan((FOV * Math.PI) / 360));
    const step = Math.max(1, Math.floor(N / DRAW));
    const size = Math.max(1, this.dpr * 1.1);
    g.globalCompositeOperation = "lighter";
    g.fillStyle = "#fff";
    for (let i = 0; i < N; i += step) {
      // Flowing shapes keep their phase in w: brightness from that.
      const w = built.data[i * 4 + 3];
      const tone = kind === 2 ? 0.7 * (1 - w) : kind === 1 ? w * 0.8 : w;
      const x = fr.x + fr.r * built.key[i * 3];
      const y = fr.y + fr.r * built.key[i * 3 + 1];
      const z = fr.r * built.key[i * 3 + 2];
      const depth = CAM_Z - z;
      g.globalAlpha = Math.min(1, Math.max(0, tone) * 0.55);
      g.fillRect(width / 2 + (x / depth) * f, height / 2 - (y / depth) * f, size, size);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
  }
}
