"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { getAllServices, getPackageEligibleSellers, getServicePackages, type BackendPackage, type PackageSellers } from "@/lib/services/backend";
import type { MarketService } from "@/lib/services/marketplace";
import { fmtUzs } from "@/lib/money";
import { usePackageOrder } from "@/lib/usePackageOrder";
import { IconAlert, IconArrowRight, IconBriefcase, IconCheck, IconClock, IconClose, IconGem, IconPackage, IconRefresh, IconShieldCheck, IconStar } from "@/components/icons";
import { App, Banner, Btn, Dialog, Empty, Loading, Search, Select, Tag, Toolbar } from "../../kit/kit";
import type { NativeProps } from "../../native";
import PurchaseSheet from "./Purchase";
import "./client.css";
import { categoryTitleName } from "@/lib/categoryNames";

import { humanText } from "@/lib/humanText";
// Service packages as a desktop program — like the App Store's in-app
// purchase tiers: each package a row of Basic, Standard and Premium cards
// with the price, what it saves against buying the services one by one,
// the term and what is (and is not) included. The performer is found for the
// client (usePackageOrder), then the purchase sheet takes the order. The rules are the web page's.

const TIER_ICON = { BASIC: IconPackage, STANDARD: IconStar, PREMIUM: IconGem } as const;
const TIERS = ["BASIC", "STANDARD", "PREMIUM"] as const;
const isTest = (p: BackendPackage) => /test|t1b/i.test(p.code) || /test/i.test(p.title);
const asService = (p: BackendPackage, title: string): MarketService => ({ id: p.id, title, categoryId: "", categoryTitle: p.categoryTitle, basePrice: p.price, selectedPrice: p.price, price: p.price, currency: "UZS", deliveryMinutes: 0, experienceNote: "", advokatRequired: false, isSponsored: false });

export default function PackagesApp({ openLink }: NativeProps) {
  const t = useTranslations("portal.client.packages");
  const to = useTranslations("svc.package");
  const d = useTranslations("portal.desk.client");
  const locale = useLocale();
  const [pkgs, setPkgs] = useState<BackendPackage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const [prices, setPrices] = useState<Map<string, number>>(new Map());
  const [need, setNeed] = useState<Map<string, PackageSellers>>(() => new Map());
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [open, setOpen] = useState<BackendPackage | null>(null);
  const { busy, buying, problem, order: find, stale, close } = usePackageOrder();
  const order = (p: BackendPackage) => (setOpen(null), find(p));

  useEffect(() => {
    let alive = true;
    getServicePackages()
      .then((l) => alive && (setPkgs(l), setFailed(false)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [tick]);
  useEffect(() => {
    let alive = true;
    getAllServices(undefined, locale)
      .then((l) => alive && setPrices(new Map(l.map((s) => [s.id, s.price ?? 0]))))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [locale]);
  // Which services each package stands for, to say what it saves; four at
  // a time, one package of each group.
  useEffect(() => {
    const firsts = [...new Map((pkgs ?? []).filter((p) => !isTest(p)).map((p) => [p.groupCode, p])).values()];
    if (!firsts.length) return;
    let live = true;
    let next = 0;
    const run = async () => {
      while (live && next < firsts.length) {
        const p = firsts[next++];
        const r = await getPackageEligibleSellers(p.id, { limit: 1 }).catch(() => null);
        if (live && r) setNeed((m) => new Map(m).set(p.groupCode, r));
      }
    };
    for (let i = 0; i < 4; i++) void run();
    return () => {
      live = false;
    };
  }, [pkgs]);

  const separately = (p: BackendPackage) => {
    const r = need.get(p.groupCode);
    if (!r || r.unresolvedServiceCodes.length) return 0;
    const ps = r.requiredServiceIds.map((id) => prices.get(id) ?? 0);
    return ps.length && ps.every((x) => x > 0) ? ps.reduce((a, b) => a + b, 0) : 0;
  };
  const found = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (pkgs ?? []).filter((p) => !isTest(p) && p.active && (!needle || `${p.title} ${p.categoryTitle} ${p.code}`.toLowerCase().includes(needle)));
  }, [pkgs, q]);
  const cats = useMemo(() => [...new Set((pkgs ?? []).filter((p) => !isTest(p)).map((p) => p.categoryTitle).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [pkgs]);
  const groups = useMemo(() => {
    const m = new Map<string, BackendPackage[]>();
    for (const p of found) {
      if (cat && p.categoryTitle !== cat) continue;
      if (!m.has(p.groupCode)) m.set(p.groupCode, []);
      m.get(p.groupCode)!.push(p);
    }
    for (const v of m.values()) v.sort((a, b) => TIERS.indexOf(a.tariff as (typeof TIERS)[number]) - TIERS.indexOf(b.tariff as (typeof TIERS)[number]));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [found, cat]);
  const tierName = (x: string) => (t.has(`tiers.${x}`) ? t(`tiers.${x}`) : humanText(x));
  const tierTitle = (p: BackendPackage) => `${p.groupTitle || p.title} · ${tierName(p.tariff)}`;

  return (
    <App name="cpackages">
      <Toolbar title={t("title")} subtitle={pkgs ? t("count", { n: groups.length }) : undefined} end={<Search value={q} onChange={setQ} placeholder={t("searchPh")} />}>
        {cats.length > 1 ? <Select value={cat} onChange={setCat} ariaLabel={t("category")} options={[{ value: "", label: t("allCategories") }, ...cats.map((c) => ({ value: c, label: categoryTitleName(c, locale) }))]} /> : null}
      </Toolbar>
      <div className="dxck dx-scroll">
        <p className="dxcs-lead">{t("lead")}</p>
        {failed ? (
          <Empty icon={<IconAlert />} title={t("empty")} action={<Btn icon={<IconRefresh />} onClick={() => (setFailed(false), setTick((n) => n + 1))}>{d("refresh")}</Btn>} />
        ) : !pkgs ? (
          <Loading label={t("title")} />
        ) : !groups.length ? (
          <Empty icon={<IconBriefcase />} title={t("empty")} text={t("emptyText")} />
        ) : (
          groups.map(([code, items]) => (
            <section key={code} className="dxck-group">
              <header>
                <span className="dxck-group__ic" aria-hidden>
                  <IconPackage />
                </span>
                <span>
                  <h2>{items[0].groupTitle || items[0].title}</h2>
                  <small>{[categoryTitleName(items[0].categoryTitle, locale), code].filter(Boolean).join(" · ")}</small>
                </span>
              </header>
              <div className="dxck-tiers">
                {items.map((p, i) => {
                  const sep = separately(p);
                  const saves = sep > p.price ? sep - p.price : 0;
                  const Icon = TIER_ICON[p.tariff as keyof typeof TIER_ICON] ?? IconPackage;
                  const best = items.length > 1 && i === Math.min(1, items.length - 1);
                  return (
                    <article key={p.id} className={`dxck-tier is-${p.tariff.toLowerCase()}${best ? " is-best" : ""}`}>
                      <span className="dxck-tier__h">
                        <span className="dxck-tier__ic" aria-hidden>
                          <Icon />
                        </span>
                        <b>{tierName(p.tariff)}</b>
                        {best ? <Tag tone="accent">{t("bestValue")}</Tag> : null}
                      </span>
                      <span className="dxck-tier__price">
                        {fmtUzs(p.price)} <small>{t("som")}</small>
                      </span>
                      {saves ? <span className="dxck-tier__save">{t("saves", { n: fmtUzs(saves) })}</span> : null}
                      {sep ? <small className="dxcs-lead">{t("compare", { sep: fmtUzs(sep), pkg: fmtUzs(p.price) })}</small> : null}
                      {p.duration ? (
                        <span className="dxcp-eta">
                          <IconClock aria-hidden /> {p.duration}
                        </span>
                      ) : null}
                      {p.tariff === "PREMIUM" ? (
                        <span className="dxcp-eta">
                          <IconShieldCheck aria-hidden /> {t("premiumReq")}
                        </span>
                      ) : null}
                      <ul className="dxck-inc">
                        {p.included.slice(0, 3).map((x, k) => (
                          <li key={k}>
                            <IconCheck aria-hidden /> {x}
                          </li>
                        ))}
                        {p.excluded.slice(0, 2).map((x, k) => (
                          <li key={`x${k}`} className="is-no">
                            <IconClose aria-hidden /> {x}
                          </li>
                        ))}
                      </ul>
                      <span className="dxck-tier__acts">
                        <Btn small onClick={() => setOpen(p)}>
                          {t("details")}
                        </Btn>
                        <Btn small kind="primary" busy={busy === p.id} icon={<IconArrowRight />} onClick={() => void order(p)}>
                          {t("order")}
                        </Btn>
                      </span>
                    </article>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {open ? (
        <Dialog
          open
          title={tierTitle(open)}
          width={520}
          onClose={() => setOpen(null)}
          actions={
            <>
              <Btn onClick={() => setOpen(null)}>{d("close")}</Btn>
              <Btn kind="primary" icon={<IconArrowRight />} onClick={() => void order(open)}>
                {t("order")}
              </Btn>
            </>
          }
        >
          <dl className="dxcp-bill">
            <div>
              <dt>{t("price")}</dt>
              <dd>{`${fmtUzs(open.price)} ${t("som")}`}</dd>
            </div>
            <div>
              <dt>{t("duration")}</dt>
              <dd>{open.duration || "—"}</dd>
            </div>
            <div>
              <dt>{t("category")}</dt>
              <dd>{categoryTitleName(open.categoryTitle, locale) || "—"}</dd>
            </div>
            <div>
              <dt>{t("services")}</dt>
              <dd>{need.get(open.groupCode)?.requiredServiceCodes.join(", ") || open.relatedServiceCodes || "—"}</dd>
            </div>
          </dl>
          {open.result ? (
            <Banner tone="info" title={t("result")}>
              {open.result}
            </Banner>
          ) : null}
          <b>{t("included")}</b>
          <ul className="dxck-inc">
            {open.included.map((x, i) => (
              <li key={i}>
                <IconCheck aria-hidden /> {x}
              </li>
            ))}
          </ul>
          {open.excluded.length ? (
            <>
              <b>{t("excluded")}</b>
              <ul className="dxck-inc">
                {open.excluded.map((x, i) => (
                  <li key={i} className="is-no">
                    <IconClose aria-hidden /> {x}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Dialog>
      ) : null}
      {problem ? (
        <Dialog
          open
          title={tierTitle(problem.pkg)}
          onClose={close}
          actions={
            <>
              <Btn onClick={close}>{d("close")}</Btn>
              {problem.kind === "error" ? (
                <Btn kind="primary" onClick={() => void order(problem.pkg)}>
                  {to("retry")}
                </Btn>
              ) : (
                <Btn kind="primary" onClick={() => openLink({ appId: "", route: "/portal/client/support?new=1" })}>
                  {to("operator")}
                </Btn>
              )}
            </>
          }
        >
          <Banner tone={problem.kind === "error" ? "err" : "warn"}>{to(problem.kind)}</Banner>
        </Dialog>
      ) : null}
      {buying ? (
        <PurchaseSheet
          sellerUserId={buying.seller.userId}
          sellerName={to("performer")}
          service={asService(buying.pkg, tierTitle(buying.pkg))}
          pkg={{ id: buying.pkg.id, purchaseUrl: buying.seller.packagePurchaseUrl, duration: buying.pkg.duration }}
          openLink={openLink}
          onClose={close}
          onStale={stale}
        />
      ) : null}
    </App>
  );
}
