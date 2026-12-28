"use client";

import { publicOrigin } from "@/lib/spaces";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getMyReferral } from "@/lib/services/backend";
import { useResourceOne } from "@/lib/useResource";
import { useQrSrc } from "@/lib/useQrSrc";
import { fmtUzs } from "@/lib/money";
import { dateOnly } from "@/lib/date";
import { EmptyState, ErrorState, Skeleton } from "@/components/portal/DataState";
import { IconCheck, IconCopy, IconSend, IconUsers } from "@/components/icons";

import { humanText } from "@/lib/humanText";
// The referral page of the advocate's and the lawyer's cabinet: the code and
// the link, four numbers, then who came. The client's page keeps its banner
// and pictures (app/[locale]/portal/client/referrals).
export default function SellerReferrals() {
  const t = useTranslations("portal.client.referrals");
  const tl = useTranslations("lxPlans.ref");
  const locale = useLocale();
  const [reload, setReload] = useState(0);
  const res = useResourceOne(getMyReferral, [reload]);
  const r = res.data;
  // Only ever the account's own code: a failed request shows an error, never a made-up code.
  const code = r?.code || "";
  const link = r ? r.link || (code && typeof window !== "undefined" ? `${publicOrigin()}/register?ref=${code}` : "") : "";
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const qrSrc = useQrSrc(r?.qrUrl ?? "");
  const [qrBroken, setQrBroken] = useState(false);

  function copy(what: "code" | "link", text: string) {
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(what);
        setTimeout(() => setCopied(null), 1500);
      })
      .catch(() => {});
  }
  function share() {
    if (navigator.share) navigator.share({ title: "Tezkor Himoya", text: t("shareText"), url: link }).catch(() => {});
    else copy("link", link);
  }

  if (res.status === "loading") return <div className="pp"><Skeleton rows={4} /></div>;
  if (!r) return <div className="pp"><ErrorState onRetry={() => setReload((k) => k + 1)} /></div>;

  const goal = r.eligibleAfter || 5;
  const percent = r.discountPercent || 5;
  const day = (s: string) => (s && !Number.isNaN(Date.parse(s)) ? dateOnly(s, locale) : "");

  return (
    <div className="pp rfs">
      <section className="pp-card rfs-share" aria-label={tl("bannerTitle")}>
        <div className="rfs-share__m">
          <p className="pp-note">{t("subtitle")}</p>
          <div className="rfs-row">
            {code ? (
              <div className="rfs-code" data-ai-target="referrals:code">
                <span>{tl("code")}</span>
                <b className="ref__codeval">{code}</b>
                <button type="button" className="so-icon" onClick={() => copy("code", code)} aria-label={copied === "code" ? t("copied") : t("copy")} title={copied === "code" ? t("copied") : t("copy")}>
                  {copied === "code" ? <IconCheck aria-hidden="true" /> : <IconCopy aria-hidden="true" />}
                </button>
              </div>
            ) : null}
            {link ? (
              <div className="rfs-link" data-ai-target="referrals:share">
                <input readOnly value={link} aria-label={t("link")} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn btn--line" onClick={() => copy("link", link)}>
                  {copied === "link" ? <IconCheck aria-hidden="true" /> : <IconCopy aria-hidden="true" />}
                  {copied === "link" ? t("copied") : t("copy")}
                </button>
                <button type="button" className="btn btn--pri" onClick={share}>
                  <IconSend aria-hidden="true" />
                  {t("share")}
                </button>
              </div>
            ) : null}
          </div>
          <ol className="rfs-how" data-ai-target="referrals:how" aria-label={t("howTitle")}>
            {(["step1", "step2", "step3"] as const).map((s) => (
              <li key={s}>{t(s)}</li>
            ))}
          </ol>
        </div>
        {qrSrc && !qrBroken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="rfs-qr" src={qrSrc} alt={t("qrAlt")} title={t("qrHint")} width={104} height={104} onError={() => setQrBroken(true)} />
        ) : null}
      </section>

      <div className="lxs-kpis" data-ai-target="referrals:stats">
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__l">{t("invited")}</span>
          <b className="lxs-kpi__v">{r.invited}</b>
        </div>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__l">{t("joined")}</span>
          <b className="lxs-kpi__v">{r.joined}</b>
        </div>
        <div className="lxs-kpi is-static">
          <span className="lxs-kpi__l">{t("reward")}</span>
          <b className="lxs-kpi__v">{fmtUzs(r.rewardBalance)}</b>
        </div>
        <div className="lxs-kpi is-static" data-ai-target="referrals:discount">
          <span className="lxs-kpi__l">{tl("goalTitle")}</span>
          <b className="lxs-kpi__v">{r.discountUnlocked ? `${percent}%` : `${Math.min(r.joined, goal)} / ${goal}`}</b>
          <span className="lxs-kpi__note">{r.discountUnlocked ? t("discountActive", { percent }) : t("discountProgress", { remaining: r.remainingToUnlock || goal, percent })}</span>
        </div>
      </div>

      <section className="pp" data-ai-target="referrals:invites" aria-labelledby="rfs-inv">
        <h2 className="pp-h" id="rfs-inv">
          {t("invitesTitle")} {r.items.length ? <span>{r.items.length}</span> : null}
        </h2>
        {r.items.length ? (
          <ul className="pl">
            {r.items.map((it, i) => (
              <li className="pl-row pl-row--keep" key={i}>
                <span className="pl-m">
                  <b className="pl-t">{it.name || it.phone || "—"}</b>
                  <span className="pl-s">{[it.name ? it.phone : "", day(it.joinedAt)].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="pl-end">
                  <span className="pl-st" data-tone={it.status === "rewarded" ? "ok" : it.status === "joined" ? "go" : undefined}>{t.has(`status.${it.status}`) ? t(`status.${it.status}`) : humanText(it.status, "status")}</span>
                  {it.reward ? <b className="pl-sum">+{fmtUzs(it.reward)}</b> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<IconUsers />} title={tl("emptyTitle")} text={tl("emptyText")} />
        )}
      </section>
    </div>
  );
}
