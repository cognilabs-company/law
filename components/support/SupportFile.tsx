"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconFileText, IconPaperclip } from "@/components/icons";
import { viewFile } from "@/lib/viewFile";
import { readServiceFile } from "@/lib/services/serviceFiles";

// A private file of the conversation: it has no public address, so it is
// asked for with the signed-in request when pressed. A picture, a recording
// or a video plays right here; a document opens in the viewer.
export default function SupportFile({ fileId, kind }: { fileId: string; kind: string }) {
  const t = useTranslations("svc.help");
  const [src, setSrc] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = useRef("");
  useEffect(() => () => void (url.current && URL.revokeObjectURL(url.current)), []);
  const known = ["image", "audio", "document", "video"].includes(kind) ? kind : "document";

  async function open() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { blob, name } = await readServiceFile(fileId);
      if (known === "document") viewFile({ name: name || t("file.document"), load: blob });
      else {
        url.current = URL.createObjectURL(blob);
        setSrc(url.current);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (src && known === "image")
    // eslint-disable-next-line @next/next/no-img-element -- a private blob, never an optimised public image
    return <img className="supfile__img" src={src} alt={t("file.image")} />;
  if (src && known === "audio") return <audio className="supfile__av" src={src} controls aria-label={t("file.audio")} />;
  if (src && known === "video") return <video className="supfile__av" src={src} controls aria-label={t("file.video")} />;
  return (
    <button type="button" className="supfile" onClick={() => void open()} disabled={busy}>
      {known === "document" ? <IconFileText aria-hidden="true" /> : <IconPaperclip aria-hidden="true" />}
      <span>{failed ? t("file.failed") : busy ? t("file.opening") : t(`file.${known}`)}</span>
    </button>
  );
}
