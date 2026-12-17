"use client";

import { useEffect, useState } from "react";
import { httpBlob } from "@/lib/http";

export default function PhoneRecording({ path, label }: { path: string; label: string }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (!/^\/phone\/calls\/[\da-f-]{36}\/audio$/.test(path)) {
    return /^https:\/\//.test(path) ? <a href={path} target="_blank" rel="noreferrer">{label}</a> : null;
  }
  if (url) return <audio controls src={url} aria-label={label} />;
  return <button type="button" onClick={async () => {
    try { setUrl(URL.createObjectURL(await httpBlob(path))); }
    catch { setError(true); }
  }}>{error ? "Yozuv ochilmadi · qayta urinish" : label}</button>;
}
