import { ApiError, asDict, asNum, asStr, httpBlobNamed, httpUpload } from "@/lib/http";

// Private files of the family applications and the support conversation
// (guide 2026-12-26). They have no public address: every upload is a new
// file_id bound once, and reading one needs the signed-in request.
export type FilePurpose = "family" | "support";
export type FileKind = "image" | "audio" | "document" | "video";
export type FileLimits = Record<FileKind, number>;
export const FILE_LIMITS: FileLimits = { image: 10, audio: 20, document: 20, video: 50 };

const EXT: Record<FileKind, string[]> = {
  image: ["jpg", "jpeg", "png", "webp"],
  audio: ["mp3", "wav", "ogg", "m4a", "opus"],
  document: ["pdf", "docx"],
  video: ["mp4", "mov", "webm"],
};
const FAMILY_EXT = [...EXT.image, "pdf"];

export const extOf = (name: string): string => (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? "").toLowerCase();

export function kindOf(name: string, purpose: FilePurpose): FileKind | null {
  const e = extOf(name);
  if (purpose === "family" && !FAMILY_EXT.includes(e)) return null;
  return (Object.keys(EXT) as FileKind[]).find((k) => EXT[k].includes(e)) ?? null;
}

export const acceptOf = (purpose: FilePurpose): string => (purpose === "family" ? FAMILY_EXT : Object.values(EXT).flat()).map((e) => `.${e}`).join(",");

export type FileProblem = "type" | "size" | "scanner" | "network" | "failed";
export const isFileProblem = (v: string): v is FileProblem => ["type", "size", "scanner", "network", "failed"].includes(v);

// Checked before anything is sent; the backend checks again.
export function checkFile(f: { name: string; size: number }, purpose: FilePurpose, limits: FileLimits = FILE_LIMITS): { problem: "type" | "size" | null; mb: number } {
  const kind = kindOf(f.name, purpose);
  if (!kind || f.size <= 0) return { problem: "type", mb: 0 };
  return { problem: f.size > limits[kind] * 1024 * 1024 ? "size" : null, mb: limits[kind] };
}

export function fileProblemOf(e: unknown): FileProblem {
  if (!(e instanceof ApiError)) return "failed";
  if (e.status === 413) return "size";
  if (e.status === 415) return "type";
  if (e.status === 503) return "scanner";
  return e.status === 0 ? "network" : "failed";
}

export type ServiceFile = { fileId: string; kind: string; size: number };

export async function uploadServiceFile(purpose: FilePurpose, file: File, opts: { onProgress?: (n: number) => void; signal?: AbortSignal } = {}): Promise<ServiceFile> {
  const form = new FormData();
  form.append("file", file);
  const d = asDict(await httpUpload(`/service-files/${purpose}`, form, opts));
  return { fileId: asStr(d.file_id), kind: asStr(d.kind), size: asNum(d.size) };
}

// "/service-files/<id>" of an attachment, or "" when the link is something else.
export const serviceFileId = (url: string): string => /\/service-files\/([0-9a-f-]{36})(?:$|[?#])/i.exec(url)?.[1] ?? "";

export async function readServiceFile(fileId: string, signal?: AbortSignal): Promise<{ blob: Blob; name: string }> {
  return httpBlobNamed(`/service-files/${encodeURIComponent(fileId)}`, { signal });
}
