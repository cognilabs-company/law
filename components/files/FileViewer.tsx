"use client";

import "./fileViewer.css";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileArchive,
  FileAudio2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo2,
  Lock,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { VoiceNotePlayer } from "@/components/portal/AttachmentPreview";
import { useLayer } from "@/lib/layers";
import { useBackClose } from "@/lib/useBackClose";
import { docxToTree } from "@/lib/docxParse";
import { renderDocTree } from "@/lib/docTreeRender";
import type { DocTree } from "@/lib/docTemplate";
import { extFromMime, saveBlob } from "@/lib/download";
import { extOf, fileKind, type FileKind, type ViewedFile } from "@/lib/viewFile";
import { openPdf, PdfPage } from "./PdfPages";

// Every file the product shows opens here: PDF pages and pictures with zoom,
// turning and full screen; Word and plain text as a sheet; sound and video in
// a player; anything else with its name and the download.

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 5;
const STEP = 1.25;
const TEXT_LIMIT = 200_000;
const PAGE_MAX = 940;
const FOCUSABLE = 'button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"]),video';
const clamp = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

type Body =
  | { at: "loading" }
  | { at: "error" }
  | { at: "locked" }
  | { at: "none" }
  | { at: "pdf"; doc: PDFDocumentProxy; ratio: number }
  | { at: "image"; url: string; w: number; h: number }
  | { at: "word"; tree: DocTree[] }
  | { at: "text"; text: string; clipped: boolean }
  | { at: "audio" | "video"; url: string };

const LOOK: { tone: string; icon: LucideIcon; is: (ext: string, kind: FileKind) => boolean }[] = [
  { tone: "red", icon: FileText, is: (_e, k) => k === "pdf" },
  { tone: "violet", icon: FileImage, is: (e, k) => k === "image" || /^hei[cf]$/.test(e) },
  { tone: "green", icon: FileSpreadsheet, is: (e) => /^(xlsx?|csv|ods)$/.test(e) },
  { tone: "amber", icon: FileAudio2, is: (e, k) => k === "audio" || e === "amr" },
  { tone: "amber", icon: FileVideo2, is: (e, k) => k === "video" || e === "3gp" },
  { tone: "gray", icon: FileArchive, is: (e) => /^(zip|rar|7z)$/.test(e) },
];

function sizeText(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

const imageSize = (url: string) =>
  new Promise<{ w: number; h: number }>((ok, no) => {
    const i = new Image();
    i.onload = () => ok({ w: i.naturalWidth || 800, h: i.naturalHeight || 600 });
    i.onerror = () => no(new Error("image"));
    i.src = url;
  });

export default function FileViewer({ file, onClose }: { file: ViewedFile; onClose: () => void }) {
  const t = useTranslations("fileView");
  const [body, setBody] = useState<Body>({ at: "loading" });
  const [blob, setBlob] = useState<Blob | null>(null);
  const [tick, setTick] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);
  const [page, setPage] = useState(file.page ?? 1);
  const [typed, setTyped] = useState<string | null>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [full, setFull] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const downOnScrim = useRef(false);
  // The point the next zoom keeps still, as a share of the whole content.
  const keep = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null);
  const z = useLayer(true, { kind: "overlay", el: panel, backdrop: scrim, onEscape: onClose });
  useBackClose("fileView", onClose);

  const ext = extOf(file.name);
  const kind = fileKind(file.name, file.mime || blob?.type);
  const look = LOOK.find((l) => l.is(ext, kind)) ?? { tone: "blue", icon: FileText };
  const Icon = look.icon;
  const pages = body.at === "pdf" ? body.doc.numPages : 0;
  const zoomable = body.at === "pdf" || body.at === "image" || body.at === "word";
  const turns = body.at === "pdf" || body.at === "image";

  // The bytes, then what they are drawn with. Everything made is let go.
  const { load, mime, name } = file;
  useEffect(() => {
    let alive = true;
    const free: (() => void)[] = [];
    const urlOf = (b: Blob) => {
      const u = URL.createObjectURL(b);
      free.push(() => URL.revokeObjectURL(u));
      return u;
    };
    (async () => {
      let b: Blob;
      try {
        b = typeof load === "function" ? await load() : load;
      } catch {
        if (alive) setBody({ at: "error" });
        return;
      }
      if (!alive) return;
      setBlob(b);
      let next: Body = { at: "none" };
      try {
        switch (fileKind(name, mime || b.type)) {
          case "pdf": {
            const p = await openPdf(b);
            free.push(p.destroy);
            next = { at: "pdf", doc: p.doc, ratio: p.ratio };
            break;
          }
          case "image": {
            const url = urlOf(extOf(name) === "svg" && !b.type ? new Blob([b], { type: "image/svg+xml" }) : b);
            next = { at: "image", url, ...(await imageSize(url)) };
            break;
          }
          case "word": {
            const tree = await docxToTree(await b.arrayBuffer());
            if (tree.length) next = { at: "word", tree };
            break;
          }
          case "text": {
            const s = await b.text();
            next = { at: "text", text: s.slice(0, TEXT_LIMIT), clipped: s.length > TEXT_LIMIT };
            break;
          }
          case "audio":
            next = { at: "audio", url: urlOf(b) };
            break;
          case "video":
            next = { at: "video", url: urlOf(b) };
            break;
        }
      } catch (e) {
        next = { at: (e as { name?: string })?.name === "PasswordException" ? "locked" : "none" };
      }
      if (alive) setBody(next);
      else free.splice(0).forEach((f) => f());
    })();
    return () => {
      alive = false;
      free.splice(0).forEach((f) => f());
    };
  }, [load, mime, name, tick]);

  // The page underneath stays put; focus comes in and goes back.
  useEffect(() => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const was = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtn.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = was;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const canFull = typeof document !== "undefined" && document.fullscreenEnabled;
  const toggleFull = () => void (document.fullscreenElement ? document.exitFullscreen() : panel.current?.requestFullscreen())?.catch(() => undefined);

  const live = useRef(zoom);
  const zoomTo = useCallback((next: number, at?: { x: number; y: number }) => {
    const el = stage.current;
    const v = clamp(next);
    if (!el || v === live.current) return;
    const r = el.getBoundingClientRect();
    const x = at ? at.x - r.left : el.clientWidth / 2;
    const y = at ? at.y - r.top : el.clientHeight / 2;
    keep.current = { fx: (el.scrollLeft + x) / el.scrollWidth, fy: (el.scrollTop + y) / el.scrollHeight, x, y };
    live.current = v;
    setZoom(v);
  }, []);
  useLayoutEffect(() => {
    const el = stage.current;
    const k = keep.current;
    keep.current = null;
    if (!el || !k) return;
    el.scrollLeft = k.fx * el.scrollWidth - k.x;
    el.scrollTop = k.fy * el.scrollHeight - k.y;
  }, [zoom]);

  // Ctrl + wheel and two fingers zoom at the point they are over.
  useEffect(() => {
    const el = stage.current;
    if (!el || !zoomable) return;
    let from: { gap: number; zoom: number } | null = null;
    const gapOf = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(live.current * Math.exp(-e.deltaY / 300), { x: e.clientX, y: e.clientY });
    };
    const start = (e: TouchEvent) => {
      from = e.touches.length === 2 ? { gap: gapOf(e), zoom: live.current } : null;
    };
    const move = (e: TouchEvent) => {
      if (!from || e.touches.length !== 2) return;
      e.preventDefault();
      zoomTo((from.zoom * gapOf(e)) / Math.max(1, from.gap), { x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 });
    };
    const end = () => {
      from = null;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [zoomable, zoomTo]);

  const goTo = useCallback((n: number, smooth = true) => {
    const el = stage.current;
    const to = el?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (!el || !to) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollTop + to.getBoundingClientRect().top - el.getBoundingClientRect().top - 14, behavior: smooth && !calm ? "smooth" : "auto" });
  }, []);
  const opened = body.at === "pdf";
  useEffect(() => {
    if (opened && room.w && file.page && file.page > 1) goTo(file.page, false);
    // Only once, when the document is first laid out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  // The page in the middle of the view is the current one.
  function onScroll() {
    const el = stage.current;
    if (!el || !pages) return;
    const r = el.getBoundingClientRect();
    const hit = [...el.querySelectorAll<HTMLElement>("[data-page]")].find((p) => p.getBoundingClientRect().bottom > r.top + r.height * 0.45);
    const n = Number(hit?.dataset.page);
    if (n && n !== page) setPage(n);
  }
  useEffect(() => {
    rail.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [page]);

  // A mouse drags a picture that is larger than the view.
  const drag = useRef<{ x: number; y: number; l: number; t: number } | null>(null);

  function keys(e: RKeyboardEvent) {
    if (e.key === "Tab") {
      const list = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((x) => x.offsetParent !== null);
      const [edge, to] = e.shiftKey ? [list[0], list[list.length - 1]] : [list[list.length - 1], list[0]];
      if (!to || document.activeElement !== edge) return;
      e.preventDefault();
      to.focus();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.target instanceof HTMLInputElement) return;
    const act: Record<string, (() => void) | undefined> = {
      "+": zoomable ? () => zoomTo(zoom * STEP) : undefined,
      "=": zoomable ? () => zoomTo(zoom * STEP) : undefined,
      "-": zoomable ? () => zoomTo(zoom / STEP) : undefined,
      "0": zoomable ? () => zoomTo(1) : undefined,
      PageDown: pages ? () => goTo(Math.min(pages, page + 1)) : undefined,
      PageUp: pages ? () => goTo(Math.max(1, page - 1)) : undefined,
      Home: pages ? () => goTo(1) : undefined,
      End: pages ? () => goTo(pages) : undefined,
    };
    const f = act[e.key];
    if (!f) return;
    e.preventDefault();
    f();
  }

  const pad = room.w < 640 ? 10 : 24;
  const pageW = Math.round(Math.min(PAGE_MAX, Math.max(120, room.w - pad * 2)) * zoom);
  // A name without its ending gets the one its type has.
  const ending = ext || !blob?.type ? "" : extFromMime(blob.type) || /^image\/(png|jpeg|webp|gif)$/.exec(blob.type)?.[1].replace("jpeg", "jpg") || "";
  const save = () => blob && saveBlob(blob, ending ? `${file.name}.${ending}` : file.name);

  const note = (NoteIcon: LucideIcon, title: string, text: string, action: ReactNode) => (
    <div className={`fv-note fv-t-${look.tone}`} role={body.at === "error" ? "alert" : undefined}>
      <span className="fv-note__i"><NoteIcon aria-hidden /></span>
      <b>{title}</b>
      <p>{text}</p>
      {action}
    </div>
  );
  const saveBtn = (
    <button type="button" className="btn btn--pri" onClick={save} disabled={!blob}>
      <Download aria-hidden />
      {t("download")}
    </button>
  );

  let view: ReactNode = null;
  if (body.at === "loading")
    view = (
      <div className="fv-wait" role="status">
        <span className={`fv-t-${look.tone}`}><Icon aria-hidden /></span>
        <b>{t("loading")}</b>
      </div>
    );
  else if (body.at === "error")
    view = note(FileText, t("failed"), t("failedText"), (
      <button type="button" className="btn btn--pri" onClick={() => (setBody({ at: "loading" }), setTick((n) => n + 1))}>
        <RotateCcw aria-hidden />
        {t("retry")}
      </button>
    ));
  else if (body.at === "locked") view = note(Lock, t("locked"), t("lockedText"), saveBtn);
  else if (body.at === "none") view = note(Icon, t("none"), t("noneText"), saveBtn);
  else if (body.at === "pdf")
    view = Array.from({ length: pages }, (_, i) => (
      <PdfPage key={i} doc={body.doc} n={i + 1} width={pageW} turn={turn} ratio={body.ratio} root={stage} label={t("page", { n: i + 1 })} text />
    ));
  else if (body.at === "image") {
    const side = turn % 180 !== 0;
    const [w, h] = side ? [body.h, body.w] : [body.w, body.h];
    // Whole in the view, small ones at most twice their own size.
    const fit = Math.min(2, (room.w - pad * 2) / w, (room.h - pad * 2) / h) * zoom;
    view = (
      <div className="fv-img" style={{ width: Math.round(w * fit), height: Math.round(h * fit) }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a private blob, never an optimised public image */}
        <img src={body.url} alt={file.name} draggable={false} style={{ width: Math.round(body.w * fit), height: Math.round(body.h * fit), transform: `translate(-50%,-50%) rotate(${turn}deg)` }} />
      </div>
    );
  } else if (body.at === "word")
    view = (
      <div className="fv-sheet" style={{ zoom }}>
        <article className="docpaper__sheet docpaper__sheet--doc">{renderDocTree(body.tree)}</article>
      </div>
    );
  else if (body.at === "text")
    view = (
      <div className="fv-sheet">
        {body.clipped ? <p className="fv-clip">{t("clipped")}</p> : null}
        <pre>{body.text}</pre>
      </div>
    );
  else if (body.at === "audio")
    view = (
      <div className={`fv-note fv-t-${look.tone}`}>
        <span className="fv-note__i"><Icon aria-hidden /></span>
        <VoiceNotePlayer src={body.url} playLabel={t("play")} pauseLabel={t("pause")} seekLabel={t("seek")} seed={file.name} />
      </div>
    );
  else view = <video className="fv-video" src={body.url} controls playsInline onError={() => setBody({ at: "none" })} />;

  const meta = [(ext || ending).toUpperCase(), sizeText(blob?.size || file.size || 0), pages ? t("count", { n: pages }) : ""].filter(Boolean).join(" · ");
  const draggable = body.at === "image" && zoom > 1;

  return createPortal(
    <div
      ref={scrim}
      className="fv"
      style={{ zIndex: z }}
      onMouseDown={(e) => {
        downOnScrim.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnScrim.current) onClose();
      }}
    >
      <div ref={panel} className="fv__c" role="dialog" aria-modal="true" aria-label={file.name} onKeyDown={keys} data-ai-private data-kind={body.at}>
        <header className="fv__h">
          <span className={`fv__i fv-t-${look.tone}`} aria-hidden><Icon /></span>
          <span className="fv__n">
            <b title={file.name}>{file.name}</b>
            <small>{meta}</small>
          </span>
          <button type="button" className="fv__b fv__b--save" onClick={save} disabled={!blob} aria-label={t("download")} title={t("download")}>
            <Download />
            <span>{t("download")}</span>
          </button>
          {canFull ? (
            <button type="button" className="fv__b fv__b--full" onClick={toggleFull} aria-label={full ? t("fullOff") : t("full")} title={full ? t("fullOff") : t("full")}>
              {full ? <Minimize2 /> : <Maximize2 />}
            </button>
          ) : null}
          <button ref={closeBtn} type="button" className="fv__b" onClick={onClose} aria-label={t("close")} title={t("close")}>
            <X />
          </button>
        </header>
        <div className="fv__m">
          {body.at === "pdf" && pages > 1 ? (
            <div ref={rail} className="fv__rail" role="group" aria-label={t("pages")}>
              {Array.from({ length: pages }, (_, i) => (
                <button key={i} type="button" onClick={() => goTo(i + 1)} aria-current={page === i + 1 ? "true" : undefined} aria-label={t("page", { n: i + 1 })}>
                  <PdfPage doc={body.doc} n={i + 1} width={turn % 180 ? 128 : 108} turn={turn} ratio={body.ratio} root={rail} />
                  <span>{i + 1}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div
            ref={stage}
            className="fv__s"
            tabIndex={zoomable || body.at === "text" ? 0 : -1}
            aria-label={file.name}
            role="group"
            aria-busy={body.at === "loading"}
            data-drag={draggable || undefined}
            onScroll={onScroll}
            onDoubleClick={(e) => {
              if (body.at === "image") zoomTo(zoom > 1 ? 1 : 2.5, { x: e.clientX, y: e.clientY });
            }}
            onPointerDown={(e) => {
              const el = stage.current;
              if (!draggable || !el || e.pointerType !== "mouse" || e.button !== 0) return;
              drag.current = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop };
              el.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || !stage.current) return;
              stage.current.scrollLeft = d.l - (e.clientX - d.x);
              stage.current.scrollTop = d.t - (e.clientY - d.y);
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            <div className="fv__in">{view}</div>
          </div>
        </div>
        {zoomable ? (
          <div className="fv__bar" role="toolbar" aria-label={t("tools")}>
            {pages > 1 ? (
              <span className="fv__pg">
                <button type="button" onClick={() => goTo(page - 1)} disabled={page <= 1} aria-label={t("prev")} title={t("prev")}><ChevronLeft /></button>
                <label>
                  <input
                    inputMode="numeric"
                    aria-label={t("goTo")}
                    value={typed ?? String(page)}
                    style={{ width: `${Math.max(2, String(pages).length) + 0.8}ch` }}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    onBlur={() => {
                      const n = Number(typed);
                      setTyped(null);
                      if (n >= 1 && n !== page) goTo(Math.min(pages, n));
                    }}
                  />
                  <span>/ {pages}</span>
                </label>
                <button type="button" onClick={() => goTo(page + 1)} disabled={page >= pages} aria-label={t("next")} title={t("next")}><ChevronRight /></button>
              </span>
            ) : null}
            <span>
              <button type="button" onClick={() => zoomTo(zoom / STEP)} disabled={zoom <= ZOOM_MIN} aria-label={t("out")} title={t("out")}><ZoomOut /></button>
              <button type="button" className="fv__pc" onClick={() => zoomTo(1)} aria-label={t("fit", { n: Math.round(zoom * 100) })} title={t("fitTip")}>{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => zoomTo(zoom * STEP)} disabled={zoom >= ZOOM_MAX} aria-label={t("in")} title={t("in")}><ZoomIn /></button>
            </span>
            {turns ? (
              <span>
                <button type="button" onClick={() => setTurn((n) => (n + 90) % 360)} aria-label={t("turn")} title={t("turn")}><RotateCw /></button>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
