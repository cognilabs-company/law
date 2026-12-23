// The sand engine: N grains simulated on the GPU and drawn as light.
//
// State lives in float textures, one texel per grain (WebGL2 render-to-
// texture "ping-pong"). Each frame a velocity pass and a position pass move
// every grain towards its home (see glsl.ts); the grains are then drawn as
// additive points, so dense sand glows. A change of shape takes a snapshot
// of where every grain belongs right now (texture A) and sets the new shape
// as the target (texture B): any shape can follow any other at any moment,
// even half way through a change.

import * as THREE from "three";
import { buildShape, META, type ShapeId, type ShapeMeta, type ShapeSpec } from "../shapes/library";
import { euler } from "../shapes/m3";
import { FILL_FRAG, POINT_FRAG, POINT_VERT, POS_FRAG, QUAD_VERT, SNAP_FRAG, TRAIL_FRAG, TRAIL_VERT, VEL_FRAG } from "./glsl";
import { ShapeSource } from "./source";
import { STYLES, type MorphStyle, type StyleName } from "./styles";
import { gpuName, pickTier, TIERS } from "./tiers";

/** A spot on the canvas in CSS px: a shape's centre and its radius. */
export type Spot = { x: number; y: number; r: number };
export type Slot = "side" | "center" | "top" | "full" | Spot;
export type Frame = { x: number; y: number; r: number };

/** Tuning for a sand that is not the full page. */
export type SandOptions = {
  /** Highest grain tier (0–3, see tiers.ts). */
  maxTier?: number;
  /** × the light of each grain. */
  gain?: number;
  /** × the size of each grain. */
  grain?: number;
  /** The eye stays straight in front of the shape wherever it sits, so a
   *  shape off to a side of a wide canvas is not seen at a slant. */
  facing?: boolean;
  /** A grain's size in CSS px at the shape's plane, however short or tall
   *  the canvas is (default: a share of the canvas height, as on the page). */
  grainPx?: number;
  /** Draw at most this many frames a second (default: every screen frame). */
  fps?: number;
};
export type Point = { x: number; y: number };

/** The page's wide layout, the same test as components/ai/aiSand.css: the
 *  page canvas fills the viewport, and the CSS measures the viewport (with a
 *  classic scrollbar the canvas alone would disagree). */
const WIDE_MQ = "(min-width: 900px) and (min-aspect-ratio: 21/20)";

export const FOV = 32;
export const CAM_Z = 7.5;
const VIS_H = 2 * CAM_Z * Math.tan((FOV * Math.PI) / 360);

/** What the page can ask of the sand, whichever renderer runs it. */
export interface Sand {
  readonly n: number;
  show(spec: ShapeSpec, style?: StyleName | MorphStyle, slot?: Slot, at?: Point): void;
  /** Moves the shape now on show to another slot, keeping it (follows a spot as the page scrolls). */
  place(slot: Slot): void;
  /** Puts the sand straight into a shape, every grain already home: no trip
   *  across the page (for a sand that fades in where it stands). Resolves
   *  true once the shape is there, false if it never got there (another shape
   *  was asked for meanwhile, or the build failed). */
  jump(spec: ShapeSpec, slot: Slot): Promise<boolean>;
  prefetch(specs: ShapeSpec[]): void;
  resize(cssW: number, cssH: number): void;
  pointer(x: number, y: number, active: boolean): void;
  /** A click at (x, y) CSS px on the canvas: scatters the sand if it hit the shape. */
  burst(x: number, y: number): boolean;
  setActive(on: boolean): void;
  dispose(): void;
}

/** Where a shape sits for a layout slot, in world units. */
export function frameFor(slot: Slot, cssW: number, cssH: number): Frame {
  if (typeof slot === "object") {
    const [x, y] = toWorld(slot.x, slot.y, cssW, cssH);
    return { x, y, r: (Math.max(1, slot.r) / Math.max(1, cssH)) * VIS_H };
  }
  const aspect = cssW / Math.max(1, cssH);
  const visW = VIS_H * aspect;
  const wide = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(WIDE_MQ).matches : aspect >= 1.05 && cssW >= 900;
  switch (slot) {
    case "full":
      return { x: 0, y: 0, r: VIS_H / 2 };
    case "center":
      return { x: 0, y: 0, r: Math.min(VIS_H * 0.36, visW * 0.4) };
    case "top":
      return wide ? { x: 0, y: VIS_H * 0.1, r: VIS_H * 0.3 } : { x: 0, y: VIS_H * 0.17, r: Math.min(visW * 0.42, VIS_H * 0.25) };
    default:
      return wide
        ? { x: visW * 0.23, y: -VIS_H * 0.01, r: Math.min(VIS_H * 0.33, visW * 0.2) }
        : { x: 0, y: VIS_H * 0.19, r: Math.min(visW * 0.4, VIS_H * 0.24) };
  }
}

/** CSS px on the canvas → the world point on the z = 0 plane. */
export function toWorld(x: number, y: number, cssW: number, cssH: number): [number, number] {
  const visW = VIS_H * (cssW / Math.max(1, cssH));
  return [(x / Math.max(1, cssW) - 0.5) * visW, (0.5 - y / Math.max(1, cssH)) * VIS_H];
}

const homeUniforms = () => ({
  uA: { value: null as THREE.Texture | null },
  uB: { value: null as THREE.Texture | null },
  uKind: { value: 0 },
  uFlow: { value: new THREE.Vector4() },
  uRot: { value: new THREE.Matrix3() },
  uScale: { value: 1 },
  uOff: { value: new THREE.Vector3() },
  uSpin: { value: 0 },
  uDiff: { value: 0 },
  uFlowT: { value: 0 },
  uT: { value: 1 },
  uStagger: { value: 0 },
  uKeyW: { value: new THREE.Vector4(0, 0, 1, 0) },
  uKeyAxis: { value: new THREE.Vector3(1, 0, 0) },
  uKeyOrigin: { value: new THREE.Vector3() },
  uKeyRad: { value: 1 },
  uKeyFromA: { value: 0 },
  uMorphC: { value: new THREE.Vector3() },
  uDetour: { value: new THREE.Vector3() },
});

const simUniforms = () => ({
  uPos: { value: null as THREE.Texture | null },
  uVel: { value: null as THREE.Texture | null },
  uDt: { value: 1 / 60 },
  uTime: { value: 0 },
  uSpinRate: { value: 0 },
  uK: { value: 40 },
  uZeta: { value: 0.85 },
  uDrag: { value: 0.5 },
  uAmb: { value: 0.28 },
  uTurb: { value: 0 },
  uFreq: { value: 0.55 },
  uPtr: { value: new THREE.Vector3() },
  uPtrVel: { value: new THREE.Vector3() },
  uPtrOn: { value: 0 },
  uPtrR: { value: 0.8 },
  uBurst: { value: new THREE.Vector4(0, 0, 0, 99) },
  uBurstOn: { value: 0 },
  uStill: { value: 0 },
});

type Gpu = {
  n: number;
  tier: number;
  pos: THREE.WebGLRenderTarget[];
  vel: THREE.WebGLRenderTarget[];
  A: THREE.WebGLRenderTarget[];
  B: THREE.DataTexture;
  velMat: THREE.ShaderMaterial;
  posMat: THREE.ShaderMaterial;
  snapMat: THREE.ShaderMaterial;
  fillMat: THREE.ShaderMaterial;
  pointMat: THREE.ShaderMaterial;
  trailMat: THREE.ShaderMaterial | null;
  points: THREE.Points;
  trails: THREE.LineSegments | null;
  posU: { uPos: { value: THREE.Texture | null }; uVelNew: { value: THREE.Texture | null } };
  drawU: { uPos: { value: THREE.Texture | null }; uVel: { value: THREE.Texture | null }; uPx: { value: number }; uAlpha: { value: number } };
  source: ShapeSource;
};

type Want = { spec: ShapeSpec; style: MorphStyle; slot: Slot; at?: Point };
type Keep = { spec: ShapeSpec; slot: Slot };

/** WebGL 2 with float colour buffers, asked of a spare canvas. Once the page
 *  canvas has a WebGL context it can never give a 2D one, so the flat
 *  fallback needs this answer before the page canvas is touched. */
function gpuSandPossible(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return false;
    const ok = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

export class SandEngine implements Sand {
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 60);
  private readonly scene = new THREE.Scene();
  private readonly simScene = new THREE.Scene();
  private readonly simCam = new THREE.Camera();
  private readonly quad: THREE.Mesh;
  private readonly home = homeUniforms();
  private readonly sim = simUniforms();
  private gpu!: Gpu;
  private cur = 0;
  private aCur = 0;
  private meta: ShapeMeta = META.dust;
  private last: Want | null = null;
  private ticket = 0;
  private cssW = 1;
  private cssH = 1;
  private dprCap: number;
  private frame: Frame = { x: 0, y: 0, r: 1 };
  private frameTo: Frame = { x: 0, y: 0, r: 1 };
  private slot: Slot = "full";
  private T = 1;
  private dur = 1;
  private turb = 0;
  private clock = 0;
  private flowT = 0;
  private spin = 0;
  private ptr = { x: 0, y: 0, t: 0, has: false, want: 0, on: 0 };
  private readonly ptrV = new THREE.Vector3();
  private burstT = 99;
  private ready = false;
  private raf = 0;
  private running = false;
  private active = false;
  private lastNow = 0;
  private perfT = 0;
  private perfN = 0;
  private perfSkip = 2;
  private slow = 0;
  /** Frame time when the last step down was taken, and what it was. */
  private stepAvg = 0;
  private stepWas: "dpr" | "tier" | "" = "";
  /** The browser caps the frame rate (battery saving): steps do not help. */
  private capped = false;
  private dead = false;

  private constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly type: THREE.TextureDataType,
    tier: number,
    private readonly still: boolean,
    private readonly opts: SandOptions = {},
  ) {
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 1);
    this.camera.position.set(0, 0, CAM_Z);
    this.camera.lookAt(0, 0, 0);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new THREE.Mesh(tri);
    this.quad.frustumCulled = false;
    this.simScene.add(this.quad);
    this.dprCap = TIERS[tier].dpr;
    const canvas = renderer.domElement;
    this.cssW = canvas.clientWidth || window.innerWidth;
    this.cssH = canvas.clientHeight || window.innerHeight;
    this.setup(tier);
    canvas.addEventListener("webglcontextlost", this.onLost, false);
    canvas.addEventListener("webglcontextrestored", this.onRestored, false);
  }

  /** WebGL2 with float render targets, or null (use the flat fallback). */
  static create(canvas: HTMLCanvasElement, still: boolean, opts: SandOptions = {}): SandEngine | null {
    // A device without WebGL 2 is expected (the flat sand takes over), so it
    // is checked on a spare canvas first: three.js would log it as an error,
    // and the page canvas must stay free for the 2D fallback.
    if (!gpuSandPossible()) return null;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      return null;
    }
    const ext = renderer.extensions;
    const types: THREE.TextureDataType[] = [];
    if (ext.has("EXT_color_buffer_float")) types.push(THREE.FloatType);
    if (ext.has("EXT_color_buffer_half_float") || ext.has("EXT_color_buffer_float")) types.push(THREE.HalfFloatType);
    const type = types.find((t) => floatTargetWorks(renderer, t));
    if (type === undefined) {
      renderer.dispose();
      return null;
    }
    let tier = pickTier(gpuName(renderer.getContext() as WebGL2RenderingContext));
    if (type === THREE.HalfFloatType) tier = Math.min(tier, 2);
    if (opts.maxTier !== undefined) tier = Math.max(0, Math.min(tier, opts.maxTier));
    return new SandEngine(renderer, type, tier, still, opts);
  }

  get n(): number {
    return this.gpu.n;
  }

  // ─── Public ────────────────────────────────────────────────────────────

  show(spec: ShapeSpec, style: StyleName | MorphStyle = "drift", slot: Slot = "side", at?: Point): void {
    const want: Want = { spec, style: typeof style === "string" ? STYLES[style] : style, slot, at };
    this.last = want;
    const ticket = ++this.ticket;
    this.gpu.source
      .get(spec)
      .then((built) => {
        if (ticket !== this.ticket || this.dead) return;
        // want.slot, not slot: place() may have moved it while the shape was built.
        this.morph(spec.id, built.data, want.style, want.slot, at);
      })
      .catch(() => {});
  }

  jump(spec: ShapeSpec, slot: Slot): Promise<boolean> {
    const want: Want = { spec, style: STYLES.snap, slot };
    this.last = want;
    const ticket = ++this.ticket;
    return this.gpu.source.get(spec).then(
      (built) => {
        if (ticket !== this.ticket || this.dead) return false;
        this.morph(spec.id, built.data, STYLES.snap, want.slot);
        // The trip is over before it starts: every grain at its home, still,
        // and no earlier click's shock wave still running through them.
        this.burstT = 99;
        this.T = 1;
        this.applyHome();
        const g = this.gpu;
        this.pass(g.snapMat, g.pos[this.cur]);
        this.fill(g.vel[this.cur], 0, 0, 0, 0);
        this.renderer.setRenderTarget(null);
        this.draw();
        return true;
      },
      () => false,
    );
  }

  place(slot: Slot): void {
    this.slot = slot;
    if (this.last) this.last.slot = slot;
    this.frameTo = frameFor(slot, this.cssW, this.cssH);
    // The grains' homes move at once; the grains follow on their springs.
    this.frame = { ...this.frameTo };
    if (this.still && this.ready) this.settle();
  }

  prefetch(specs: ShapeSpec[]): void {
    for (const spec of specs) this.gpu.source.get(spec).catch(() => {});
  }

  resize(cssW: number, cssH: number): void {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.cssW, this.cssH, false);
    this.camera.aspect = this.cssW / this.cssH;
    this.camera.updateProjectionMatrix();
    // Point size = uSize · grain · uPx / depth: by default it grows with the
    // canvas height; opts.grainPx fixes it in CSS px instead.
    const px = this.opts.grainPx ? (this.opts.grainPx * VIS_H) / (0.0062 * (this.opts.grain ?? 1)) : this.cssH;
    this.gpu.drawU.uPx.value = (px * dpr) / (2 * Math.tan((FOV * Math.PI) / 360));
    this.frameTo = frameFor(this.slot, this.cssW, this.cssH);
    if (this.still && this.ready) {
      this.frame = { ...this.frameTo };
      this.settle();
    } else if (this.ready) {
      // A new size clears the canvas; draw now, not at the next frame.
      this.draw();
    }
  }

  pointer(x: number, y: number, active: boolean): void {
    const [wx, wy] = toWorld(x, y, this.cssW, this.cssH);
    const now = performance.now();
    if (this.ptr.has) {
      const dt = Math.max(8, now - this.ptr.t) / 1000;
      const vx = Math.max(-8, Math.min(8, (wx - this.ptr.x) / dt));
      const vy = Math.max(-8, Math.min(8, (wy - this.ptr.y) / dt));
      this.ptrV.set(this.ptrV.x * 0.6 + vx * 0.4, this.ptrV.y * 0.6 + vy * 0.4, 0);
    }
    this.ptr.x = wx;
    this.ptr.y = wy;
    this.ptr.t = now;
    this.ptr.has = active;
    this.ptr.want = active ? 1 : 0;
  }

  burst(x: number, y: number): boolean {
    if (this.still) return false;
    const [wx, wy] = toWorld(x, y, this.cssW, this.cssH);
    if (Math.hypot(wx - this.frame.x, wy - this.frame.y) > this.frame.r * 1.25) return false;
    this.burstT = 0;
    this.sim.uBurst.value.set(wx, wy, 0, 0);
    return true;
  }

  setActive(on: boolean): void {
    this.active = on;
    if (this.still) return;
    if (on && !this.running && !this.dead) {
      this.running = true;
      this.lastNow = performance.now();
      this.perfSkip = 1;
      this.raf = requestAnimationFrame(this.loop);
    } else if (!on && this.running) {
      cancelAnimationFrame(this.raf);
      this.running = false;
    }
  }

  dispose(): void {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    this.running = false;
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("webglcontextlost", this.onLost, false);
    canvas.removeEventListener("webglcontextrestored", this.onRestored, false);
    this.teardown();
    this.quad.geometry.dispose();
    this.renderer.dispose();
  }

  // ─── GPU resources ─────────────────────────────────────────────────────

  private setup(tier: number, keep?: Keep): void {
    this.ready = false;
    const { w, h, trails } = TIERS[tier];
    const n = w * h;
    const target = () =>
      new THREE.WebGLRenderTarget(w, h, {
        type: this.type,
        format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      });
    const B = new THREE.DataTexture(new Float32Array(n * 4), w, h, THREE.RGBAFormat, THREE.FloatType);
    B.minFilter = THREE.NearestFilter;
    B.magFilter = THREE.NearestFilter;
    B.needsUpdate = true;
    this.home.uB.value = B;

    const defines = { W: w };
    const common = { defines, vertexShader: QUAD_VERT, depthTest: false, depthWrite: false };
    const posU = { uPos: { value: null as THREE.Texture | null }, uVelNew: { value: null as THREE.Texture | null } };
    const velMat = new THREE.ShaderMaterial({ ...common, fragmentShader: VEL_FRAG, uniforms: { ...this.home, ...this.sim } });
    const posMat = new THREE.ShaderMaterial({
      ...common,
      fragmentShader: POS_FRAG,
      uniforms: { ...this.home, ...posU, uDt: this.sim.uDt, uStill: this.sim.uStill },
    });
    const snapMat = new THREE.ShaderMaterial({ ...common, fragmentShader: SNAP_FRAG, uniforms: { ...this.home } });
    const fillMat = new THREE.ShaderMaterial({ ...common, fragmentShader: FILL_FRAG, uniforms: { uValue: { value: new THREE.Vector4() } } });

    // Fewer grains each shine brighter, so the total light stays alike.
    const drawU = {
      uPos: { value: null as THREE.Texture | null },
      uVel: { value: null as THREE.Texture | null },
      uPx: { value: 400 },
      uAlpha: { value: Math.min(0.9, 0.55 * Math.sqrt(32768 / n)) * (this.opts.gain ?? 1) },
    };
    const color = { value: new THREE.Color(0xffffff) };
    const pointMat = new THREE.ShaderMaterial({
      defines,
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      uniforms: { ...drawU, uSize: { value: 0.0062 * (this.opts.grain ?? 1) }, uTime: this.sim.uTime, uCamZ: { value: CAM_Z }, uColor: color },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    // Grains are found by gl_VertexID; the attribute only sets the count.
    // The bounds are given, since three.js cannot measure a 1-float position.
    const everywhere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n), 1));
    pg.boundingSphere = everywhere;
    const points = new THREE.Points(pg, pointMat);
    points.frustumCulled = false;
    this.scene.add(points);

    let trailMat: THREE.ShaderMaterial | null = null;
    let trailLines: THREE.LineSegments | null = null;
    if (trails) {
      trailMat = new THREE.ShaderMaterial({
        defines,
        vertexShader: TRAIL_VERT,
        fragmentShader: TRAIL_FRAG,
        uniforms: {
          uPos: drawU.uPos,
          uVel: drawU.uVel,
          uAlpha: { value: drawU.uAlpha.value * 0.55 },
          uTrail: { value: 0.09 },
          uMaxTrail: { value: 0.16 },
          uColor: color,
        },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const tg = new THREE.BufferGeometry();
      tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 2), 1));
      tg.boundingSphere = everywhere;
      trailLines = new THREE.LineSegments(tg, trailMat);
      trailLines.frustumCulled = false;
      trailLines.renderOrder = -1;
      this.scene.add(trailLines);
    }

    this.gpu = {
      n,
      tier,
      pos: [target(), target()],
      vel: [target(), target()],
      A: [target(), target()],
      B,
      velMat,
      posMat,
      snapMat,
      fillMat,
      pointMat,
      trailMat,
      points,
      trails: trailLines,
      posU,
      drawU,
      source: new ShapeSource(n),
    };
    this.cur = 0;
    this.aCur = 0;
    this.resize(this.cssW, this.cssH);
    this.start(keep);
  }

  private teardown(): void {
    const g = this.gpu;
    if (!g) return;
    for (const rt of [...g.pos, ...g.vel, ...g.A]) rt.dispose();
    g.B.dispose();
    for (const m of [g.velMat, g.posMat, g.snapMat, g.fillMat, g.pointMat, g.trailMat]) m?.dispose();
    this.scene.remove(g.points);
    g.points.geometry.dispose();
    if (g.trails) {
      this.scene.remove(g.trails);
      g.trails.geometry.dispose();
    }
    g.source.dispose();
  }

  /** The first state: dust filling the view; after a change of tier, the
   *  shape that was on show, already in place (no dust over the page). */
  private start(keep?: Keep): void {
    const g = this.gpu;
    let home: { id: ShapeId; data: Float32Array; slot: Slot } | null = null;
    if (keep) {
      try {
        home = { id: keep.spec.id, data: buildShape(keep.spec, g.n).data, slot: keep.slot };
      } catch {
        home = null;
      }
    }
    home ??= { id: "dust", data: buildShape({ id: "dust", aspect: this.cssW / this.cssH }, g.n).data, slot: "full" };
    (g.B.image.data as Float32Array).set(home.data);
    g.B.needsUpdate = true;
    this.meta = META[home.id];
    this.slot = home.slot;
    this.frame = frameFor(home.slot, this.cssW, this.cssH);
    this.frameTo = { ...this.frame };
    this.T = 1;
    this.applyHome();
    this.fill(g.A[1], 0, 0, 0, 0);
    this.home.uA.value = g.A[1].texture;
    this.pass(g.snapMat, g.A[0]);
    this.pass(g.snapMat, g.pos[0]);
    this.fill(g.vel[0], 0, 0, 0, 0);
    this.home.uA.value = g.A[0].texture;
    this.renderer.setRenderTarget(null);
    this.ready = true;
    this.draw();
  }

  // ─── Changing shape ────────────────────────────────────────────────────

  private morph(id: ShapeId, data: Float32Array, st: MorphStyle, slot: Slot, at?: Point): void {
    const g = this.gpu;
    // Where every grain belongs right now is where this trip starts.
    this.applyHome();
    this.home.uA.value = g.A[this.aCur].texture;
    this.pass(g.snapMat, g.A[1 - this.aCur]);
    this.aCur = 1 - this.aCur;
    this.home.uA.value = g.A[this.aCur].texture;
    this.renderer.setRenderTarget(null);

    (g.B.image.data as Float32Array).set(data);
    g.B.needsUpdate = true;

    const from = { ...this.frame };
    this.meta = META[id];
    this.slot = slot;
    this.frameTo = frameFor(slot, this.cssW, this.cssH);
    this.frame = { ...this.frameTo };
    this.flowT = this.still ? 4 : 0;
    this.spin = 0;
    this.T = this.still ? 1 : 0;
    this.dur = st.dur;
    this.turb = st.turb;

    const u = this.home;
    const R = Math.max(from.r, this.frame.r);
    u.uKind.value = this.meta.kind;
    u.uFlow.value.set(...this.meta.flow);
    u.uDiff.value = this.meta.diff;
    u.uStagger.value = st.stagger;
    u.uKeyW.value.set(...st.keyW);
    u.uKeyAxis.value.set(...st.axis).normalize();
    // A flowing target moves while grains travel: time their start by
    // where they leave from, which stays put.
    u.uKeyFromA.value = this.meta.kind !== 0 ? 1 : st.fromA;
    u.uMorphC.value.set((from.x + this.frame.x) / 2, (from.y + this.frame.y) / 2, 0);
    u.uKeyRad.value = R * 1.25;
    if (at) {
      const [x, y] = toWorld(at.x, at.y, this.cssW, this.cssH);
      u.uKeyOrigin.value.set(x, y, 0);
    } else {
      u.uKeyOrigin.value.copy(u.uMorphC.value);
    }
    u.uDetour.value.set(st.expand * R, st.swirl, st.lift * R);
    if (this.still) this.settle();
  }

  // ─── Frame loop ────────────────────────────────────────────────────────

  private loop = (now: number): void => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    let dt = (now - this.lastNow) / 1000;
    // opts.fps: skip the screen's frames in between (a little early is on time)
    if (this.opts.fps && dt < 1 / this.opts.fps - 0.004) return;
    this.lastNow = now;
    if (!(dt > 0)) dt = 1 / 60;
    this.watch(dt);
    dt = Math.min(dt, 0.05);
    const steps = dt > 1 / 45 ? 2 : 1;
    for (let i = 0; i < steps; i++) this.step(dt / steps);
    this.draw();
  };

  private step(h: number): void {
    const g = this.gpu;
    this.clock += h;
    const k = 1 - Math.exp(-h * 3);
    this.frame.x += (this.frameTo.x - this.frame.x) * k;
    this.frame.y += (this.frameTo.y - this.frame.y) * k;
    this.frame.r += (this.frameTo.r - this.frame.r) * k;
    this.T = Math.min(1, this.T + h / this.dur);
    this.flowT += h;
    this.spin += this.meta.spin * h;
    this.ptr.on += (this.ptr.want - this.ptr.on) * (1 - Math.exp(-h * 6));
    this.ptrV.multiplyScalar(Math.exp(-h * 5));
    this.burstT += h;
    this.applyHome();

    const s = this.sim;
    s.uDt.value = h;
    s.uTime.value = this.clock;
    s.uSpinRate.value = this.meta.spin;
    s.uTurb.value = this.turb;
    s.uStill.value = 0;
    s.uPtr.value.set(this.ptr.x, this.ptr.y, 0);
    s.uPtrVel.value.copy(this.ptrV);
    s.uPtrOn.value = this.ptr.on;
    s.uPtrR.value = this.frame.r * 0.55;
    s.uBurst.value.w = this.burstT;
    s.uBurstOn.value = this.burstT < 4.5 ? 1 : Math.max(0, 1 - (this.burstT - 4.5) / 1.2);

    // Velocity first, then position from the new velocity.
    s.uPos.value = g.pos[this.cur].texture;
    s.uVel.value = g.vel[this.cur].texture;
    this.pass(g.velMat, g.vel[1 - this.cur]);
    g.posU.uPos.value = g.pos[this.cur].texture;
    g.posU.uVelNew.value = g.vel[1 - this.cur].texture;
    this.pass(g.posMat, g.pos[1 - this.cur]);
    this.cur = 1 - this.cur;
  }

  /** Reduced motion: put every grain at its home, no movement. */
  private settle(): void {
    const g = this.gpu;
    this.applyHome();
    this.sim.uStill.value = 1;
    this.sim.uDt.value = 1 / 60;
    this.sim.uPos.value = g.pos[this.cur].texture;
    this.sim.uVel.value = g.vel[this.cur].texture;
    this.pass(g.velMat, g.vel[1 - this.cur]);
    g.posU.uPos.value = g.pos[this.cur].texture;
    g.posU.uVelNew.value = g.vel[1 - this.cur].texture;
    this.pass(g.posMat, g.pos[1 - this.cur]);
    this.cur = 1 - this.cur;
    this.draw();
  }

  private applyHome(): void {
    const u = this.home;
    const wob = this.still ? 0 : this.meta.wobble;
    const t = this.clock;
    const [tx, ty, tz] = this.meta.tilt;
    const m = euler(tx + 0.3 * wob * Math.sin(0.21 * t), ty + wob * Math.sin(0.17 * t + 1.3), tz);
    u.uRot.value.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
    u.uScale.value = this.frame.r * (this.still ? 1 : 1 + 0.012 * Math.sin(t * 0.8));
    u.uOff.value.set(this.frame.x, this.frame.y, 0);
    u.uSpin.value = this.spin;
    u.uFlowT.value = this.flowT;
    u.uT.value = this.T;
  }

  /** opts.facing: the eye straight in front of the shape, the canvas still
   *  showing the same piece of the z = 0 plane (an off-axis frustum, so the
   *  shape's place, the pointer and clicks all map as before). */
  private aim(): void {
    const c = this.camera;
    const { x, y } = this.frame;
    const k = c.near / CAM_Z;
    const halfH = VIS_H / 2;
    const halfW = halfH * (this.cssW / this.cssH);
    c.position.set(x, y, CAM_Z);
    c.rotation.set(0, 0, 0);
    c.updateMatrixWorld();
    c.projectionMatrix.makePerspective((-halfW - x) * k, (halfW - x) * k, (halfH - y) * k, (-halfH - y) * k, c.near, c.far);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  }

  private draw(): void {
    const g = this.gpu;
    if (this.opts.facing) this.aim();
    g.drawU.uPos.value = g.pos[this.cur].texture;
    g.drawU.uVel.value = g.vel[this.cur].texture;
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.simScene, this.simCam);
  }

  private fill(target: THREE.WebGLRenderTarget, x: number, y: number, z: number, w: number): void {
    (this.gpu.fillMat.uniforms.uValue.value as THREE.Vector4).set(x, y, z, w);
    this.pass(this.gpu.fillMat, target);
  }

  /** Slow frames: lower the resolution first, then the number of grains. */
  private watch(dt: number): void {
    if (this.capped) return;
    this.perfT += dt;
    this.perfN++;
    if (this.perfT < 2) return;
    const avg = this.perfT / this.perfN;
    this.perfT = 0;
    this.perfN = 0;
    if (this.perfSkip > 0) {
      this.perfSkip--;
      return;
    }
    if (avg < (this.opts.fps ? 1.35 / this.opts.fps : 1 / 38)) {
      this.slow = 0;
      this.stepAvg = 0;
      return;
    }
    // A step down that made frames no faster: the browser caps the frame
    // rate (battery saving), the GPU is not the limit. Stop stepping down,
    // and take back the last step if it was the resolution.
    if (this.stepAvg > 0 && avg > this.stepAvg * 0.9) {
      this.capped = true;
      if (this.stepWas === "dpr") {
        this.dprCap = Math.min(TIERS[this.gpu.tier].dpr, this.dprCap + 0.25);
        this.resize(this.cssW, this.cssH);
      }
      return;
    }
    this.slow++;
    // Step from the ratio really in use: a cap above the screen's changes nothing.
    const dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    if (dpr > 1) {
      this.dprCap = Math.max(1, dpr - 0.25);
      this.stepped(avg, "dpr");
      this.resize(this.cssW, this.cssH);
    } else if (this.slow >= 2 && this.gpu.tier > 0) {
      this.slow = 0;
      this.stepped(avg, "tier");
      this.rebuild(this.gpu.tier - 1);
    }
  }

  private stepped(avg: number, what: "dpr" | "tier"): void {
    this.stepAvg = avg;
    this.stepWas = what;
    // The window with the change in it is not a fair measure.
    this.perfSkip = 1;
  }

  private rebuild(tier: number): void {
    const want = this.last;
    this.teardown();
    this.setup(tier, want ? { spec: want.spec, slot: want.slot } : undefined);
  }

  private onLost = (event: Event): void => {
    event.preventDefault();
    cancelAnimationFrame(this.raf);
    this.running = false;
  };

  private onRestored = (): void => {
    if (this.dead) return;
    this.rebuild(this.gpu.tier);
    this.setActive(this.active);
  };
}

/** Does rendering into a float target of this type really work here? */
function floatTargetWorks(renderer: THREE.WebGLRenderer, type: THREE.TextureDataType): boolean {
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  const mat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT,
    fragmentShader: FILL_FRAG,
    uniforms: { uValue: { value: new THREE.Vector4(0.5, -1.25, 3, 12.5) } },
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  let ok = true;
  try {
    renderer.setRenderTarget(rt);
    renderer.render(scene, new THREE.Camera());
    if (type === THREE.FloatType) {
      const px = new Float32Array(4);
      renderer.readRenderTargetPixels(rt, 0, 0, 1, 1, px);
      ok = Math.abs(px[0] - 0.5) < 1e-3 && Math.abs(px[1] + 1.25) < 1e-3 && Math.abs(px[2] - 3) < 1e-3;
    }
  } catch {
    ok = false;
  }
  renderer.setRenderTarget(null);
  rt.dispose();
  mat.dispose();
  geo.dispose();
  return ok;
}
