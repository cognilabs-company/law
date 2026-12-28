"use client";

import { useCallback } from "react";
import FileViewer from "@/components/files/FileViewer";
import { getSecureMessageFileAt, type SecureMessageFile } from "@/lib/services/backend";

export function canPreviewFile(file: SecureMessageFile | null | undefined): boolean {
  const p = file?.preview;
  return !!p && p.supported && !!p.inlineUrl;
}

/** A file of a conversation, read with the signed-in request. */
export default function ChatFilePreview({ file, onClose }: { file: SecureMessageFile; onClose: () => void }) {
  const src = file.preview?.inlineUrl || file.inlineUrl || file.downloadUrl;
  const load = useCallback(() => (src ? getSecureMessageFileAt(src) : Promise.reject(new Error("no file"))), [src]);
  return <FileViewer file={{ name: file.fileName, load, mime: file.mimeType, size: file.size }} onClose={onClose} />;
}
