"use client";

// The sand stage behind the AI page. One canvas stays pinned to the screen
// while the page scrolls over it; every element with data-scene tells the
// sand what to become when it reaches the middle of the screen:
//   data-scene  shape id, or "play" (the playground's current choice)
//   data-style  how the change looks (see engine/styles.ts)
//   data-slot   where the shape sits: side, center or top

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { Sand, Slot } from "./engine/create";
import { isStyle, type StyleName } from "./engine/styles";
import type { ShapeId, ShapeSpec } from "./shapes/library";
import { textMask } from "./textMask";

export type FixedShape = Exclude<ShapeId, "text" | "dust">;

const SHAPES: ReadonlySet<string> = new Set<FixedShape>([
  "ring",
  "codex",
  "vortex",
  "scales",
  "document",
  "segring",
  "handshake",
  "sphere",
  "galaxy",
  "burst",
  "shield",
]);
/** The named slots a scene can ask for (a spot in px is for SandLayer). */
type PageSlot = Extract<Slot, string>;
const SLOTS: ReadonlySet<string> = new Set<PageSlot>(["side", "center", "top", "full"]);

type Scene = { id: string; style: StyleName; slot: PageSlot };

export type SandApi = {
  /** Playground: shows a shape and keeps it as the playground's choice. */
  play(id: FixedShape, style?: StyleName): void;
  /** Playground: turns a word into sand. False if it could not be drawn. */
  word(text: string, style?: StyleName): Promise<boolean>;
  /** A short reply to an action (a vortex when a question is sent). */
  flash(id: FixedShape, style?: StyleName): void;
};

type Director = SandApi & { enter(scene: Scene): void; replay(): void };

const SandContext = createContext<SandApi | null>(null);

export function useSand(): SandApi | null {
  return useContext(SandContext);
}

function readScene(el: HTMLElement): Scene | null {
  const id = el.dataset.scene ?? "";
  if (id !== "play" && !SHAPES.has(id)) return null;
  const slot = el.dataset.slot ?? "";
  return {
    id,
    style: isStyle(el.dataset.style) ? el.dataset.style : "drift",
    slot: SLOTS.has(slot) ? (slot as PageSlot) : "side",
  };
}

type Props = {
  children: ReactNode;
  /** The word the playground starts with. */
  word: string;
};

export default function SandRoot({ children, word }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sandRef = useRef<Sand | null>(null);

  const director = useMemo<Director>(() => {
    const st = { scene: null as Scene | null, play: null as ShapeSpec | null, first: true };

    const font = () => {
      const h = rootRef.current?.querySelector("h1");
      return (h ? getComputedStyle(h).fontFamily : "") || "sans-serif";
    };

    const makeWord = async (text: string): Promise<ShapeSpec | null> => {
      const clean = text.trim().replace(/\s+/g, " ").slice(0, 28);
      if (!clean) return null;
      try {
        await document.fonts?.ready;
      } catch {
        // Draw with whatever font is there.
      }
      const mask = textMask(clean, font());
      return mask ? { id: "text", text: clean, mask } : null;
    };

    const show = (spec: ShapeSpec, style: StyleName, slot: Slot) => {
      const sand = sandRef.current;
      if (!sand) return;
      // The very first shape gathers out of the dust.
      sand.show(spec, st.first ? "gather" : style, slot);
      st.first = false;
    };

    const playSlot = (): PageSlot => (st.scene?.id === "play" ? st.scene.slot : "side");

    const showPlay = (spec: ShapeSpec, style: StyleName) => {
      st.play = spec;
      if (st.scene?.id !== "play") st.scene = { id: "play", style, slot: playSlot() };
      show(spec, style, playSlot());
    };

    const enter = (scene: Scene) => {
      st.scene = scene;
      // The page shades the side the text is on (see aiSand.css).
      rootRef.current?.setAttribute("data-slot", scene.slot);
      if (scene.id !== "play") {
        show({ id: scene.id } as ShapeSpec, scene.style, scene.slot);
        return;
      }
      if (st.play) {
        show(st.play, scene.style, scene.slot);
        return;
      }
      void makeWord(word).then((spec) => {
        if (!spec) return;
        st.play ??= spec;
        if (st.scene === scene) show(st.play, scene.style, scene.slot);
      });
    };

    return {
      enter,
      replay: () => {
        if (st.scene) enter(st.scene);
      },
      play: (id, style = "explode") => showPlay({ id } as ShapeSpec, style),
      word: async (text, style = "ripple") => {
        const spec = await makeWord(text);
        if (!spec) return false;
        showPlay(spec, style);
        return true;
      },
      flash: (id, style = "snap") => show({ id } as ShapeSpec, style, st.scene?.slot ?? "side"),
    };
  }, [word]);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    let dead = false;
    let sand: Sand | null = null;
    let inView = true;

    const sync = () => sand?.setActive(inView && document.visibilityState === "visible");
    const size = () => {
      const r = canvas.getBoundingClientRect();
      sand?.resize(r.width, r.height);
    };
    const ro = new ResizeObserver(size);
    ro.observe(canvas);
    // A move to a screen with another pixel ratio keeps the CSS size: follow it.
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
    const seen = new IntersectionObserver((entries) => {
      // Several changes can arrive at once, oldest first: the last one is now.
      inView = entries[entries.length - 1].isIntersecting;
      sync();
    });
    seen.observe(root);
    document.addEventListener("visibilitychange", sync);

    // The scene crossing the middle of the screen is the one shown.
    const scenes = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const scene = readScene(entry.target as HTMLElement);
          if (scene) director.enter(scene);
        }
      },
      { rootMargin: "-50% 0px -50% 0px" },
    );
    const sceneEls = Array.from(root.querySelectorAll<HTMLElement>("[data-scene]"));
    sceneEls.forEach((el) => scenes.observe(el));

    let prefetch = 0;
    import("./engine/create")
      .then(({ createSand }) => {
        if (dead) return;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        sand = createSand(canvas, reduced);
        sandRef.current = sand;
        size();
        sync();
        director.replay();
        const ids = sceneEls.map((el) => el.dataset.scene ?? "").filter((id) => SHAPES.has(id));
        prefetch = window.setTimeout(() => sand?.prefetch(ids.map((id) => ({ id }) as ShapeSpec)), 800);
      })
      .catch(() => {});

    const local = (e: PointerEvent | MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const move = (e: PointerEvent) => {
      const [x, y] = local(e);
      sand?.pointer(x, y, true);
    };
    const leave = (e: PointerEvent) => {
      const [x, y] = local(e);
      sand?.pointer(x, y, false);
    };
    const click = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("a, button, input, textarea, select, label, summary, [role='tab'], .aix-copy")) return;
      if (window.getSelection()?.toString()) return;
      const [x, y] = local(e);
      sand?.burst(x, y);
    };
    root.addEventListener("pointermove", move, { passive: true });
    root.addEventListener("pointerleave", leave);
    root.addEventListener("pointerup", leave);
    root.addEventListener("pointercancel", leave);
    root.addEventListener("click", click);

    return () => {
      dead = true;
      window.clearTimeout(prefetch);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", leave);
      root.removeEventListener("pointerup", leave);
      root.removeEventListener("pointercancel", leave);
      root.removeEventListener("click", click);
      document.removeEventListener("visibilitychange", sync);
      dprQ?.removeEventListener("change", onDpr);
      ro.disconnect();
      seen.disconnect();
      scenes.disconnect();
      sand?.dispose();
      sandRef.current = null;
    };
  }, [director]);

  return (
    <SandContext.Provider value={director}>
      <div ref={rootRef} className="aix">
        <div className="aix-stage" aria-hidden="true">
          <canvas ref={canvasRef} className="aix-canvas" />
        </div>
        <div className="aix-flow">{children}</div>
      </div>
    </SandContext.Provider>
  );
}
