"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";
import { closeViewedFile, subscribeViewedFile, viewedFile } from "@/lib/viewFile";

const FileViewer = dynamic(() => import("./FileViewer"), { ssr: false });

/** Mounted once in the root layout; viewFile() opens it from anywhere. */
export default function FileViewerHost() {
  const f = useSyncExternalStore(subscribeViewedFile, viewedFile, () => null);
  return f ? <FileViewer key={f.key} file={f} onClose={closeViewedFile} /> : null;
}
