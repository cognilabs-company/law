"use client";

import RatingBreakdown from "@/components/marketplace/RatingBreakdown";
import RatingPolicyCard from "@/components/admin/RatingPolicyCard";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { listAdminReviews, moderateReview, getAdminReviewDetail, recalculateMarketplaceRatings, type AdminReviewDetail } from "@/lib/services/backend";
import { useSameTickGuard } from "@/lib/useSameTickGuard";
import { useResource } from "@/lib/useResource";
import { useReload } from "@/components/admin/AdminBits";
import { Skeleton, EmptyState, ErrorState } from "@/components/portal/DataState";
import Modal from "@/components/admin/Modal";
import { ApiError, isForbidden } from "@/lib/http";
import { notify } from "@/lib/toast";
import { useAiSelection } from "@/lib/ai/registry";
import { IconStar, IconCheck, IconClose, IconEye, IconRefresh } from "@/components/icons";
import { fmtDateTime, fmtNum } from "@/lib/date";
import "@/components/admin/adminQueue.css";

function Stars({ n }: { n: number }) {
  return (
    <span className="stars">
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`stars__s${i <= n ? " on" : ""}`}><IconStar /></span>
      ))}
    </span>
  );
}

const transient = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || (e.status >= 500 && e.status !== 501);

type SellerTab = "all" | "advokat" | "yurist";
type StatusSeg = "pending" | "approved" | "rejected" | "all";
const STATUS_SEGS: StatusSeg[] = ["all", "pending", "approved", "rejected"];
const SELLER_TABS: SellerTab[] = ["all", "advokat", "yurist"];

function ReviewDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useTranslations("admin.reviews");
  const [d, setD] = useState<AdminReviewDetail | null>(null);
  const [err, setErr] = useState<{ error: unknown } | null>(null);
  const [tick, retry] = useReload();
  useEffect(() => {
    if (!id) return;
    let alive = true;
    const h = setTimeout(() => { setD(null); setErr(null); }, 0);
    getAdminReviewDetail(id)
      .then((x) => alive && setD(x))
      .catch((error: unknown) => alive && setErr({ error }));
    return () => { alive = false; clearTimeout(h); };
  }, [id, tick]);
  const row = (k: string, v?: string | number | null) => (v === undefined || v === null || v === "" ? null : (
    <div className="dkv__row" key={k}><span>{k}</span><b>{String(v)}</b></div>
  ));

  return (
    <Modal open={!!id} onClose={onClose} title={t("detailTitle")}>
      {err ? <ErrorState title={t("detailError")} error={err.error} onRetry={retry} /> : !d ? <Skeleton rows={3} /> : (
        <div className="dkv">
          <div className="dkv__sect">
            <b>{t("detail.review")}</b>
            <div className="dkv__row"><span>{t("detail.rating")}</span><Stars n={d.review.rating} /></div>
            {row(t("detail.status"), !d.review.status ? "" : t.has(`status.${d.review.status}`) ? t(`status.${d.review.status}`) : t("statusOther"))}
            {row(t("detail.comment"), d.review.comment)}
            {row(t("detail.note"), d.review.note)}
          </div>
          {d.seller ? (
            <div className="dkv__sect">
              <b>{t("detail.seller")}</b>
              {row(t("detail.name"), d.seller.name)}
              {row(t("detail.phone"), d.seller.phone)}
              {row(t("detail.sellerType"), !d.review.sellerType ? "" : t.has(`sellerKind.${d.review.sellerType}`) ? t(`sellerKind.${d.review.sellerType}`) : t("sellerKindOther"))}
              {d.sellerProfile ? row(t("detail.region"), d.sellerProfile.region) : null}
              {/* TSK-332221: how this seller's rating is made up, factor by factor. */}
              {d.seller.id ? (
                <div className="dkv__rating">
                  <span>{t("detail.ratingBreakdown")}</span>
                  <RatingBreakdown sellerId={d.seller.id} compact />
                </div>
              ) : null}
            </div>
          ) : null}
          {d.client ? (
            <div className="dkv__sect">
              <b>{t("detail.client")}</b>
              {row(t("detail.name"), d.client.name)}
              {row(t("detail.phone"), d.client.phone)}
            </div>
          ) : null}
          {d.caseTitle || d.orderId ? (
            <div className="dkv__sect">
              <b>{t("detail.context")}</b>
              {row(t("detail.case"), d.caseTitle)}
              {row(t("detail.order"), d.orderId)}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

export default function AdminReviews() {
  const t = useTranslations("admin.reviews");
  const tn = useTranslations("common.notify");
  const locale = useLocale();
  const [key, reload] = useReload();
  const [tab, setTab] = useState<SellerTab>("all");
  const [seg, setSeg] = useState<StatusSeg>("all");
  const res = useResource(() => listAdminReviews({ sellerType: tab === "all" ? undefined : tab }), [key, tab]);
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  // Ratings are recomputed by the backend's own policy; this only asks.
  const [recalc, setRecalc] = useState<"" | "ask" | "running">("");
  const once = useSameTickGuard();
  // A 403 keeps its message and takes that action off the page: moderation
  // (the page's own lawyers.verify) or the ratings recalculation (backend
  // gap: no permission code named for it).
  const [denied, setDenied] = useState<{ moderate?: boolean; recalc?: boolean }>({});
  useAiSelection("admin_reviews_seller_type", tab === "all" ? "" : tab);

  // Owner's PDF 2026-11-27 (S9): one review queue like the other four —
  // counts on top, the waiting reviews first, the rating picture beside.
  const stats = useMemo(() => {
    const by = { pending: 0, approved: 0, rejected: 0 } as Record<string, number>;
    const stars = [0, 0, 0, 0, 0];
    let sum = 0;
    let rated = 0;
    for (const r of res.data) {
      by[r.status] = (by[r.status] ?? 0) + 1;
      if (r.rating >= 1 && r.rating <= 5) {
        stars[Math.round(r.rating) - 1] += 1;
        sum += r.rating;
        rated += 1;
      }
    }
    return { by, stars, avg: rated ? sum / rated : 0, rated };
  }, [res.data]);
  // The waiting reviews always lead the list; the rest keep the server's order.
  const rows = useMemo(() => {
    const pick = seg === "all" ? res.data : res.data.filter((r) => r.status === seg);
    return [...pick.filter((r) => r.status === "pending"), ...pick.filter((r) => r.status !== "pending")];
  }, [res.data, seg]);
  const segCount = (s: StatusSeg) => (s === "all" ? res.data.length : stats.by[s] ?? 0);
  const loading = res.status === "loading";

  async function recalculate() {
    if (recalc === "running" || !once()) return;
    setRecalc("running");
    try {
      const n = await recalculateMarketplaceRatings();
      notify.success(t("recalc.done"), { id: "ratings-recalc", body: n === null ? undefined : t("recalc.count", { n }) });
      reload();
    } catch (e) {
      notify.error(t("recalc.failed"), { id: "ratings-recalc", error: e });
      if (isForbidden(e)) setDenied((d) => ({ ...d, recalc: true }));
    } finally {
      setRecalc("");
    }
  }

  async function moderate(id: string, status: "approved" | "rejected", name?: string) {
    setBusy(id);
    const ok = status === "approved";
    try {
      await moderateReview(id, status);
      notify.success(ok ? t("notify.approved") : t("notify.rejected"), { id: `review-${id}`, body: name || undefined });
      reload();
    } catch (e) {
      if (isForbidden(e)) setDenied((d) => ({ ...d, moderate: true }));
      notify.error(ok ? t("notify.approveFailed") : t("notify.rejectFailed"), {
        id: `review-${id}`,
        error: e,
        action: transient(e) ? { label: tn("retry"), onClick: () => void moderate(id, status, name) } : undefined,
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="adm-kpis" data-ai-target="reviews:stats" data-ai-id="admin.reviews.stats" data-ai-type="section" data-ai-label={t("title")}>
        <div className="adm-kpi adm-kpi--pri"><span>{t("kpi.pending")}</span><b className="sx-num">{loading ? "…" : stats.by.pending}</b></div>
        <div className="adm-kpi"><span>{t("status.approved")}</span><b className="sx-num">{loading ? "…" : stats.by.approved}</b></div>
        <div className="adm-kpi"><span>{t("status.rejected")}</span><b className="sx-num">{loading ? "…" : stats.by.rejected}</b></div>
        <div className="adm-kpi"><span>{t("kpi.avg")}</span><b className="sx-num">{loading ? "…" : stats.rated ? fmtNum(stats.avg, locale, 1) : "—"}</b></div>
      </div>
      <div className="adm-split">
        <div className="ppanel adm-split__main">
          <div className="ppanel__h">
            <b>{t("title")}</b>
            <span className="ahdr">
              {denied.recalc ? null : (
                <button type="button" className="btn btn--line btn--sm" onClick={() => setRecalc("ask")} disabled={recalc === "running"} data-ai-id="admin.reviews.recalculate">
                  <IconRefresh />
                  {recalc === "running" ? t("recalc.running") : t("recalc.button")}
                </button>
              )}
            </span>
          </div>
          <Modal open={recalc === "ask"} onClose={() => setRecalc("")} title={t("recalc.title")}>
            <p className="advmuted" style={{ marginTop: 0 }}>{t("recalc.text")}</p>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" className="btn btn--ghost" onClick={() => setRecalc("")}>
                {t("recalc.cancel")}
              </button>
              <button type="button" className="btn btn--pri" onClick={() => void recalculate()}>
                {t("recalc.confirm")}
              </button>
            </div>
          </Modal>

          <div className="aq-bar">
            <div className="aq-seg" role="tablist" aria-label={t("kpi.filter")} data-ai-target="reviews:status-tabs">
              {STATUS_SEGS.map((s) => (
                <button key={s} type="button" role="tab" aria-selected={seg === s} className={seg === s ? "is-on" : undefined} onClick={() => setSeg(s)}>
                  {s === "all" ? t("seg.all") : s === "pending" ? t("kpi.pending") : t(`status.${s}`)}
                  <small className="sx-num">{loading ? "" : segCount(s)}</small>
                </button>
              ))}
            </div>
            <div className="aq-seg" role="tablist" aria-label={t("sellerTypeTabs")} data-ai-target="reviews:seller-tabs">
              {SELLER_TABS.map((x) => (
                <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? "is-on" : undefined} onClick={() => setTab(x)}>
                  {x === "all" ? t("allSellers") : t(`sellerType.${x}`)}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <Skeleton rows={4} />
          ) : res.status === "error" ? (
            <ErrorState error={res.error} onRetry={res.refresh} />
          ) : !res.data.length ? (
            <EmptyState icon={<IconStar />} title={t("empty")} text={t("emptyText")} />
          ) : !rows.length ? (
            <EmptyState icon={<IconCheck />} title={seg === "pending" ? t("seg.queueEmpty") : t("empty")} text={seg === "pending" ? t("seg.queueEmptyText") : undefined} />
          ) : (
            <ul className="aq-list" data-ai-target="reviews:list">
              {rows.map((r) => (
                <li className="aq-row" key={r.id} data-st={r.status}>
                  <span className="aq-row__av" aria-hidden="true">{(r.lawyerName || "?").trim().slice(0, 1).toUpperCase()}</span>
                  <div className="aq-row__m">
                    <div className="aq-row__top">
                      <button type="button" className="aq-row__name" onClick={() => setDetail(r.id)} title={t("detailTitle")}>
                        {r.lawyerName || "—"}
                      </button>
                      {/* sellerType.* is the tab wording ("Advokatlar"); a row tag wants
                          the singular. */}
                      {r.sellerType ? <span className="atag atag--muted">{t.has(`sellerKind.${r.sellerType}`) ? t(`sellerKind.${r.sellerType}`) : t("sellerKindOther")}</span> : null}
                      <span className="aq-row__stars" role="img" aria-label={t("kpi.stars", { n: r.rating })}><Stars n={r.rating} /></span>
                    </div>
                    <p className={r.comment ? "aq-row__c" : "aq-row__c aq-row__c--none"}>{r.comment || t("seg.noComment")}</p>
                    <div className="aq-row__meta">
                      {r.createdAt ? <span>{fmtDateTime(r.createdAt, locale, false)}</span> : null}
                      <span className={`creq__badge rvw__st rvw__st--${r.status}`}>{t.has(`status.${r.status}`) ? t(`status.${r.status}`) : t("statusOther")}</span>
                    </div>
                  </div>
                  <div className="aq-row__acts" data-ai-target="reviews:moderation">
                    {r.status === "pending" && !denied.moderate ? (
                      <>
                        <button className="btn btn--pri btn--sm" type="button" disabled={busy === r.id} onClick={() => moderate(r.id, "approved", r.lawyerName)}><IconCheck />{t("approve")}</button>
                        <button className="btn btn--line btn--sm" type="button" disabled={busy === r.id} onClick={() => moderate(r.id, "rejected", r.lawyerName)}><IconClose />{t("reject")}</button>
                      </>
                    ) : null}
                    <button className="aitem__act" type="button" aria-label={t("detailTitle")} title={t("detailTitle")} onClick={() => setDetail(r.id)}><IconEye /></button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <ReviewDetail id={detail} onClose={() => setDetail(null)} />
        </div>
        <aside className="adm-split__side aq-side">
          <div className="ppanel">
            <div className="ppanel__h"><b>{t("kpi.dist")}</b><span className="advmuted sx-num">{stats.rated}</span></div>
            <ul className="aq-dist">
              {[5, 4, 3, 2, 1].map((n) => {
                const c = stats.stars[n - 1];
                return (
                  <li key={n}>
                    <span className="aq-dist__n"><IconStar aria-hidden="true" />{n}</span>
                    <i aria-hidden="true"><em style={{ width: `${stats.rated ? Math.round((c / Math.max(1, ...stats.stars)) * 100) : 0}%` }} /></i>
                    <b className="sx-num">{c}</b>
                  </li>
                );
              })}
            </ul>
          </div>
          <RatingPolicyCard refreshKey={key} />
        </aside>
      </div>
    </>
  );
}
