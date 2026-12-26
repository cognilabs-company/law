"use client";

import "./family.css";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { IconClose, IconFileText, IconPaperclip } from "@/components/icons";
import { isAborted } from "@/lib/http";
import { acceptOf, checkFile, fileProblemOf, uploadServiceFile, type FileProblem, type FilePurpose } from "@/lib/services/serviceFiles";
import { useServiceOptions } from "@/lib/useServiceOptions";

export type PickedFile = { fileId: string; name: string };

// One private file: checked, sent with its progress, and named once it is in.
// Dropping it or leaving the form stops an upload still on its way.
export default function ServiceFileField({ purpose, value, onChange, onBusy, label, hint, invalid }: { purpose: FilePurpose; value: PickedFile | null; onChange: (f: PickedFile | null) => void; onBusy: (busy: boolean) => void; label: string; hint: string; invalid?: boolean }) {
  const t = useTranslations("svc.file");
  const { options } = useServiceOptions();
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<{ p: FileProblem; mb: number } | null>(null);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);

  async function send(f: File | undefined) {
    if (!f) return;
    const c = checkFile(f, purpose, options.maxMb);
    if (c.problem) return setProblem({ p: c.problem, mb: c.mb });
    setProblem(null);
    const a = new AbortController();
    ctl.current = a;
    setProgress(0);
    onBusy(true);
    try {
      const up = await uploadServiceFile(purpose, f, { onProgress: setProgress, signal: a.signal });
      onChange({ fileId: up.fileId, name: f.name });
    } catch (e) {
      if (!isAborted(e)) setProblem({ p: fileProblemOf(e), mb: c.mb });
    } finally {
      setProgress(null);
      onBusy(false);
    }
  }

  return (
    <div className="sfile">
      {value ? (
        <div className="sfile__got">
          <IconFileText aria-hidden="true" />
          <span>{value.name}</span>
          <button type="button" onClick={() => onChange(null)} aria-label={t("remove", { name: value.name })}>
            <IconClose aria-hidden="true" />
          </button>
        </div>
      ) : (
        <label className="sfile__drop">
          <input
            type="file"
            accept={acceptOf(purpose)}
            disabled={progress !== null}
            aria-invalid={invalid || !!problem || undefined}
            onChange={(e) => {
              void send(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <IconPaperclip aria-hidden="true" />
          <span>
            <b>{progress === null ? label : t("sending", { n: Math.round(progress * 100) })}</b>
            <small>{hint}</small>
          </span>
        </label>
      )}
      {progress !== null ? (
        <div className="sfile__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label={label}>
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      ) : null}
      {problem ? <p className="field-err" role="alert">{t(`problem.${problem.p}`, { mb: problem.mb })}</p> : null}
    </div>
  );
}
