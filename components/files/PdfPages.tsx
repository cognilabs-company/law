"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

type Pdfjs = typeof import("pdfjs-dist");
let lib: Promise<Pdfjs> | null = null;

// The renderer is fetched the first time a PDF is opened. Its worker, fonts
// and image decoders are our own files (scripts/copy-pdfjs.mjs).
function pdfjs(): Promise<Pdfjs> {
  lib ??= (import("pdfjs-dist/legacy/build/pdf.mjs") as Promise<Pdfjs>).then((m) => {
    m.GlobalWorkerOptions.workerSrc = `/pdfjs/${m.version}/pdf.worker.min.mjs`;
    return m;
  });
  lib.catch(() => (lib = null));
  return lib;
}

export async function openPdf(blob: Blob): Promise<{ doc: PDFDocumentProxy; ratio: number; destroy: () => void }> {
  const m = await pdfjs();
  const base = `/pdfjs/${m.version}`;
  const task = m.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), standardFontDataUrl: `${base}/fonts/`, wasmUrl: `${base}/wasm/` });
  const doc = await task.promise;
  const v = (await doc.getPage(1)).getViewport({ scale: 1 });
  return { doc, ratio: v.height / v.width, destroy: () => void task.destroy() };
}

// No canvas past this many pixels: phones refuse larger ones.
const MAX_PIXELS = 12_000_000;

function useNear(el: RefObject<HTMLElement | null>, root: RefObject<HTMLElement | null>, margin: string): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el.current) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root.current, rootMargin: margin });
    io.observe(el.current);
    return () => io.disconnect();
  }, [el, root, margin]);
  return near;
}

/** One page, drawn while it is near the view and let go when it is far. */
export function PdfPage({
  doc,
  n,
  width,
  turn,
  ratio: guess,
  root,
  label,
  text = false,
}: {
  doc: PDFDocumentProxy;
  n: number;
  width: number;
  /** Degrees the reader turned the document by. */
  turn: number;
  /** Height over width until the page itself is read. */
  ratio: number;
  root: RefObject<HTMLElement | null>;
  label?: string;
  /** With selectable words over the picture. */
  text?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const near = useNear(box, root, text ? "900px 0px" : "300px 0px");
  const [own, setOwn] = useState(0);
  const ratio = own || guess;
  const drawn = useRef(false);

  useEffect(() => {
    if (!near || width < 8) return;
    let task: RenderTask | null = null;
    let alive = true;
    const run = async () => {
      const page = await doc.getPage(n);
      if (!alive) return;
      const rotation = (page.rotate + turn) % 360;
      const one = page.getViewport({ scale: 1, rotation });
      const upright = page.getViewport({ scale: 1 });
      setOwn(upright.height / upright.width);
      const scale = width / one.width;
      const sharp = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (width * width * (one.height / one.width))));
      const viewport = page.getViewport({ scale: scale * Math.max(sharp, 0.5), rotation });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
      if (!alive || !pic.current) return;
      pic.current.replaceChildren(canvas);
      drawn.current = true;
      if (text && words.current) {
        const m = await pdfjs();
        const layer = document.createElement("div");
        layer.className = "fv-words";
        layer.style.setProperty("--total-scale-factor", String(scale));
        await new m.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport: page.getViewport({ scale, rotation }) }).render();
        if (alive) words.current?.replaceChildren(layer);
      }
    };
    // Sizes change many times in one pinch: the old picture is stretched
    // meanwhile and the page is drawn once the size settles.
    const h = setTimeout(() => void run().catch(() => undefined), drawn.current ? 160 : 0);
    return () => {
      alive = false;
      clearTimeout(h);
      task?.cancel();
    };
  }, [near, doc, n, width, turn, text]);

  useEffect(() => {
    if (near) return;
    pic.current?.replaceChildren();
    words.current?.replaceChildren();
    drawn.current = false;
  }, [near]);

  const side = turn % 180 !== 0;
  return (
    <div ref={box} className="fv-page" data-page={text ? n : undefined} style={{ width, height: Math.round(width * (side ? 1 / ratio : ratio)) }} role={label ? "group" : undefined} aria-label={label}>
      <div ref={pic} className="fv-page__pic" aria-hidden={text || undefined} />
      {text ? <div ref={words} /> : null}
    </div>
  );
}
