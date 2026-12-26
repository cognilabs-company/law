"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconClose, IconPaperclip } from "@/components/icons";
import { isAborted } from "@/lib/http";
import { acceptOf, checkFile, fileProblemOf, uploadServiceFile, type FileProblem } from "@/lib/services/serviceFiles";
import { useServiceOptions } from "@/lib/useServiceOptions";

export const MAX_FILES = 5;
export type ReadyFile = { fileId: string; name: string };

// The files waiting to go with the next message: up to five, each uploaded
// as it is picked. Shared by the first message and the open conversation.
export function useSupportFiles() {
  const { options } = useServiceOptions();
  const [files, setFiles] = useState<ReadyFile[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<{ p: FileProblem | "many"; mb: number } | null>(null);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);

  async function add(list: FileList | null) {
    const picked = [...(list ?? [])];
    if (!picked.length || progress !== null) return;
    setProblem(null);
    const room = MAX_FILES - files.length;
    if (picked.length > room) setProblem({ p: "many", mb: 0 });
    const a = new AbortController();
    ctl.current = a;
    for (const f of picked.slice(0, room)) {
      const c = checkFile(f, "support", options.maxMb);
      if (c.problem) {
        setProblem({ p: c.problem, mb: c.mb });
        continue;
      }
      setProgress(0);
      try {
        const up = await uploadServiceFile("support", f, { onProgress: setProgress, signal: a.signal });
        setFiles((cur) => [...cur, { fileId: up.fileId, name: f.name }]);
      } catch (e) {
        if (isAborted(e)) return;
        setProblem({ p: fileProblemOf(e), mb: c.mb });
      }
    }
    setProgress(null);
  }
  return { files, uploading: progress !== null, progress, problem, add, drop: (id: string) => setFiles((cur) => cur.filter((x) => x.fileId !== id)), clear: () => (setFiles([]), setProblem(null)) };
}
export type SupportFilesModel = ReturnType<typeof useSupportFiles>;

export function AttachButton({ m, disabled }: { m: SupportFilesModel; disabled?: boolean }) {
  const t = useTranslations("svc.help");
  const off = disabled || m.uploading || m.files.length >= MAX_FILES;
  return (
    <label className={`supattach${off ? " is-off" : ""}`} title={t("attach")}>
      <input
        type="file"
        multiple
        accept={acceptOf("support")}
        disabled={off}
        aria-label={t("attach")}
        onChange={(e) => {
          void m.add(e.target.files);
          e.target.value = "";
        }}
      />
      <IconPaperclip aria-hidden="true" />
    </label>
  );
}

export function FileChips({ m }: { m: SupportFilesModel }) {
  const t = useTranslations("svc.help");
  const tf = useTranslations("svc.file");
  if (!m.files.length && !m.uploading && !m.problem) return null;
  return (
    <div className="supfchips">
      {m.files.map((f) => (
        <span key={f.fileId} className="supfchip">
          <span>{f.name}</span>
          <button type="button" onClick={() => m.drop(f.fileId)} aria-label={tf("remove", { name: f.name })}>
            <IconClose aria-hidden="true" />
          </button>
        </span>
      ))}
      {m.progress !== null ? <span className="supfchip" role="status">{tf("sending", { n: Math.round(m.progress * 100) })}</span> : null}
      {m.problem ? <p className="field-err" role="alert">{m.problem.p === "many" ? t("tooMany", { n: MAX_FILES }) : tf(`problem.${m.problem.p}`, { mb: m.problem.mb })}</p> : null}
    </div>
  );
}
