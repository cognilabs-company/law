"use client";

import { useEffect, useState } from "react";
import { httpBlob } from "@/lib/http";

// Referral QR image: a data:/https URL is used as is; a backend-relative path
// is an authed route, fetched with the token as a blob. null = nothing to show.
export function useQrSrc(qrUrl: string): string | null {
  const [src, setSrc] = useState<{ key: string; url: string | null } | null>(null);
  const direct = /^(data:image\/|https:\/\/)/i.test(qrUrl);
  useEffect(() => {
    if (!qrUrl || direct) return;
    let alive = true;
    let objectUrl = "";
    httpBlob(qrUrl.startsWith("/") ? qrUrl : `/${qrUrl}`, { headers: { Accept: "image/*" } })
      .then((b) => {
        if (!alive) return;
        if (!b.type.startsWith("image/")) {
          setSrc({ key: qrUrl, url: null });
          return;
        }
        objectUrl = URL.createObjectURL(b);
        setSrc({ key: qrUrl, url: objectUrl });
      })
      .catch(() => alive && setSrc({ key: qrUrl, url: null }));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [qrUrl, direct]);
  if (!qrUrl) return null;
  if (direct) return qrUrl;
  return src?.key === qrUrl ? src.url : null;
}
