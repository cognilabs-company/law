// "Ko'rish" everywhere: one viewer for every file (components/files). Any
// code calls viewFile() with the file or a way to fetch it; the host in the
// root layout draws it over whatever is open.

export type ViewedFile = {
  name: string;
  /** The bytes, or how to get them. A failed fetch is said in the viewer, with a retry. */
  load: Blob | (() => Promise<Blob>);
  mime?: string;
  size?: number;
  /** A PDF opens at this page. */
  page?: number;
};

export type FileKind = "pdf" | "image" | "word" | "text" | "audio" | "video" | "other";

const BY_EXT: Record<string, FileKind> = {
  pdf: "pdf",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", avif: "image", bmp: "image", svg: "image",
  docx: "word",
  txt: "text", csv: "text", md: "text", log: "text", json: "text",
  mp3: "audio", m4a: "audio", ogg: "audio", oga: "audio", opus: "audio", wav: "audio", aac: "audio", flac: "audio", weba: "audio",
  mp4: "video", mov: "video", webm: "video",
};

export const extOf = (name: string): string => /\.([a-z0-9]{1,5})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? "";

/** What the viewer can do with a file: its extension first, then its type. */
export function fileKind(name: string, mime = ""): FileKind {
  const m = mime.toLowerCase().split(";")[0].trim();
  const ext = extOf(name);
  // A recording is a .webm too.
  if (ext === "webm" && m.startsWith("audio/")) return "audio";
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (m === "application/pdf") return "pdf";
  if (m.endsWith("wordprocessingml.document")) return "word";
  if (/^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/.test(m)) return "image";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  if (m === "text/plain" || m === "text/csv") return "text";
  return "other";
}

let open: (ViewedFile & { key: number }) | null = null;
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function viewFile(f: ViewedFile): void {
  if (typeof window === "undefined") return;
  open = { ...f, key: ++seq };
  emit();
}
export function closeViewedFile(): void {
  open = null;
  emit();
}
export const viewedFile = () => open;
export function subscribeViewedFile(f: () => void): () => void {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}
