"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { IconPlay, IconRefresh } from "@/components/icons";
import { ApiError, httpBlob } from "@/lib/http";
import "./phone.css";

const OWN = /^\/phone\/calls\/[\da-f-]{36}\/audio$/i;
// A recording of the web phone: it is opened only with the session.
export const isPhoneRecording = (path: string) => OWN.test(path);

// A call's recording (contract 2026-12-17 §3): fetched with the operator's
// token on request and played from memory — never a public link. An address
// of another provider still opens as a link.
export default function PhoneRecording({ path, className }: { path: string; className: string }) {
  const t = useTranslations("crm.phone.rec");
  const label = useTranslations("crm.calls")("recording");
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [bad, setBad] = useState("");
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  if (!OWN.test(path)) {
    return /^https:\/\//.test(path) ? (
      <a className={className} href={path} target="_blank" rel="noreferrer">
        <IconPlay aria-hidden="true" />
        {label}
      </a>
    ) : null;
  }
  const load = async () => {
    if (loading) return;
    setLoading(true);
    setBad("");
    try {
      const blob = await httpBlob(path);
      if (blob.size) setUrl(URL.createObjectURL(blob));
      else setBad("missing");
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setBad(status === 404 ? "missing" : status === 401 || status === 403 ? "denied" : "failed");
    } finally {
      setLoading(false);
    }
  };
  return (
    <span className="thp-rec">
      {url && !bad ? (
        <audio controls autoPlay src={url} aria-label={label} onError={() => setBad("unplayable")} />
      ) : bad === "unplayable" ? null : (
        <button type="button" className={className} onClick={() => void load()} disabled={loading} aria-busy={loading || undefined}>
          {bad ? <IconRefresh aria-hidden="true" /> : <IconPlay aria-hidden="true" />}
          {loading ? t("loading") : bad ? t("again") : label}
        </button>
      )}
      {bad ? (
        <small className="thp-rec__err" role="alert">
          {t(bad)}
        </small>
      ) : null}
    </span>
  );
}
