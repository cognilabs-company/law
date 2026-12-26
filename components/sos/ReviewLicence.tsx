"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, Download, FileCheck2, RotateCcw } from "lucide-react";
import { fmtDate } from "@/lib/date";
import { logApiError } from "@/lib/http";
import { notify } from "@/lib/toast";
import { downloadLicenseEvidence, getLicenseForReview, type LicenseReviewDetail } from "@/lib/services/advocatePractice";
import { findLicenceOf, licenceUntil } from "@/lib/services/licenceOf";
import { WsxSkeleton } from "./WsxState";

// The licence behind an advocate's practice areas (§6.1): what was submitted,
// since when it counts and until when, whether software read the same values,
// and the certificate file itself. Read only when asked for, and only for
// staff the server lets review licences.
export default function ReviewLicence({ userId }: { userId: string }) {
  const t = useTranslations("wsos.review.licence");
  const ts = useTranslations("portal.practice.status");
  const tc = useTranslations("wsos.common");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"" | "loading" | "ready" | "none" | "failed">("");
  const [d, setD] = useState<LicenseReviewDetail | null>(null);
  const [readAt, setReadAt] = useState(0);
  const [saving, setSaving] = useState(false);

  async function load() {
    setState("loading");
    try {
      const rec = await findLicenceOf(userId);
      if (!rec) return setState("none");
      setD(await getLicenseForReview(rec.id));
      setReadAt(Date.now());
      setState("ready");
    } catch (e) {
      logApiError("practice.licence", e);
      setState("failed");
    }
  }
  function toggle() {
    setOpen((v) => !v);
    if (!open && (state === "" || state === "failed")) void load();
  }
  async function download() {
    const file = d?.evidence[0];
    if (!file || saving) return;
    setSaving(true);
    try {
      await downloadLicenseEvidence(file);
    } catch (e) {
      logApiError("practice.licence.file", e);
      notify.error(t("fileFailed"));
    } finally {
      setSaving(false);
    }
  }

  const r = d?.record;
  const until = r?.status === "approved" && d?.practice?.verifiedAt ? licenceUntil(d.practice.verifiedAt) : "";
  const over = !!until && Date.parse(until) < readAt;
  const differ = (d?.mismatches ?? []).filter((m) => !m.matches).length;
  const row = (label: string, value: string) =>
    value ? (
      <div>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    ) : null;
  return (
    <div className="wsx-lic" data-ai-id="admin.practice-reviews.licence">
      <button type="button" className="wsx-lic__t" aria-expanded={open} onClick={toggle}>
        <FileCheck2 aria-hidden />
        <span>{t("title")}</span>
        <ChevronDown className="wsx-work__chev" aria-hidden />
      </button>
      {!open ? null : state === "loading" || state === "" ? (
        <WsxSkeleton label={tc("loading")} rows={1} />
      ) : state === "failed" ? (
        <div className="wsx-warn wsx-warn--row" role="alert">
          <span>{t("failed")}</span>
          <button type="button" className="btn btn--line btn--sm" onClick={() => void load()}>
            <RotateCcw />
            {tc("retry")}
          </button>
        </div>
      ) : state === "none" || !r ? (
        <p className="wsx-warn">{t("none")}</p>
      ) : (
        <div className="wsx-lic__b">
          <span className={`wsx-pill wsx-pill--${over ? "red" : r.status === "approved" ? "ok" : r.status === "rejected" ? "red" : "warn"}`}>{over ? t("expired") : ts(r.status)}</span>
          <dl>
            {row(t("holder"), r.holderName)}
            {row(t("certificate"), r.certificateNumber)}
            {row(t("licence"), r.licenseNumber)}
            {row(t("authority"), r.issuingAuthority)}
            {row(t("since"), fmtDate(r.statusStartedAt, locale))}
            {row(t("submitted"), fmtDate(r.submittedAt, locale))}
            {r.status === "approved" ? row(t("verified"), fmtDate(d?.practice?.verifiedAt ?? "", locale)) : null}
            {row(t("until"), fmtDate(until, locale))}
          </dl>
          {differ ? <p className="wsx-warn">{t("differ", { n: differ })}</p> : null}
          {r.reason ? <p className="wsx-note">{t("reason", { text: r.reason })}</p> : null}
          {d?.evidence[0] ? (
            <button type="button" className="btn btn--line btn--sm wsx-self" onClick={() => void download()} disabled={saving} aria-busy={saving || undefined}>
              <Download />
              {t("file")}
            </button>
          ) : (
            <p className="wsx-note">{t("noFile")}</p>
          )}
        </div>
      )}
    </div>
  );
}
