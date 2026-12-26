import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import ServiceCatalog from "@/components/services/ServiceCatalog";
import ServicesSection, { type Tab } from "@/components/sections/ServicesSection";
import ServicesCompare from "@/components/sections/ServicesCompare";

// Only a type crosses from the client component; a value import from a
// "use client" module is a client reference here, not the array.
const SERVICE_TABS: readonly Tab[] = ["consultation", "docPrep", "docReview"];

type Q = string | string[] | undefined;
type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ tab?: Q; q?: Q; area?: Q }> };
const one = (v: Q) => (Array.isArray(v) ? v[0] : v) ?? "";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "servicesPage" });
  return { title: t("metaTitle") };
}

// The services with their real prices come first (guide 2026-12-26); how
// each kind of help works is explained below them.
export default async function Page({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { tab: raw, q, area } = await searchParams;
  const tab: Tab = SERVICE_TABS.includes(one(raw) as Tab) ? (one(raw) as Tab) : "consultation";
  const query = one(q).slice(0, 200);
  return (
    <>
      <section className="sec sec--svcat">
        <div className="wrap">
          {/* key: a footer link to another area while already here remounts it */}
          <ServiceCatalog key={`${query}|${one(area)}`} initialQuery={query} initialArea={one(area)} heading="h1" />
        </div>
      </section>
      <ServicesSection key={tab} initialTab={tab} />
      <ServicesCompare />
    </>
  );
}
