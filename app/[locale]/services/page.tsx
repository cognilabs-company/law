import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import ServicesSection, { type Tab } from "@/components/sections/ServicesSection";
import ServicesCompare from "@/components/sections/ServicesCompare";

// Only a type crosses from the client component; a value import from a
// "use client" module is a client reference here, not the array.
const SERVICE_TABS: readonly Tab[] = ["consultation", "docPrep", "docReview"];

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "servicesPage" });
  return { title: t("metaTitle") };
}

export default async function Page({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { tab: raw } = await searchParams;
  const tab: Tab = SERVICE_TABS.includes(raw as Tab) ? (raw as Tab) : "consultation";
  return (
    <>
      {/* key: a footer link to another tab while already here remounts it */}
      <ServicesSection key={tab} initialTab={tab} />
      <ServicesCompare />
    </>
  );
}
