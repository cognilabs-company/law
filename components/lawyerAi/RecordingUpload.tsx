"use client";

import "./lawyerAi.css";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useTranslations } from "next-intl";
import { FileAudio, UploadCloud } from "lucide-react";
import Modal from "@/components/admin/Modal";
import Select from "@/components/Select";
import DatePicker from "@/components/DatePicker";
import CheckBox from "@/components/CheckBox";
import { notify } from "@/lib/toast";
import { isAborted } from "@/lib/http";
import { getLawyerClients, getMyCases } from "@/lib/services/backend";
import { listMarketplaceOrders } from "@/lib/services/marketplace";
import { RECORDING_MAX_BYTES, RECORDING_MAX_SECONDS, uploadRecording, type Recording, type UploadInput } from "@/lib/lawyerAi/api";
import { noteLaiError } from "@/lib/lawyerAi/gate";
import { useLaiErrorText } from "./bits";

type LinkKind = UploadInput["link"]["kind"];
type Opt = { value: string; label: string };

// Seconds of audio in a picked file (0 when the browser cannot tell).
function audioSeconds(file: File): Promise<number> {
  return new Promise((resolve) => {
    if (typeof Audio === "undefined" || typeof URL.createObjectURL !== "function") return resolve(0);
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (n: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(n) ? n : 0);
    };
    const timer = setTimeout(() => done(0), 4000);
    a.preload = "metadata";
    a.onloadedmetadata = () => {
      clearTimeout(timer);
      done(a.duration);
    };
    a.onerror = () => {
      clearTimeout(timer);
      done(0);
    };
    a.src = url;
  });
}

// Upload a call recording: the audio, which client/order/case it belongs to,
// and the client's consent. Without the consent box ticked nothing is sent;
// the server refuses to transcribe without it as well (consent_required).
export default function RecordingUpload({ preset, onClose, onDone }: { preset?: { kind: LinkKind; id: string }; onClose: () => void; onDone: (r: Recording) => void }): ReactElement {
  const t = useTranslations("lawyerAi.rec");
  const errText = useLaiErrorText();
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState("");
  const [kind, setKind] = useState<LinkKind>(preset?.kind ?? "client_id");
  const [linkId, setLinkId] = useState(preset?.id ?? "");
  const [opts, setOpts] = useState<Record<LinkKind, Opt[] | null>>({ client_id: null, order_id: null, case_id: null });
  const [language, setLanguage] = useState<"uz" | "ru">("uz");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [consent, setConsent] = useState(false);
  const [consentTried, setConsentTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState("");
  const ctl = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (opts[kind]) return;
    let alive = true;
    const load: Promise<Opt[]> =
      kind === "client_id"
        ? getLawyerClients().then((xs) => xs.map((c) => ({ value: c.id, label: c.name || c.phone || c.id })))
        : kind === "case_id"
          ? getMyCases().then((xs) => xs.map((c) => ({ value: c.id, label: [c.title || c.caseType, c.caseNumber].filter(Boolean).join(" · ") || c.id })))
          : listMarketplaceOrders("seller").then((xs) => xs.map((o) => ({ value: o.id, label: [o.workId, o.serviceTitle, o.clientName].filter(Boolean).join(" · ") || o.id })));
    load.then((x) => alive && setOpts((p) => ({ ...p, [kind]: x }))).catch(() => alive && setOpts((p) => ({ ...p, [kind]: [] })));
    return () => {
      alive = false;
    };
  }, [kind, opts]);

  useEffect(() => () => ctl.current?.abort(), []);

  async function pick(f: File | null) {
    setFileErr("");
    setFile(null);
    if (!f) return;
    if (!/^audio\//.test(f.type) && !/\.(mp3|m4a|wav|ogg|oga|opus|webm|aac|amr|flac|3gp)$/i.test(f.name)) return setFileErr(t("notAudio"));
    if (f.size > RECORDING_MAX_BYTES) return setFileErr(t("tooBig"));
    const secs = await audioSeconds(f);
    if (secs > RECORDING_MAX_SECONDS) return setFileErr(t("tooLong"));
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ""));
  }

  const ready = !!file && !!linkId && consent;

  async function send() {
    setConsentTried(true);
    if (!ready || busy || !file) return;
    const c = new AbortController();
    ctl.current = c;
    setBusy(true);
    setErr("");
    setProgress(0);
    try {
      const r = await uploadRecording(
        { file, link: { kind, id: linkId }, consent: true, language, title, recordedAt: date || undefined },
        { onProgress: setProgress, signal: c.signal },
      );
      notify.success(t("uploaded"), { body: t("uploadedBody") });
      onDone(r);
    } catch (e) {
      if (isAborted(e)) return;
      if (noteLaiError("recordings", e)) return onClose();
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const kinds: [LinkKind, string][] = [
    ["client_id", t("linkClient")],
    ["order_id", t("linkOrder")],
    ["case_id", t("linkCase")],
  ];

  return (
    <Modal
      open
      onClose={() => {
        ctl.current?.abort();
        onClose();
      }}
      title={t("uploadTitle")}
      busy={busy}
      dirty={!!file}
      footer={
        <>
          <button type="button" className="btn btn--line" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </button>
          <button type="button" className="btn btn--pri" onClick={() => void send()} disabled={busy || !file || !linkId} aria-describedby={!consent ? "lai-consent-need" : undefined}>
            <UploadCloud aria-hidden />
            {busy ? t("uploading", { n: Math.round(progress * 100) }) : t("upload")}
          </button>
        </>
      }
    >
      <div className="lai-form">
        <div className="lai-fld">
          <span>{t("file")}</span>
          <input ref={input} type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.opus,.webm,.aac,.amr,.flac" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
          <button type="button" className="lai-drop" onClick={() => input.current?.click()}>
            <FileAudio aria-hidden />
            <span>
              <b>{file ? file.name : t("pickFile")}</b>
              <small>{file ? t("fileSize", { n: Math.max(1, Math.round(file.size / 1024 / 1024)) }) : t("fileLimits")}</small>
            </span>
          </button>
          {fileErr ? (
            <p className="lai-err" role="alert">
              {fileErr}
            </p>
          ) : null}
        </div>
        <div className="lai-fld">
          <span id="lai-up-link">{t("linkTo")}</span>
          <div className="lai-pills" role="radiogroup" aria-labelledby="lai-up-link">
            {kinds.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                className="lai-pill"
                onClick={() => {
                  setKind(k);
                  setLinkId(preset?.kind === k ? preset.id : "");
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <Select value={linkId} onChange={setLinkId} options={opts[kind] ?? []} ariaLabel={t("linkTo")} placeholder={opts[kind] === null ? t("loading") : opts[kind]?.length ? t("choose") : t("nothing")} search disabled={!opts[kind]?.length} />
        </div>
        <div className="lai-row2">
          <div className="lai-fld">
            <span id="lai-up-lang">{t("language")}</span>
            <div className="lai-pills" role="radiogroup" aria-labelledby="lai-up-lang">
              {(["uz", "ru"] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={language === k} className="lai-pill" onClick={() => setLanguage(k)}>
                  {t(`lang.${k}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="lai-fld">
            <span>{t("recordedAt")}</span>
            <DatePicker value={date} onChange={setDate} placeholder={t("datePh")} ariaLabel={t("recordedAt")} max={new Date().toISOString().slice(0, 10)} />
          </div>
        </div>
        <label className="lai-fld">
          <span>{t("titleLabel")}</span>
          <input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} placeholder={t("titlePh")} />
        </label>
        <div className={`lai-consent${consentTried && !consent ? " lai-consent--need" : ""}`}>
          <CheckBox checked={consent} onChange={setConsent} invalid={consentTried && !consent} hint={t("consentHint")}>
            {t("consent")}
          </CheckBox>
          {!consent ? (
            <small id="lai-consent-need" className={consentTried ? "lai-err" : "lai-rp__hint"} role={consentTried ? "alert" : undefined}>
              {t("consentRequired")}
            </small>
          ) : null}
        </div>
        {busy ? (
          <div className="lai-prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label={t("upload")}>
            <span style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }} />
          </div>
        ) : null}
        {err ? (
          <p className="lai-err" role="alert">
            {err}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
