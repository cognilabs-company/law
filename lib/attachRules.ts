// What the server takes for a file of an order, a document request or the
// workspace (WORKSPACE_ALLOWED_EXTENSIONS, POST /workspace/files/upload and
// the document-services forms). It allows 100 MB; these forms stop at 25.
export const ATTACH_EXTS: readonly string[] = [
  "pdf", "doc", "docx", "odt", "rtf", "txt",
  "xls", "xlsx",
  "jpg", "jpeg", "png", "webp", "heic",
  "mp3", "m4a", "ogg", "opus", "wav", "webm", "aac", "amr", "flac",
  "mp4", "mov", "3gp",
  "zip",
];
export const ATTACH_ACCEPT = ATTACH_EXTS.map((x) => `.${x}`).join(",");
export const attachAllowed = (name: string): boolean => ATTACH_EXTS.includes(/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "");
