"use client";

// Sand inside a part of a page (the cabinet's AI chat, the AI assistant):
// one canvas filling its parent, blended into the theme's own background, so
// the grains are light on the dark theme and dark on the light one (see
// sandLayer.css). The page says what the sand is (a shape, or nothing) and
// where it sits: on an element found by a CSS selector inside the layer's
// parent, which the sand follows as it moves (scrolling, new messages, a
// resized window). While that element is not wholly on the canvas the sand
// fades away and stops, and it comes back when the element does.

import { useEffect, useLayoutEffect, useRef } from "react";
import type { Sand, SandOptions, Spot } from "./engine/create";
import type { StyleName } from "./engine/styles";
import type { FixedShape } from "./SandRoot";
import type { ShapeSpec } from "./shapes/library";
import "./sandLayer.css";

type Props = {
  /** What the sand is now; null lets it scatter, fade away and stop. */
  shape: FixedShape | null;
  /** The element the shape sits on, looked up inside the layer's parent:
   *  its middle is the shape's centre, half its smaller side the radius. */
  anchor: string;
  /** How the sand changes from one shape into the next while it shows (out
   *  of nothing it forms unseen where it stands, then fades in). */
  style?: StyleName;
  /** Shapes to build ahead, so a later change does not wait. */
  prefetch?: FixedShape[];
  /** Grain count and light for this size of canvas. */
  tune?: SandOptions;
};

type Want = { shape: FixedShape | null; anchor: string; style: StyleName };

/** idle: nothing on show · arriving: the shape is being formed, unseen ·
 *  shown: on show, following its place · fading: let go, fading out. */
type Phase = "idle" | "arriving" | "shown" | "fading";

const FADE_MS = 750;
/** How far (CSS px) a place may stick out of the canvas and still count as on it. */
const EDGE = 2;
const INTERACTIVE = "a, button, input, textarea, select, label, summary, [role='button'], [role='tab'], [contenteditable]";

export default function SandLayer({ shape, anchor, style = "drift", prefetch, tune }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const want = useRef<Want>({ shape, anchor, style });
  const wake = useRef<(() => void) | null>(null);
  const setup = useRef({ prefetch, tune });

  // A layout effect, so no frame of the sand ever reads the old wish over the
  // new page (the page's own effects, like a chat scrolling to its newest
  // message, run later: wake checks again on the next frame).
  useLayoutEffect(() => {
    want.current = { shape, anchor, style };
    wake.current?.();
  }, [shape, anchor, style]);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const host = root?.parentElement;
    if (!root || !canvas || !host) return;
    let dead = false;
    let sand: Sand | null = null;
    let inView = true;
    let phase: Phase = "idle";
    /** The shape and place asked of the engine ("id@anchor"). */
    let shown = "";
    /** A shape the engine could not form twice over: not asked for again. */
    let failed = "";
    let missed = "";
    let misses = 0;
    let arrival = 0;
    let last: Spot | null = null;
    let fading = 0;
    let raf = 0;
    let nudge = 0;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const visible = () => inView && document.visibilityState === "visible";

    /** Where the anchor is on the canvas, or null unless it is shown and
     *  wholly on the canvas (a shape cut by the canvas edge would show a hard
     *  line: scrolled half away, or below a chat pinned to its bottom). */
    const spot = (): Spot | null => {
      const sel = want.current.anchor;
      const el = sel ? host.querySelector<HTMLElement>(sel) : null;
      if (!el) return null;
      const a = el.getBoundingClientRect();
      if (a.width < 4 || a.height < 4) return null;
      const c = canvas.getBoundingClientRect();
      if (a.top < c.top - EDGE || a.bottom > c.bottom + EDGE || a.left < c.left - EDGE || a.right > c.right + EDGE) return null;
      return { x: a.left + a.width / 2 - c.left, y: a.top + a.height / 2 - c.top, r: Math.min(a.width, a.height) / 2 };
    };

    const moved = (a: Spot, b: Spot | null) => !b || Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || Math.abs(a.r - b.r) > 0.5;

    /** The engine runs while its sand can be seen; the anchor is followed
     *  every frame while the sand forms, shows or fades. */
    const update = () => {
      const vis = visible();
      sand?.setActive((phase === "shown" || phase === "fading") && vis);
      const follow = phase !== "idle" && vis;
      if (follow && !raf) raf = requestAnimationFrame(tick);
      else if (!follow && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    /** Out of nothing: the shape forms where it stands, unseen, and fades in
     *  once it is there, so no grain crosses the page's text on its way. */
    const arrive = (id: FixedShape, key: string, at: Spot) => {
      if (!sand) return;
      phase = "arriving";
      shown = key;
      last = at;
      const mine = ++arrival;
      sand.jump({ id } as ShapeSpec, at).then((ok) => {
        if (dead || mine !== arrival || phase !== "arriving") return;
        if (ok) {
          misses = 0;
          phase = "shown";
          root.classList.add("on");
          update();
          return;
        }
        // Dropped (the engine was rebuilt meanwhile) or not built: ask once
        // more, then give that shape up.
        if (missed !== key) {
          missed = key;
          misses = 0;
        }
        if (++misses >= 2) failed = key;
        phase = "idle";
        shown = "";
        last = null;
        sync();
      });
    };

    /** Brings the sand in line with what the page wants now. */
    const sync = () => {
      if (!sand) return;
      const { shape: id, anchor: sel, style: how } = want.current;
      const key = id ? `${id}@${sel}` : "";
      const at = id && key !== failed ? spot() : null;
      if (id && at) {
        window.clearTimeout(fading);
        fading = 0;
        if (phase === "idle" || (phase === "arriving" && key !== shown)) {
          arrive(id, key, at);
        } else {
          if (phase === "fading") {
            // Back before it was gone: the sand gathers again.
            phase = "shown";
            root.classList.add("on");
          }
          if (key !== shown) {
            sand.show({ id } as ShapeSpec, how, at);
            shown = key;
            last = at;
          } else if (moved(at, last)) {
            sand.place(at);
            last = at;
          }
        }
      } else if (phase === "arriving") {
        // Never seen: let it go quietly.
        arrival++;
        phase = "idle";
        shown = "";
        last = null;
      } else if (phase === "shown") {
        phase = "fading";
        root.classList.remove("on");
        // Let go of by the page, the shape scatters as it fades; out of
        // view, it only fades.
        if (!id && last && !reduced) sand.burst(last.x, last.y);
        shown = "";
        last = null;
        fading = window.setTimeout(
          () => {
            fading = 0;
            if (phase === "fading") phase = "idle";
            update();
          },
          reduced ? 0 : FADE_MS,
        );
      }
      update();
    };

    function tick() {
      raf = 0;
      if (dead) return;
      sync();
    }

    /** One more look on the next frame (several asks make one). */
    const kick = () => {
      if (nudge) return;
      nudge = requestAnimationFrame(() => {
        nudge = 0;
        if (!dead) sync();
      });
    };

    wake.current = () => {
      sync();
      kick();
    };

    const size = () => {
      const r = canvas.getBoundingClientRect();
      sand?.resize(r.width, r.height);
      last = null;
      sync();
    };
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    const seen = new IntersectionObserver((entries) => {
      // Several changes can arrive at once, oldest first: the last one is now.
      inView = entries[entries.length - 1].isIntersecting;
      update();
      if (inView) kick();
    });
    seen.observe(root);
    const onVis = () => {
      update();
      kick();
    };
    document.addEventListener("visibilitychange", onVis);
    let dprQ: MediaQueryList | null = null;
    const onDpr = () => {
      size();
      watchDpr();
    };
    const watchDpr = () => {
      dprQ?.removeEventListener("change", onDpr);
      dprQ = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprQ.addEventListener("change", onDpr);
    };
    watchDpr();

    import("./engine/create")
      .then(({ createSand }) => {
        if (dead) return;
        // A phone or tablet draws half the frames: the ring looks the same and
        // the battery lasts longer.
        const touch = window.matchMedia("(pointer: coarse)").matches;
        sand = createSand(canvas, reduced, touch ? { fps: 30, ...setup.current.tune } : setup.current.tune);
        host.setAttribute("data-sand", "on");
        const r = canvas.getBoundingClientRect();
        sand.resize(r.width, r.height);
        sync();
        const ahead = setup.current.prefetch;
        if (ahead?.length) sand.prefetch(ahead.map((id) => ({ id }) as ShapeSpec));
      })
      .catch(() => {
        if (!dead) host.setAttribute("data-sand", "off");
      });

    const local = (e: PointerEvent | MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const move = (e: PointerEvent) => {
      if (phase !== "shown") return;
      const [x, y] = local(e);
      sand?.pointer(x, y, true);
    };
    const leave = (e: PointerEvent) => {
      const [x, y] = local(e);
      sand?.pointer(x, y, false);
    };
    const click = (e: MouseEvent) => {
      if (phase !== "shown") return;
      const target = e.target as Element | null;
      if (target?.closest(INTERACTIVE)) return;
      if (window.getSelection()?.toString()) return;
      const [x, y] = local(e);
      sand?.burst(x, y);
    };
    host.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("pointerleave", leave);
    host.addEventListener("pointerup", leave);
    host.addEventListener("pointercancel", leave);
    host.addEventListener("click", click);
    // A scroll inside the parent (scroll events do not bubble, so caught on
    // the way down) may bring the anchor into view or take it away.
    host.addEventListener("scroll", kick, { capture: true, passive: true });

    return () => {
      dead = true;
      wake.current = null;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(nudge);
      window.clearTimeout(fading);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("pointerup", leave);
      host.removeEventListener("pointercancel", leave);
      host.removeEventListener("click", click);
      host.removeEventListener("scroll", kick, { capture: true });
      document.removeEventListener("visibilitychange", onVis);
      dprQ?.removeEventListener("change", onDpr);
      ro.disconnect();
      seen.disconnect();
      host.removeAttribute("data-sand");
      sand?.dispose();
      sand = null;
    };
  }, []);

  return (
    <div ref={rootRef} className="sandl" aria-hidden="true">
      <canvas ref={canvasRef} className="sandl__cv" />
    </div>
  );
}
