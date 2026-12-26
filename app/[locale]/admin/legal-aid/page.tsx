"use client";

import { useEffect, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { listLegalAid, getLegalAidRequestDetail, type LegalAidDetail } from "@/lib/services/backend";
import { useResource } from "@/lib/useResource";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import Modal from "@/components/admin/Modal";
import { IconScale, IconPhone, IconEye } from "@/components/icons";
import { dateOnly } from "@/lib/date";

import { humanText } from "@/lib/humanText";
import { humanize } from "@/lib/labels";
const s = (v: unknown) => (v == null ? "" : String(v));
const fmtDate = (v: string, locale: string) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : dateOnly(v, locale);
};

// GET /legal-aid/requests/{id} (2026-09-19 backend) — the list had no working
// "open" before this; source/event/creator tell an admin what triggered it.
function LegalAidDetailModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useTranslations("admin.legalAid");
  const locale = useLocale();
  const [d, setD] = useState<LegalAidDetail | null>(null);
  const [err, setErr] = useState<{ error: unknown } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const h = setTimeout(() => { setD(null); setErr(null); }, 0);
    getLegalAidRequestDetail(id).then((x) => alive && setD(x)).catch((error: unknown) => alive && setErr({ error }));
    return () => { alive = false; clearTimeout(h); };
  }, [id, tick]);
  const row = (k: string, v?: string | number | null) => (v === undefined || v === null || v === "" ? null : (
    <div className="dkv__row" key={k}><span>{k}</span><b>{String(v)}</b></div>
  ));

  return (
    <Modal open={!!id} onClose={onClose} title={t("detailTitle")}>
      {err ? <ErrorState title={t("detailError")} error={err.error} onRetry={() => setTick((n) => n + 1)} /> : !d ? <Skeleton rows={3} /> : (
        <div className="dkv">
          <div className="dkv__sect">
            <b>{t("detail.request")}</b>
            {row(t("detail.name"), s(d.request.payload.name))}
            {row(t("detail.phone"), s(d.request.payload.phone))}
            {row(t("detail.details"), s(d.request.payload.details) || d.request.title)}
            {row(t("detail.status"), t.has(`status.${d.request.status}`) ? t(`status.${d.request.status}`) : humanText(d.request.status, "status"))}
            {row(t("detail.created"), fmtDate(d.request.createdAt, locale))}
          </div>
          <div className="dkv__sect">
            <b>{t("detail.origin")}</b>
            {row(t("detail.source"), d.source && (t.has(`sourceMap.${d.source}`) ? t(`sourceMap.${d.source}`) : humanize(d.source)))}
            {row(t("detail.event"), d.event && (t.has(`eventMap.${d.event}`) ? t(`eventMap.${d.event}`) : humanize(d.event)))}
            {row(t("detail.createdBy"), d.createdByName || d.createdByUserId)}
          </div>
          {d.explanation ? (
            <div className="dkv__sect">
              <b>{t("detail.explanation")}</b>
              <p style={{ margin: 0, fontSize: ".86rem" }}>{d.explanation}</p>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

export default function AdminLegalAid() {
  const locale = useLocale();
  const t = useTranslations("admin.legalAid");
  const res = useResource(listLegalAid, []);
  const [detail, setDetail] = useState<string | null>(null);

  return (
    <div className="ppanel">
      <div className="ppanel__h">
        <b>{t("title")}</b>
        <span className="advmuted">{res.data.length}</span>
      </div>
      <p className="advmuted" style={{ marginBottom: 16 }}>{t("lead")}</p>

      {res.status === "loading" ? (
        <Skeleton rows={3} />
      ) : res.status === "error" ? (
        <ErrorState error={res.error} onRetry={res.refresh} />
      ) : !res.data.length ? (
        <EmptyState icon={<IconScale />} title={t("empty")} text={t("emptyText")} />
      ) : (
        <div className="laist" data-ai-target="legal-aid:list" data-ai-label={t("title")}>
          {res.data.map((r, i) => {
            const name = s(r.payload.name) || t("anon");
            const phone = s(r.payload.phone);
            const details = s(r.payload.details) || r.title;
            return (
              <div className="laitem" key={r.id || i}>
                <div className="laitem__h">
                  <b>{name}</b>
                  <span className={`aitem__st aitem__st--${(r.status || "new").toLowerCase()}`}>
                    {r.status ? (t.has(`status.${r.status}`) ? t(`status.${r.status}`) : humanText(r.status, "status")) : t("new")}
                  </span>
                  <button type="button" className="aitem__act" aria-label={t("detailTitle")} title={t("detailTitle")} onClick={() => setDetail(r.id)} data-ai-target="button:legal-aid-detail">
                    <IconEye />
                  </button>
                </div>
                {phone ? (
                  <a className="laitem__phone" href={`tel:${phone}`}>
                    <IconPhone />
                    {phone}
                  </a>
                ) : null}
                {details ? <p className="laitem__details">{details}</p> : null}
                <span className="laitem__date">{fmtDate(r.createdAt, locale)}</span>
              </div>
            );
          })}
        </div>
      )}
      <LegalAidDetailModal id={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
