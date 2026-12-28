"use client";

import "./services.css";
import "./shop.css";
import "@/components/ui/fresh.css";
import { useDeferredValue, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import { IconArrowRight, IconBriefcase, IconClose, IconFileText, IconSearch } from "@/components/icons";
import Select from "@/components/Select";
import { Link, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/auth";
import { categoryTitleName } from "@/lib/categoryNames";
import { LEGAL_AREAS, areaByKey, inArea } from "@/lib/legalAreas";
import { fmtUzs } from "@/lib/money";
import { categoryArt } from "@/components/marketplace/categoryArt";
import { setReturnTo } from "@/lib/returnTo";
import { matchesSearch } from "@/lib/searchText";
import { getAllServices, type BackendService } from "@/lib/services/backend";
import { useBoughtServices } from "@/lib/useBoughtServices";
import { useFitPlaceholder } from "@/lib/useFitPlaceholder";
import { useResource } from "@/lib/useResource";

// The services, search first (guide 2026-12-26): what a client buys is a
// service with the backend's own price, never a person. Choosing one opens
// its order page; a visitor signs in first and lands on it.

export const orderHref = (serviceId: string): string => `/portal/client/services/order/${encodeURIComponent(serviceId)}`;
const PAGE = 24;
const art = (src: string) => ({ "--img": `url(${src})` }) as CSSProperties;

export default function ServiceCatalog({ initialQuery = "", initialArea = "", heading = "h2", onOrder, onDocument }: { initialQuery?: string; initialArea?: string; heading?: "h1" | "h2"; onOrder?: (s: BackendService) => void; onDocument?: (s: BackendService) => void }) {
  const t = useTranslations("svc.catalog");
  const ta = useTranslations("lxClient.area");
  const locale = useLocale();
  const router = useRouter();
  const { session, ready } = useAuth();
  const list = useResource<BackendService>(() => getAllServices(undefined, locale), [locale]);
  const client = ready && session?.role === "client";
  const { bought } = useBoughtServices(client);
  const [q, setQ] = useState(initialQuery);
  const [area, setArea] = useState(areaByKey(initialArea) ? initialArea : "");
  const [cat, setCat] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [ph, phRef] = useFitPlaceholder([t("searchPh"), t("searchPhShort")]);
  const term = useDeferredValue(q.trim());
  const H = heading;

  // The address keeps the search, so Back from a service returns to it.
  useEffect(() => {
    if (onOrder) return;
    const h = setTimeout(() => {
      const url = new URL(window.location.href);
      for (const [k, v] of [["q", term], ["area", area]] as const) {
        if (v) url.searchParams.set(k, v);
        else url.searchParams.delete(k);
      }
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.toString());
    }, 300);
    return () => clearTimeout(h);
  }, [term, area, onOrder]);

  const rows = useMemo(() => list.data.filter((s) => s.isActive).map((s) => ({ s, cat: s.categoryTitle ? categoryTitleName(s.categoryTitle, locale) : "" })), [list.data, locale]);
  const cats = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (r.s.categoryId && r.cat) m.set(r.s.categoryId, r.cat);
    return [...m].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);
  const hits = useMemo(() => {
    const a = areaByKey(area);
    return rows.filter((r) => {
      if (cat && r.s.categoryId !== cat) return false;
      if (a && !inArea(a, [r.s.name, r.s.categoryTitle ?? "", r.cat])) return false;
      return !term || matchesSearch([r.s.name, r.cat, r.s.categoryTitle ?? "", r.s.subcategory ?? ""].join(" "), term);
    });
  }, [rows, area, cat, term]);

  const key = `${term}|${area}|${cat}`;
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setShown(PAGE);
  }
  const clear = () => {
    setQ("");
    setArea("");
    setCat("");
  };
  const choose = (s: BackendService) => {
    if (onOrder) return onOrder(s);
    if (!session) {
      setReturnTo(orderHref(s.id));
      router.push("/login");
      return;
    }
    router.push(orderHref(s.id));
  };
  const canOrder = !ready || !session || client;

  return (
    <section className="svclist" aria-label={t("title")} data-ai-id="services.catalog">
      <div className="sg-top">
        <H className={heading === "h2" ? "sr-only" : undefined}>{t("title")}</H>
        <div role="search" data-ai-target="services:search">
          <label className="svcat__q">
            <IconSearch aria-hidden="true" />
            <input ref={phRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={ph} aria-label={t("searchPh")} data-ai-id="services.catalog.search" />
            {q ? (
              <button type="button" className="svcat__x" onClick={() => setQ("")} aria-label={t("clear")}>
                <IconClose aria-hidden="true" />
              </button>
            ) : null}
          </label>
        </div>
        <ul className="sg-areas" aria-label={t("areas")} data-ai-target="services:areas">
          {LEGAL_AREAS.map((a) => (
            <li key={a.key}>
              <button type="button" className="sg-area" aria-pressed={area === a.key} onClick={() => setArea(area === a.key ? "" : a.key)}>
                <i style={art(a.image)} aria-hidden="true" />
                {ta(`${a.key}.t`)}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="sg-bar">
        <p className="svcat__n" role="status">{hits.length ? t("count", { n: hits.length }) : null}</p>
        {cats.length > 1 ? (
          <div className="sg-bar__cat">
            <Select value={cat} onChange={setCat} ariaLabel={t("category")} options={[{ value: "", label: t("allCategories") }, ...cats]} />
          </div>
        ) : null}
      </div>

      {list.status === "loading" ? (
        <div className="svcat__grid sg-grid" role="status" aria-busy="true" aria-label={t("loading")}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="svcat__ghost" aria-hidden="true" />
          ))}
        </div>
      ) : list.status === "error" ? (
        <div className="svcat__empty" role="alert">
          <b>{t("error")}</b>
          <button type="button" className="btn btn--line btn--sm" onClick={() => void list.refresh()}>{t("retry")}</button>
        </div>
      ) : !hits.length ? (
        <div className="svcat__empty">
          <b>{rows.length ? t("none") : t("empty")}</b>
          {rows.length ? <p>{t("noneText")}</p> : null}
          <div className="svcat__acts">
            {rows.length ? <button type="button" className="btn btn--line btn--sm" onClick={clear}>{t("clearAll")}</button> : null}
            <Link href={client ? "/portal/client/support" : "/support"} className="btn btn--soft btn--sm">{t("askHelp")}</Link>
          </div>
        </div>
      ) : (
        <>
          <ul className="svcat__grid sg-grid fx-in" data-ai-target="services:list">
            {hits.slice(0, shown).map(({ s, cat: c }) => {
              const mine = bought.get(s.id);
              return (
                <li key={s.id}>
                  <article className="svcat__card sg-card" data-service={s.id}>
                    <i className="sg-card__i" style={art(categoryArt([c, s.categoryTitle ?? ""].filter(Boolean), s.name))} aria-hidden="true" />
                    <div className="sg-card__b">
                    <h3 className="svcat__t">{s.name}</h3>
                    {mine && client ? (
                      <Link href={mine.href} className="svcat__own">
                        <IconBriefcase aria-hidden="true" />
                        {t("openOrder")}
                      </Link>
                    ) : null}
                    {s.documentTemplateId && client ? (
                      onDocument ? (
                        <button type="button" className="svcat__own" onClick={() => onDocument(s)}>
                          <IconFileText aria-hidden="true" />
                          {t("fillMyself")}
                        </button>
                      ) : (
                        <Link href={`/portal/client/services/document/${encodeURIComponent(s.id)}`} className="svcat__own">
                          <IconFileText aria-hidden="true" />
                          {t("fillMyself")}
                        </Link>
                      )
                    ) : null}
                    <div className="sg-card__f">
                      <span className={`svcat__p${s.price ? "" : " is-later"}`}>{s.price ? t("price", { price: fmtUzs(s.price) }) : t("priceLater")}</span>
                      {canOrder ? (
                        <button type="button" className="sg-card__go" onClick={() => choose(s)} aria-label={t("chooseAria", { name: s.name })}>
                          <IconArrowRight aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
          {hits.length > shown ? (
            <button type="button" className="btn btn--line svcat__more" onClick={() => setShown((n) => n + PAGE)}>
              {t("more", { n: Math.min(PAGE, hits.length - shown) })}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}
